//! Path authorization for the MCP file tools.
//!
//! The rules mirror the deprecated Node server in `bin/deckmark-mcp.mjs`:
//! a relative path must resolve inside one approved root, sensitive paths
//! are excluded, and every read repeats the decision on the opened object.

use regex::Regex;
use std::fs::{self, File, OpenOptions};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub const MAX_FILE_BYTES: u64 = 1024 * 1024;
pub const MAX_FILES: usize = 500;
pub const MAX_DIRECTORIES: usize = 5000;
pub const MAX_DEPTH: usize = 64;
pub const MAX_VISITED: usize = 20000;
pub const MAX_TOTAL_TEXT_BYTES: usize = 8 * 1024 * 1024;
pub const MAX_ISSUES: usize = 1000;
pub const MAX_REQUEST_BYTES: usize = 1024 * 1024;
pub const MAX_PATCH_INPUT_CHARS: usize = 256 * 1024;
pub const MAX_INLINE_PATCH_BYTES: usize = 256 * 1024;
pub const REQUEST_DEADLINE_MS: u64 = 10_000;

/// One authorization failure. The code is part of the tool contract.
#[derive(Debug)]
pub struct PathError {
    pub code: &'static str,
    pub message: String,
}

impl PathError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

impl std::fmt::Display for PathError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for PathError {}

fn sensitive_patterns() -> &'static [Regex] {
    static PATTERNS: OnceLock<Vec<Regex>> = OnceLock::new();
    PATTERNS.get_or_init(|| {
        [
            r"(?i)(^|/)\.env(\.|$)",
            r"(?i)(^|/)\.git(/|$)",
            r"(?i)(^|/)id_(rsa|ed25519|ecdsa|dsa)(\.|$)",
            r"(?i)\.(pem|key|p12|pfx|jks|keystore)$",
            r"(?i)(^|/)\.ssh(/|$)",
            r"(?i)(^|/)\.gnupg(/|$)",
            r"(?i)(^|/)\.aws(/|$)",
            r"(?i)(^|/)\.azure(/|$)",
            r"(?i)(^|/)\.kube(/|$)",
            r"(?i)(^|/)\.docker(/|$)",
            r"(?i)(^|/)\.config/gcloud(/|$)",
            r"(?i)(^|/)\.config/gh(/|$)",
            r"(?i)(^|/)\.config/containers(/|$)",
            r"(?i)(^|/)\.config/azure(/|$)",
            r"(?i)(^|/)\.config/git/credentials$",
            r"(?i)(^|/)\.netrc$",
            r"(?i)(^|/)_netrc$",
            r"(?i)(^|/)\.pypirc$",
            r"(?i)(^|/)\.git-credentials$",
            r"(?i)(^|/)\.npmrc$",
            r"(?i)(^|/)\.yarnrc\.yml$",
            r"(?i)(^|/)\.vault-token$",
            r"(?i)(^|/)\.pgpass$",
            r"(?i)(^|/)\.my\.cnf$",
            r"(?i)(^|/)\.htpasswd$",
            r"(?i)(^|/)\.terraformrc$",
            r"(?i)(^|/)\.cargo/credentials(\.toml)?$",
            r"(?i)(^|/)\.gem/credentials$",
            r"(?i)(^|/)\.password-store(/|$)",
            r"(?i)(^|/)\.m2/settings(-security)?\.xml$",
        ]
        .iter()
        .map(|pattern| Regex::new(pattern).expect("sensitive pattern compiles"))
        .collect()
    })
}

/// Returns true when the path names a credential store. The list keeps
/// ordinary source and configuration files readable, so it names credential
/// stores and not every `.json`, `.toml` or `.yml` file.
pub fn is_sensitive_path(path: &str) -> bool {
    let normalized = path.replace('\\', "/");
    sensitive_patterns()
        .iter()
        .any(|pattern| pattern.is_match(&normalized))
}

/// The text extensions the read and search tools accept.
pub const TEXT_EXTENSIONS: &[&str] = &[
    "md", "markdown", "mdx", "txt", "json", "js", "mjs", "ts", "py", "rs", "sh", "css", "html",
    "yml", "yaml", "toml",
];

pub fn extension_of(path: &Path) -> String {
    path.extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default()
}

