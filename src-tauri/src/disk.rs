//! Native disk boundary for the desktop shell.
//!
//! The webview never grants paths. Native dialogs, process arguments and OS
//! file-open events create opaque, session-scoped capabilities. Rust remembers
//! approved Markdown paths and issues new tokens after restart. File commands
//! accept a token, never an arbitrary path from the webview.

use crate::native_error::NativeError;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

const ALLOWED_READ_EXTS: &[&str] = &["md", "markdown", "mdx", "txt"];
const ALLOWED_WRITE_EXTRA_EXTS: &[&str] = &["html", "htm", "zip", "json"];
const MAX_DIRECTORY_FILES: usize = 300;
const MAX_DIRECTORY_DEPTH: usize = 8;
const MAX_DIRECTORY_BYTES: u64 = 64 * 1024 * 1024;
const MAX_FILE_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Clone, Default)]
pub struct PendingOpenPaths(pub Arc<Mutex<Vec<String>>>);

#[derive(Clone, Deserialize, Serialize)]
struct Capability {
    path: PathBuf,
    can_write: bool,
}

#[derive(Default)]
struct CapabilityState {
    grants: HashMap<String, Capability>,
    registry: Option<PathBuf>,
}

#[derive(Default, Clone)]
pub struct CapabilityStore(
    Arc<Mutex<CapabilityState>>,
    Arc<Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>>,
);

struct PathLock {
    key: PathBuf,
    lock: Arc<Mutex<()>>,
    table: Arc<Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>>,
}

impl PathLock {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, ()>, String> {
        self.lock
            .lock()
            .map_err(|_| "capability store unavailable".to_string())
    }
}

impl Drop for PathLock {
    fn drop(&mut self) {
        if let Ok(mut table) = self.table.lock() {
            // Release this handle while the table is locked. Otherwise two handles
            // dropped at the same time can each see the other one and keep the entry.
            let lock = std::mem::replace(&mut self.lock, Arc::new(Mutex::new(())));
            let ours = table
                .get(&self.key)
                .is_some_and(|entry| Arc::ptr_eq(entry, &lock));
            drop(lock);
            if ours
                && table
                    .get(&self.key)
                    .is_some_and(|entry| Arc::strong_count(entry) == 1)
            {
                table.remove(&self.key);
            }
        }
    }
}

impl CapabilityState {
    fn remembered(&self) -> Result<Vec<Capability>, String> {
        let Some(path) = &self.registry else {
            return Ok(Vec::new());
        };
        reject_symlink(path)?;
        let file = match File::open(path) {
            Ok(file) => file,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(error.to_string()),
        };
        if file.metadata().map_err(|error| error.to_string())?.len() > 1024 * 1024 {
            return Err("disk access registry is too large".to_string());
        }
        serde_json::from_reader(file.take(1024 * 1024)).map_err(|error| error.to_string())
    }

