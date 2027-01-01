//! Native directory project boundary for the desktop shell.
//!
//! A native picker creates each persistent root grant. Rust stores the grant in
//! its private registry. The webview uses opaque identifiers and session tokens.

use crate::disk::display_path;
use crate::native_error::NativeError;
use cap_fs_ext::{DirExt, FollowSymlinks, OpenOptionsFollowExt};
use cap_std::ambient_authority;
use cap_std::fs::{Dir, File as CapFile, OpenOptions as CapOpenOptions};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::ffi::{OsStr, OsString};
use std::fs::{self, File, OpenOptions as StdOpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::UNIX_EPOCH;
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

const MARKDOWN_EXTENSIONS: &[&str] = &["md", "markdown", "mdx", "txt"];
const ASSET_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "avif", "svg"];
const MAX_MARKDOWN_FILES: usize = 3_000;
const MAX_ENTRIES: usize = 6_500;
const MAX_DEPTH: usize = 16;
const MAX_MARKDOWN_BYTES: u64 = 16 * 1024 * 1024;
const MAX_ASSET_BYTES: u64 = 2 * 1024 * 1024;
const MAX_SNAPSHOT_BYTES: u64 = 256 * 1024 * 1024;
const MAX_REGISTRY_BYTES: u64 = 1024 * 1024;
const MAX_LOCATED_PATHS: usize = 10_000;

#[cfg(feature = "native-smoke")]
mod smoke_calls {
    use std::sync::atomic::AtomicU64;

    pub static MANIFEST: AtomicU64 = AtomicU64::new(0);
    pub static READ: AtomicU64 = AtomicU64::new(0);
}

#[derive(Clone, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FileIdentity {
    first: u64,
    second: u64,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct RootGrant {
    root_id: String,
    path: PathBuf,
    identity: FileIdentity,
}

#[derive(Clone)]
pub(crate) struct ProjectSession {
    root_id: String,
    pub(crate) path: PathBuf,
    identity: FileIdentity,
}

#[derive(Default)]
struct ProjectState {
    sessions: HashMap<String, ProjectSession>,
    registry: Option<PathBuf>,
}

#[derive(Default)]
pub struct ProjectStore(Mutex<ProjectState>);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectEntry {
    kind: &'static str,
    relative_path: String,
    mime: &'static str,
    content: Option<String>,
    bytes: Option<Vec<u8>>,
    mtime_ms: f64,
    size: u64,
    revision: String,
    first: u64,
    second: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSnapshot {
    root_id: String,
    token: String,
    name: String,
    entries: Vec<ProjectEntry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectManifestEntry {
    kind: &'static str,
    relative_path: String,
    mtime_ms: f64,
    size: u64,
    first: u64,
    second: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    revision: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectManifest {
    root_id: String,
    token: String,
    entries: Vec<ProjectManifestEntry>,
}

/// The project entry that a disk path names.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectLocation {
    root_id: String,
    relative_path: String,
}

#[derive(Clone, Copy, PartialEq)]
enum EntryKind {
    Markdown,
    Asset,
}

struct ProjectChild {
    parent: Dir,
    parent_relative: PathBuf,
    name: OsString,
    absolute: PathBuf,
}

impl ProjectStore {
    pub fn set_registry(&self, path: PathBuf) -> Result<(), String> {
        let mut state = self.0.lock().map_err(|_| "project store unavailable")?;
        state.registry = Some(path);
        Ok(())
    }

    fn selected_root(&self, path: PathBuf) -> Result<(String, ProjectSession), String> {
        let canonical = validate_selected_root(&path)?;
        let identity = directory_identity(&canonical)?;
        let mut state = self.0.lock().map_err(|_| "project store unavailable")?;
        let mut grants = load_registry(&state)?;
        let existing = grants
            .iter()
            .find(|grant| grant.path == canonical && grant.identity == identity)
            .cloned();
        let grant = existing.unwrap_or_else(|| RootGrant {
            root_id: Uuid::new_v4().to_string(),
            path: canonical.clone(),
            identity: identity.clone(),
        });
        grants.retain(|known| known.path != canonical && known.root_id != grant.root_id);
        grants.push(grant.clone());
        store_registry(&state, &grants)?;
        let session = ProjectSession {
            root_id: grant.root_id,
            path: grant.path,
            identity: grant.identity,
        };
        let token = Uuid::new_v4().to_string();
        state.sessions.insert(token.clone(), session.clone());
        Ok((token, session))
    }

    fn open(&self, root_id: &str) -> Result<(String, ProjectSession), NativeError> {
        let mut state = self.0.lock().map_err(|_| "project store unavailable")?;
        let grants = load_registry(&state)?;
        let grant = grants
            .into_iter()
            .find(|grant| grant.root_id == root_id)
            .ok_or_else(|| {
                NativeError::new("root_revoked", "unknown or revoked native project root")
            })?;
        validate_root(&grant.path, &grant.identity)?;
        let session = ProjectSession {
            root_id: grant.root_id,
            path: grant.path,
            identity: grant.identity,
        };
        let token = Uuid::new_v4().to_string();
        state.sessions.insert(token.clone(), session.clone());
        Ok((token, session))
    }

    fn resolve(&self, token: &str) -> Result<ProjectSession, String> {
        let state = self.0.lock().map_err(|_| "project store unavailable")?;
        let session = state
            .sessions
            .get(token)
            .cloned()
            .ok_or("invalid or expired native project token")?;
        validate_root(&session.path, &session.identity)?;
        Ok(session)
    }

    /// Resolve a persistent grant identifier without creating a session token.
    /// Every Git call uses this path so each call revalidates the root.
    pub(crate) fn authorize(&self, root_id: &str) -> Result<ProjectSession, String> {
        let state = self.0.lock().map_err(|_| "project store unavailable")?;
        let grants = load_registry(&state)?;
        let grant = grants
            .into_iter()
            .find(|grant| grant.root_id == root_id)
            .ok_or("unknown or revoked native project root")?;
        validate_root(&grant.path, &grant.identity)?;
        Ok(ProjectSession {
            root_id: grant.root_id,
            path: grant.path,
            identity: grant.identity,
        })
    }

    /// Find the approved folder that holds each path. The comparison reads
    /// only the registry, so it gives no access and reads no file. The deepest
    /// folder owns a path that is inside two approved folders.
    fn locate(&self, paths: &[String]) -> Result<Vec<Option<ProjectLocation>>, String> {
        if paths.len() > MAX_LOCATED_PATHS {
            return Err("native project locate exceeds the entry limit".to_string());
        }
        let grants = {
            let state = self.0.lock().map_err(|_| "project store unavailable")?;
            load_registry(&state)?
        };
        // The webview holds display paths, without the Windows verbatim prefix.
        let mut roots = grants
            .into_iter()
            .map(|grant| (PathBuf::from(display_path(&grant.path)), grant.root_id))
            .collect::<Vec<_>>();
        roots.sort_by_key(|(root, _)| std::cmp::Reverse(root.components().count()));
        Ok(paths
            .iter()
            .map(|path| {
                roots.iter().find_map(|(root, root_id)| {
                    let relative = Path::new(path).strip_prefix(root).ok()?;
                    let relative_path = relative
                        .components()
                        .map(|component| component.as_os_str().to_str())
                        .collect::<Option<Vec<_>>>()?
                        .join("/");
                    relative_components(&relative_path).ok()?;
                    Some(ProjectLocation {
                        root_id: root_id.clone(),
                        relative_path,
                    })
                })
            })
            .collect())
    }

    fn revoke(&self, token: &str) -> Result<(), NativeError> {
        let mut state = self
            .0
            .lock()
            .map_err(|_| NativeError::new("operation_failed", "project store unavailable"))?;
        let root_id = state
            .sessions
            .get(token)
            .ok_or_else(|| {
                NativeError::new(
                    "capability_expired",
                    "invalid or expired native project token",
                )
            })?
            .root_id
            .clone();
        let mut grants = load_registry(&state)?;
        if !grants.iter().any(|grant| grant.root_id == root_id) {
            return Err(NativeError::new(
                "root_revoked",
                "unknown or revoked native project root",
            ));
        }
        grants.retain(|grant| grant.root_id != root_id);
        store_registry(&state, &grants)?;
        state
            .sessions
            .retain(|_, session| session.root_id != root_id);
        Ok(())
    }
}

fn load_registry(state: &ProjectState) -> Result<Vec<RootGrant>, String> {
    let Some(path) = &state.registry else {
        return Err("project registry is not configured".to_string());
    };
    reject_symlink(path)?;
    let file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    if file.metadata().map_err(|error| error.to_string())?.len() > MAX_REGISTRY_BYTES {
        return Err("project registry is too large".to_string());
    }
    let opened_identity = std_file_identity(&file)?;
    let grants: Vec<RootGrant> = serde_json::from_reader(file.take(MAX_REGISTRY_BYTES))
        .map_err(|_| "project registry is invalid".to_string())?;
    reject_symlink(path)?;
    if file_identity(path)? != opened_identity {
        return Err("project registry changed during read".to_string());
    }
    let mut root_ids = HashSet::new();
    let mut paths = HashSet::new();
    for grant in &grants {
        if Uuid::parse_str(&grant.root_id).is_err()
            || !grant.path.is_absolute()
            || !root_ids.insert(grant.root_id.clone())
            || !paths.insert(grant.path.clone())
        {
            return Err("project registry is invalid".to_string());
        }
    }
    Ok(grants)
}

fn store_registry(state: &ProjectState, grants: &[RootGrant]) -> Result<(), String> {
    let path = state
        .registry
        .as_ref()
        .ok_or("project registry is not configured")?;
    let parent = path.parent().ok_or("project registry has no parent")?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    reject_symlink(path)?;
    let bytes = serde_json::to_vec(grants).map_err(|error| error.to_string())?;
    if bytes.len() as u64 > MAX_REGISTRY_BYTES {
        return Err("project registry is too large".to_string());
    }
    let expected_revision = match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() => Some(current_revision(path)?),
        Ok(_) => return Err("project registry is not a regular file".to_string()),
        Err(error) if error.kind() == ErrorKind::NotFound => None,
        Err(error) => return Err(error.to_string()),
    };
    atomic_registry_replace(path, &bytes, expected_revision.as_deref()).map(|_| ())
}

fn validate_selected_root(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() {
        return Err("selected project root is not absolute".to_string());
    }
    reject_symlink(path)?;
    let canonical = path.canonicalize().map_err(|error| error.to_string())?;
    reject_symlink(&canonical)?;
    if !fs::metadata(&canonical)
        .map_err(|error| error.to_string())?
        .is_dir()
    {
        return Err("selected project root is not a directory".to_string());
    }
    Ok(canonical)
}

fn validate_root(path: &Path, expected: &FileIdentity) -> Result<(), String> {
    reject_symlink(path)?;
    let canonical = path
        .canonicalize()
        .map_err(|_| "native project root is unavailable".to_string())?;
    if canonical != path || directory_identity(path)? != *expected {
        return Err("native project root changed since approval".to_string());
    }
    Ok(())
}

#[cfg(unix)]
fn metadata_identity(metadata: &fs::Metadata) -> Result<FileIdentity, String> {
    use std::os::unix::fs::MetadataExt;
    Ok(FileIdentity {
        first: metadata.dev(),
        second: metadata.ino(),
    })
}

#[cfg(unix)]
fn std_file_identity(file: &File) -> Result<FileIdentity, String> {
    metadata_identity(&file.metadata().map_err(|error| error.to_string())?)
}

#[cfg(windows)]
fn std_file_identity(file: &File) -> Result<FileIdentity, String> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
    };

    let mut information = BY_HANDLE_FILE_INFORMATION::default();
    let result =
        unsafe { GetFileInformationByHandle(file.as_raw_handle().cast(), &mut information) };
    if result == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(FileIdentity {
        first: u64::from(information.dwVolumeSerialNumber),
        second: (u64::from(information.nFileIndexHigh) << 32)
            | u64::from(information.nFileIndexLow),
    })
}