pub fn is_text_path(path: &Path) -> bool {
    TEXT_EXTENSIONS.contains(&extension_of(path).as_str())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileKind {
    Pdf,
    Image,
    Note,
    Code,
    Binary,
}

impl FileKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            FileKind::Pdf => "pdf",
            FileKind::Image => "image",
            FileKind::Note => "note",
            FileKind::Code => "code",
            FileKind::Binary => "binary",
        }
    }
}

pub fn classify(path: &Path) -> FileKind {
    let extension = extension_of(path);
    if extension == "pdf" {
        return FileKind::Pdf;
    }
    if ["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp"].contains(&extension.as_str()) {
        return FileKind::Image;
    }
    if ["md", "markdown", "mdx"].contains(&extension.as_str()) {
        return FileKind::Note;
    }
    if extension == "txt" || TEXT_EXTENSIONS.contains(&extension.as_str()) {
        return FileKind::Code;
    }
    FileKind::Binary
}

/// An approved root pinned by identity. The approval is a
/// property of the directory object, not of the path text: a root replaced by
/// a symlink, renamed, or recreated at the same path refuses on the next
/// call.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct PinnedRoot {
    /// The canonical path at approval time.
    pub path: PathBuf,
    #[serde(flatten)]
    pub identity: FileIdentity,
}

impl PinnedRoot {
    /// Pins one directory: canonicalizes it and records its identity.
    pub fn pin(path: &Path) -> Result<Self, PathError> {
        let real = fs::canonicalize(path).map_err(|_| {
            PathError::new(
                "usage",
                format!("Root directory does not exist: {}", path.display()),
            )
        })?;
        if !real.is_dir() {
            return Err(PathError::new(
                "usage",
                format!("Not a directory: {}", path.display()),
            ));
        }
        #[cfg(unix)]
        let identity = identity_of_path(&real).map_err(|error| {
            PathError::new(
                "usage",
                format!("Cannot read the identity of the root: {error}"),
            )
        })?;
        #[cfg(windows)]
        let identity = identity_of_path(&real)
            .ok_or_else(|| PathError::new("usage", "Cannot read the identity of the root"))?;
        Ok(Self {
            path: real,
            identity,
        })
    }

    /// Re-verifies the pin. Returns the canonical path when the directory is
    /// still the approved object; refuses when the path now resolves
    /// elsewhere or the identity changed.
    pub fn verify(&self) -> Result<PathBuf, PathError> {
        let real = fs::canonicalize(&self.path).map_err(|_| {
            PathError::new(
                "root-changed",
                "The approved root no longer exists at its approved path",
            )
        })?;
        if real != self.path {
            return Err(PathError::new(
                "root-changed",
                "The approved root path now resolves to a different object",
            ));
        }
        #[cfg(unix)]
        let current_identity = identity_of_path(&real)
            .map_err(|_| PathError::new("root-changed", "The approved root cannot be read"))?;
        #[cfg(windows)]
        let current_identity = identity_of_path(&real)
            .ok_or_else(|| PathError::new("root-changed", "The approved root cannot be stat-ed"))?;
        if !self.identity.matches(&current_identity) {
            return Err(PathError::new(
                "root-changed",
                "The approved root was replaced by a different directory",
            ));
        }
        Ok(real)
    }
}

/// The approved roots, canonicalized and deduplicated, at most eight. Each
/// root is pinned by identity at parse time.
pub fn parse_roots(values: &[String]) -> Result<Vec<PinnedRoot>, PathError> {
    let mut roots: Vec<PinnedRoot> = Vec::new();
    for value in values {
        let pinned = PinnedRoot::pin(Path::new(value))?;
        if !roots.iter().any(|root| root.path == pinned.path) {
            roots.push(pinned);
        }
    }
    if roots.is_empty() {
        return Err(PathError::new(
            "usage",
            "At least one --root directory is required.",
        ));
    }
    roots.truncate(8);
    Ok(roots)
}

fn has_parent_reference(requested: &str) -> bool {
    requested.split(['\\', '/']).any(|part| part == "..")
}

