//! Typed errors for desktop commands.
//!
//! The frontend selects a localized message by `code`. `detail` keeps the
//! diagnostic string for logs and tests, and is not shown as UI copy.

use serde::Serialize;
use std::fmt;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct NativeError {
    pub code: &'static str,
    pub detail: String,
    /// Project-relative path of the entry that caused the error, when it is
    /// not the entry of the command. The frontend shows it in the message.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

impl NativeError {
    pub fn new(code: &'static str, detail: impl Into<String>) -> Self {
        Self {
            code,
            detail: detail.into(),
            path: None,
        }
    }

    /// Typed construction that names the project entry that caused the error.
    pub fn with_path(
        code: &'static str,
        detail: impl Into<String>,
        path: impl Into<String>,
    ) -> Self {
        Self {
            path: Some(path.into()),
            ..Self::new(code, detail)
        }
    }

    /// Typed construction for a command branch. New error sources call this
    /// with a stable code and a diagnostic detail.
    pub fn task_failed(detail: impl Into<String>) -> Self {
        Self::new("operation_failed", detail)
    }

    /// Legacy fallback for internal helpers that still return `String`.
    /// Do not use this for new source branches.
    pub fn from_message(detail: String) -> Self {
        let text = detail.to_ascii_lowercase();
        let code = if text.contains("invalid or expired disk capability")
            || text.contains("invalid or expired native project root")
            || text.contains("unknown or revoked backup root")
        {
            "capability_expired"
        } else if text.contains("disk capability is read-only") {
            "capability_read_only"
        } else if text.contains("disk conflict")
            || text.contains("native project conflict")
            || text.contains("changed since refresh")
        {
            "content_conflict"
        } else if text.contains("review required") {
            "git_review_required"
        } else if text.contains("exceeds the 1 mib limit") {
            "git_output_too_large"
        } else if text.contains("git metadata paths are not accepted")
            || text.contains("invalid project-relative git path")
        {
            "git_invalid_path"
        } else if text.contains("cannot start git") {
            "git_unavailable"
        } else if text.contains("git command timed out") || text.contains("git command failed") {
            "git_command_failed"
        } else if text.contains("the project root is not a git repository")
            || text.contains("git metadata")
            || text.contains("git repository root")
        {
            "git_repository_invalid"
        } else if text.contains("commit message") {
            "git_commit_message_invalid"
        } else if text.contains("staged changes") {
            "git_no_staged_changes"
        } else if text.contains("select between 1 and 500 files") {
            "selection_too_many"
        } else if text.contains("exceeds the 16 mib")
            || text.contains("larger than 16 mib")
            || text.contains("exceeds the 256 mib")
            || text.contains("exceeds its size limit")
            || text.contains("exceeds the 64 mib")
            || text.contains("backup payload exceeds")
        {
            "content_too_large"
        } else if text.contains("exceeds the 300 file limit")
            || text.contains("more than 300")
            || text.contains("entry limit")
            || text.contains("document limit")
            || text.contains("supported entries")
        {
            "too_many_files"
        } else if text.contains("extension not allowed") {
            "extension_not_allowed"
        } else if text.contains("invalid disk filename")
            || text.contains("invalid native project relative path")
            || text.contains("reserved native project path")
            || text.contains("native project rename must keep the entry type")
            || text.contains("invalid native project parent path")
            || text.contains("selected project root is not")
        {
            "invalid_path"
        } else if text.contains("changed since it was approved")
            || text.contains("changed during access")
            || text.contains("changed since approval")
            || text.contains("changed during read")
            || text.contains("changed during write")
            || text.contains("changed during rename")
            || text.contains("changed during manifest")
            || text.contains("changed during rename")
            || text.contains("changed while images")
        {
            "path_changed"
        } else if text.contains("not utf-8") || text.contains("binary control") {
            "unsupported_content"
        } else if text.contains("symbolic link")
            || text.contains("symbolic-link")
            || text.contains("not accepted")
        {
            "unsupported_path"
        } else if text.contains("unknown or revoked native project root") {
            "root_revoked"
        } else if text.contains("backup registry is invalid")
            || text.contains("project registry is invalid")
            || text.contains("registry is too large")
            || text.contains("project registry changed during read")
        {
            "registry_invalid"
        } else if text.contains("word count") {
            "unsupported_content"
        } else if text.contains("disk file exceeds")
            || text.contains("backup file exceeds")
            || text.contains("size limit")
        {
            "content_too_large"
        } else {
            "operation_failed"
        };
        Self::new(code, detail)
    }
}

/// Legacy fallback conversion for `String` error helpers.
impl From<String> for NativeError {
    fn from(detail: String) -> Self {
        Self::from_message(detail)
    }
}

/// Legacy fallback conversion for string literals.
impl From<&str> for NativeError {
    fn from(detail: &str) -> Self {
        Self::from_message(detail.to_owned())
    }
}

impl fmt::Display for NativeError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}: {}", self.code, self.detail)
    }
}

impl std::error::Error for NativeError {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn task_failures_use_the_typed_operation_code() {
        let error = NativeError::task_failed("Command join error");
        assert_eq!(error.code, "operation_failed");
        assert_eq!(error.detail, "Command join error");
    }

    #[test]
    fn maps_known_messages_to_stable_codes() {
        let cases = [
            (
                "disk conflict: target changed since it was opened",
                "content_conflict",
            ),
            ("invalid or expired disk capability", "capability_expired"),
            ("disk capability is read-only", "capability_read_only"),
            (
                "The commit message exceeds 2000 characters",
                "git_commit_message_invalid",
            ),
            ("Git output exceeds the 1 MiB limit", "git_output_too_large"),
            ("DeckMark review required", "git_review_required"),
            ("extension not allowed: .html", "extension_not_allowed"),
            ("disk file exceeds the 16 MiB limit", "content_too_large"),
            ("selection exceeds the 300 file limit", "too_many_files"),
            (
                "native project contains more than 6500 supported entries",
                "too_many_files",
            ),
            (
                "native project contains more than 3000 Markdown documents",
                "too_many_files",
            ),
            (
                "native project conflict: entry changed since refresh",
                "content_conflict",
            ),
            ("invalid native project relative path", "invalid_path"),
            ("unknown or revoked native project root", "root_revoked"),
            ("CONNECT refused", "operation_failed"),
        ];
        for (detail, code) in cases {
            assert_eq!(NativeError::from(detail.to_owned()).code, code, "{detail}");
        }
    }
}
