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
    /// DeckMark cannot read the copy: a symlink, a non-regular file, or a
    /// read error. The report names the command that checks it by hand.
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

/// Reads the installed copy at the exact known path and compares it with
/// the index embedded in the binary. The read refuses a symlink and a
/// non-regular file, scans no directory, and never writes in the client
/// folder. A missing copy is not a refusal: the skill is optional and the
/// connection works without it.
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
    let bytes = match fs::read(&path) {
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
/// it or when the user wants to compare a copy with the index.
pub fn check_command(path: &std::path::Path) -> String {
    format!(
        "deckmark mcp skill verify --file {}",
        path.to_string_lossy()
    )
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