/// Maps one canonical path to its approved root and checks the secret
/// denylist. Every actual read repeats this decision on the opened object.
pub fn approved_real_path<'a>(
    roots: &'a [PathBuf],
    real: &Path,
) -> Result<(&'a PathBuf, String), PathError> {
    for root in roots {
        if real == root.as_path() || real.starts_with(root) {
            let inside = real
                .strip_prefix(root)
                .map(|relative| relative.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();
            let real_text = real.to_string_lossy().replace('\\', "/");
            if is_sensitive_path(&inside) || is_sensitive_path(&real_text) {
                return Err(PathError::new("sensitive", "Sensitive files are excluded"));
            }
            return Ok((root, inside));
        }
    }
    Err(PathError::new(
        "outside-root",
        "Path is outside the approved roots or changed during the operation",
    ))
}

/// Resolves a requested relative path against the approved roots. A path that
/// matches more than one root is ambiguous and rejected.
pub fn safe_path(roots: &[PathBuf], requested: &str) -> Result<PathBuf, PathError> {
    if requested.is_empty() {
        return Err(PathError::new("mcp_error", "Path is required"));
    }
    if Path::new(requested).is_absolute() || has_parent_reference(requested) {
        return Err(PathError::new("unsafe-path", "Path traversal rejected"));
    }
    if is_sensitive_path(requested) {
        return Err(PathError::new("sensitive", "Sensitive files are excluded"));
    }
    let mut matches: Vec<PathBuf> = Vec::new();
    for root in roots {
        let candidate = root.join(requested);
        let Ok(real) = fs::canonicalize(&candidate) else {
            continue;
        };
        if real != *root && !real.starts_with(root) {
            continue;
        }
        let inside = real
            .strip_prefix(root)
            .map(|relative| relative.to_string_lossy().replace('\\', "/"))
            .unwrap_or_default();
        let real_text = real.to_string_lossy().replace('\\', "/");
        if is_sensitive_path(&inside) || is_sensitive_path(&real_text) {
            return Err(PathError::new("sensitive", "Sensitive files are excluded"));
        }
        if !matches.contains(&real) {
            matches.push(real);
        }
    }
    if matches.len() > 1 {
        return Err(PathError::new(
            "ambiguous-path",
            "Path matches multiple approved roots",
        ));
    }
    matches.into_iter().next().ok_or_else(|| {
        PathError::new(
            "outside-root",
            "Path is outside the approved roots or does not exist",
        )
    })
}

/// Returns the canonical path of an open descriptor when the platform exposes
/// it. The descriptor, not the requested string, then identifies the object
/// that the read uses.
#[cfg(unix)]
fn descriptor_path(file: &File) -> Option<PathBuf> {
    use std::os::unix::io::AsRawFd;
    let fd = file.as_raw_fd();
    for base in ["/proc/self/fd", "/dev/fd"] {
        let candidate = format!("{base}/{fd}");
        if let Ok(resolved) = fs::canonicalize(&candidate) {
            let base_path = Path::new(base);
            if resolved == base_path || resolved.starts_with(base_path) {
                continue;
            }
            return Some(resolved);
        }
    }
    None
}

#[cfg(not(unix))]
fn descriptor_path(_file: &File) -> Option<PathBuf> {
    None
}

/// The birth time of a directory object, from `Metadata::created()` (the
/// statx birth time on Linux). A stat needs no read permission on the
/// directory itself, so a traverse-only folder still answers it. The field
/// stays optional: a filesystem without a birth time answers none. The
/// type exists only on Unix, like the identity fields that carry it.
#[cfg(unix)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct FileBirth {
    pub secs: u64,
    pub nanos: u32,
}

/// The identity of an open file: device, inode and generation on Unix, the
/// file index on Windows. A path that was valid before a concurrent rename
/// cannot authorize later bytes. A recreated directory can reuse the inode
/// number and even the birth time (the kernel clock is coarse), but the
/// filesystem answers a new generation, so the replacement is told apart.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct FileIdentity {
    #[cfg(unix)]
    pub device: u64,
    #[cfg(unix)]
    pub inode: u64,
    #[cfg(unix)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub generation: Option<u32>,
    #[cfg(unix)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub birth: Option<FileBirth>,
    #[cfg(windows)]
    pub volume_serial: u32,
    #[cfg(windows)]
    pub file_index: u64,
}

