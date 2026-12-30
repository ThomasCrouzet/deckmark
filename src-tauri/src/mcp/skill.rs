//! The published skill and the copy a client installed (issue #994).
//!
//! The index embedded in the binary is the trust root: a copy is verified
//! when its SHA-256 matches the index entry, so a silent update fails
//! closed. Among the supported clients, only hermes installs the skill
//! (`hermes skills install <url>`), into
//! `$HERMES_HOME/skills/deckmark/SKILL.md` (default `~/.hermes`). The other
//! setup forms configure the MCP server only and install no skill copy, so
//! this is the one known copy path. The check reads that exact path only: a
//! symlink or a non-regular file is not readable, no directory is scanned,
//! and nothing writes in the client folder.

use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;

/// The index of the published skills, embedded at compile time. A downloaded
/// or installed skill is verified against the version and the hash the app
/// shipped with, so a silent update fails closed.
pub const EMBEDDED_SKILL_INDEX: &str =
    include_str!("../../../static/.well-known/skills/index.json");

/// The most bytes the check reads from an installed copy. A published
/// SKILL.md is a few kilobytes; a larger file is not a skill copy. The cap
/// bounds the read on every call, so a large or swapped file costs no
/// unbounded memory or time.
pub(crate) const MAX_COPY_BYTES: u64 = 1024 * 1024;

/// One entry of the embedded skill index: the version and the hash the app
/// verifies a copy against. The setup output, the doctor report and the
/// Agents panel show them, so the user can compare them with the copy the
/// client installed (issue #994).
pub fn skill_info(name: &str) -> Option<Value> {
    let index: Value = serde_json::from_str(EMBEDDED_SKILL_INDEX).ok()?;
    index
        .get("skills")?
        .as_array()?
        .iter()
        .find(|skill| skill.get("name").and_then(Value::as_str) == Some(name))
        .cloned()
}

/// The version of the frontmatter of a SKILL.md text.
pub fn skill_version(text: &str) -> Option<String> {
    let body = text.strip_prefix("---\n")?;
    let end = body.find("\n---")?;
    for line in body[..end].lines() {
        if let Some(value) = line.strip_prefix("version:") {
            return Some(value.trim().to_string());
        }
    }
    None
}

/// The clients that install the skill at a known path. hermes installs with
/// `hermes skills install <url>`; the other setup forms configure the MCP
/// server only and install no skill copy.
pub fn client_installs_skill(client: &str) -> bool {
    client == "hermes"
}

/// The one known path of the installed copy:
/// `$HERMES_HOME/skills/deckmark/SKILL.md`, with the hermes default
/// `~/.hermes` when the variable is unset. The client reads the same
/// variable, so the check reads the copy the client loaded.
pub fn installed_copy_path() -> Option<PathBuf> {
    let home = std::env::var_os("HERMES_HOME")
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|home| home.join(".hermes")))?;
    Some(home.join("skills").join("deckmark").join("SKILL.md"))
}

/// The state of the installed copy against the embedded index.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CopyState {
    /// The copy hash matches the index entry.
    Verified,
    /// The copy is readable but its hash differs from the index entry.
    Changed,
    /// No copy exists at the known path.
    Missing,
    /// DeckMark cannot read the copy: a symlink, a non-regular file, a read
    /// error, or a file over the size cap. The report names the command that
    /// checks it by hand.
    NotReadable,
}

impl CopyState {
    pub fn as_str(&self) -> &'static str {
        match self {
            CopyState::Verified => "verified",
            CopyState::Changed => "changed",
            CopyState::Missing => "missing",
            CopyState::NotReadable => "not-readable",
        }
    }
}

/// The installed copy and its state against the embedded index.
#[derive(Debug, Clone)]
pub struct InstalledCopy {
    pub path: PathBuf,
    pub state: CopyState,
    pub version: Option<String>,
    pub sha256: Option<String>,
}