    fn remember(&self, entries: &[Capability]) -> Result<(), String> {
        let Some(path) = &self.registry else {
            return Ok(());
        };
        fs::create_dir_all(path.parent().ok_or("registry has no parent")?)
            .map_err(|error| error.to_string())?;
        let bytes = serde_json::to_vec(entries).map_err(|error| error.to_string())?;
        if bytes.len() > 1024 * 1024 {
            return Err("disk access registry is too large".to_string());
        }
        atomic_write(path, &bytes, None, true).map(|_| ())
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskStat {
    pub mtime_ms: f64,
    pub size: u64,
    pub revision: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskGrant {
    pub token: String,
    pub path: String,
    pub stat: Option<DiskStat>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskRead {
    pub content: String,
    pub stat: DiskStat,
}

#[derive(Serialize)]
pub struct RejectedOpenPath {
    pub path: String,
    pub reason: String,
}

#[derive(Serialize)]
pub struct PendingOpenDelivery {
    pub grants: Vec<PendingOpenGrant>,
    pub rejected: Vec<RejectedOpenPath>,
    pub remaining: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingOpenGrant {
    #[serde(flatten)]
    pub grant: DiskGrant,
    pub queued_path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessedOpenPath {
    pub token: String,
    pub queued_path: String,
}

impl PendingOpenPaths {
    pub fn handle(&self) -> Self {
        self.clone()
    }

    pub fn push_many(&self, paths: impl IntoIterator<Item = String>) {
        if let Ok(mut guard) = self.0.lock() {
            for path in paths {
                if !path.is_empty() && !guard.iter().any(|known| known == &path) {
                    guard.push(path);
                }
            }
        }
    }

    pub fn snapshot(&self) -> Vec<String> {
        self.0.lock().map(|guard| guard.clone()).unwrap_or_default()
    }

    pub fn acknowledge(&self, paths: &[String]) {
        if let Ok(mut guard) = self.0.lock() {
            guard.retain(|path| !paths.contains(path));
        }
    }
}

impl CapabilityStore {
    pub fn handle(&self) -> Self {
        self.clone()
    }

    fn path_lock(&self, path: &Path) -> Result<PathLock, String> {
        let key = path_key(path)?;
        let lock = self
            .1
            .lock()
            .map_err(|_| "capability store unavailable".to_string())?
            .entry(key.clone())
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone();
        Ok(PathLock {
            key,
            lock,
            table: Arc::clone(&self.1),
        })
    }

    pub fn set_registry(&self, path: PathBuf) -> Result<(), String> {
        self.0
            .lock()
            .map_err(|_| "capability store unavailable")?
            .registry = Some(path);
        Ok(())
    }

    pub fn grant_native_path(&self, path: &Path, can_write: bool) -> Result<DiskGrant, String> {
        let normalized = path_key(path)?;
        let path_lock = self.path_lock(&normalized)?;
        let _operation = path_lock.lock()?;
        if can_write {
            ensure_write_allowed(&normalized)?;
        } else {
            ensure_read_allowed(&normalized)?;
        }
        reject_symlink(&normalized)?;
        if ensure_read_allowed(&normalized).is_ok()
            && fs::metadata(&normalized)
                .map(|metadata| metadata.len() > MAX_FILE_BYTES)
                .unwrap_or(false)
        {
            return Err("disk file exceeds the 16 MiB limit".to_string());
        }
        let token = Uuid::new_v4().to_string();
        let stat = stat_path(&normalized)?;
        let capability = Capability {
            path: normalized.clone(),
            can_write,
        };
        let mut state = self.0.lock().map_err(|_| "capability store unavailable")?;
        if can_write && ensure_read_allowed(&normalized).is_ok() {
            let mut entries = state.remembered()?;
            if !entries
                .iter()
                .any(|entry| entry.path == normalized && entry.can_write)
            {
                entries.retain(|entry| entry.path != normalized);
                entries.push(capability.clone());
                state.remember(&entries)?;
            }
        }
        state.grants.insert(token.clone(), capability);
        Ok(DiskGrant {
            token,
            path: display_path(&normalized),
            stat,
        })
    }

    fn resolve(&self, token: &str, write: bool) -> Result<PathBuf, String> {
        let state = self.0.lock().map_err(|_| "capability store unavailable")?;
        Self::resolve_in(&state, token, write)
    }

    fn resolve_in(state: &CapabilityState, token: &str, write: bool) -> Result<PathBuf, String> {
        let capability = state
            .grants
            .get(token)
            .ok_or_else(|| "invalid or expired disk capability".to_string())?;
        if write && !capability.can_write {
            return Err("disk capability is read-only".to_string());
        }
        if path_key(&capability.path)? != capability.path {
            return Err("disk path changed since it was approved".to_string());
        }
        Ok(capability.path.clone())
    }

    fn restore(&self) -> Result<Vec<DiskGrant>, String> {
        let entries = {
            let state = self.0.lock().map_err(|_| "capability store unavailable")?;
            state.remembered()?
        };
        let mut restored = Vec::new();
        for entry in entries {
            if !entry.can_write || ensure_read_allowed(&entry.path).is_err() {
                continue;
            }
            let Ok(lock) = self.path_lock(&entry.path) else {
                continue;
            };
            let _operation = lock.lock()?;
            if path_key(&entry.path).ok().as_ref() != Some(&entry.path) {
                continue;
            }
            let Ok(stat) = stat_path(&entry.path) else {
                continue;
            };
            if stat.as_ref().is_some_and(|stat| stat.size > MAX_FILE_BYTES) {
                continue;
            }
            let mut state = self.0.lock().map_err(|_| "capability store unavailable")?;
            let token = state
                .grants
                .iter()
                .find(|(_, known)| known.path == entry.path && known.can_write)
                .map(|(token, _)| token.clone())
                .unwrap_or_else(|| Uuid::new_v4().to_string());
            restored.push(DiskGrant {
                token: token.clone(),
                path: display_path(&entry.path),
                stat,
            });
            state.grants.insert(token, entry);
        }
        Ok(restored)
    }

    fn forget(&self, token: &str) -> Result<(), String> {
        let path = {
            let state = self.0.lock().map_err(|_| "capability store unavailable")?;
            state
                .grants
                .get(token)
                .ok_or("invalid or expired disk capability")?
                .path
                .clone()
        };
        let path_lock = self.path_lock(&path)?;
        let _operation = path_lock.lock()?;
        let mut state = self.0.lock().map_err(|_| "capability store unavailable")?;
        if state.grants.get(token).map(|entry| entry.path.as_path()) != Some(path.as_path()) {
            return Err("invalid or expired disk capability".to_string());
        }
        let mut entries = state.remembered()?;
        entries.retain(|entry| entry.path != path);
        state.remember(&entries)?;
        state.grants.retain(|_, entry| entry.path != path);
        Ok(())
    }

    fn write(
        &self,
        token: &str,
        contents: &[u8],
        expected: Option<&str>,
        force: bool,
    ) -> Result<DiskStat, String> {
        let path = self.resolve(token, true)?;
        let path_lock = self.path_lock(&path)?;
        let _operation = path_lock.lock()?;
        let path = self.resolve(token, true)?;
        #[cfg(feature = "native-smoke")]
        crate::disk_gate::wait(&path, "before-write")?;
        atomic_write(&path, contents, expected, force)
    }

    fn stat(&self, token: &str) -> Result<Option<DiskStat>, String> {
        let path = self.resolve(token, false)?;
        let path_lock = self.path_lock(&path)?;
        let _operation = path_lock.lock()?;
        let path = self.resolve(token, false)?;
        stat_path(&path)
    }

    fn rename(&self, token: &str, name: &str, expected: Option<&str>) -> Result<DiskGrant, String> {
        if name.is_empty()
            || name.trim() != name
            || name.ends_with('.')
            || name
                .chars()
                .any(|ch| ch.is_control() || "/\\:<>\"|?*".contains(ch))
            || name == "."
            || name == ".."
            || crate::projects::is_windows_reserved_name(name)
        {
            return Err("invalid disk filename".to_string());
        }
        let source = self.resolve(token, true)?;
        ensure_read_allowed(&source)?;
        let target = source
            .parent()
            .ok_or("disk target has no parent")?
            .join(name);
        ensure_read_allowed(&target)?;
        let mut keys = vec![path_key(&source)?, path_key(&target)?];
        keys.sort();
        keys.dedup();
        let mut locks = Vec::with_capacity(keys.len());
        for key in keys {
            locks.push(self.path_lock(&key)?);
        }
        let _guards = locks
            .iter()
            .map(PathLock::lock)
            .collect::<Result<Vec<_>, String>>()?;
        let source = self.resolve(token, true)?;
        #[cfg(feature = "native-smoke")]
        crate::disk_gate::wait(&source, "rename")?;
        if path_key(&source)? != source {
            return Err("disk path changed since it was approved".into());
        }
        reject_symlink(&target)?;
        if !rename_target_matches(&target, &source, target.canonicalize().ok().as_deref()) {
            return Err("disk path changed since it was approved".into());
        }
        ensure_expected_revision(&source, expected, false)?;
        let stat = stat_path(&source)?.ok_or("disk file is missing")?;
        if source != target {
            let original = {
                let state = self.0.lock().map_err(|_| "capability store unavailable")?;
                let original = state.remembered()?;
                let mut updated = original.clone();
                updated.retain(|entry| entry.path != source && entry.path != target);
                updated.push(Capability {
                    path: target.clone(),
                    can_write: true,
                });
                // Prepare durable access before changing the disk entry.
                state.remember(&updated)?;
                original
            };
            if let Err(error) = rename_without_replace(&source, &target) {
                let state = self.0.lock().map_err(|_| "capability store unavailable")?;
                let mut current = state.remembered()?;
                current.retain(|entry| entry.path != source && entry.path != target);
                if let Some(entry) = original.into_iter().find(|entry| entry.path == source) {
                    current.push(entry);
                }
                state.remember(&current)?;
                return Err(error);
            }
            let mut state = self.0.lock().map_err(|_| "capability store unavailable")?;
            for entry in state
                .grants
                .values_mut()
                .filter(|entry| entry.path == source)
            {
                entry.path = target.clone();
            }
        }
        Ok(DiskGrant {
            token: token.to_string(),
            path: display_path(&target),
            stat: Some(stat),
        })
    }
}

fn rename_target_matches(target: &Path, source: &Path, canonical_target: Option<&Path>) -> bool {
    // Accept a target path that does not exist, a target that resolves to
    // itself, or a case-only alias that resolves to the source file. A target
    // that resolves to another existing file returns false. An existing file
    // at the exact target spelling resolves to itself, so this predicate
    // accepts it. rename_without_replace rejects that collision with the
    // no-replace operation.
    canonical_target.is_none_or(|resolved| resolved == target || resolved == source)
}

fn rename_without_replace(source: &Path, target: &Path) -> Result<(), String> {
    rename_without_replace_with(source, target, |source, target| {
        fs::hard_link(source, target)
    })
}

fn rename_without_replace_with(
    source: &Path,
    target: &Path,
    link: impl FnOnce(&Path, &Path) -> std::io::Result<()>,
) -> Result<(), String> {
    reject_symlink(target)?;
    if target.canonicalize().ok().as_deref() == Some(source) {
        return fs::rename(source, target).map_err(|error| error.to_string());
    }
    // A hard link creates the new entry only if the name is free. Both names
    // are in the same directory, so content and permissions stay unchanged.
    match link(source, target) {
        Ok(()) => {
            if let Err(error) = fs::remove_file(source) {
                fs::remove_file(target)
                    .map_err(|cleanup| format!("{error}; rename rollback: {cleanup}"))?;
                return Err(error.to_string());
            }
            Ok(())
        }
        Err(error) if error.kind() != ErrorKind::AlreadyExists => {
            // FAT and exFAT volumes refuse hard links. A no-replace rename is
            // the fallback, and it must still never replace an existing file.
            rename_without_replace_fallback(source, target)
        }
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(target_os = "linux")]
fn rename_without_replace_fallback(source: &Path, target: &Path) -> Result<(), String> {
    use std::ffi::CString;
    use std::os::raw::{c_char, c_int, c_uint};
    use std::os::unix::ffi::OsStrExt;
    const AT_FDCWD: c_int = -100;
    const RENAME_NOREPLACE: c_uint = 1;
    extern "C" {
        fn renameat2(
            olddirfd: c_int,
            oldpath: *const c_char,
            newdirfd: c_int,
            newpath: *const c_char,
            flags: c_uint,
        ) -> c_int;
    }
    let source = CString::new(source.as_os_str().as_bytes())
        .map_err(|_| "disk target filename is invalid".to_string())?;
    let target = CString::new(target.as_os_str().as_bytes())
        .map_err(|_| "disk target filename is invalid".to_string())?;
    let result = unsafe {
        renameat2(
            AT_FDCWD,
            source.as_ptr(),
            AT_FDCWD,
            target.as_ptr(),
            RENAME_NOREPLACE,
        )
    };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error().to_string())
    }
}

#[cfg(target_os = "macos")]
fn rename_without_replace_fallback(source: &Path, target: &Path) -> Result<(), String> {
    use std::ffi::CString;
    use std::os::raw::{c_char, c_int, c_uint};
    use std::os::unix::ffi::OsStrExt;
    const RENAME_EXCL: c_uint = 0x0000_0004;
    extern "C" {
        fn renamex_np(from: *const c_char, to: *const c_char, flags: c_uint) -> c_int;
    }
    let source = CString::new(source.as_os_str().as_bytes())
        .map_err(|_| "disk target filename is invalid".to_string())?;
    let target = CString::new(target.as_os_str().as_bytes())
        .map_err(|_| "disk target filename is invalid".to_string())?;
    let result = unsafe { renamex_np(source.as_ptr(), target.as_ptr(), RENAME_EXCL) };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error().to_string())
    }
}

#[cfg(windows)]
fn rename_without_replace_fallback(source: &Path, target: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::MoveFileExW;
    let source: Vec<u16> = source.as_os_str().encode_wide().chain(Some(0)).collect();
    let target: Vec<u16> = target.as_os_str().encode_wide().chain(Some(0)).collect();
    // A zero flags value refuses to replace an existing target file.
    let result = unsafe { MoveFileExW(source.as_ptr(), target.as_ptr(), 0) };
    if result == 0 {
        Err(std::io::Error::last_os_error().to_string())
    } else {
        Ok(())
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
fn rename_without_replace_fallback(_source: &Path, _target: &Path) -> Result<(), String> {
    Err("rename without replace is unavailable".to_string())
}

pub(crate) fn display_path(path: &Path) -> String {
    strip_windows_verbatim_prefix(&path.to_string_lossy())
}

/// Windows canonical paths carry the verbatim `\\?\` prefix. The webview
/// shows a path that the user can recognize and pass back to native dialogs.
fn strip_windows_verbatim_prefix(text: &str) -> String {
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = text.strip_prefix(r"\\?\") {
        rest.to_owned()
    } else {
        text.to_owned()
    }
}

fn path_key(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() {
        return Err("path must be absolute".to_string());
    }
    if path
        .components()
        .any(|component| matches!(component, Component::ParentDir))
    {
        return Err("path must not contain '..'".to_string());
    }
    reject_symlink(path)?;
    if let Ok(canonical) = path.canonicalize() {
        return Ok(canonical);
    }
    let parent = path
        .parent()
        .ok_or_else(|| "path has no parent".to_string())?
        .canonicalize()
        .map_err(|error| error.to_string())?;
    let name = path
        .file_name()
        .ok_or_else(|| "path has no filename".to_string())?;
    Ok(parent.join(name))
}

fn extension_of(path: &Path) -> Result<String, String> {
    if !path.is_absolute() {
        return Err("path must be absolute".to_string());
    }
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase())
        .ok_or_else(|| "file has no extension".to_string())
}

fn ensure_read_allowed(path: &Path) -> Result<(), String> {
    let extension = extension_of(path)?;
    if ALLOWED_READ_EXTS.contains(&extension.as_str()) {
        Ok(())
    } else {
        Err(format!("extension not allowed: .{extension}"))
    }
}

fn ensure_write_allowed(path: &Path) -> Result<(), String> {
    let extension = extension_of(path)?;
    if ALLOWED_READ_EXTS.contains(&extension.as_str())
        || ALLOWED_WRITE_EXTRA_EXTS.contains(&extension.as_str())
    {
        Ok(())
    } else {
        Err(format!("extension not allowed: .{extension}"))
    }
}

fn reject_symlink(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() => {
            Err("symbolic-link targets are not accepted".to_string())
        }
        Ok(_) => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

fn revision_for(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|error| error.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer).map_err(|error| error.to_string())?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(format_revision(&hasher.finalize()))
}

fn revision_for_bytes(contents: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(contents);
    format_revision(&hasher.finalize())
}

fn format_revision(digest: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut revision = String::with_capacity(7 + digest.len() * 2);
    revision.push_str("sha256:");
    for byte in digest {
        revision.push(char::from(HEX[usize::from(byte >> 4)]));
        revision.push(char::from(HEX[usize::from(byte & 0x0f)]));
    }
    revision
}

fn disk_stat_from_metadata(metadata: &fs::Metadata, revision: String) -> Result<DiskStat, String> {
    if !metadata.is_file() {
        return Err("disk target is not a regular file".to_string());
    }
    let mtime_ms = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs_f64() * 1000.0)
        .unwrap_or(0.0);
    Ok(DiskStat {
        mtime_ms,
        size: metadata.len(),
        revision,
    })
}

fn stat_path(path: &Path) -> Result<Option<DiskStat>, String> {
    reject_symlink(path)?;
    let metadata = match fs::metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    if !metadata.is_file() {
        return Err("disk target is not a regular file".to_string());
    }
    Ok(Some(disk_stat_from_metadata(
        &metadata,
        revision_for(path)?,
    )?))
}

fn ensure_expected_revision(
    path: &Path,
    expected_revision: Option<&str>,
    force: bool,
) -> Result<(), String> {
    if force {
        return Ok(());
    }
    let current = stat_path(path)?.map(|stat| stat.revision);
    match (expected_revision, current.as_deref()) {
        (Some(expected), Some(actual)) if expected == actual => Ok(()),
        (None, None) => Ok(()),
        _ => Err("disk conflict: target changed since it was opened".to_string()),
    }
}

fn temporary_path(path: &Path) -> Result<PathBuf, String> {
    let parent = path
        .parent()
        .ok_or_else(|| "disk target has no parent".to_string())?;
    let filename = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| "disk target filename is invalid".to_string())?;
    Ok(parent.join(format!(".{filename}.{}.tmp", Uuid::new_v4())))
}

#[cfg(unix)]
fn replace_file(temp: &Path, target: &Path) -> Result<(), String> {
    fs::rename(temp, target).map_err(|error| error.to_string())?;
    if let Some(parent) = target.parent() {
        File::open(parent)
            .and_then(|directory| directory.sync_all())
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg(windows)]
fn replace_file(temp: &Path, target: &Path) -> Result<(), String> {
    if !target.exists() {
        return fs::rename(temp, target).map_err(|error| error.to_string());
    }
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::ReplaceFileW;
    let target_wide: Vec<u16> = target.as_os_str().encode_wide().chain(Some(0)).collect();
    let temp_wide: Vec<u16> = temp.as_os_str().encode_wide().chain(Some(0)).collect();
    let result = unsafe {
        ReplaceFileW(
            target_wide.as_ptr(),
            temp_wide.as_ptr(),
            std::ptr::null(),
            0,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    if result == 0 {
        Err(std::io::Error::last_os_error().to_string())
    } else {
        Ok(())
    }
}

fn atomic_write(
    path: &Path,
    contents: &[u8],
    expected_revision: Option<&str>,
    force: bool,
) -> Result<DiskStat, String> {
    ensure_write_allowed(path)?;
    reject_symlink(path)?;
    let approved = path_key(path)?;
    let temp = temporary_path(path)?;
    let result = (|| {
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temp).map_err(|error| error.to_string())?;
        if let Ok(metadata) = fs::metadata(path) {
            fs::set_permissions(&temp, metadata.permissions())
                .map_err(|error| error.to_string())?;
        }
        file.write_all(contents)
            .map_err(|error| error.to_string())?;
        file.sync_all().map_err(|error| error.to_string())?;
        let metadata = file.metadata().map_err(|error| error.to_string())?;
        // Windows requires the replacement file to be closed.
        drop(file);
        // Check the revision immediately before replacement.
        #[cfg(feature = "native-smoke")]
        crate::disk_gate::wait(path, "staged")?;
        // A forced overwrite bypasses revision checks, not path approval.
        if path_key(path)? != approved {
            return Err("disk path changed since it was approved".into());
        }
        ensure_expected_revision(path, expected_revision, force)?;
        replace_file(&temp, path)?;
        disk_stat_from_metadata(&metadata, revision_for_bytes(contents))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

fn read_capability(
    capabilities: &CapabilityStore,
    token: &str,
) -> Result<(PathBuf, DiskRead), String> {
    let path = capabilities.resolve(token, false)?;
    let path_lock = capabilities.path_lock(&path)?;
    let _operation = path_lock.lock()?;
    let path = capabilities.resolve(token, false)?;
    ensure_read_allowed(&path)?;
    let file = File::open(&path).map_err(|error| error.to_string())?;
    let metadata = file.metadata().map_err(|error| error.to_string())?;
    if !metadata.is_file() {
        return Err("disk target is not a regular file".to_string());
    }
    if metadata.len() > MAX_FILE_BYTES {
        return Err("disk file exceeds the 16 MiB limit".to_string());
    }
    let mut contents = Vec::with_capacity(metadata.len().try_into().unwrap_or(0));
    file.take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut contents)
        .map_err(|error| error.to_string())?;
    if contents.len() as u64 > MAX_FILE_BYTES {
        return Err("disk file exceeds the 16 MiB limit".to_string());
    }
    let size = contents.len() as u64;
    let revision = revision_for_bytes(&contents);
    let content = String::from_utf8(contents).map_err(|_| "disk file is not UTF-8".to_string())?;
    if content
        .chars()
        .any(|character| (character as u32) < 32 && !matches!(character, '\t' | '\n' | '\r'))
    {
        return Err("disk file contains binary control characters".to_string());
    }
    let mut stat = disk_stat_from_metadata(&metadata, revision)?;
    stat.size = size;
    Ok((path, DiskRead { content, stat }))
}

fn normalize_save_extension(mut path: PathBuf, suggested_name: &str, export: bool) -> PathBuf {
    if extension_of(&path)
        .and_then(|_| ensure_write_allowed(&path))
        .is_ok()
    {
        return path;
    }
    let fallback = if export {
        Path::new(suggested_name)
            .extension()
            .and_then(|extension| extension.to_str())
            .filter(|extension| {
                ALLOWED_READ_EXTS.contains(&extension.to_ascii_lowercase().as_str())
                    || ALLOWED_WRITE_EXTRA_EXTS.contains(&extension.to_ascii_lowercase().as_str())
            })
            .unwrap_or("md")
            .to_string()
    } else {
        "md".to_string()
    };
    path.set_extension(fallback);
    path
}

fn grant_save_selection(
    capabilities: &CapabilityStore,
    selected: Option<PathBuf>,
    suggested_name: &str,
    export: bool,
) -> Result<Option<DiskGrant>, String> {
    let Some(path) = selected else {
        return Ok(None);
    };
    let path = normalize_save_extension(path, suggested_name, export);
    capabilities.grant_native_path(&path, true).map(Some)
}

fn collect_directory_paths(root: &Path) -> Result<Vec<PathBuf>, String> {
    let root = root.canonicalize().map_err(|error| error.to_string())?;
    if !root.is_dir() {
        return Err("selected path is not a directory".to_string());
    }
    let mut files = Vec::new();
    let mut total_bytes = 0_u64;
    let mut pending = vec![(root, 0_usize)];
    while let Some((directory, depth)) = pending.pop() {
        for entry in fs::read_dir(&directory).map_err(|error| error.to_string())? {
            let entry = entry.map_err(|error| error.to_string())?;
            let path = entry.path();
            let metadata = fs::symlink_metadata(&path).map_err(|error| error.to_string())?;
            if metadata.file_type().is_symlink() {
                continue;
            }
            if metadata.is_dir() {
                if depth >= MAX_DIRECTORY_DEPTH {
                    return Err(format!(
                        "directory exceeds the depth limit of {MAX_DIRECTORY_DEPTH}"
                    ));
                }
                pending.push((path, depth + 1));
                continue;
            }
            if !metadata.is_file() || ensure_read_allowed(&path).is_err() {
                continue;
            }
            if files.len() >= MAX_DIRECTORY_FILES {
                return Err(format!(
                    "directory contains more than {MAX_DIRECTORY_FILES} supported files"
                ));
            }
            if metadata.len() > MAX_FILE_BYTES {
                return Err("directory contains a file larger than 16 MiB".to_string());
            }
            total_bytes = total_bytes
                .checked_add(metadata.len())
                .ok_or_else(|| "directory size overflow".to_string())?;
            if total_bytes > MAX_DIRECTORY_BYTES {
                return Err("directory exceeds the 64 MiB import limit".to_string());
            }
            files.push(path);
        }
    }
    files.sort();
    Ok(files)
}

fn validate_import_paths(paths: &[PathBuf]) -> Result<(), String> {
    if paths.len() > MAX_DIRECTORY_FILES {
        return Err("selection exceeds the 300 file limit".to_string());
    }
    let mut total = 0_u64;
    for path in paths {
        ensure_read_allowed(path)?;
        reject_symlink(path)?;
        let metadata = fs::metadata(path).map_err(|error| error.to_string())?;
        if !metadata.is_file() || metadata.len() > MAX_FILE_BYTES {
            return Err(
                "selection contains an invalid file or a file larger than 16 MiB".to_string(),
            );
        }
        total = total
            .checked_add(metadata.len())
            .ok_or("selection size overflow")?;
        if total > MAX_DIRECTORY_BYTES {
            return Err("selection exceeds the 64 MiB import limit".to_string());
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn disk_open_dialog(
    app: tauri::AppHandle,
    capabilities: tauri::State<'_, CapabilityStore>,
    multiple: bool,
) -> Result<Vec<DiskGrant>, NativeError> {
    let store = capabilities.handle();
    tauri::async_runtime::spawn_blocking(move || {
        let builder = app
            .dialog()
            .file()
            .add_filter("Markdown and text", ALLOWED_READ_EXTS);
        let selected = if multiple {
            builder.blocking_pick_files().unwrap_or_default()
        } else {
            builder.blocking_pick_file().into_iter().collect()
        };
        let paths = selected
            .into_iter()
            .map(|file_path| file_path.into_path().map_err(|error| error.to_string()))
            .collect::<Result<Vec<_>, _>>()?;
        validate_import_paths(&paths)?;
        paths
            .iter()
            .map(|path| store.grant_native_path(path, true))
            .collect::<Result<Vec<_>, _>>()
    })
    .await
    .map_err(|error| NativeError::task_failed(error.to_string()))?
    .map_err(NativeError::from)
}

#[tauri::command]
pub async fn disk_save_dialog(
    app: tauri::AppHandle,
    capabilities: tauri::State<'_, CapabilityStore>,
    suggested_name: String,
    export: bool,
) -> Result<Option<DiskGrant>, NativeError> {
    let extensions: &[&str] = if export {
        &["md", "markdown", "mdx", "txt", "html", "htm", "zip", "json"]
    } else {
        ALLOWED_READ_EXTS
    };
    let extensions = extensions.to_vec();
    let store = capabilities.handle();
    tauri::async_runtime::spawn_blocking(move || {
        let selected = app
            .dialog()
            .file()
            .add_filter("Supported files", &extensions)
            .set_file_name(&suggested_name)
            .blocking_save_file();
        let selected = selected
            .map(|file_path| file_path.into_path().map_err(|error| error.to_string()))
            .transpose()?;
        grant_save_selection(&store, selected, &suggested_name, export)
    })
    .await
    .map_err(|error| NativeError::task_failed(error.to_string()))?
    .map_err(NativeError::from)
}

#[tauri::command]
pub async fn disk_open_directory(
    app: tauri::AppHandle,
    capabilities: tauri::State<'_, CapabilityStore>,
) -> Result<Vec<DiskGrant>, NativeError> {
    let store = capabilities.handle();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(selected) = app.dialog().file().blocking_pick_folder() else {
            return Ok(Vec::new());
        };
        let root = selected.into_path().map_err(|error| error.to_string())?;
        collect_directory_paths(&root)?
            .into_iter()
            .map(|path| store.grant_native_path(&path, true))
            .collect()
    })
    .await
    .map_err(|error| NativeError::task_failed(error.to_string()))?
    .map_err(NativeError::from)
}

#[tauri::command]
pub async fn disk_read(
    capabilities: tauri::State<'_, CapabilityStore>,
    token: String,
) -> Result<DiskRead, NativeError> {
    let store = capabilities.handle();
    tauri::async_runtime::spawn_blocking(move || {
        read_capability(&store, &token).map(|(_, result)| result)
    })
    .await
    .map_err(|error| NativeError::task_failed(error.to_string()))?
    .map_err(NativeError::from)
}

#[tauri::command]
pub async fn disk_write(
    capabilities: tauri::State<'_, CapabilityStore>,
    token: String,
    content: String,
    expected_revision: Option<String>,
    force: bool,
) -> Result<DiskStat, NativeError> {
    let store = capabilities.handle();
    tauri::async_runtime::spawn_blocking(move || {
        store.write(
            &token,
            content.as_bytes(),
            expected_revision.as_deref(),
            force,
        )
    })
    .await
    .map_err(|error| NativeError::task_failed(error.to_string()))?
    .map_err(NativeError::from)
}

#[tauri::command]
pub async fn disk_write_bytes(
    capabilities: tauri::State<'_, CapabilityStore>,
    token: String,
    contents: Vec<u8>,
    expected_revision: Option<String>,
    force: bool,
) -> Result<DiskStat, NativeError> {
    let store = capabilities.handle();
    tauri::async_runtime::spawn_blocking(move || {
        store.write(&token, &contents, expected_revision.as_deref(), force)
    })
    .await
    .map_err(|error| NativeError::task_failed(error.to_string()))?
    .map_err(NativeError::from)
}

#[tauri::command]
pub async fn disk_restore_grants(
    capabilities: tauri::State<'_, CapabilityStore>,
) -> Result<Vec<DiskGrant>, NativeError> {
    let store = capabilities.handle();
    tauri::async_runtime::spawn_blocking(move || store.restore())
        .await
        .map_err(|error| NativeError::task_failed(error.to_string()))?
        .map_err(NativeError::from)
}

#[tauri::command]
pub async fn disk_forget_grant(
    capabilities: tauri::State<'_, CapabilityStore>,
    token: String,
) -> Result<(), NativeError> {
    let store = capabilities.handle();
    tauri::async_runtime::spawn_blocking(move || store.forget(&token))
        .await
        .map_err(|error| NativeError::task_failed(error.to_string()))?
        .map_err(NativeError::from)
}

#[tauri::command]
pub async fn disk_rename(
    capabilities: tauri::State<'_, CapabilityStore>,
    token: String,
    name: String,
    expected_revision: Option<String>,
) -> Result<DiskGrant, NativeError> {
    let store = capabilities.handle();
    tauri::async_runtime::spawn_blocking(move || {
        store.rename(&token, &name, expected_revision.as_deref())
    })
    .await
    .map_err(|error| NativeError::task_failed(error.to_string()))?
    .map_err(NativeError::from)
}

#[tauri::command]
pub async fn disk_stat(
    capabilities: tauri::State<'_, CapabilityStore>,
    token: String,
) -> Result<Option<DiskStat>, NativeError> {
    let store = capabilities.handle();
    tauri::async_runtime::spawn_blocking(move || store.stat(&token))
        .await
        .map_err(|error| NativeError::task_failed(error.to_string()))?
        .map_err(NativeError::from)
}

#[tauri::command]
pub async fn take_pending_open_paths(
    pending: tauri::State<'_, PendingOpenPaths>,
    capabilities: tauri::State<'_, CapabilityStore>,
    exclude_paths: Option<Vec<String>>,
) -> Result<PendingOpenDelivery, NativeError> {
    let store = capabilities.handle();
    let pending = pending.handle();
    tauri::async_runtime::spawn_blocking(move || -> Result<PendingOpenDelivery, String> {
        Ok(pending_delivery(
            &pending,
            &store,
            MAX_DIRECTORY_FILES,
            MAX_DIRECTORY_BYTES,
            &exclude_paths.unwrap_or_default(),
        ))
    })
    .await
    .map_err(|error| NativeError::task_failed(error.to_string()))?
    .map_err(NativeError::from)
}

fn pending_delivery(
    pending: &PendingOpenPaths,
    capabilities: &CapabilityStore,
    max_files: usize,
    max_bytes: u64,
    exclude_paths: &[String],
) -> PendingOpenDelivery {
    let excluded: HashSet<&str> = exclude_paths.iter().map(String::as_str).collect();
    let paths: Vec<String> = pending
        .snapshot()
        .into_iter()
        .filter(|path| !excluded.contains(path.as_str()))
        .collect();
    let mut delivery = PendingOpenDelivery {
        grants: Vec::new(),
        rejected: Vec::new(),
        remaining: paths.len(),
    };
    let mut total_bytes = 0;
    // Keep each item in the queue until the frontend explicitly acknowledges it.
    // An error for one path does not block other paths in the batch.
    for source in paths.into_iter().take(max_files) {
        let path = Path::new(&source);
        let validated = validate_import_paths(&[path.to_path_buf()])
            .and_then(|()| fs::metadata(path).map_err(|error| error.to_string()));
        let result = match validated {
            Ok(metadata) => {
                if metadata.len() > max_bytes.saturating_sub(total_bytes) {
                    continue;
                }
                capabilities.grant_native_path(path, true)
            }
            Err(error) => Err(error),
        };
        match result {
            Ok(grant) => {
                let Some(stat) = &grant.stat else {
                    delivery.rejected.push(RejectedOpenPath {
                        path: source,
                        reason: "disk target disappeared before delivery".to_string(),
                    });
                    delivery.remaining -= 1;
                    continue;
                };
                // The file can grow between validation and capability creation.
                if stat.size > max_bytes.saturating_sub(total_bytes) {
                    continue;
                }
                total_bytes += stat.size;
                delivery.grants.push(PendingOpenGrant {
                    grant,
                    queued_path: source,
                });
            }
            Err(reason) => delivery.rejected.push(RejectedOpenPath {
                path: source,
                reason,
            }),
        }
        delivery.remaining -= 1;
    }
    delivery
}

#[tauri::command]
pub async fn ack_pending_open_paths(
    pending: tauri::State<'_, PendingOpenPaths>,
    capabilities: tauri::State<'_, CapabilityStore>,
    processed: Option<Vec<ProcessedOpenPath>>,
    rejected_paths: Option<Vec<String>>,
) -> Result<(), NativeError> {
    let store = capabilities.handle();
    let pending = pending.handle();
    tauri::async_runtime::spawn_blocking(move || {
        acknowledge_delivery(
            &pending,
            &store,
            &processed.unwrap_or_default(),
            &rejected_paths.unwrap_or_default(),
        )
    })
    .await
    .map_err(|error| NativeError::task_failed(error.to_string()))?
    .map_err(NativeError::from)
}

fn acknowledge_delivery(
    pending: &PendingOpenPaths,
    capabilities: &CapabilityStore,
    processed: &[ProcessedOpenPath],
    rejected_paths: &[String],
) -> Result<(), String> {
    let snapshot = pending.snapshot();
    let mut paths = processed
        .iter()
        .map(|entry| {
            if !snapshot.contains(&entry.queued_path) {
                return Err("processed path is not pending".to_string());
            }
            let granted = capabilities.resolve(&entry.token, false)?;
            let queued = path_key(Path::new(&entry.queued_path))?;
            if queued != granted {
                return Err("processed path does not match its capability".to_string());
            }
            Ok(entry.queued_path.clone())
        })
        .collect::<Result<Vec<_>, _>>()?;
    for path in rejected_paths {
        if !snapshot.contains(path) {
            return Err("rejected path is not pending".to_string());
        }
        paths.push(path.clone());
    }
    pending.acknowledge(&paths);
    Ok(())
}

fn collect_os_explicit_paths(
    arguments: impl IntoIterator<Item = std::ffi::OsString>,
) -> Vec<String> {
    arguments
        .into_iter()
        .filter(|argument| argument.to_str().is_none_or(|text| !text.starts_with('-')))
        .filter_map(|argument| {
            let path = PathBuf::from(argument);
            ensure_read_allowed(&path).ok()?;
            let canonical = path.canonicalize().ok()?;
            // The IPC boundary carries UTF-8 strings. A path that cannot be
            // represented there is skipped instead of lossily renamed.
            canonical.to_str().map(strip_windows_verbatim_prefix)
        })
        .collect()
}

pub fn collect_argv_paths() -> Vec<String> {
    collect_paths_from_os_args(
        std::env::args_os().skip(1),
        std::env::current_dir().ok().as_deref(),
    )
}

pub fn collect_paths_from_directory(
    arguments: impl IntoIterator<Item = String>,
    directory: Option<&Path>,
) -> Vec<String> {
    collect_paths_from_os_args(arguments.into_iter().map(Into::into), directory)
}

fn collect_paths_from_os_args(
    arguments: impl IntoIterator<Item = std::ffi::OsString>,
    directory: Option<&Path>,
) -> Vec<String> {
    collect_os_explicit_paths(arguments.into_iter().map(|argument| {
        let path = PathBuf::from(&argument);
        if path.is_absolute() {
            return argument;
        }
        directory
            .map(|base| base.join(path).into_os_string())
            .unwrap_or(argument)
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_path(extension: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "mdsh-disk-{}-{}.{extension}",
            std::process::id(),
            Uuid::new_v4()
        ))
    }

    #[test]
    fn path_locks_serialize_same_path_only_and_release_entries() {
        use std::sync::mpsc;
        use std::time::Duration;

        let first = temp_path("md");
        let second = temp_path("md");
        fs::write(&first, "first").unwrap();
        fs::write(&second, "second").unwrap();
        let store = CapabilityStore::default();

        let held = store.path_lock(&first).unwrap();
        let first_guard = held.lock().unwrap();

        let (other_tx, other_rx) = mpsc::channel();
        let other_store = store.clone();
        let other_path = second.clone();
        let other = std::thread::spawn(move || {
            let lock = other_store.path_lock(&other_path).unwrap();
            let _guard = lock.lock().unwrap();
            fs::write(&other_path, "updated").unwrap();
            other_tx.send(()).unwrap();
        });
        other_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("a different path must not wait for the held path lock");
        other.join().unwrap();

        let (same_tx, same_rx) = mpsc::channel();
        let same_store = store.clone();
        let same_path = first.clone();
        let same = std::thread::spawn(move || {
            let lock = same_store.path_lock(&same_path).unwrap();
            let _guard = lock.lock().unwrap();
            same_tx.send(()).unwrap();
        });
        assert!(same_rx.recv_timeout(Duration::from_millis(150)).is_err());
        drop(first_guard);
        drop(held);
        same_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("the same path must wait for the held path lock");
        same.join().unwrap();
        assert!(store.1.lock().unwrap().is_empty());
        fs::remove_file(first).unwrap();
        fs::remove_file(second).unwrap();
    }

    #[test]
    fn approved_paths_survive_restart_with_new_tokens_and_can_be_forgotten() {
        let path = temp_path("md");
        let registry = temp_path("json");
        fs::write(&path, "before").unwrap();
        let first = CapabilityStore::default();
        first.set_registry(registry.clone()).unwrap();
        let original = first.grant_native_path(&path, true).unwrap();
        let second = CapabilityStore::default();
        second.set_registry(registry.clone()).unwrap();
        assert!(second.resolve(&original.token, true).is_err());
        let restored = second.restore().unwrap();
        assert_eq!(restored.len(), 1);
        assert_ne!(restored[0].token, original.token);
        assert_eq!(restored[0].path, original.path);
        assert_eq!(second.restore().unwrap()[0].token, restored[0].token);
        second
            .write(
                &restored[0].token,
                b"after",
                original.stat.as_ref().map(|stat| stat.revision.as_str()),
                false,
            )
            .unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "after");
        second.forget(&restored[0].token).unwrap();
        assert!(second.resolve(&restored[0].token, true).is_err());
        assert!(second.restore().unwrap().is_empty());
        for file in [path, registry] {
            fs::remove_file(file).unwrap();
        }
    }

    #[test]
    fn restore_does_not_grant_export_targets_or_read_only_files() {
        let registry = temp_path("json");
        let markdown = temp_path("md");
        let export = temp_path("html");
        fs::write(&markdown, "read only").unwrap();
        let store = CapabilityStore::default();
        store.set_registry(registry.clone()).unwrap();
        store.grant_native_path(&markdown, false).unwrap();
        store.grant_native_path(&export, true).unwrap();
        assert!(store.restore().unwrap().is_empty());
        assert!(!registry.exists());
        fs::remove_file(markdown).unwrap();
    }

    #[test]
    fn registry_failure_does_not_issue_a_grant_or_change_the_file() {
        let registry = temp_path("json");
        let path = temp_path("md");
        fs::write(&registry, "not json").unwrap();
        fs::write(&path, "original").unwrap();
        let store = CapabilityStore::default();
        store.set_registry(registry.clone()).unwrap();
        assert!(store.restore().is_err());
        assert!(store.grant_native_path(&path, true).is_err());
        assert!(store.0.lock().unwrap().grants.is_empty());
        assert_eq!(fs::read_to_string(&path).unwrap(), "original");
        for file in [path, registry] {
            fs::remove_file(file).unwrap();
        }
    }

    #[test]
    fn rename_preserves_content_permissions_capabilities_and_restart_access() {
        let source = temp_path("md");
        let target = temp_path("md");
        let registry = temp_path("json");
        fs::write(&source, "original").unwrap();
        let permissions = fs::metadata(&source).unwrap().permissions();
        let store = CapabilityStore::default();
        store.set_registry(registry.clone()).unwrap();
        let grant = store.grant_native_path(&source, true).unwrap();
        let second_token = store.grant_native_path(&source, true).unwrap().token;
        let renamed = store
            .rename(
                &grant.token,
                target.file_name().unwrap().to_str().unwrap(),
                Some(&grant.stat.unwrap().revision),
            )
            .unwrap();
        assert!(!source.exists());
        assert_eq!(fs::read_to_string(&target).unwrap(), "original");
        assert_eq!(fs::metadata(&target).unwrap().permissions(), permissions);
        assert_eq!(
            store.resolve(&second_token, true).unwrap(),
            target.canonicalize().unwrap()
        );
        store
            .write(
                &renamed.token,
                b"saved",
                renamed.stat.as_ref().map(|stat| stat.revision.as_str()),
                false,
            )
            .unwrap();
        let restarted = CapabilityStore::default();
        restarted.set_registry(registry.clone()).unwrap();
        let restored = restarted.restore().unwrap();
        assert_eq!(restored.len(), 1);
        assert_eq!(restored[0].path, renamed.path);
        assert_eq!(
            read_capability(&restarted, &restored[0].token)
                .unwrap()
                .1
                .content,
            "saved"
        );
        for file in [target, registry] {
            fs::remove_file(file).unwrap();
        }
    }

    #[test]
    fn rename_rejects_collisions_changes_invalid_names_and_read_only_grants() {
        let source = temp_path("md");
        let target = temp_path("md");
        let registry = temp_path("json");
        fs::write(&source, "original").unwrap();
        fs::write(&target, "keep target").unwrap();
        let store = CapabilityStore::default();
        store.set_registry(registry.clone()).unwrap();
        let grant = store.grant_native_path(&source, true).unwrap();
        let revision = grant.stat.unwrap().revision;
        let name = target.file_name().unwrap().to_str().unwrap();
        assert!(store.rename(&grant.token, name, Some(&revision)).is_err());
        for invalid in [
            "../escape.md",
            "/escape.md",
            "a\\b.md",
            "file.html",
            "note.md:stream",
            "\0.md",
            "",
            "..",
            " note.md",
            "note.md ",
            "note.md.",
            "CON.md",
            "con",
            "PRN.txt",
            "AUX.md",
            "NUL.md",
            "COM1.md",
            "LPT9.txt",
        ] {
            assert!(
                store
                    .rename(&grant.token, invalid, Some(&revision))
                    .is_err(),
                "{invalid:?}"
            );
        }
        assert_eq!(store.restore().unwrap()[0].path, grant.path);
        assert_eq!(fs::read_to_string(&source).unwrap(), "original");
        assert_eq!(fs::read_to_string(&target).unwrap(), "keep target");
        let read_only = store.grant_native_path(&source, false).unwrap();
        assert!(store
            .rename(&read_only.token, "changed.md", Some(&revision))
            .is_err());
        fs::write(&source, "external").unwrap();
        assert!(store
            .rename(&grant.token, "changed.md", Some(&revision))
            .err()
            .unwrap()
            .contains("disk conflict"));
        assert_eq!(fs::read_to_string(&source).unwrap(), "external");
        for file in [source, target, registry] {
            fs::remove_file(file).unwrap();
        }
    }

    #[cfg(unix)]
    #[test]
    fn restored_access_rejects_symlink_substitution() {
        let source = temp_path("md");
        let target = temp_path("md");
        let registry = temp_path("json");
        fs::write(&source, "selected").unwrap();
        fs::write(&target, "unselected").unwrap();
        let store = CapabilityStore::default();
        store.set_registry(registry.clone()).unwrap();
        store.grant_native_path(&source, true).unwrap();
        fs::remove_file(&source).unwrap();
        std::os::unix::fs::symlink(&target, &source).unwrap();
        assert!(store.restore().unwrap().is_empty());
        for file in [source, target, registry] {
            fs::remove_file(file).unwrap();
        }
    }

    #[test]
    fn sha256_revisions_keep_the_persisted_format_for_known_vectors() {
        let path = temp_path("md");
        for (contents, expected) in [
            (
                Vec::new(),
                "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            ),
            (
                b"abc".to_vec(),
                "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            ),
            (
                vec![b'a'; 1_000_000],
                "sha256:cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0",
            ),
        ] {
            assert_eq!(revision_for_bytes(&contents), expected);
            fs::write(&path, &contents).unwrap();
            assert_eq!(revision_for(&path).unwrap(), expected);
            assert!(ensure_expected_revision(&path, Some(expected), false).is_ok());
        }
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn rejects_relative_traversal_and_unsupported_extensions() {
        assert!(ensure_read_allowed(Path::new("note.md")).is_err());
        assert!(ensure_read_allowed(&temp_path("pdf")).is_err());
        let raw = format!("{}/a/../evil.md", std::env::temp_dir().to_string_lossy());
        assert!(path_key(Path::new(&raw)).is_err());
        assert!(ensure_write_allowed(&temp_path("zip")).is_ok());
    }

    #[test]
    fn display_path_strips_windows_verbatim_prefixes() {
        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\C:\notes\a.md"),
            r"C:\notes\a.md"
        );
        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\UNC\server\share\a.md"),
            r"\\server\share\a.md"
        );
        assert_eq!(strip_windows_verbatim_prefix("/tmp/a.md"), "/tmp/a.md");
    }

    #[test]
    fn opaque_tokens_are_session_scoped_and_unforgeable() {
        let path = temp_path("md");
        fs::write(&path, "one").expect("fixture write");
        let first_session = CapabilityStore::default();
        let grant = first_session
            .grant_native_path(&path, true)
            .expect("native grant");
        assert_eq!(
            read_capability(&first_session, &grant.token)
                .unwrap()
                .1
                .content,
            "one"
        );
        assert!(first_session.resolve("forged-token", false).is_err());
        assert!(CapabilityStore::default()
            .resolve(&grant.token, false)
            .is_err());
        fs::remove_file(path).expect("fixture cleanup");
    }

    #[test]
    fn read_only_grant_reads_but_cannot_write() {
        let path = temp_path("md");
        fs::write(&path, "readable").expect("fixture write");
        let store = CapabilityStore::default();
        let grant = store
            .grant_native_path(&path, false)
            .expect("read-only native grant");
        assert_eq!(
            read_capability(&store, &grant.token).unwrap().1.content,
            "readable"
        );
        assert!(store.resolve(&grant.token, true).is_err());
        fs::remove_file(path).expect("fixture cleanup");
    }

    #[test]
    fn atomic_write_detects_same_size_content_changes() {
        let path = temp_path("md");
        fs::write(&path, "one").expect("fixture write");
        let expected = stat_path(&path).unwrap().unwrap().revision;
        let permissions = fs::metadata(&path).unwrap().permissions();
        fs::write(&path, "two").expect("external write with same size");
        assert!(atomic_write(&path, b"new", Some(&expected), false).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "two");
        assert_eq!(fs::metadata(&path).unwrap().permissions(), permissions);
        fs::remove_file(path).expect("fixture cleanup");
    }

    #[test]
    fn atomic_write_replaces_after_revision_check_and_preserves_permissions() {
        let path = temp_path("md");
        fs::write(&path, "before").expect("fixture write");
        let before = stat_path(&path).unwrap().unwrap();
        let permissions = fs::metadata(&path).unwrap().permissions();
        let after = atomic_write(&path, b"after", Some(&before.revision), false).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "after");
        assert_eq!(after.size, 5);
        assert_eq!(fs::metadata(&path).unwrap().permissions(), permissions);
        fs::remove_file(path).expect("fixture cleanup");
    }

    #[test]
    fn failed_atomic_write_leaves_original_and_no_temp_file() {
        let path = temp_path("md");
        fs::write(&path, "original").expect("fixture write");
        let parent = path.parent().unwrap();
        let filename = path.file_name().unwrap().to_string_lossy();
        assert!(atomic_write(&path, b"replacement", Some("sha256:wrong"), false).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "original");
        let prefix = format!(".{filename}.");
        assert!(!fs::read_dir(parent)
            .unwrap()
            .filter_map(Result::ok)
            .any(|entry| entry.file_name().to_string_lossy().starts_with(&prefix)));
        fs::remove_file(path).expect("fixture cleanup");
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_substitution_after_grant() {
        use std::os::unix::fs::symlink;
        let selected = temp_path("md");
        let target = temp_path("md");
        fs::write(&selected, "selected").unwrap();
        fs::write(&target, "target").unwrap();
        let store = CapabilityStore::default();
        let grant = store.grant_native_path(&selected, true).unwrap();
        fs::remove_file(&selected).unwrap();
        symlink(&target, &selected).unwrap();
        assert!(store.resolve(&grant.token, false).is_err());
        assert!(CapabilityStore::default()
            .grant_native_path(&selected, true)
            .is_err());
        assert_eq!(fs::read_to_string(&target).unwrap(), "target");
        fs::remove_file(selected).unwrap();
        fs::remove_file(target).unwrap();
    }

    #[test]
    fn pending_paths_are_deduplicated_and_drained() {
        let pending = PendingOpenPaths::default();
        pending.push_many(["/tmp/a.md".to_string(), "/tmp/a.md".to_string()]);
        assert_eq!(pending.snapshot(), vec!["/tmp/a.md"]);
        assert_eq!(pending.snapshot(), vec!["/tmp/a.md"]);
        pending.push_many(["/tmp/b.md".to_string()]);
        pending.acknowledge(&["/tmp/a.md".to_string()]);
        assert_eq!(pending.snapshot(), vec!["/tmp/b.md"]);
    }

    #[test]
    fn pending_delivery_is_bounded_and_does_not_remove_entries() {
        let first = temp_path("md");
        let second = temp_path("md");
        let third = temp_path("md");
        fs::write(&first, "123").unwrap();
        fs::write(&second, "456").unwrap();
        fs::write(&third, "789").unwrap();
        let paths = [&first, &second, &third].map(|path| path.to_string_lossy().into_owned());
        let pending = PendingOpenPaths::default();
        pending.push_many(paths.clone());
        let delivery = pending_delivery(&pending, &CapabilityStore::default(), 2, 4, &[]);
        assert_eq!(delivery.grants.len(), 1);
        assert!(delivery.rejected.is_empty());
        assert_eq!(delivery.remaining, 2);
        assert_eq!(pending.snapshot(), paths);
        for path in [first, second, third] {
            fs::remove_file(path).unwrap();
        }
    }

    #[test]
    fn pending_delivery_reports_invalid_paths_without_blocking_valid_ones() {
        let missing = temp_path("md");
        let valid = temp_path("md");
        fs::write(&valid, "content").unwrap();
        let paths = [
            missing.to_string_lossy().into_owned(),
            valid.to_string_lossy().into_owned(),
        ];
        let pending = PendingOpenPaths::default();
        pending.push_many(paths.clone());
        let delivery = pending_delivery(
            &pending,
            &CapabilityStore::default(),
            MAX_DIRECTORY_FILES,
            MAX_DIRECTORY_BYTES,
            &[],
        );
        assert_eq!(delivery.grants.len(), 1);
        assert_eq!(delivery.rejected.len(), 1);
        assert_eq!(delivery.rejected[0].path, paths[0]);
        assert_eq!(delivery.remaining, 0);
        assert_eq!(pending.snapshot(), paths);
        fs::remove_file(valid).unwrap();
    }

    #[test]
    fn pending_delivery_exclusions_let_later_batches_progress() {
        let first = temp_path("md");
        let second = temp_path("md");
        fs::write(&first, "first").unwrap();
        fs::write(&second, "second").unwrap();
        let first_name = first.to_string_lossy().into_owned();
        let second_name = second.to_string_lossy().into_owned();
        let pending = PendingOpenPaths::default();
        pending.push_many([first_name.clone(), second_name.clone()]);
        let delivery = pending_delivery(
            &pending,
            &CapabilityStore::default(),
            1,
            MAX_DIRECTORY_BYTES,
            std::slice::from_ref(&first_name),
        );
        assert_eq!(delivery.grants.len(), 1);
        assert_eq!(
            delivery.grants[0].grant.path,
            display_path(&second.canonicalize().unwrap())
        );
        assert_eq!(delivery.remaining, 0);
        for path in [first, second] {
            fs::remove_file(path).unwrap();
        }
    }

    #[test]
    fn pending_ack_links_capability_to_the_exact_queued_path() {
        let path = temp_path("md");
        fs::write(&path, "content").unwrap();
        let queued = format!(
            "{}/./{}",
            path.parent().unwrap().to_string_lossy(),
            path.file_name().unwrap().to_string_lossy()
        );
        let pending = PendingOpenPaths::default();
        pending.push_many([queued.clone()]);
        let capabilities = CapabilityStore::default();
        let grant = capabilities
            .grant_native_path(Path::new(&queued), true)
            .unwrap();
        acknowledge_delivery(
            &pending,
            &capabilities,
            &[ProcessedOpenPath {
                token: grant.token,
                queued_path: queued,
            }],
            &[],
        )
        .unwrap();
        assert!(pending.snapshot().is_empty());
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn pending_ack_refuses_a_token_for_another_path() {
        let first = temp_path("md");
        let second = temp_path("md");
        fs::write(&first, "first").unwrap();
        fs::write(&second, "second").unwrap();
        let first_name = first.to_string_lossy().into_owned();
        let pending = PendingOpenPaths::default();
        pending.push_many([first_name.clone()]);
        let capabilities = CapabilityStore::default();
        let grant = capabilities.grant_native_path(&second, true).unwrap();
        assert!(acknowledge_delivery(
            &pending,
            &capabilities,
            &[ProcessedOpenPath {
                token: grant.token,
                queued_path: first_name,
            }],
            &[],
        )
        .is_err());
        assert_eq!(pending.snapshot().len(), 1);
        fs::remove_file(first).unwrap();
        fs::remove_file(second).unwrap();
    }

    #[test]
    fn argv_paths_create_only_canonical_allowed_grants() {
        let path = temp_path("md");
        fs::write(&path, "argv").expect("fixture write");
        let paths = collect_paths_from_directory(
            [
                "--ignored".to_string(),
                path.to_string_lossy().into_owned(),
                temp_path("pdf").to_string_lossy().into_owned(),
            ],
            None,
        );
        assert_eq!(paths, vec![display_path(&path.canonicalize().unwrap())]);
        let store = CapabilityStore::default();
        let grant = store
            .grant_native_path(Path::new(&paths[0]), true)
            .expect("argv native grant");
        assert_eq!(
            read_capability(&store, &grant.token).unwrap().1.content,
            "argv"
        );
        fs::remove_file(path).expect("fixture cleanup");
    }

    #[test]
    fn cancelled_save_selection_creates_no_capability() {
        let store = CapabilityStore::default();
        assert!(grant_save_selection(&store, None, "note.md", false)
            .unwrap()
            .is_none());
        assert!(store.resolve("anything", false).is_err());
    }

    #[test]
    fn save_extension_normalization_is_explicit() {
        assert_eq!(
            normalize_save_extension(PathBuf::from("/tmp/report"), "report.html", true),
            PathBuf::from("/tmp/report.html")
        );
        assert_eq!(
            normalize_save_extension(PathBuf::from("/tmp/note"), "note", false),
            PathBuf::from("/tmp/note.md")
        );
    }

    #[test]
    fn directory_import_is_sorted_bounded_and_skips_symlinks() {
        let root = std::env::temp_dir().join(format!(
            "mdsh-directory-{}-{}",
            std::process::id(),
            Uuid::new_v4()
        ));
        fs::create_dir_all(root.join("nested")).unwrap();
        fs::write(root.join("b.md"), "b").unwrap();
        fs::write(root.join("nested/a.txt"), "a").unwrap();
        fs::write(root.join("ignored.pdf"), "x").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.join("b.md"), root.join("linked.md")).unwrap();
        let files = collect_directory_paths(&root).unwrap();
        let canonical_root = root.canonicalize().unwrap();
        assert_eq!(
            files,
            vec![
                canonical_root.join("b.md"),
                canonical_root.join("nested/a.txt")
            ]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn versioned_read_hashes_the_returned_content() {
        let path = temp_path("md");
        fs::write(&path, "versioned content").unwrap();
        let store = CapabilityStore::default();
        let grant = store.grant_native_path(&path, true).unwrap();
        let read = read_capability(&store, &grant.token).unwrap().1;
        assert_eq!(read.content, "versioned content");
        assert_eq!(read.stat.size, 17);
        assert_eq!(
            read.stat.revision,
            revision_for_bytes(read.content.as_bytes())
        );
        fs::remove_file(path).unwrap();
    }
    #[test]
    fn import_limits_reject_before_reading_and_binary_is_not_markdown() {
        let path = temp_path("md");
        let file = File::create(&path).unwrap();
        file.set_len(MAX_FILE_BYTES + 1).unwrap();
        let capabilities = CapabilityStore::default();
        assert!(capabilities.grant_native_path(&path, true).is_err());
        assert!(validate_import_paths(std::slice::from_ref(&path)).is_err());
        for bytes in [&b"text\0binary"[..], &[0xff_u8][..], &b"text\x01binary"[..]] {
            fs::write(&path, bytes).unwrap();
            let grant = capabilities.grant_native_path(&path, true).unwrap();
            assert!(read_capability(&capabilities, &grant.token).is_err());
        }
        fs::write(&path, "text\tline\nnext\r\n").unwrap();
        let grant = capabilities.grant_native_path(&path, true).unwrap();
        assert!(read_capability(&capabilities, &grant.token).is_ok());
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn selection_limits_are_checked_as_a_batch() {
        let path = temp_path("md");
        let file = File::create(&path).unwrap();
        file.set_len(MAX_FILE_BYTES).unwrap();
        assert!(validate_import_paths(&vec![path.clone(); 4]).is_ok());
        assert!(validate_import_paths(&vec![path.clone(); 5]).is_err());
        assert!(validate_import_paths(&vec![path.clone(); MAX_DIRECTORY_FILES + 1]).is_err());
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn directory_depth_never_silently_truncates_an_import() {
        let root = std::env::temp_dir().join(format!("mdsh-depth-{}", Uuid::new_v4()));
        let mut nested = root.clone();
        for _ in 0..=MAX_DIRECTORY_DEPTH {
            nested = nested.join("nested");
        }
        fs::create_dir_all(&nested).unwrap();
        fs::write(nested.join("note.md"), "content").unwrap();
        assert!(collect_directory_paths(&root)
            .unwrap_err()
            .contains("depth"));
        fs::remove_dir_all(root).unwrap();
    }

    // APFS rejects file names that are not valid UTF-8 (EILSEQ), so macOS
    // cannot hold the file this test needs.
    #[cfg(all(unix, not(target_os = "macos")))]
    #[test]
    fn non_utf8_argv_path_is_skipped_without_panic() {
        use std::ffi::OsString;
        use std::os::unix::ffi::OsStringExt;
        let directory = temp_path("dir");
        fs::create_dir(&directory).unwrap();
        let valid = directory.join("note.md");
        fs::write(&valid, "content").unwrap();
        let unsupported = directory.join(OsString::from_vec(b"note-\xff.md".to_vec()));
        fs::write(&unsupported, "unsupported").unwrap();
        assert!(unsupported.exists());
        let paths = collect_paths_from_os_args(
            [
                OsString::from("--ignored"),
                unsupported.clone().into_os_string(),
                valid.clone().into_os_string(),
            ],
            None,
        );
        assert_eq!(paths, vec![display_path(&valid.canonicalize().unwrap())]);
        fs::remove_file(&valid).unwrap();
        fs::remove_file(&unsupported).unwrap();
        fs::remove_dir(&directory).unwrap();
    }

    #[test]
    fn rename_target_accepts_a_case_only_alias_of_the_source() {
        let source = Path::new("/tmp/note.md");
        let target = Path::new("/tmp/Note.md");
        // A case-insensitive volume resolves the requested name to the source.
        assert!(rename_target_matches(target, source, Some(source)));
        assert!(rename_target_matches(target, source, None));
        assert!(rename_target_matches(target, source, Some(target)));
        assert!(!rename_target_matches(
            Path::new("/tmp/Other.md"),
            source,
            Some(Path::new("/tmp/other.md"))
        ));
    }

    #[test]
    fn case_only_rename_updates_the_disk_file_and_grant() {
        let directory = std::env::temp_dir().canonicalize().unwrap();
        let source_name = format!("mdsh-disk-{}-{}.md", std::process::id(), Uuid::new_v4());
        let source = directory.join(&source_name);
        let registry = directory.join(format!(
            "mdsh-disk-{}-{}.json",
            std::process::id(),
            Uuid::new_v4()
        ));
        fs::write(&source, "content").unwrap();
        let target_name = source_name.to_ascii_uppercase();
        let target = source.with_file_name(&target_name);
        let store = CapabilityStore::default();
        store.set_registry(registry.clone()).unwrap();
        let grant = store.grant_native_path(&source, true).unwrap();
        let renamed = store
            .rename(
                &grant.token,
                &target_name,
                Some(&grant.stat.unwrap().revision),
            )
            .unwrap();
        assert_eq!(renamed.path, display_path(&target.canonicalize().unwrap()));
        assert_eq!(fs::read_to_string(&target).unwrap(), "content");
        let names = fs::read_dir(&directory)
            .unwrap()
            .filter_map(|entry| entry.unwrap().file_name().into_string().ok())
            .collect::<Vec<_>>();
        assert!(names.contains(&target_name));
        assert!(!names.contains(&source_name));
        assert_eq!(
            store.resolve(&grant.token, true).unwrap(),
            target.canonicalize().unwrap()
        );
        for file in [target, registry] {
            fs::remove_file(file).unwrap();
        }
    }

    #[test]
    fn hard_link_fallback_never_replaces_an_existing_file() {
        let source = temp_path("md");
        let target = temp_path("md");
        fs::write(&source, "source").unwrap();
        fs::write(&target, "keep target").unwrap();
        assert!(rename_without_replace_fallback(&source, &target).is_err());
        assert_eq!(fs::read_to_string(&source).unwrap(), "source");
        assert_eq!(fs::read_to_string(&target).unwrap(), "keep target");
        for file in [source, target] {
            fs::remove_file(file).unwrap();
        }
    }

    #[test]
    fn hard_link_fallback_moves_to_a_free_name() {
        let source = temp_path("md");
        let target = temp_path("md");
        fs::write(&source, "content").unwrap();
        rename_without_replace_fallback(&source, &target).unwrap();
        assert!(!source.exists());
        assert_eq!(fs::read_to_string(&target).unwrap(), "content");
        fs::remove_file(target).unwrap();
    }

    #[test]
    fn rename_uses_no_replace_fallback_when_hard_link_is_unsupported() {
        let source = temp_path("md");
        let target = temp_path("md");
        fs::write(&source, "content").unwrap();
        rename_without_replace_with(&source, &target, |_, _| {
            Err(std::io::Error::from(ErrorKind::Unsupported))
        })
        .unwrap();
        assert!(!source.exists());
        assert_eq!(fs::read_to_string(&target).unwrap(), "content");
        let kept = temp_path("md");
        fs::write(&kept, "keep").unwrap();
        let source_again = temp_path("md");
        fs::write(&source_again, "other").unwrap();
        assert!(rename_without_replace_with(&source_again, &kept, |_, _| {
            Err(std::io::Error::from(ErrorKind::Unsupported))
        })
        .is_err());
        assert_eq!(fs::read_to_string(&source_again).unwrap(), "other");
        assert_eq!(fs::read_to_string(&kept).unwrap(), "keep");
        for file in [target, kept, source_again] {
            fs::remove_file(file).unwrap();
        }
    }

    #[test]
    fn relative_native_arguments_resolve_against_the_launch_directory() {
        let path = temp_path("md");
        fs::write(&path, "content").unwrap();
        let result = collect_paths_from_directory(
            [path.file_name().unwrap().to_string_lossy().into_owned()],
            path.parent(),
        );
        assert_eq!(result, vec![display_path(&path.canonicalize().unwrap())]);
        fs::remove_file(path).unwrap();
    }
}