impl FileIdentity {
    /// True when the current identity is the stored one. The device and the
    /// inode always decide. The generation decides when both sides carry
    /// it. When only one side carries a generation, the recorded one must
    /// not be ignored: both birth times must exist and be equal, otherwise
    /// the pin refuses. When neither side carries a generation, the birth
    /// times decide when both exist.
    #[cfg(unix)]
    pub fn matches(&self, current: &FileIdentity) -> bool {
        if self.device != current.device || self.inode != current.inode {
            return false;
        }
        match (self.generation, current.generation) {
            (Some(stored), Some(now)) => stored == now,
            (Some(_), None) | (None, Some(_)) => match (self.birth, current.birth) {
                (Some(stored), Some(now)) => stored == now,
                _ => false,
            },
            (None, None) => match (self.birth, current.birth) {
                (Some(stored), Some(now)) => stored == now,
                _ => true,
            },
        }
    }

    #[cfg(windows)]
    pub fn matches(&self, current: &FileIdentity) -> bool {
        self == current
    }
}

/// The identity of the directory at the path. The device, the inode and the
/// birth time come from a stat, which needs no read permission on the
/// directory itself, so a traverse-only folder keeps a verifiable identity.
/// The generation needs an open handle on Linux and stays optional: a folder
/// that cannot be opened answers no generation, and the birth time then
/// decides the match, so a recorded generation is never ignored.
#[cfg(unix)]
pub(crate) fn identity_of_path(path: &Path) -> std::io::Result<FileIdentity> {
    use std::os::unix::fs::MetadataExt;
    let metadata = fs::metadata(path)?;
    let generation = fs::File::open(path)
        .ok()
        .and_then(|file| inode_generation(&file));
    Ok(FileIdentity {
        device: metadata.dev(),
        inode: metadata.ino(),
        generation,
        birth: birth_of(&metadata),
    })
}

/// The birth time of a metadata answer, as seconds and nanoseconds since the
/// epoch. A filesystem without a birth time, or a clock before the epoch,
/// answers none.
#[cfg(unix)]
fn birth_of(metadata: &fs::Metadata) -> Option<FileBirth> {
    let created = metadata.created().ok()?;
    let since = created.duration_since(std::time::UNIX_EPOCH).ok()?;
    Some(FileBirth {
        secs: since.as_secs(),
        nanos: since.subsec_nanos(),
    })
}

/// The inode generation, the field the filesystem changes when it reuses an
/// inode number. Linux answers it with the `FS_IOC_GETVERSION` ioctl, whose
/// request encodes a C long payload; the buffer matches that size, so a
/// filesystem that honours the encoded size cannot write past it, and a
/// value that does not fit the stored field falls back to no generation.
/// The other Unix targets keep the device and the inode alone.
#[cfg(target_os = "linux")]
fn inode_generation(file: &fs::File) -> Option<u32> {
    use std::os::unix::io::AsRawFd;
    let mut generation: libc::c_long = 0;
    let result = unsafe { libc::ioctl(file.as_raw_fd(), libc::FS_IOC_GETVERSION, &mut generation) };
    if result != 0 {
        return None;
    }
    u32::try_from(generation).ok()
}

#[cfg(all(unix, not(target_os = "linux")))]
fn inode_generation(_file: &fs::File) -> Option<u32> {
    None
}

/// The identity of an open file from its metadata: the device and the inode.
/// The file-level check holds the file open, so its inode cannot be reused
/// while the comparison runs; the generation is not needed here. The birth
/// time stays out of the file-level identity: the folder pin carries it,
/// and both sides of the file comparison would answer the same value.
#[cfg(unix)]
fn identity_of(metadata: &fs::Metadata) -> FileIdentity {
    use std::os::unix::fs::MetadataExt;
    FileIdentity {
        device: metadata.dev(),
        inode: metadata.ino(),
        generation: None,
        birth: None,
    }
}

/// The file information of an open handle. The stable `MetadataExt` methods
/// do not expose the file index or the link count on Windows, so the identity
/// comes from `GetFileInformationByHandle`.
#[cfg(windows)]
fn handle_information(
    file: &File,
) -> Option<windows_sys::Win32::Storage::FileSystem::BY_HANDLE_FILE_INFORMATION> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
    };
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    let ok = unsafe { GetFileInformationByHandle(file.as_raw_handle() as _, &mut info) };
    if ok == 0 {
        None
    } else {
        Some(info)
    }
}