/// Reads the copy at the exact path through one open descriptor. On Unix the
/// open refuses a symlink (O_NOFOLLOW), the regular-file mode is verified on
/// the descriptor itself, and the read is capped, so a swap between a stat
/// and a read cannot race the check and no file costs unbounded memory. On
/// the other platforms the metadata check and the capped read keep the same
/// contract.
#[cfg(unix)]
fn read_copy(path: &std::path::Path) -> std::io::Result<Vec<u8>> {
    use std::os::unix::fs::OpenOptionsExt;
    let file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(path)?;
    read_capped(&file)
}

#[cfg(not(unix))]
fn read_copy(path: &std::path::Path) -> std::io::Result<Vec<u8>> {
    let file = fs::File::open(path)?;
    read_capped(&file)
}

/// Reads at most MAX_COPY_BYTES from an open file, after verifying the
/// regular-file mode on the descriptor itself.
fn read_capped(file: &fs::File) -> std::io::Result<Vec<u8>> {
    use std::io::Read;
    let metadata = file.metadata()?;
    if !metadata.is_file() || metadata.len() > MAX_COPY_BYTES {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "not a regular skill copy within the size cap",
        ));
    }
    let mut bytes = Vec::new();
    file.take(MAX_COPY_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_COPY_BYTES {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "skill copy grew past the size cap",
        ));
    }
    Ok(bytes)
}

/// Reads the installed copy at the exact known path and compares it with
/// the index embedded in the binary. The read refuses a symlink and a
/// non-regular file on the open descriptor, scans no directory, caps the
/// read, and never writes in the client folder. A missing copy is not a
/// refusal: the skill is optional and the connection works without it.
pub fn installed_copy() -> Option<InstalledCopy> {
    let path = installed_copy_path()?;
    let unreadable = |path: PathBuf| {
        Some(InstalledCopy {
            path,
            state: CopyState::NotReadable,
            version: None,
            sha256: None,
        })
    };
    let metadata = match fs::symlink_metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Some(InstalledCopy {
                path,
                state: CopyState::Missing,
                version: None,
                sha256: None,
            })
        }
        Err(_) => return unreadable(path),
    };
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return unreadable(path);
    }
    let bytes = match read_copy(&path) {
        Ok(bytes) => bytes,
        Err(_) => return unreadable(path),
    };
    let sha256 = hex_digest(&bytes);
    let version = skill_version(&String::from_utf8_lossy(&bytes));
    let expected = skill_info("deckmark").and_then(|entry| {
        entry
            .get("sha256")
            .and_then(Value::as_str)
            .map(str::to_owned)
    });
    let state = if expected.as_deref() == Some(sha256.as_str()) {
        CopyState::Verified
    } else {
        CopyState::Changed
    };
    Some(InstalledCopy {
        path,
        state,
        version,
        sha256: Some(sha256),
    })
}

/// The command that checks a copy by hand, named when DeckMark cannot read
/// it or when the user wants to compare a copy with the index. The path is
/// single-quoted for the shell, with an embedded quote escaped, so a client
/// path with a space still runs as printed.
pub fn check_command(path: &std::path::Path) -> String {
    let quoted = format!("'{}'", path.to_string_lossy().replace('\'', "'\\''"));
    format!("deckmark mcp skill verify --file {quoted}")
}

/// The skill report of the doctor and the panel: the index entry and, next
/// to it, the state of the copy the client installed (issue #994).
pub fn skill_report() -> Option<Value> {
    let mut report = skill_info("deckmark")?;
    let installed = installed_copy().map(|copy| {
        json!({
            "path": copy.path.to_string_lossy(),
            "state": copy.state.as_str(),
            "version": copy.version,
            "sha256": copy.sha256,
            "check": check_command(&copy.path),
        })
    });
    report["installed"] = installed.unwrap_or(Value::Null);
    Some(report)
}

/// The SHA-256 of the input, as a lowercase hex string.
fn hex_digest(input: &[u8]) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(input)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}