fn directory_identity(path: &Path) -> Result<FileIdentity, String> {
    let directory =
        Dir::open_ambient_dir(path, ambient_authority()).map_err(|error| error.to_string())?;
    cap_dir_identity(&directory)
}

fn file_identity(path: &Path) -> Result<FileIdentity, String> {
    let file = File::open(path).map_err(|error| error.to_string())?;
    let metadata = file.metadata().map_err(|error| error.to_string())?;
    if !metadata.is_file() {
        return Err("native project entry is not a regular file".to_string());
    }
    std_file_identity(&file)
}

fn reject_symlink(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() => {
            Err("symbolic links are not accepted in native projects".to_string())
        }
        Ok(_) => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

fn relative_components(relative_path: &str) -> Result<Vec<&str>, String> {
    if relative_path.is_empty()
        || relative_path.len() > 1024
        || relative_path.contains('\\')
        || relative_path.starts_with('/')
        || relative_path.ends_with('/')
    {
        return Err("invalid native project relative path".to_string());
    }
    let components = relative_path.split('/').collect::<Vec<_>>();
    if components.is_empty() || components.len() > MAX_DEPTH + 1 {
        return Err("native project path exceeds the depth limit".to_string());
    }
    for component in &components {
        if component.is_empty()
            || *component == "."
            || *component == ".."
            || component.ends_with(['.', ' '])
            || component
                .chars()
                .any(|character| character.is_control() || r#"<>:\"|?*"#.contains(character))
            || is_windows_reserved_name(component)
        {
            return Err("invalid native project relative path".to_string());
        }
    }
    if components[0].eq_ignore_ascii_case(".mdsh") {
        return Err("reserved native project path".to_string());
    }
    Ok(components)
}

pub(crate) fn is_windows_reserved_name(component: &str) -> bool {
    let stem = component.split('.').next().unwrap_or(component);
    let uppercase = stem.to_ascii_uppercase();
    matches!(uppercase.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || uppercase
            .strip_prefix("COM")
            .or_else(|| uppercase.strip_prefix("LPT"))
            .is_some_and(|suffix| {
                matches!(suffix, "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9")
            })
}

fn cap_dir_identity(directory: &Dir) -> Result<FileIdentity, String> {
    let file = directory
        .try_clone()
        .map_err(|error| error.to_string())?
        .into_std_file();
    std_file_identity(&file)
}

fn cap_file_identity(file: &CapFile) -> Result<FileIdentity, String> {
    let file = file
        .try_clone()
        .map_err(|error| error.to_string())?
        .into_std();
    std_file_identity(&file)
}

fn cap_file_metadata(file: &CapFile) -> Result<fs::Metadata, String> {
    let file = file
        .try_clone()
        .map_err(|error| error.to_string())?
        .into_std();
    file.metadata().map_err(|error| error.to_string())
}

fn open_project_root(session: &ProjectSession) -> Result<Dir, String> {
    validate_root(&session.path, &session.identity)?;
    let root = Dir::open_ambient_dir(&session.path, ambient_authority())
        .map_err(|error| error.to_string())?;
    if cap_dir_identity(&root)? != session.identity {
        return Err("native project root changed since approval".to_string());
    }
    Ok(root)
}

fn open_child_parent(
    session: &ProjectSession,
    relative_path: &str,
    create_parents: bool,
) -> Result<ProjectChild, String> {
    let components = relative_components(relative_path)?;
    let mut parent = open_project_root(session)?;
    let mut parent_relative = PathBuf::new();
    for component in &components[..components.len() - 1] {
        let next = match parent.open_dir_nofollow(component) {
            Ok(directory) => directory,
            Err(error) if error.kind() == ErrorKind::NotFound && create_parents => {
                match parent.create_dir(component) {
                    Ok(()) => {}
                    Err(create_error) if create_error.kind() == ErrorKind::AlreadyExists => {}
                    Err(create_error) => return Err(create_error.to_string()),
                }
                parent
                    .open_dir_nofollow(component)
                    .map_err(|error| error.to_string())?
            }
            Err(error) => return Err(error.to_string()),
        };
        parent = next;
        parent_relative.push(component);
    }
    let name = OsString::from(components[components.len() - 1]);
    Ok(ProjectChild {
        parent,
        parent_relative,
        name,
        absolute: session.path.join(relative_path),
    })
}

fn reopen_child_parent(session: &ProjectSession, child: &ProjectChild) -> Result<Dir, String> {
    let mut parent = open_project_root(session)?;
    for component in child.parent_relative.components() {
        let Component::Normal(component) = component else {
            return Err("invalid native project parent path".to_string());
        };
        parent = parent
            .open_dir_nofollow(component)
            .map_err(|error| error.to_string())?;
    }
    if cap_dir_identity(&parent)? != cap_dir_identity(&child.parent)? {
        return Err("native project parent changed during access".to_string());
    }
    Ok(parent)
}

fn open_child_file(child: &ProjectChild) -> std::io::Result<CapFile> {
    let mut options = CapOpenOptions::new();
    options.read(true).follow(FollowSymlinks::No);
    child.parent.open_with(&child.name, &options)
}

fn child_state(child: &ProjectChild) -> Result<Option<(FileIdentity, String)>, String> {
    let file = match open_child_file(child) {
        Ok(file) => file,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    let identity = cap_file_identity(&file)?;
    let revision = revision_for_cap_file(file)?;
    Ok(Some((identity, revision)))
}

fn extension(path: &Path) -> Result<String, String> {
    path.extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .ok_or_else(|| "native project entry has no extension".to_string())
}

fn entry_kind(path: &Path) -> Result<EntryKind, String> {
    let extension = extension(path)?;
    if MARKDOWN_EXTENSIONS.contains(&extension.as_str()) {
        Ok(EntryKind::Markdown)
    } else if ASSET_EXTENSIONS.contains(&extension.as_str()) {
        Ok(EntryKind::Asset)
    } else {
        Err(format!(
            "native project extension is not supported: .{extension}"
        ))
    }
}

fn mime_for(path: &Path, kind: EntryKind) -> Result<&'static str, String> {
    if kind == EntryKind::Markdown {
        return if extension(path)? == "txt" {
            Ok("text/plain")
        } else {
            Ok("text/markdown")
        };
    }
    match extension(path)?.as_str() {
        "png" => Ok("image/png"),
        "jpg" | "jpeg" => Ok("image/jpeg"),
        "gif" => Ok("image/gif"),
        "webp" => Ok("image/webp"),
        "avif" => Ok("image/avif"),
        "svg" => Ok("image/svg+xml"),
        _ => Err("native project asset type is not supported".to_string()),
    }
}

fn revision_for_bytes(contents: &[u8]) -> String {
    let digest = Sha256::digest(contents);
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut revision = String::with_capacity(7 + digest.len() * 2);
    revision.push_str("sha256:");
    for byte in digest {
        revision.push(char::from(HEX[usize::from(byte >> 4)]));
        revision.push(char::from(HEX[usize::from(byte & 0x0f)]));
    }
    revision
}

fn revision_for_cap_file(mut file: CapFile) -> Result<String, String> {
    let metadata = cap_file_metadata(&file)?;
    if !metadata.is_file() || metadata.len() > MAX_MARKDOWN_BYTES {
        return Err("native project revision target is invalid or too large".to_string());
    }
    let mut contents = Vec::with_capacity(metadata.len().try_into().unwrap_or(0));
    Read::by_ref(&mut file)
        .take(MAX_MARKDOWN_BYTES + 1)
        .read_to_end(&mut contents)
        .map_err(|error| error.to_string())?;
    if contents.len() as u64 > MAX_MARKDOWN_BYTES {
        return Err("native project revision target is too large".to_string());
    }
    Ok(revision_for_bytes(&contents))
}

/// The state of a file when `read_entry` accepted its content.
#[derive(Clone, Copy, PartialEq, Eq)]
struct ContentStamp {
    first: u64,
    second: u64,
    size: u64,
    mtime_bits: u64,
}

/// Files that `read_entry` accepted, by project root and relative path. A
/// write uses it to refuse what a refresh refuses without a read of every
/// body. The same weakness as the plain manifest applies: a rewrite that
/// keeps the identity, the size and the time is not seen.
static CHECKED_CONTENT: LazyLock<Mutex<HashMap<(PathBuf, String), ContentStamp>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
const MAX_CHECKED_CONTENT: usize = 4 * MAX_ENTRIES;

fn remember_checked_content(session: &ProjectSession, entry: &ProjectEntry) {
    let stamp = ContentStamp {
        first: entry.first,
        second: entry.second,
        size: entry.size,
        mtime_bits: entry.mtime_ms.to_bits(),
    };
    if let Ok(mut checked) = CHECKED_CONTENT.lock() {
        if checked.len() >= MAX_CHECKED_CONTENT {
            checked.clear();
        }
        checked.insert((session.path.clone(), entry.relative_path.clone()), stamp);
    }
}

fn content_checked_before(session: &ProjectSession, entry: &ProjectManifestEntry) -> bool {
    let stamp = ContentStamp {
        first: entry.first,
        second: entry.second,
        size: entry.size,
        mtime_bits: entry.mtime_ms.to_bits(),
    };
    CHECKED_CONTENT.lock().is_ok_and(|checked| {
        checked.get(&(session.path.clone(), entry.relative_path.clone())) == Some(&stamp)
    })
}

fn read_entry(session: &ProjectSession, relative_path: &str) -> Result<ProjectEntry, NativeError> {
    let entry = read_entry_unchecked(session, relative_path)?;
    remember_checked_content(session, &entry);
    Ok(entry)
}

fn read_entry_unchecked(
    session: &ProjectSession,
    relative_path: &str,
) -> Result<ProjectEntry, NativeError> {
    let child = open_child_parent(session, relative_path, false)?;
    let kind = entry_kind(&child.absolute)?;
    let mut file = open_child_file(&child).map_err(|error| error.to_string())?;
    let metadata = cap_file_metadata(&file)?;
    let expected_identity = cap_file_identity(&file)?;
    if !metadata.is_file() {
        return Err("native project entry changed during read".into());
    }
    let limit = if kind == EntryKind::Markdown {
        MAX_MARKDOWN_BYTES
    } else {
        MAX_ASSET_BYTES
    };
    if metadata.len() > limit {
        return Err(NativeError::new(
            "content_too_large",
            "native project entry exceeds its size limit",
        ));
    }
    let mut contents = Vec::with_capacity(metadata.len().try_into().unwrap_or(0));
    Read::by_ref(&mut file)
        .take(limit + 1)
        .read_to_end(&mut contents)
        .map_err(|error| error.to_string())?;
    if contents.len() as u64 > limit {
        return Err(NativeError::new(
            "content_too_large",
            "native project entry exceeds its size limit",
        ));
    }
    #[cfg(feature = "native-smoke")]
    crate::disk_gate::wait(&child.absolute, "project-read")?;
    reopen_child_parent(session, &child)?;
    let current = open_child_file(&child).map_err(|error| error.to_string())?;
    if cap_file_identity(&current)? != expected_identity {
        return Err("native project entry changed during read".into());
    }
    if revision_for_cap_file(current)? != revision_for_bytes(&contents) {
        return Err("native project entry changed during read".into());
    }
    let content = if kind == EntryKind::Markdown {
        let content = String::from_utf8(contents.clone()).map_err(|_| {
            NativeError::new("unsupported_content", "native Markdown entry is not UTF-8")
        })?;
        if content
            .chars()
            .any(|character| (character as u32) < 32 && !matches!(character, '\t' | '\n' | '\r'))
        {
            return Err(NativeError::new(
                "unsupported_content",
                "native Markdown entry contains binary controls",
            ));
        }
        Some(content)
    } else {
        None
    };
    let mtime_ms = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs_f64() * 1000.0)
        .unwrap_or(0.0);
    let size = contents.len() as u64;
    let revision = revision_for_bytes(&contents);
    Ok(ProjectEntry {
        kind: if kind == EntryKind::Markdown {
            "markdown"
        } else {
            "asset"
        },
        relative_path: relative_path.to_string(),
        mime: mime_for(&child.absolute, kind)?,
        content,
        bytes: (kind == EntryKind::Asset).then_some(contents),
        mtime_ms,
        size,
        revision,
        first: expected_identity.first,
        second: expected_identity.second,
    })
}

fn collect_relative_paths(
    directory: &Dir,
    prefix: &Path,
    depth: usize,
    paths: &mut Vec<String>,
) -> Result<(), NativeError> {
    let mut children = directory
        .entries()
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    children.sort_by_key(|entry| entry.file_name());
    for child in children {
        let name = child.file_name();
        // A name that is not UTF-8 cannot cross IPC as a project path. Skip it,
        // as the disk walk does, so one such name does not block the project.
        let Some(name_utf8) = name.to_str() else {
            continue;
        };
        let file_type = child.file_type().map_err(|error| error.to_string())?;
        if file_type.is_symlink() {
            continue;
        }
        let relative = prefix.join(name_utf8);
        if file_type.is_dir() {
            if depth == 0 && name_utf8.eq_ignore_ascii_case(".mdsh") {
                continue;
            }
            if depth >= MAX_DEPTH {
                return Err(
                    format!("native project exceeds the depth limit of {MAX_DEPTH}").into(),
                );
            }
            let nested = directory
                .open_dir_nofollow(&name)
                .map_err(|error| error.to_string())?;
            collect_relative_paths(&nested, &relative, depth + 1, paths)?;
            continue;
        }
        if file_type.is_file() && entry_kind(&relative).is_ok() {
            if paths.len() >= MAX_ENTRIES {
                return Err(NativeError::new(
                    "too_many_files",
                    format!("native project contains more than {MAX_ENTRIES} supported entries"),
                ));
            }
            paths.push(
                relative
                    .to_string_lossy()
                    .replace(std::path::MAIN_SEPARATOR, "/"),
            );
        }
    }
    Ok(())
}

fn collect_snapshot(session: &ProjectSession) -> Result<Vec<ProjectEntry>, NativeError> {
    let root = open_project_root(session)?;
    let mut paths = Vec::new();
    collect_relative_paths(&root, Path::new(""), 0, &mut paths)?;
    paths.sort();
    let markdown_count = paths
        .iter()
        .filter(|path| entry_kind(Path::new(path)).ok() == Some(EntryKind::Markdown))
        .count();
    if markdown_count > MAX_MARKDOWN_FILES {
        return Err(NativeError::new(
            "too_many_files",
            format!("native project contains more than {MAX_MARKDOWN_FILES} Markdown documents"),
        ));
    }
    let mut total_bytes = 0_u64;
    let mut entries = Vec::with_capacity(paths.len());
    for relative in paths {
        let entry = read_entry(session, &relative)?;
        total_bytes = total_bytes
            .checked_add(entry.size)
            .ok_or("native project snapshot size overflow")?;
        if total_bytes > MAX_SNAPSHOT_BYTES {
            return Err(NativeError::new(
                "content_too_large",
                "native project snapshot exceeds the 256 MiB limit",
            ));
        }
        entries.push(entry);
    }
    validate_root(&session.path, &session.identity)?;
    Ok(entries)
}

fn collect_manifest(
    session: &ProjectSession,
    verified: bool,
) -> Result<Vec<ProjectManifestEntry>, NativeError> {
    let root = open_project_root(session)?;
    let mut paths = Vec::new();
    collect_relative_paths(&root, Path::new(""), 0, &mut paths)?;
    paths.sort();
    let markdown_count = paths
        .iter()
        .filter(|path| entry_kind(Path::new(path)).ok() == Some(EntryKind::Markdown))
        .count();
    if markdown_count > MAX_MARKDOWN_FILES {
        return Err(NativeError::new(
            "too_many_files",
            format!("native project contains more than {MAX_MARKDOWN_FILES} Markdown documents"),
        ));
    }
    let mut entries = Vec::with_capacity(paths.len());
    for relative in paths {
        let child = open_child_parent(session, &relative, false)?;
        let kind = entry_kind(&child.absolute)?;
        let file = open_child_file(&child).map_err(|error| error.to_string())?;
        let metadata = cap_file_metadata(&file)?;
        if !metadata.is_file() {
            return Err("native project entry changed during manifest read".into());
        }
        let limit = if kind == EntryKind::Markdown {
            MAX_MARKDOWN_BYTES
        } else {
            MAX_ASSET_BYTES
        };
        if metadata.len() > limit {
            return Err(NativeError::new(
                "content_too_large",
                "native project entry exceeds its size limit",
            ));
        }
        let mtime_ms = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_secs_f64() * 1000.0)
            .unwrap_or(0.0);
        let identity = cap_file_identity(&file)?;
        let revision = if verified {
            let revision =
                revision_for_cap_file(file.try_clone().map_err(|error| error.to_string())?)?;
            let after = cap_file_metadata(&file)?;
            if after.len() != metadata.len() || after.modified().ok() != metadata.modified().ok() {
                return Err("native project entry changed during manifest read".into());
            }
            Some(revision)
        } else {
            None
        };
        entries.push(ProjectManifestEntry {
            kind: if kind == EntryKind::Markdown {
                "markdown"
            } else {
                "asset"
            },
            relative_path: relative,
            mtime_ms,
            size: metadata.len(),
            first: identity.first,
            second: identity.second,
            revision,
        });
    }
    validate_root(&session.path, &session.identity)?;
    Ok(entries)
}

fn manifest(
    token: String,
    session: ProjectSession,
    verified: bool,
) -> Result<ProjectManifest, NativeError> {
    let entries = collect_manifest(&session, verified)?;
    Ok(ProjectManifest {
        root_id: session.root_id,
        token,
        entries,
    })
}

fn snapshot(token: String, session: ProjectSession) -> Result<ProjectSnapshot, NativeError> {
    let name = session
        .path
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .unwrap_or("Project")
        .to_string();
    let entries = collect_snapshot(&session)?;
    Ok(ProjectSnapshot {
        root_id: session.root_id,
        token,
        name,
        entries,
    })
}

fn current_revision(path: &Path) -> Result<String, String> {
    reject_symlink(path)?;
    let expected_identity = file_identity(path)?;
    let file = File::open(path).map_err(|error| error.to_string())?;
    let metadata = file.metadata().map_err(|error| error.to_string())?;
    if !metadata.is_file()
        || std_file_identity(&file)? != expected_identity
        || metadata.len() > MAX_MARKDOWN_BYTES
    {
        return Err("native project revision target is invalid or too large".to_string());
    }
    let mut contents = Vec::new();
    file.take(MAX_MARKDOWN_BYTES + 1)
        .read_to_end(&mut contents)
        .map_err(|error| error.to_string())?;
    if contents.len() as u64 > MAX_MARKDOWN_BYTES {
        return Err("native project revision target is too large".to_string());
    }
    reject_symlink(path)?;
    if file_identity(path)? != expected_identity {
        return Err("native project revision target changed during read".to_string());
    }
    Ok(revision_for_bytes(&contents))
}

fn verify_expected_revision(path: &Path, expected: Option<&str>) -> Result<(), String> {
    match (expected, fs::symlink_metadata(path)) {
        (None, Err(error)) if error.kind() == ErrorKind::NotFound => Ok(()),
        (None, _) => Err("native project create target already exists".to_string()),
        (Some(_), Err(error)) if error.kind() == ErrorKind::NotFound => {
            Err("native project write target is missing".to_string())
        }
        (Some(_), Ok(metadata)) if metadata.file_type().is_symlink() => {
            Err("symbolic links are not accepted in native projects".to_string())
        }
        (Some(expected), Ok(metadata)) if metadata.is_file() => {
            if current_revision(path)? == expected {
                Ok(())
            } else {
                Err("native project conflict: entry changed since refresh".to_string())
            }
        }
        (Some(_), Ok(_)) => Err("native project entry is not a regular file".to_string()),
        (_, Err(error)) => Err(error.to_string()),
    }
}

fn temporary_path(path: &Path) -> Result<PathBuf, String> {
    let parent = path.parent().ok_or("native project entry has no parent")?;
    let name = path
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or("native project filename is invalid")?;
    Ok(parent.join(format!(".{name}.{}.tmp", Uuid::new_v4())))
}

fn sync_parent(_path: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        if let Some(parent) = _path.parent() {
            File::open(parent)
                .and_then(|directory| directory.sync_all())
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

#[cfg(unix)]
fn replace_existing(temp: &Path, target: &Path) -> Result<(), String> {
    fs::rename(temp, target).map_err(|error| error.to_string())
}

#[cfg(windows)]
fn replace_existing(temp: &Path, target: &Path) -> Result<(), String> {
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

/// How `install_without_replace` created the target name.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Installed {
    /// The source name still exists. The caller removes it.
    Linked,
    /// The source name moved to the target name.
    Renamed,
}

/// Creates `to` from `from` only when `to` is free. `link` makes a hard link.
/// `from_path` and `to_path` are the absolute directory paths of the handles.
pub(crate) fn install_without_replace(
    from_dir: &Dir,
    from_path: &Path,
    from: &OsStr,
    to_dir: &Dir,
    to_path: &Path,
    to: &OsStr,
    link: impl FnOnce() -> std::io::Result<()>,
) -> std::io::Result<Installed> {
    match link() {
        Ok(()) => Ok(Installed::Linked),
        Err(error) if error.kind() == ErrorKind::AlreadyExists => Err(error),
        Err(link_error) => {
            // FAT and exFAT volumes and many network shares refuse hard links.
            // A no-replace rename is the fallback, and it must also never
            // replace an existing file. When it fails too, keep both errors:
            // the link error can be the real cause, for example a permission.
            // The rename error kind stays, so `AlreadyExists` still means that
            // the target name is taken.
            rename_without_replace_at(from_dir, from_path, from, to_dir, to_path, to).map_err(
                |rename_error| {
                    std::io::Error::new(
                        rename_error.kind(),
                        format!(
                            "hard link failed: {link_error}; no-replace rename failed: {rename_error}"
                        ),
                    )
                },
            )?;
            Ok(Installed::Renamed)
        }
    }
}

/// The absolute path of the folder that holds `child`. Only the Windows
/// fallback uses it, because `MoveFileExW` takes paths, not handles.
fn child_parent_path(session: &ProjectSession, child: &ProjectChild) -> PathBuf {
    session.path.join(&child.parent_relative)
}

#[cfg(test)]
thread_local! {
    /// A test sets this to act as a volume that refuses hard links.
    static REFUSE_HARD_LINKS: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Makes a hard link for a project install.
fn project_hard_link(
    from_dir: &Dir,
    from: &OsStr,
    to_dir: &Dir,
    to: &OsStr,
) -> std::io::Result<()> {
    #[cfg(test)]
    if REFUSE_HARD_LINKS.with(|refuse| refuse.get()) {
        return Err(ErrorKind::Unsupported.into());
    }
    from_dir.hard_link(from, to_dir, to)
}

#[cfg(target_os = "linux")]
fn rename_without_replace_at(
    from_dir: &Dir,
    _from_path: &Path,
    from: &OsStr,
    to_dir: &Dir,
    _to_path: &Path,
    to: &OsStr,
) -> std::io::Result<()> {
    use std::ffi::CString;
    use std::os::fd::AsRawFd;
    use std::os::raw::{c_char, c_int, c_uint};
    use std::os::unix::ffi::OsStrExt;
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
    let from = CString::new(from.as_bytes()).map_err(|_| ErrorKind::InvalidInput)?;
    let to = CString::new(to.as_bytes()).map_err(|_| ErrorKind::InvalidInput)?;
    let result = unsafe {
        renameat2(
            from_dir.as_raw_fd(),
            from.as_ptr(),
            to_dir.as_raw_fd(),
            to.as_ptr(),
            RENAME_NOREPLACE,
        )
    };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(target_os = "macos")]
fn rename_without_replace_at(
    from_dir: &Dir,
    _from_path: &Path,
    from: &OsStr,
    to_dir: &Dir,
    _to_path: &Path,
    to: &OsStr,
) -> std::io::Result<()> {
    use std::ffi::CString;
    use std::os::fd::AsRawFd;
    use std::os::raw::{c_char, c_int, c_uint};
    use std::os::unix::ffi::OsStrExt;
    const RENAME_EXCL: c_uint = 0x0000_0004;
    extern "C" {
        fn renameatx_np(
            fromfd: c_int,
            from: *const c_char,
            tofd: c_int,
            to: *const c_char,
            flags: c_uint,
        ) -> c_int;
    }
    let from = CString::new(from.as_bytes()).map_err(|_| ErrorKind::InvalidInput)?;
    let to = CString::new(to.as_bytes()).map_err(|_| ErrorKind::InvalidInput)?;
    let result = unsafe {
        renameatx_np(
            from_dir.as_raw_fd(),
            from.as_ptr(),
            to_dir.as_raw_fd(),
            to.as_ptr(),
            RENAME_EXCL,
        )
    };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(windows)]
fn rename_without_replace_at(
    _from_dir: &Dir,
    from_path: &Path,
    from: &OsStr,
    _to_dir: &Dir,
    to_path: &Path,
    to: &OsStr,
) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::MoveFileExW;
    let source: Vec<u16> = from_path
        .join(from)
        .as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect();
    let target: Vec<u16> = to_path
        .join(to)
        .as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect();
    // A zero flags value refuses to replace an existing target file.
    if unsafe { MoveFileExW(source.as_ptr(), target.as_ptr(), 0) } == 0 {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
fn rename_without_replace_at(
    _from_dir: &Dir,
    _from_path: &Path,
    _from: &OsStr,
    _to_dir: &Dir,
    _to_path: &Path,
    _to: &OsStr,
) -> std::io::Result<()> {
    Err(ErrorKind::Unsupported.into())
}

fn install_new_file(temp: &Path, target: &Path) -> Result<(), String> {
    fs::hard_link(temp, target).map_err(|error| error.to_string())?;
    fs::remove_file(temp).map_err(|error| error.to_string())
}

fn atomic_registry_replace(
    target: &Path,
    contents: &[u8],
    expected_revision: Option<&str>,
) -> Result<(), String> {
    reject_symlink(target)?;
    verify_expected_revision(target, expected_revision)?;
    let parent = target
        .parent()
        .ok_or("native project entry has no parent")?;
    let parent_identity = directory_identity(parent)?;
    let temp = temporary_path(target)?;
    let result = (|| {
        let mut options = StdOpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temp).map_err(|error| error.to_string())?;
        if let Ok(metadata) = fs::metadata(target) {
            fs::set_permissions(&temp, metadata.permissions())
                .map_err(|error| error.to_string())?;
        }
        file.write_all(contents)
            .map_err(|error| error.to_string())?;
        file.sync_all().map_err(|error| error.to_string())?;
        drop(file);
        if directory_identity(parent)? != parent_identity {
            return Err("native project parent changed during write".to_string());
        }
        reject_symlink(target)?;
        verify_expected_revision(target, expected_revision)?;
        if expected_revision.is_some() {
            replace_existing(&temp, target)?;
        } else {
            install_new_file(&temp, target)?;
        }
        sync_parent(target)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

fn sync_cap_directory(_directory: &Dir) -> Result<(), String> {
    #[cfg(unix)]
    {
        _directory
            .open(".")
            .and_then(|directory| directory.sync_all())
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn project_temp_name(name: &OsStr) -> Result<OsString, String> {
    let name = name.to_str().ok_or("native project filename is invalid")?;
    Ok(OsString::from(format!(".{name}.{}.tmp", Uuid::new_v4())))
}

fn expected_child_identity(
    child: &ProjectChild,
    expected_revision: Option<&str>,
) -> Result<Option<FileIdentity>, String> {
    open_expected_child(child, expected_revision).map(|(identity, _file)| identity)
}

fn open_expected_child(
    child: &ProjectChild,
    expected_revision: Option<&str>,
) -> Result<(Option<FileIdentity>, Option<CapFile>), String> {
    let file = match open_child_file(child) {
        Ok(file) => file,
        Err(error) if error.kind() == ErrorKind::NotFound => {
            return if expected_revision.is_none() {
                Ok((None, None))
            } else {
                Err("native project write target is missing".to_string())
            };
        }
        Err(error) => return Err(error.to_string()),
    };
    let Some(expected_revision) = expected_revision else {
        return Err("native project create target already exists".to_string());
    };
    let identity = cap_file_identity(&file)?;
    let revision = revision_for_cap_file(file.try_clone().map_err(|error| error.to_string())?)?;
    if revision != expected_revision {
        return Err("native project conflict: entry changed since refresh".to_string());
    }
    Ok((Some(identity), Some(file)))
}

fn atomic_project_replace(
    session: &ProjectSession,
    relative_path: &str,
    contents: &[u8],
    expected_revision: Option<&str>,
) -> Result<(), String> {
    let child = open_child_parent(session, relative_path, expected_revision.is_none())?;
    let parent_identity = cap_dir_identity(&child.parent)?;
    let (expected_identity, expected_file) = open_expected_child(&child, expected_revision)?;
    let existing_permissions = expected_file
        .as_ref()
        .map(|file| {
            file.metadata()
                .map_err(|error| error.to_string())
                .map(|metadata| metadata.permissions())
        })
        .transpose()?;
    let temp_name = project_temp_name(&child.name)?;
    let result = (|| {
        let mut options = CapOpenOptions::new();
        options
            .write(true)
            .create_new(true)
            .follow(FollowSymlinks::No);
        #[cfg(unix)]
        {
            use cap_std::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = child
            .parent
            .open_with(&temp_name, &options)
            .map_err(|error| error.to_string())?;
        if let Some(permissions) = existing_permissions {
            file.set_permissions(permissions)
                .map_err(|error| error.to_string())?;
        }
        file.write_all(contents)
            .map_err(|error| error.to_string())?;
        file.sync_all().map_err(|error| error.to_string())?;
        drop(file);
        #[cfg(feature = "native-smoke")]
        crate::disk_gate::wait(&child.absolute, "project-staged")?;
        reopen_child_parent(session, &child)?;
        if cap_dir_identity(&child.parent)? != parent_identity {
            return Err("native project parent changed during write".to_string());
        }
        let current_identity = expected_child_identity(&child, expected_revision)?;
        if current_identity != expected_identity {
            return Err("native project entry was replaced during write".to_string());
        }
        if expected_identity.is_some() {
            child
                .parent
                .rename(&temp_name, &child.parent, &child.name)
                .map_err(|error| error.to_string())?;
        } else {
            let parent_path = child_parent_path(session, &child);
            let installed = install_without_replace(
                &child.parent,
                &parent_path,
                &temp_name,
                &child.parent,
                &parent_path,
                &child.name,
                || project_hard_link(&child.parent, &temp_name, &child.parent, &child.name),
            )
            .map_err(|error| {
                format!(
                    "native project filesystem cannot install a new file without replacement: {error}"
                )
            })?;
            if installed == Installed::Linked {
                child
                    .parent
                    .remove_file(&temp_name)
                    .map_err(|error| error.to_string())?;
            }
        }
        sync_cap_directory(&child.parent)
    })();
    drop(expected_file);
    if result.is_err() {
        let _ = child.parent.remove_file(&temp_name);
    }
    result
}

fn write_entry(
    session: &ProjectSession,
    relative_path: &str,
    contents: &[u8],
    expected_revision: Option<&str>,
    expected_kind: EntryKind,
) -> Result<ProjectEntry, NativeError> {
    relative_components(relative_path)?;
    if entry_kind(Path::new(relative_path))? != expected_kind {
        return Err("native project entry type does not match the write command".into());
    }
    let limit = if expected_kind == EntryKind::Markdown {
        MAX_MARKDOWN_BYTES
    } else {
        MAX_ASSET_BYTES
    };
    if contents.len() as u64 > limit {
        return Err(NativeError::new(
            "content_too_large",
            "native project entry exceeds its size limit",
        ));
    }
    if expected_kind == EntryKind::Markdown {
        let content = std::str::from_utf8(contents).map_err(|_| {
            NativeError::new("unsupported_content", "native Markdown entry is not UTF-8")
        })?;
        if content
            .chars()
            .any(|character| (character as u32) < 32 && !matches!(character, '\t' | '\n' | '\r'))
        {
            return Err(NativeError::new(
                "unsupported_content",
                "native Markdown entry contains binary controls",
            ));
        }
    }
    // Metadata is enough for the limits. A full snapshot reads and hashes
    // every file once for each write.
    let entries = collect_manifest(session, false)?;
    let old_size = entries
        .iter()
        .find(|entry| entry.relative_path == relative_path)
        .map(|entry| entry.size)
        .unwrap_or(0);
    if expected_revision.is_none() {
        if entries.len() >= MAX_ENTRIES {
            return Err(NativeError::new(
                "too_many_files",
                "native project has reached its entry limit",
            ));
        }
        if expected_kind == EntryKind::Markdown
            && entries
                .iter()
                .filter(|entry| entry.kind == "markdown")
                .count()
                >= MAX_MARKDOWN_FILES
        {
            return Err(NativeError::new(
                "too_many_files",
                "native project has reached its Markdown document limit",
            ));
        }
    }
    let new_total = entries
        .iter()
        .map(|entry| entry.size)
        .sum::<u64>()
        .saturating_sub(old_size)
        .checked_add(contents.len() as u64)
        .ok_or("native project snapshot size overflow")?;
    if new_total > MAX_SNAPSHOT_BYTES {
        return Err(NativeError::new(
            "content_too_large",
            "native project snapshot exceeds the 256 MiB limit",
        ));
    }
    check_other_entries(session, &entries, relative_path)?;
    atomic_project_replace(session, relative_path, contents, expected_revision)?;
    read_entry(session, relative_path)
}

/// A refresh reads every body and refuses an invalid entry. A write or a
/// rename refuses the same project. Only the entries that changed since a
/// read are read. `skip_path` is the entry of the command.
fn check_other_entries(
    session: &ProjectSession,
    entries: &[ProjectManifestEntry],
    skip_path: &str,
) -> Result<(), NativeError> {
    for entry in entries {
        if entry.relative_path != skip_path && !content_checked_before(session, entry) {
            read_entry(session, &entry.relative_path)
                .map_err(|error| other_entry_error(error, &entry.relative_path))?;
        }
    }
    Ok(())
}

/// Gives the error of the check of another entry its own code and path. The
/// saved entry is valid and did not change, so the codes of the entry itself
/// (for example `unsupported_content` or `path_changed`) do not apply. Errors
/// of the session or the root keep their code.
fn other_entry_error(error: NativeError, relative_path: &str) -> NativeError {
    match error.code {
        "unsupported_content"
        | "content_too_large"
        | "path_changed"
        | "unsupported_path"
        | "invalid_path" => NativeError::with_path(
            "project_entry_invalid",
            format!(
                "another native project entry is not valid: {}",
                error.detail
            ),
            relative_path,
        ),
        _ => error,
    }
}

fn rename_entry(
    session: &ProjectSession,
    from_path: &str,
    to_path: &str,
    expected_revision: &str,
) -> Result<ProjectEntry, NativeError> {
    relative_components(from_path)?;
    relative_components(to_path)?;
    let kind = entry_kind(Path::new(from_path))?;
    if entry_kind(Path::new(to_path))? != kind {
        return Err("native project rename must keep the entry type".into());
    }
    if from_path == to_path {
        return read_entry(session, from_path);
    }
    // Metadata first, then the bodies of the other entries that changed
    // since a read, as a write does.
    let entries = collect_manifest(session, false)?;
    check_other_entries(session, &entries, from_path)?;
    let source = open_child_parent(session, from_path, false)?;
    let target = open_child_parent(session, to_path, true)?;
    let (source_identity, source_file) = open_expected_child(&source, Some(expected_revision))?;
    let source_identity = source_identity.ok_or("native project rename source is missing")?;
    let source_file = source_file.ok_or("native project rename source is missing")?;
    let source_parent_identity = cap_dir_identity(&source.parent)?;
    let target_parent_identity = cap_dir_identity(&target.parent)?;
    if let Some((target_identity, _)) = child_state(&target)? {
        if target_identity == source_identity && source_parent_identity == target_parent_identity {
            reopen_child_parent(session, &source)?;
            reopen_child_parent(session, &target)?;
            source
                .parent
                .rename(&source.name, &target.parent, &target.name)
                .map_err(|error| error.to_string())?;
            sync_cap_directory(&source.parent)?;
            drop(source_file);
            return read_entry(session, to_path);
        }
        return Err("native project create target already exists".into());
    }
    reopen_child_parent(session, &source)?;
    reopen_child_parent(session, &target)?;
    if cap_dir_identity(&source.parent)? != source_parent_identity
        || cap_dir_identity(&target.parent)? != target_parent_identity
        || expected_child_identity(&source, Some(expected_revision))?
            != Some(source_identity.clone())
        || child_state(&target)?.is_some()
    {
        return Err("native project path changed during rename".into());
    }
    let installed = install_without_replace(
        &source.parent,
        &child_parent_path(session, &source),
        &source.name,
        &target.parent,
        &child_parent_path(session, &target),
        &target.name,
        || project_hard_link(&source.parent, &source.name, &target.parent, &target.name),
    )
    .map_err(|error| {
        format!("native project filesystem cannot rename without replacement: {error}")
    })?;
    if installed == Installed::Renamed {
        // The no-replace rename already moved the entry. Only the directory
        // entries remain to be made durable.
        drop(source_file);
        sync_cap_directory(&source.parent)?;
        if source_parent_identity != target_parent_identity {
            sync_cap_directory(&target.parent)?;
        }
        return read_entry(session, to_path);
    }
    let result = (|| {
        reopen_child_parent(session, &source)?;
        reopen_child_parent(session, &target)?;
        if expected_child_identity(&source, Some(expected_revision))?
            != Some(source_identity.clone())
            || child_state(&target)?.map(|state| state.0) != Some(source_identity.clone())
        {
            return Err("native project source changed during rename".to_string());
        }
        if cap_dir_identity(&source.parent)? != source_parent_identity
            || cap_dir_identity(&target.parent)? != target_parent_identity
        {
            return Err("native project parent changed during rename".to_string());
        }
        source
            .parent
            .remove_file(&source.name)
            .map_err(|error| error.to_string())?;
        sync_cap_directory(&source.parent)?;
        if source_parent_identity != target_parent_identity {
            sync_cap_directory(&target.parent)?;
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = target.parent.remove_file(&target.name);
    }
    drop(source_file);
    result?;
    read_entry(session, to_path)
}

#[cfg(feature = "native-smoke")]
fn smoke_project_root() -> Option<PathBuf> {
    std::env::var_os("MDSH_NATIVE_PROJECT_ROOT")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

fn pick_project_root(app: &tauri::AppHandle) -> Result<Option<PathBuf>, String> {
    #[cfg(feature = "native-smoke")]
    if let Some(path) = smoke_project_root() {
        return Ok(Some(path));
    }
    app.dialog()
        .file()
        .blocking_pick_folder()
        .map(|path| path.into_path().map_err(|error| error.to_string()))
        .transpose()
}

#[tauri::command]
pub async fn project_pick_root(
    app: tauri::AppHandle,
    projects: tauri::State<'_, ProjectStore>,
) -> Result<Option<ProjectSnapshot>, NativeError> {
    let Some(path) = pick_project_root(&app)? else {
        return Ok(None);
    };
    let (token, session) = projects.selected_root(path)?;
    snapshot(token, session).map(Some)
}

#[tauri::command]
pub async fn project_open_root(
    projects: tauri::State<'_, ProjectStore>,
    root_id: String,
) -> Result<ProjectSnapshot, NativeError> {
    let (token, session) = projects.open(&root_id)?;
    tauri::async_runtime::spawn_blocking(move || snapshot(token, session))
        .await
        .map_err(|error| NativeError::task_failed(error.to_string()))?
}

#[tauri::command]
pub async fn project_refresh(
    projects: tauri::State<'_, ProjectStore>,
    token: String,
) -> Result<ProjectSnapshot, NativeError> {
    let session = projects.resolve(&token)?;
    tauri::async_runtime::spawn_blocking(move || snapshot(token, session))
        .await
        .map_err(|error| NativeError::task_failed(error.to_string()))?
}

#[tauri::command]
pub async fn project_manifest(
    projects: tauri::State<'_, ProjectStore>,
    token: String,
    verified: Option<bool>,
) -> Result<ProjectManifest, NativeError> {
    #[cfg(feature = "native-smoke")]
    smoke_calls::MANIFEST.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let session = projects.resolve(&token)?;
    tauri::async_runtime::spawn_blocking(move || {
        manifest(token, session, verified.unwrap_or(false))
    })
    .await
    .map_err(|error| NativeError::task_failed(error.to_string()))?
}

#[tauri::command]
pub async fn project_read(
    projects: tauri::State<'_, ProjectStore>,
    token: String,
    relative_path: String,
) -> Result<ProjectEntry, NativeError> {
    #[cfg(feature = "native-smoke")]
    smoke_calls::READ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let session = projects.resolve(&token)?;
    tauri::async_runtime::spawn_blocking(move || read_entry(&session, &relative_path))
        .await
        .map_err(|error| NativeError::task_failed(error.to_string()))?
}

#[cfg(feature = "native-smoke")]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSmokeCalls {
    manifest: u64,
    read: u64,
}

/// Read-only counters for the native smoke refresh-cost checks.
#[cfg(feature = "native-smoke")]
#[tauri::command]
pub fn project_smoke_calls() -> ProjectSmokeCalls {
    ProjectSmokeCalls {
        manifest: smoke_calls::MANIFEST.load(std::sync::atomic::Ordering::Relaxed),
        read: smoke_calls::READ.load(std::sync::atomic::Ordering::Relaxed),
    }
}

#[tauri::command]
pub async fn project_write_text(
    projects: tauri::State<'_, ProjectStore>,
    token: String,
    relative_path: String,
    content: String,
    expected_revision: Option<String>,
) -> Result<ProjectEntry, NativeError> {
    let session = projects.resolve(&token)?;
    tauri::async_runtime::spawn_blocking(move || {
        write_entry(
            &session,
            &relative_path,
            content.as_bytes(),
            expected_revision.as_deref(),
            EntryKind::Markdown,
        )
    })
    .await
    .map_err(|error| NativeError::task_failed(error.to_string()))?
}

#[tauri::command]
pub async fn project_write_asset(
    projects: tauri::State<'_, ProjectStore>,
    token: String,
    relative_path: String,
    contents: Vec<u8>,
    expected_revision: Option<String>,
) -> Result<ProjectEntry, NativeError> {
    let session = projects.resolve(&token)?;
    tauri::async_runtime::spawn_blocking(move || {
        write_entry(
            &session,
            &relative_path,
            &contents,
            expected_revision.as_deref(),
            EntryKind::Asset,
        )
    })
    .await
    .map_err(|error| NativeError::task_failed(error.to_string()))?
}

#[tauri::command]
pub async fn project_rename(
    projects: tauri::State<'_, ProjectStore>,
    token: String,
    from_path: String,
    to_path: String,
    expected_revision: String,
) -> Result<ProjectEntry, NativeError> {
    let session = projects.resolve(&token)?;
    tauri::async_runtime::spawn_blocking(move || {
        rename_entry(&session, &from_path, &to_path, &expected_revision)
    })
    .await
    .map_err(|error| NativeError::task_failed(error.to_string()))?
}

#[tauri::command]
pub async fn project_locate(
    projects: tauri::State<'_, ProjectStore>,
    paths: Vec<String>,
) -> Result<Vec<Option<ProjectLocation>>, NativeError> {
    Ok(projects.locate(&paths)?)
}

#[tauri::command]
pub async fn project_revoke(
    projects: tauri::State<'_, ProjectStore>,
    token: String,
) -> Result<(), NativeError> {
    projects.revoke(&token)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TemporaryProject {
        path: PathBuf,
    }

    impl Drop for TemporaryProject {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    fn temporary_project() -> TemporaryProject {
        let path = std::env::temp_dir().join(format!("mdsh-projects-{}", Uuid::new_v4()));
        fs::create_dir_all(path.join("notes")).expect("create temporary project");
        let path = path.canonicalize().expect("canonicalize temporary project");
        TemporaryProject { path }
    }

    fn session(project: &TemporaryProject) -> ProjectSession {
        ProjectSession {
            root_id: "test-root".to_string(),
            path: project.path.clone(),
            identity: directory_identity(&project.path).expect("read root identity"),
        }
    }

    /// A file that the user opens alone can also belong to an approved folder.
    /// The result must name the exact file, or the frontend makes two
    /// documents, or joins two different files.
    #[test]
    fn locate_maps_only_files_inside_an_approved_root() {
        let project = temporary_project();
        let registry = temporary_project();
        let store = ProjectStore::default();
        store
            .set_registry(registry.path.join("roots.json"))
            .expect("set registry");
        let (_, outer) = store
            .selected_root(project.path.clone())
            .expect("approve the outer root");
        // The webview sends display paths, without the Windows verbatim prefix.
        let shown = PathBuf::from(display_path(&project.path));
        let inside = shown.join("notes").join("guide.md");
        let sibling = PathBuf::from(format!("{}-copy", shown.display())).join("guide.md");
        let paths = [
            shown.join("README.md"),
            inside.clone(),
            sibling,
            shown.join("notes").join("..").join("README.md"),
            shown.clone(),
            PathBuf::from("notes/guide.md"),
        ]
        .map(|path| path.to_string_lossy().into_owned());

        let found = store.locate(&paths).expect("locate paths");
        let relative = found
            .iter()
            .map(|entry| entry.as_ref().map(|entry| entry.relative_path.as_str()))
            .collect::<Vec<_>>();
        assert_eq!(
            relative,
            [
                Some("README.md"),
                Some("notes/guide.md"),
                None,
                None,
                None,
                None
            ]
        );
        assert_eq!(found[0].as_ref().unwrap().root_id, outer.root_id);

        // The deepest approved folder owns the file.
        let (token, nested) = store
            .selected_root(project.path.join("notes"))
            .expect("approve the nested root");
        let found = store.locate(&paths[1..2]).expect("locate the nested path");
        let entry = found[0].as_ref().expect("nested entry");
        assert_eq!(entry.root_id, nested.root_id);
        assert_eq!(entry.relative_path, "guide.md");

        // A revoked folder owns nothing.
        store.revoke(&token).expect("revoke the nested root");
        let found = store.locate(&paths[1..2]).expect("locate after revoke");
        assert_eq!(found[0].as_ref().unwrap().root_id, outer.root_id);
    }

    /// A refresh reads every body and refuses a project with an invalid
    /// note. A write must refuse the same project, so that a save never
    /// succeeds in a project that the next refresh cannot load.
    #[test]
    fn a_write_refuses_what_a_refresh_refuses() {
        let project = temporary_project();
        let notes = project.path.join("notes");
        fs::write(notes.join("start.md"), "# Start\n").expect("write a valid note");
        fs::write(notes.join("binary.md"), b"\xff\xfe").expect("write a note that is not UTF-8");
        let project_session = session(&project);

        assert_eq!(
            error_code(collect_snapshot(&project_session)),
            "unsupported_content"
        );
        assert_eq!(
            error_code(write_markdown(&project_session, "notes/new.md", b"# New\n")),
            "project_entry_invalid"
        );
        assert!(!notes.join("new.md").exists());

        fs::write(notes.join("binary.md"), "# Repaired\n").expect("repair the note");
        write_markdown(&project_session, "notes/new.md", b"# New\n").expect("write a new note");
        collect_snapshot(&project_session).expect("refresh the project");
    }

    /// An invalid other note blocks the write. The error must not blame the
    /// saved note: it uses its own code and names the invalid note.
    #[test]
    fn a_write_blocked_by_another_note_names_that_note() {
        let project = temporary_project();
        let notes = project.path.join("notes");
        fs::write(notes.join("x.md"), b"\xff\xfe").expect("write a note that is not UTF-8");
        let project_session = session(&project);

        let error = write_markdown(&project_session, "notes/a.md", b"# A\n")
            .err()
            .expect("the write must fail");
        assert_eq!(error.code, "project_entry_invalid");
        let payload = serde_json::to_value(&error).expect("serialize the error");
        assert_eq!(payload["path"], "notes/x.md");
        assert!(!notes.join("a.md").exists());
    }

    /// A rename follows the rule of a write: it refuses a project that a
    /// refresh refuses, and names the invalid note.
    #[test]
    fn a_rename_refuses_what_a_refresh_refuses() {
        let project = temporary_project();
        let notes = project.path.join("notes");
        let project_session = session(&project);
        let start = write_markdown(&project_session, "notes/start.md", b"# Start\n")
            .expect("write a valid note");
        fs::write(notes.join("x.md"), b"\xff\xfe").expect("write a note that is not UTF-8");

        let error = rename_entry(
            &project_session,
            "notes/start.md",
            "notes/moved.md",
            &start.revision,
        )
        .err()
        .expect("the rename must fail");
        assert_eq!(error.code, "project_entry_invalid");
        assert_eq!(error.path.as_deref(), Some("notes/x.md"));
        assert!(notes.join("start.md").exists());
        assert!(!notes.join("moved.md").exists());

        fs::write(notes.join("x.md"), "# Repaired\n").expect("repair the note");
        rename_entry(
            &project_session,
            "notes/start.md",
            "notes/moved.md",
            &start.revision,
        )
        .expect("rename the note");
    }

    /// A change of another note during the check is not a change of the
    /// saved note. The error must not tell the user to select the saved note
    /// again.
    #[test]
    fn another_note_that_changes_during_the_check_is_not_a_path_change() {
        let error = other_entry_error(
            NativeError::from("native project entry changed during read"),
            "notes/x.md",
        );
        assert_eq!(error.code, "project_entry_invalid");
        let payload = serde_json::to_value(&error).expect("serialize the error");
        assert_eq!(payload["path"], "notes/x.md");

        let session_error = other_entry_error(
            NativeError::new(
                "capability_expired",
                "invalid or expired native project root",
            ),
            "notes/x.md",
        );
        assert_eq!(session_error.code, "capability_expired");
    }

    /// The check of the other notes must not read every body for each write.
    /// A file that a refresh accepted, with the same identity, size and
    /// modification time, is not read again.
    #[test]
    fn a_write_reads_only_the_notes_that_changed_since_the_refresh() {
        let project = temporary_project();
        let note = project.path.join("notes").join("start.md");
        fs::write(&note, "# Start\n").expect("write a valid note");
        let project_session = session(&project);
        collect_snapshot(&project_session).expect("refresh the project");

        // Same identity, size and time, invalid body: a read would refuse it.
        let modified = fs::metadata(&note)
            .expect("read the metadata")
            .modified()
            .expect("read the time");
        fs::write(&note, b"\xff\xfe\xff\xfe\xff\xfe\xff\xfe").expect("rewrite the note");
        let file = fs::OpenOptions::new()
            .write(true)
            .open(&note)
            .expect("open the note");
        file.set_modified(modified).expect("restore the time");
        drop(file);
        write_markdown(&project_session, "notes/first.md", b"# First\n")
            .expect("the unchanged note is not read again");

        // A different size is a change, so the write reads the note again.
        fs::write(&note, b"\xff\xfe").expect("change the note");
        assert_eq!(
            error_code(write_markdown(
                &project_session,
                "notes/second.md",
                b"# Second\n"
            )),
            "project_entry_invalid"
        );
    }

    fn refused_link() -> std::io::Result<()> {
        // FAT, exFAT and many network shares refuse hard links.
        Err(std::io::Error::from(ErrorKind::Unsupported))
    }

    #[test]
    fn install_falls_back_to_a_rename_when_the_volume_refuses_hard_links() {
        let project = temporary_project();
        let root = Dir::open_ambient_dir(&project.path, ambient_authority()).expect("open root");
        root.write(".new.md.tmp", "# New\n")
            .expect("write the temporary file");
        let installed = install_without_replace(
            &root,
            &project.path,
            OsStr::new(".new.md.tmp"),
            &root,
            &project.path,
            OsStr::new("new.md"),
            refused_link,
        )
        .expect("install the new file");
        assert_eq!(installed, Installed::Renamed);
        assert!(!project.path.join(".new.md.tmp").exists());
        assert_eq!(
            fs::read_to_string(project.path.join("new.md")).expect("read the new file"),
            "# New\n"
        );

        let notes = root.open_dir("notes").expect("open the notes folder");
        root.write(".moved.md.tmp", "# Moved\n")
            .expect("write the second file");
        install_without_replace(
            &root,
            &project.path,
            OsStr::new(".moved.md.tmp"),
            &notes,
            &project.path.join("notes"),
            OsStr::new("moved.md"),
            refused_link,
        )
        .expect("move the file into another folder");
        assert_eq!(
            fs::read_to_string(project.path.join("notes").join("moved.md"))
                .expect("read the moved file"),
            "# Moved\n"
        );
    }

    #[test]
    fn install_fallback_never_replaces_an_existing_file() {
        let project = temporary_project();
        let root = Dir::open_ambient_dir(&project.path, ambient_authority()).expect("open root");
        root.write("kept.md", "# Keep\n")
            .expect("write the existing file");
        root.write(".kept.md.tmp", "# Other\n")
            .expect("write the temporary file");
        let error = install_without_replace(
            &root,
            &project.path,
            OsStr::new(".kept.md.tmp"),
            &root,
            &project.path,
            OsStr::new("kept.md"),
            refused_link,
        )
        .expect_err("an existing file must stay");
        assert_eq!(error.kind(), ErrorKind::AlreadyExists);
        assert_eq!(
            fs::read_to_string(project.path.join("kept.md")).expect("read the kept file"),
            "# Keep\n"
        );
        assert_eq!(
            fs::read_to_string(project.path.join(".kept.md.tmp")).expect("read the source"),
            "# Other\n"
        );
    }

    fn error_code<T>(result: Result<T, NativeError>) -> &'static str {
        match result {
            Ok(_) => panic!("the call must fail"),
            Err(error) => error.code,
        }
    }

    fn write_markdown(
        project_session: &ProjectSession,
        relative_path: &str,
        contents: &[u8],
    ) -> Result<ProjectEntry, NativeError> {
        write_entry(
            project_session,
            relative_path,
            contents,
            None,
            EntryKind::Markdown,
        )
    }

    /// The frontend selects its message by code. The code must come from the
    /// source of the error, not from the English text of the message.
    #[test]
    fn project_limit_and_content_errors_carry_typed_codes() {
        let project = temporary_project();
        let project_session = session(&project);
        let too_large = vec![b'a'; usize::try_from(MAX_MARKDOWN_BYTES).unwrap() + 1];
        assert_eq!(
            error_code(write_markdown(&project_session, "big.md", &too_large)),
            "content_too_large"
        );
        assert_eq!(
            error_code(write_markdown(&project_session, "bad.md", b"\xff")),
            "unsupported_content"
        );
        assert_eq!(
            error_code(write_markdown(&project_session, "control.md", b"a\x01")),
            "unsupported_content"
        );

        let notes = project.path.join("notes");
        for index in 0..MAX_MARKDOWN_FILES {
            fs::write(notes.join(format!("{index}.md")), "").expect("write a note");
        }
        assert_eq!(
            error_code(write_markdown(&project_session, "one-more.md", b"# More\n")),
            "too_many_files"
        );
        fs::write(notes.join("extra.md"), "").expect("write one note too many");
        assert_eq!(
            error_code(collect_manifest(&project_session, false)),
            "too_many_files"
        );
        assert_eq!(
            error_code(collect_snapshot(&project_session)),
            "too_many_files"
        );
        fs::remove_file(notes.join("extra.md")).expect("remove the extra note");

        for index in 0..(MAX_ENTRIES - MAX_MARKDOWN_FILES) {
            fs::write(notes.join(format!("{index}.png")), "").expect("write an asset");
        }
        assert_eq!(
            error_code(write_entry(
                &project_session,
                "one-more.png",
                b"",
                None,
                EntryKind::Asset
            )),
            "too_many_files"
        );
        fs::write(notes.join("extra.png"), "").expect("write one entry too many");
        assert_eq!(
            error_code(collect_manifest(&project_session, false)),
            "too_many_files"
        );
    }

    #[test]
    fn a_failed_fallback_keeps_the_hard_link_error() {
        let project = temporary_project();
        let root = Dir::open_ambient_dir(&project.path, ambient_authority()).expect("open root");
        // The source is missing, so the fallback rename also fails.
        let error = install_without_replace(
            &root,
            &project.path,
            OsStr::new(".missing.md.tmp"),
            &root,
            &project.path,
            OsStr::new("missing.md"),
            || {
                Err(std::io::Error::new(
                    ErrorKind::PermissionDenied,
                    "link refused for this test",
                ))
            },
        )
        .expect_err("both mechanisms fail");
        assert_eq!(error.kind(), ErrorKind::NotFound);
        let message = error.to_string();
        assert!(
            message.contains("link refused for this test"),
            "the hard link error is missing: {message}"
        );
        assert!(
            message.contains("no-replace rename"),
            "the rename error is missing: {message}"
        );
    }

    /// Makes every project hard link in this thread fail until it is dropped.
    struct RefusedHardLinks;

    impl RefusedHardLinks {
        fn new() -> Self {
            REFUSE_HARD_LINKS.with(|refuse| refuse.set(true));
            Self
        }
    }

    impl Drop for RefusedHardLinks {
        fn drop(&mut self) {
            REFUSE_HARD_LINKS.with(|refuse| refuse.set(false));
        }
    }

    fn nested_path(project: &TemporaryProject, components: &[&str]) -> PathBuf {
        // Join each component. A verbatim Windows path does not accept "/".
        components
            .iter()
            .fold(project.path.clone(), |path, component| path.join(component))
    }

    #[test]
    fn writes_and_renames_work_when_the_volume_refuses_hard_links() {
        let project = temporary_project();
        let project_session = session(&project);
        let _refused = RefusedHardLinks::new();

        let root = write_entry(
            &project_session,
            "root.md",
            b"# Root\n",
            None,
            EntryKind::Markdown,
        )
        .expect("create a note at the root");
        let nested = write_entry(
            &project_session,
            "notes/deep/nested.md",
            b"# Nested\n",
            None,
            EntryKind::Markdown,
        )
        .expect("create a note in a new nested folder");
        assert_eq!(
            fs::read_to_string(nested_path(&project, &["notes", "deep", "nested.md"]))
                .expect("read the nested note"),
            "# Nested\n"
        );

        rename_entry(
            &project_session,
            "notes/deep/nested.md",
            "moved.md",
            &nested.revision,
        )
        .expect("move the nested note to the root");
        rename_entry(
            &project_session,
            "root.md",
            "notes/deep/root.md",
            &root.revision,
        )
        .expect("move the root note into the nested folder");
        assert!(!nested_path(&project, &["root.md"]).exists());
        assert!(!nested_path(&project, &["notes", "deep", "nested.md"]).exists());
        assert_eq!(
            fs::read_to_string(nested_path(&project, &["moved.md"])).expect("read moved.md"),
            "# Nested\n"
        );
        assert_eq!(
            fs::read_to_string(nested_path(&project, &["notes", "deep", "root.md"]))
                .expect("read the moved root note"),
            "# Root\n"
        );
        let names: Vec<_> = fs::read_dir(nested_path(&project, &["notes", "deep"]))
            .expect("list the nested folder")
            .map(|entry| entry.expect("read an entry").file_name())
            .collect();
        assert_eq!(names, vec![OsString::from("root.md")]);
    }

    #[test]
    fn the_parent_path_names_the_parent_handle() {
        let project = temporary_project();
        let project_session = session(&project);
        for relative in ["root.md", "notes/deep/nested.md"] {
            let child = open_child_parent(&project_session, relative, true)
                .expect("open the parent folder");
            let parent_path = child_parent_path(&project_session, &child);
            assert!(
                directory_identity(&parent_path).expect("read the path identity")
                    == cap_dir_identity(&child.parent).expect("read the handle identity"),
                "{relative}"
            );
        }
    }

    /// The Windows fallback is the only one that takes paths. This proves the
    /// paths from `child_parent_path` reach `MoveFileExW` correctly.
    #[cfg(windows)]
    #[test]
    fn windows_fallback_moves_through_the_parent_paths() {
        let project = temporary_project();
        let project_session = session(&project);
        for (relative, components) in [
            ("root.md", vec!["root.md"]),
            ("notes/deep/nested.md", vec!["notes", "deep", "nested.md"]),
        ] {
            let child = open_child_parent(&project_session, relative, true)
                .expect("open the parent folder");
            let parent_path = child_parent_path(&project_session, &child);
            child
                .parent
                .write(".staged.tmp", relative)
                .expect("write the staged file");
            let installed = install_without_replace(
                &child.parent,
                &parent_path,
                OsStr::new(".staged.tmp"),
                &child.parent,
                &parent_path,
                &child.name,
                refused_link,
            )
            .expect("install through MoveFileExW");
            assert_eq!(installed, Installed::Renamed);
            assert_eq!(
                fs::read_to_string(nested_path(&project, &components)).expect("read the file"),
                relative
            );

            child
                .parent
                .write(".staged.tmp", "other")
                .expect("write a second staged file");
            let error = install_without_replace(
                &child.parent,
                &parent_path,
                OsStr::new(".staged.tmp"),
                &child.parent,
                &parent_path,
                &child.name,
                refused_link,
            )
            .expect_err("MoveFileExW must not replace the file");
            assert_eq!(error.kind(), ErrorKind::AlreadyExists);
            assert_eq!(
                fs::read_to_string(nested_path(&project, &components)).expect("read the file"),
                relative
            );
        }
    }

    /// The macOS fallback takes directory handles. The paths are wrong on
    /// purpose: a pass proves that `renameatx_np` does not use them.
    #[cfg(target_os = "macos")]
    #[test]
    fn macos_exclusive_rename_moves_and_never_replaces() {
        let project = temporary_project();
        let root = Dir::open_ambient_dir(&project.path, ambient_authority()).expect("open root");
        let notes = root.open_dir("notes").expect("open the notes folder");
        let unused = Path::new("/nonexistent-deckmark-path");

        root.write("a.md", "# A\n").expect("write a.md");
        rename_without_replace_at(
            &root,
            unused,
            OsStr::new("a.md"),
            &notes,
            unused,
            OsStr::new("a.md"),
        )
        .expect("move a.md into notes");
        assert!(!project.path.join("a.md").exists());
        assert_eq!(
            fs::read_to_string(project.path.join("notes").join("a.md")).expect("read a.md"),
            "# A\n"
        );

        root.write("b.md", "# B\n").expect("write b.md");
        notes
            .write("b.md", "# Kept\n")
            .expect("write the existing b.md");
        let error = rename_without_replace_at(
            &root,
            unused,
            OsStr::new("b.md"),
            &notes,
            unused,
            OsStr::new("b.md"),
        )
        .expect_err("RENAME_EXCL must refuse an existing target");
        assert_eq!(error.kind(), ErrorKind::AlreadyExists);
        assert_eq!(
            fs::read_to_string(project.path.join("notes").join("b.md")).expect("read kept b.md"),
            "# Kept\n"
        );
        assert_eq!(
            fs::read_to_string(project.path.join("b.md")).expect("read source b.md"),
            "# B\n"
        );
    }

    // APFS and HFS+ refuse a name that is not UTF-8 (EILSEQ), so such an entry
    // cannot exist on macOS. The case is real on Linux file systems.
    #[cfg(all(unix, not(target_os = "macos")))]
    #[test]
    fn a_name_that_is_not_utf8_does_not_block_the_project() {
        use std::os::unix::ffi::OsStrExt;

        let project = temporary_project();
        fs::write(project.path.join("notes").join("start.md"), "# Start\n")
            .expect("write a valid note");
        let latin1 = std::ffi::OsStr::from_bytes(b"caf\xe9.md");
        fs::write(project.path.join("notes").join(latin1), "# Latin-1\n")
            .expect("write a note with a Latin-1 name");
        let latin1_folder = project
            .path
            .join(std::ffi::OsStr::from_bytes(b"d\xe9j\xe0"));
        fs::create_dir_all(&latin1_folder).expect("create a folder with a Latin-1 name");
        fs::write(latin1_folder.join("inside.md"), "# Inside\n")
            .expect("write a note in the Latin-1 folder");
        let project_session = session(&project);

        let snapshot = collect_snapshot(&project_session).expect("read the snapshot");
        let paths: Vec<_> = snapshot
            .iter()
            .map(|entry| entry.relative_path.as_str())
            .collect();
        assert_eq!(paths, vec!["notes/start.md"]);
        let manifest = collect_manifest(&project_session, false).expect("read the manifest");
        assert_eq!(manifest.len(), 1);
    }

    #[test]
    fn revoke_rejects_an_expired_token_with_a_typed_code() {
        let store = ProjectStore::default();
        let error = store.revoke("missing-token").expect_err("revoke must fail");
        assert_eq!(error.code, "capability_expired");
    }

    #[test]
    fn verified_manifest_detects_same_size_and_mtime_rewrite() {
        let project = temporary_project();
        let note = project.path.join("notes").join("start.md");
        fs::write(&note, "# Before\n").expect("write first content");
        let project_session = session(&project);

        let plain_before = collect_manifest(&project_session, false).expect("read plain manifest");
        assert!(plain_before[0].revision.is_none());
        let verified_before =
            collect_manifest(&project_session, true).expect("read verified manifest");
        let first_revision = verified_before[0]
            .revision
            .clone()
            .expect("verified manifest has a revision");

        let original = fs::metadata(&note).expect("read original metadata");
        let original_mtime = original.modified().expect("read original mtime");
        fs::write(&note, "# After!\n").expect("write replacement content");
        let file = fs::OpenOptions::new()
            .write(true)
            .open(&note)
            .expect("open replacement for timestamp");
        file.set_modified(original_mtime)
            .expect("restore original mtime");
        drop(file);

        let replaced = fs::metadata(&note).expect("read replacement metadata");
        assert_eq!(replaced.len(), original.len());
        assert_eq!(
            replaced.modified().expect("read replacement mtime"),
            original_mtime
        );

        let plain_after = collect_manifest(&project_session, false).expect("read plain manifest");
        assert_eq!(plain_after[0].size, plain_before[0].size);
        assert_eq!(plain_after[0].mtime_ms, plain_before[0].mtime_ms);
        assert_eq!(plain_after[0].first, plain_before[0].first);
        assert_eq!(plain_after[0].second, plain_before[0].second);
        assert!(plain_after[0].revision.is_none());

        let verified_after =
            collect_manifest(&project_session, true).expect("read verified manifest");
        assert_ne!(
            verified_after[0].revision.as_deref(),
            Some(first_revision.as_str())
        );
    }
}