#[cfg(windows)]
fn identity_of_file(file: &File) -> Option<FileIdentity> {
    handle_information(file).map(|info| FileIdentity {
        volume_serial: info.dwVolumeSerialNumber,
        file_index: ((info.nFileIndexHigh as u64) << 32) | (info.nFileIndexLow as u64),
    })
}

/// Opens a path for an identity question. A directory needs the backup
/// semantics flag on Windows.
#[cfg(windows)]
fn identity_of_path(path: &Path) -> Option<FileIdentity> {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_BACKUP_SEMANTICS;
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
        .open(path)
        .ok()?;
    identity_of_file(&file)
}

/// An authorized open file. The caller reads from this handle, so a later path
/// swap cannot change the bytes.
pub struct AuthorizedFile {
    pub file: File,
    pub size: u64,
}

/// Opens a canonical file without following a leaf symlink, then binds the
/// approved-root decision to that descriptor.
pub fn open_authorized(roots: &[PathBuf], absolute: &Path) -> Result<AuthorizedFile, PathError> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options.open(absolute).map_err(|_| {
        PathError::new(
            "unsafe-path",
            "Path is outside the approved roots or changed during the operation",
        )
    })?;
    let result = (|| {
        let metadata = file.metadata().map_err(|_| {
            PathError::new(
                "unsafe-path",
                "Path is outside the approved roots or changed during the operation",
            )
        })?;
        if !metadata.is_file() {
            return Err(PathError::new("input", "Not a file"));
        }
        // The root checks are name-based, so a hard link
        // inside an approved root could read a file outside it. Refuse any
        // file that has more than one hard link.
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if metadata.nlink() > 1 {
                return Err(PathError::new(
                    "hard-link",
                    "Files with several hard links are excluded",
                ));
            }
        }
        #[cfg(windows)]
        {
            if handle_information(&file)
                .map(|info| info.nNumberOfLinks)
                .unwrap_or(1)
                > 1
            {
                return Err(PathError::new(
                    "hard-link",
                    "Files with several hard links are excluded",
                ));
            }
        }
        let canonical = fs::canonicalize(absolute).map_err(|_| {
            PathError::new(
                "unsafe-path",
                "Path is outside the approved roots or changed during the operation",
            )
        })?;
        approved_real_path(roots, &canonical)?;
        if let Some(from_descriptor) = descriptor_path(&file) {
            let (_, authorized_inside) = approved_real_path(roots, &canonical)?;
            let (_, pinned_inside) = approved_real_path(roots, &from_descriptor)?;
            if pinned_inside != authorized_inside {
                return Err(PathError::new(
                    "unsafe-path",
                    "Path changed during the operation",
                ));
            }
        }
        #[cfg(unix)]
        let opened_identity = identity_of(&metadata);
        #[cfg(windows)]
        let opened_identity = identity_of_file(&file)
            .ok_or_else(|| PathError::new("unsafe-path", "The file identity is not readable"))?;
        #[cfg(unix)]
        let current_identity = {
            let current = fs::metadata(&canonical).map_err(|_| {
                PathError::new(
                    "outside-root",
                    "Path is outside the approved roots or changed during the operation",
                )
            })?;
            identity_of(&current)
        };
        #[cfg(windows)]
        let current_identity = identity_of_path(&canonical).ok_or_else(|| {
            PathError::new(
                "outside-root",
                "Path is outside the approved roots or changed during the operation",
            )
        })?;
        if current_identity != opened_identity {
            return Err(PathError::new(
                "unsafe-path",
                "The file identity changed during the operation",
            ));
        }
        Ok(AuthorizedFile {
            file,
            size: metadata.len(),
        })
    })();
    result
}

/// Reads one authorized text file within the 1 MiB limit.
pub fn read_text_authorized(roots: &[PathBuf], absolute: &Path) -> Result<String, PathError> {
    if !is_text_path(absolute) {
        return Err(PathError::new(
            "input",
            "Binary files are not readable as text",
        ));
    }
    let opened = open_authorized(roots, absolute)?;
    if opened.size > MAX_FILE_BYTES {
        return Err(PathError::new("input", "File exceeds the 1 MiB read limit"));
    }
    use std::io::Read;
    let mut bytes = Vec::new();
    opened
        .file
        .take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| PathError::new("input", "File exceeds the 1 MiB read limit"))?;
    // Recheck the bytes that were actually read, not only the earlier stat size.
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(PathError::new("input", "File exceeds the 1 MiB read limit"));
    }
    String::from_utf8(bytes).map_err(|_| PathError::new("input", "File is not valid UTF-8"))
}

/// Returns the approved root and the project path of a file, with `/` separators.
pub fn project_location<'a>(
    roots: &'a [PathBuf],
    absolute: &Path,
) -> Option<(&'a PathBuf, String)> {
    for root in roots {
        if absolute == root.as_path() || absolute.starts_with(root) {
            let relative = absolute
                .strip_prefix(root)
                .map(|path| path.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();
            return Some((root, relative));
        }
    }
    None
}

/// Resolves `.` and `..` parts. Returns None for a path that leaves the root.
pub fn normalize_project_path(path: &str) -> Option<String> {
    let mut parts: Vec<&str> = Vec::new();
    for part in path.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            if parts.is_empty() {
                return None;
            }
            parts.pop();
        } else {
            parts.push(part);
        }
    }
    Some(parts.join("/"))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    /// One identity of the truth table: the device and the inode are the
    /// same on both sides unless a case says otherwise.
    fn identity(generation: Option<u32>, birth: Option<(u64, u32)>) -> FileIdentity {
        FileIdentity {
            device: 1,
            inode: 2,
            generation,
            birth: birth.map(|(secs, nanos)| FileBirth { secs, nanos }),
        }
    }

    #[test]
    fn the_device_and_the_inode_always_decide() {
        // A different device or inode refuses, whatever the other fields say.
        let stored = identity(Some(7), Some((100, 0)));
        let mut other_device = identity(Some(7), Some((100, 0)));
        other_device.device = 9;
        assert!(!stored.matches(&other_device));
        let mut other_inode = identity(Some(7), Some((100, 0)));
        other_inode.inode = 9;
        assert!(!stored.matches(&other_inode));
    }

    #[test]
    fn two_generations_must_be_equal() {
        assert!(identity(Some(7), None).matches(&identity(Some(7), None)));
        assert!(!identity(Some(7), None).matches(&identity(Some(8), None)));
        // The birth time does not override a generation mismatch.
        assert!(!identity(Some(7), Some((100, 0))).matches(&identity(Some(8), Some((100, 0)))));
    }

    #[test]
    fn one_generation_requires_equal_birth_times_on_both_sides() {
        // The recorded generation cannot be read now: the birth times
        // decide, and a missing birth time on either side refuses.
        assert!(identity(Some(7), Some((100, 0))).matches(&identity(None, Some((100, 0)))));
        assert!(!identity(Some(7), Some((100, 0))).matches(&identity(None, Some((101, 0)))));
        assert!(!identity(Some(7), Some((100, 0))).matches(&identity(None, None)));
        assert!(!identity(Some(7), None).matches(&identity(None, Some((100, 0)))));
        // The inverse direction follows the same rule.
        assert!(identity(None, Some((100, 0))).matches(&identity(Some(7), Some((100, 0)))));
        assert!(!identity(None, Some((100, 0))).matches(&identity(Some(7), Some((101, 0)))));
        assert!(!identity(None, None).matches(&identity(Some(7), Some((100, 0)))));
        assert!(!identity(None, Some((100, 0))).matches(&identity(Some(7), None)));
    }

    #[test]
    fn no_generation_compares_the_birth_times_when_both_exist() {
        assert!(identity(None, Some((100, 0))).matches(&identity(None, Some((100, 0)))));
        assert!(!identity(None, Some((100, 0))).matches(&identity(None, Some((101, 0)))));
        // Without a birth time on either side, the device and the inode
        // rule alone decides: a pin written before the birth field existed
        // keeps working while the folder stays the same object.
        assert!(identity(None, None).matches(&identity(None, None)));
        assert!(identity(None, None).matches(&identity(None, Some((100, 0)))));
        assert!(identity(None, Some((100, 0))).matches(&identity(None, None)));
    }
}
