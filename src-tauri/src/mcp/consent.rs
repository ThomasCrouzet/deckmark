//! The consent store and the permission levels of the MCP layer.
//!
//! The app writes this file from the Agents panel; the MCP server reads it on
//! every call and enforces the level, the confirmations, and the exclusions.
//! Document content never reaches this code path, so untrusted text cannot
//! change consent, levels, roots, or confirmations.
//!
//! The file lives in the app data directory as `agent-consent.json`. Tests
//! override the directory with `MDSH_AGENT_DATA_DIR`, like the native project
//! registry override.

use crate::mcp::paths::PathError;
use crate::mcp::registry::RiskClass;
use crate::mcp::skill;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

pub const CONSENT_FILE: &str = "agent-consent.json";
pub const APP_LOCK_FILE: &str = "agent-app.lock";
pub const PENDING_DIR: &str = "agent-pending";
/// The most pending consent requests the store keeps for all client names
/// together. A process of the user cannot fill the pending directory or pop
/// the consent dialog in a loop beyond this bound. Each request expires
/// after the confirmation wait, and expired requests are removed before the
/// count, so the cap frees again as requests expire.
pub const MAX_PENDING_REQUESTS: usize = 16;
pub const LOG_FILE: &str = "agent-log.jsonl";
#[cfg(unix)]
pub const STORE_LOCK_FILE: &str = "agent-consent.lock";
pub const DATA_DIR_ENV: &str = "MDSH_AGENT_DATA_DIR";
pub const APP_IDENTIFIER: &str = "io.github.thomascrouzet.deckmark";

/// The environment variable that carries the session token of a client. The
/// token never travels in the process arguments, where ps shows it to every
/// process of the user; the client configuration sets this variable instead.
pub const CLIENT_TOKEN_ENV: &str = "DECKMARK_CLIENT_TOKEN";

/// The environment variable that names the owner-only file of the session
/// token. The panel writes the file at session start, so a generated client
/// configuration references the path and never the value.
pub const CLIENT_TOKEN_FILE_ENV: &str = "DECKMARK_CLIENT_TOKEN_FILE";

/// The Collaborate level stays blocked in the code until the security
/// criteria of issue #994 pass and an independent review reopens it. The
/// independent security review found open findings on the Suggest level,
/// the session token check and the always-confirm class. The gate stays
/// closed until those findings are fixed and re-reviewed.
pub const COLLABORATE_LEVEL_ENABLED: bool = false;

/// Returns true when the Collaborate level is allowed. The constant stays
/// false; only a build that enables the `agent-collaborate-test` cargo
/// feature opens the gate. No release build and no default debug build
/// enables that feature; the native smoke build and the CI native job
/// enable it explicitly to prove the Collaborate path. There is no
/// environment variable: a build either carries the feature or it does not.
pub fn collaborate_enabled() -> bool {
    COLLABORATE_LEVEL_ENABLED || cfg!(feature = "agent-collaborate-test")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Read,
    Suggest,
    Collaborate,
}

impl Level {
    pub fn as_str(&self) -> &'static str {
        match self {
            Level::Read => "read",
            Level::Suggest => "suggest",
            Level::Collaborate => "collaborate",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "read" => Some(Level::Read),
            "suggest" => Some(Level::Suggest),
            "collaborate" => Some(Level::Collaborate),
            _ => None,
        }
    }
}

/// A revocable, time-limited session (issue #994). The MCP layer checks the
/// expiration on every call, not the client.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    /// The SHA-256 hash of the session token, never the token itself.
    pub token_hash: String,
    /// Seconds since the Unix epoch.
    pub expires_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientConsent {
    pub level: Level,
    /// Seconds since the Unix epoch.
    pub consented_at: u64,
    pub revoked: bool,
    /// The per-project scopes of this client (issue #994). Empty means every
    /// approved folder is in scope.
    #[serde(default)]
    pub scopes: Vec<String>,
    #[serde(default)]
    pub session: Option<Session>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    /// Seconds since the Unix epoch.
    pub at: u64,
    pub client: String,
    pub action: String,
    pub result: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsentFile {
    pub version: u32,
    pub allow_agents: bool,
    #[serde(default)]
    pub clients: BTreeMap<String, ClientConsent>,
    /// The folders available to agents. Empty means no folder is approved.
    #[serde(default)]
    pub folders: Vec<String>,
    /// The hash of the installed skill copy each client consented to (issue
    /// #994). A copy that changed on disk without a new consent fails
    /// closed; the panel allow records the hash of the copy the user
    /// accepted, keyed by the client name.
    #[serde(default)]
    pub skill_hashes: BTreeMap<String, String>,
}

impl Default for ConsentFile {
    fn default() -> Self {
        Self {
            version: 1,
            allow_agents: false,
            clients: BTreeMap::new(),
            folders: Vec::new(),
            skill_hashes: BTreeMap::new(),
        }
    }
}

/// The maximum number of call log entries the file keeps.
pub const MAX_LOG_ENTRIES: usize = 500;

/// Returns the agent data directory. The environment override serves the
/// tests and is compiled out of release builds: a
/// same-user process must not point the server at a consent file it wrote
/// itself. The default matches the Tauri app data directory.
pub fn data_dir() -> PathBuf {
    #[cfg(debug_assertions)]
    if let Some(override_dir) = std::env::var_os(DATA_DIR_ENV) {
        return PathBuf::from(override_dir);
    }
    dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(APP_IDENTIFIER)
}

pub fn consent_path() -> PathBuf {
    data_dir().join(CONSENT_FILE)
}

pub fn app_lock_path() -> PathBuf {
    data_dir().join(APP_LOCK_FILE)
}

pub fn pending_dir() -> PathBuf {
    data_dir().join(PENDING_DIR)
}

/// The current time as seconds since the Unix epoch.
pub fn now_seconds() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

/// Loads the consent file. A missing or unreadable file means no consent:
/// the layer fails closed.
pub fn load() -> ConsentFile {
    load_for_update().unwrap_or_default()
}

/// Loads the consent file for a mutation. A parse error is returned, never
/// replaced by a default: a mutation must not wipe an unreadable file.
pub fn load_for_update() -> Result<ConsentFile, PathError> {
    let path = consent_path();
    let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(ConsentFile::default())
        }
        Err(error) => return Err(PathError::new("consent-store", error.to_string())),
    };
    serde_json::from_slice(&bytes)
        .map_err(|error| PathError::new("consent-store", error.to_string()))
}

/// Writes the consent file atomically, with owner-only permissions. Every
/// writer serializes on the store lock, and the temporary
/// file has a unique name per writer, so two processes cannot tear the store.
/// Production writers use `update`; this whole-file write serves the tests.
#[cfg(test)]
pub fn save(file: &ConsentFile) -> Result<(), PathError> {
    let _guard = lock_store()?;
    save_unlocked(file)
}

/// The store lock: an in-process mutex on every platform, plus `flock` on the
/// lock file on Unix and a named mutex on Windows, so two processes serialize
/// their read-modify-write cycles.
pub struct StoreGuard {
    _process: std::sync::MutexGuard<'static, ()>,
    #[cfg(unix)]
    _file: fs::File,
    #[cfg(windows)]
    handle: windows_sys::Win32::Foundation::HANDLE,
}

#[cfg(unix)]
fn lock_store() -> Result<StoreGuard, PathError> {
    use std::os::unix::io::AsRawFd;
    static PROCESS_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let process = PROCESS_LOCK
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let path = data_dir().join(STORE_LOCK_FILE);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    }
    let file = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&path)
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    let result = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX) };
    if result != 0 {
        return Err(PathError::new(
            "consent-store",
            "could not take the store lock",
        ));
    }
    Ok(StoreGuard {
        _process: process,
        _file: file,
    })
}

#[cfg(windows)]
fn lock_store() -> Result<StoreGuard, PathError> {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::Threading::{CreateMutexW, WaitForSingleObject, INFINITE};
    static PROCESS_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let process = PROCESS_LOCK
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let name: Vec<u16> = "Local\\deckmark-agent-consent-lock"
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        let handle: HANDLE = CreateMutexW(std::ptr::null(), 0, name.as_ptr());
        if handle.is_null() {
            return Err(PathError::new(
                "consent-store",
                "could not create the store mutex",
            ));
        }
        let wait = WaitForSingleObject(handle, INFINITE);
        if wait != 0 {
            CloseHandle(handle);
            return Err(PathError::new(
                "consent-store",
                "could not take the store mutex",
            ));
        }
        Ok(StoreGuard {
            _process: process,
            handle,
        })
    }
}

#[cfg(windows)]
impl Drop for StoreGuard {
    fn drop(&mut self) {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Threading::ReleaseMutex;
        unsafe {
            ReleaseMutex(self.handle);
            CloseHandle(self.handle);
        }
    }
}

/// The sequence number of the temporary file names, so every writer uses a
/// unique name.
static TEMP_COUNTER: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// Writes the consent file without taking the lock. Callers hold the store
/// lock; the temporary name is unique per writer and the rename is atomic.
fn save_unlocked(file: &ConsentFile) -> Result<(), PathError> {
    let directory = data_dir();
    fs::create_dir_all(&directory)
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    purge_stale_tmp_files(&directory);
    let path = consent_path();
    let sequence = TEMP_COUNTER.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let temporary = directory.join(format!(
        "{CONSENT_FILE}.{}.{sequence}.tmp",
        std::process::id()
    ));
    let bytes = serde_json::to_vec_pretty(file)
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    {
        let mut options = fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut handle = options
            .open(&temporary)
            .map_err(|error| PathError::new("consent-store", error.to_string()))?;
        use std::io::Write;
        handle
            .write_all(&bytes)
            .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    }
    fs::rename(&temporary, &path)
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    Ok(())
}

/// Runs one read-modify-write cycle of the consent store under the store
/// lock. This is the only mutation path of the store: a
/// revocation can never be overwritten by a writer that read before it.
pub fn update(mutator: impl FnOnce(&mut ConsentFile)) -> Result<(), PathError> {
    try_update(|file| {
        mutator(file);
        Ok(())
    })
}

/// Runs `update` with a mutator that can refuse the change. A refusal writes
/// nothing: the store on disk stays as it was.
pub fn try_update(
    mutator: impl FnOnce(&mut ConsentFile) -> Result<(), PathError>,
) -> Result<(), PathError> {
    let _guard = lock_store()?;
    let mut file = load_for_update()?;
    // An expired session ends at the next store write: the record clears and
    // the token file goes with it, so an expired bearer secret does not stay
    // on disk until a revocation happens to remove it.
    let now = now_seconds();
    let expired: Vec<String> = file
        .clients
        .iter()
        .filter(|(_, record)| {
            record
                .session
                .as_ref()
                .is_some_and(|session| session.expires_at <= now)
        })
        .map(|(name, _)| name.clone())
        .collect();
    for name in &expired {
        if let Some(record) = file.clients.get_mut(name) {
            record.session = None;
        }
    }
    mutator(&mut file)?;
    save_unlocked(&file)?;
    // Remove the token file only when the mutator did not start a new
    // session for the same client.
    for name in &expired {
        let has_session = file
            .clients
            .get(name)
            .and_then(|record| record.session.as_ref())
            .is_some();
        if !has_session {
            remove_client_token(name);
        }
    }
    Ok(())
}

/// Purges the sessions expired at `now` on a read path: the record clears
/// and the token file goes with it, like the purge of `update`, so an
/// expired bearer secret does not stay on disk until the next store write
/// and the panel never shows a dead session. The store
/// is written only when a record changed. A lock, load or save failure
/// leaves the store untouched and returns the plain load. The caller keeps
/// its own pre-purge snapshot for the decision, so a purge never changes
/// the answer of the call that triggered it.
pub fn purge_expired_sessions(now: u64) -> ConsentFile {
    let Ok(_guard) = lock_store() else {
        return load();
    };
    let Ok(mut file) = load_for_update() else {
        return ConsentFile::default();
    };
    let expired: Vec<String> = file
        .clients
        .iter()
        .filter(|(_, record)| {
            record
                .session
                .as_ref()
                .is_some_and(|session| session.expires_at <= now)
        })
        .map(|(name, _)| name.clone())
        .collect();
    if expired.is_empty() {
        return file;
    }
    for name in &expired {
        if let Some(record) = file.clients.get_mut(name) {
            record.session = None;
        }
    }
    if save_unlocked(&file).is_err() {
        return load();
    }
    for name in &expired {
        let has_session = file
            .clients
            .get(name)
            .and_then(|record| record.session.as_ref())
            .is_some();
        if !has_session {
            remove_client_token(name);
        }
    }
    file
}

/// The maximum length of one log field, so an impostor app cannot inflate the
/// log with an unbounded error text.
pub const MAX_LOG_FIELD_CHARS: usize = 200;

/// Caps one log field to a bounded length.
fn cap_field(value: &str) -> String {
    value.chars().take(MAX_LOG_FIELD_CHARS).collect()
}

/// Appends one call log entry to the append-only `agent-log.jsonl` file under
/// the store lock. The consent store itself is never rewritten per call, so a
/// log append cannot lose a concurrent revocation. A write
/// failure is returned, never swallowed.
pub fn append_log(client: &str, action: &str, result: &str) -> Result<(), PathError> {
    let _guard = lock_store()?;
    let directory = data_dir();
    fs::create_dir_all(&directory)
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    purge_stale_tmp_files(&directory);
    let path = directory.join(LOG_FILE);
    let entry = LogEntry {
        at: now_seconds(),
        client: cap_field(client),
        action: cap_field(action),
        result: cap_field(result),
    };
    let line = serde_json::to_string(&entry)
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    {
        use std::io::Write;
        let mut options = fs::OpenOptions::new();
        options.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut handle = options
            .open(&path)
            .map_err(|error| PathError::new("consent-store", error.to_string()))?;
        handle
            .write_all(line.as_bytes())
            .and_then(|_| handle.write_all(b"\n"))
            .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    }
    // Trim when the entry count grew past the budget: keep the newest entries.
    // The log is small (at most a few hundred short lines), so the count read
    // is cheap and the common path stays a pure append.
    let entries = read_log_unlocked();
    if entries.len() > MAX_LOG_ENTRIES {
        let keep = entries.len() - MAX_LOG_ENTRIES;
        let newest: Vec<&LogEntry> = entries.iter().skip(keep).collect();
        let body = newest
            .iter()
            .map(|entry| serde_json::to_string(entry).unwrap_or_default())
            .collect::<Vec<_>>()
            .join("\n");
        let sequence = TEMP_COUNTER.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let temporary = directory.join(format!("{LOG_FILE}.{}.{sequence}.tmp", std::process::id()));
        fs::write(&temporary, format!("{body}\n"))
            .map_err(|error| PathError::new("consent-store", error.to_string()))?;
        fs::rename(&temporary, &path)
            .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    }
    Ok(())
}

/// Reads the call log without taking the lock. A corrupt line is skipped, never
/// fatal: one bad line must not drop the whole log.
fn read_log_unlocked() -> Vec<LogEntry> {
    let path = data_dir().join(LOG_FILE);
    let Ok(text) = fs::read_to_string(&path) else {
        return Vec::new();
    };
    text.lines()
        .filter_map(|line| serde_json::from_str::<LogEntry>(line).ok())
        .collect()
}

/// Reads the call log, oldest first.
pub fn read_log() -> Vec<LogEntry> {
    let _guard = lock_store();
    read_log_unlocked()
}

/// Records a consent request of a client that has no consent yet. The open
/// app reads the pending directory and shows the consent dialog. The request
/// names the client and carries its own request id, so
/// each request is distinct and a refused client can prompt again. It carries
/// no level and no token. One request per client: a new call replaces the
/// earlier request of the same client, and expired requests are removed. The
/// request expires after the confirmation wait, so a stale request never
/// waits forever. The total number of pending requests is capped for all
/// client names together (MAX_PENDING_REQUESTS); a call above the cap
/// returns the typed `consent-queue-full` error and writes no file.
pub fn request_consent(client: &str) -> Result<(), PathError> {
    let directory = pending_dir();
    fs::create_dir_all(&directory)
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    purge_stale_tmp_files(&directory);
    // The client name becomes one file name. Keep it to safe characters so a
    // name cannot escape the directory.
    let safe: String = client
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || character == '-' || character == '_' {
                character
            } else {
                '_'
            }
        })
        .take(64)
        .collect();
    if safe.is_empty() {
        return Err(PathError::new("consent-store", "The client name is empty."));
    }
    let now = now_seconds();
    // Replace the earlier request of the same client and remove expired
    // requests. The comparison reads the client field of each file, not the
    // file name, so two names that sanitize to the same prefix stay distinct.
    // The count bounds the pending requests of all client names together:
    // a process of the user cannot fill the directory or pop the dialog in
    // a loop beyond the cap. Expired requests are removed first, so the cap
    // frees again as requests expire. A file that cannot be parsed or
    // carries no expiry is not a valid request: the panel cannot show it
    // and it never expires, so it is removed instead of blocking the cap
    // forever.
    let mut live = 0usize;
    if let Ok(entries) = fs::read_dir(&directory) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|extension| extension.to_str()) != Some("json") {
                continue;
            }
            let request = fs::read(&path)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
            let same_client = request
                .as_ref()
                .and_then(|value| value.get("client"))
                .and_then(Value::as_str)
                == Some(client);
            let expires = request
                .as_ref()
                .and_then(|value| value.get("expiresAt"))
                .and_then(Value::as_u64);
            let valid = expires.is_some();
            if same_client || !valid || expires.is_some_and(|at| now >= at) {
                let _ = fs::remove_file(&path);
            } else {
                live += 1;
            }
        }
    }
    if live >= MAX_PENDING_REQUESTS {
        return Err(PathError::new(
            "consent-queue-full",
            "Too many consent requests are pending. Answer them in the DeckMark app or wait for them to expire.",
        ));
    }
    let request_id = uuid::Uuid::new_v4().simple().to_string();
    let path = directory.join(format!("{safe}.{request_id}.json"));
    let binary = std::env::current_exe()
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_default();
    let body = serde_json::to_vec_pretty(&serde_json::json!({
        "requestId": request_id,
        "client": client,
        "at": now,
        "expiresAt": now + confirm_timeout_secs(),
        "binary": binary,
    }))
    .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    // Atomic write: a reader never sees a partial file, so an interrupted
    // write cannot leave a corrupt file behind. The temporary name carries
    // no .json extension, so the scan above never counts it.
    let sequence = TEMP_COUNTER.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let temporary = directory.join(format!(".{safe}.{request_id}.{sequence}.tmp"));
    fs::write(&temporary, body)
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    fs::rename(&temporary, &path)
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    Ok(())
}

/// The directory of the pending confirmation requests.
pub const CONFIRMATIONS_DIR: &str = "agent-confirmations";
/// The environment override of the confirmation wait, for the tests only.
/// Compiled into debug builds only, like its use, so a release build stays
/// warning-free.
#[cfg(debug_assertions)]
pub const CONFIRM_SECS_ENV: &str = "MDSH_AGENT_CONFIRM_SECS";

pub fn confirmations_dir() -> PathBuf {
    data_dir().join(CONFIRMATIONS_DIR)
}

/// The seconds an always-confirm request waits for the user answer before
/// the call returns a typed refusal. A timeout is a refusal. Test builds may
/// lower the wait with `MDSH_AGENT_CONFIRM_SECS`; the
/// override is compiled out of release builds.
pub fn confirm_timeout_secs() -> u64 {
    #[cfg(debug_assertions)]
    if let Some(value) = std::env::var_os(CONFIRM_SECS_ENV) {
        if let Ok(seconds) = value.to_string_lossy().parse::<u64>() {
            return seconds;
        }
    }
    120
}

/// The environment override of the stale temporary file age, for the tests
/// only. Compiled into debug builds only, like its use, so a release build
/// stays warning-free.
#[cfg(debug_assertions)]
pub const TMP_SECS_ENV: &str = "MDSH_AGENT_TMP_SECS";

/// The age in seconds after which a temporary file of an interrupted write
/// counts as stale. A write and its rename take milliseconds, so five
/// minutes is generous even on a loaded host. The tests lower the age with
/// `MDSH_AGENT_TMP_SECS`; the override is compiled out of release builds.
fn stale_tmp_secs() -> u64 {
    #[cfg(debug_assertions)]
    if let Some(value) = std::env::var_os(TMP_SECS_ENV) {
        if let Ok(seconds) = value.to_string_lossy().parse::<u64>() {
            return seconds;
        }
    }
    300
}

/// Removes the temporary files an interrupted write left in one directory.
/// A crash between the write and the rename leaves the file behind, and
/// nothing counted or removed it. Only files at least as old as the stale
/// threshold go, so a live writer between its write and its rename keeps
/// its file. The purge reads the directory entries without following a
/// symlink and removes regular files only.
fn purge_stale_tmp_files(directory: &std::path::Path) {
    let Ok(entries) = fs::read_dir(directory) else {
        return;
    };
    let threshold = stale_tmp_secs();
    let now = now_seconds();
    for entry in entries.flatten() {
        if !entry.file_name().to_string_lossy().ends_with(".tmp") {
            continue;
        }
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        let modified = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|duration| duration.as_secs())
            .unwrap_or(now);
        if now.saturating_sub(modified) >= threshold {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Checks that a request id is safe to use as one file name.
fn safe_request_id(request_id: &str) -> Result<(), PathError> {
    if request_id.is_empty()
        || request_id.len() > 64
        || !request_id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
    {
        return Err(PathError::new("consent-store", "Bad request id."));
    }
    Ok(())
}

/// Writes one confirmation request record. The open app reads the directory
/// and shows the confirmation dialog.
pub fn request_confirmation(
    request_id: &str,
    client: &str,
    action: &str,
    summary: &str,
    created_at: u64,
    expires_at: u64,
) -> Result<(), PathError> {
    safe_request_id(request_id)?;
    let directory = confirmations_dir();
    fs::create_dir_all(&directory)
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    let body = serde_json::to_vec_pretty(&serde_json::json!({
        "requestId": request_id,
        "client": client,
        "action": action,
        "summary": summary,
        "createdAt": created_at,
        "expiresAt": expires_at,
    }))
    .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    let path = directory.join(format!("{request_id}.json"));
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    use std::io::Write;
    let mut handle = options
        .open(&path)
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    handle
        .write_all(&body)
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    Ok(())
}

/// Records the user answer in the confirmation file. The app side calls this
/// when the web view answers.
pub fn answer_confirmation(request_id: &str, answer: &str) -> Result<(), PathError> {
    safe_request_id(request_id)?;
    let path = confirmations_dir().join(format!("{request_id}.json"));
    let mut value: Value = match fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|error| PathError::new("consent-store", error.to_string()))?,
        Err(error) => return Err(PathError::new("consent-store", error.to_string())),
    };
    value["answer"] = Value::String(answer.to_string());
    value["answeredAt"] = Value::from(now_seconds());
    let body = serde_json::to_vec_pretty(&value)
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    fs::write(&path, body).map_err(|error| PathError::new("consent-store", error.to_string()))?;
    Ok(())
}

/// Removes a confirmation file when its round trip ends.
pub fn resolve_confirmation(request_id: &str) -> Result<(), PathError> {
    safe_request_id(request_id)?;
    let path = confirmations_dir().join(format!("{request_id}.json"));
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(PathError::new("consent-store", error.to_string())),
    }
}
/// The decision of the MCP layer for one call. Every failure carries a stable
/// code and a suggested action.
#[derive(Debug, PartialEq, Eq)]
pub enum Denial {
    AgentsDisabled,
    ConsentRequired,
    ConsentRevoked,
    LevelDenied,
    Forbidden,
    LevelBlocked,
    SessionExpired,
    SkillChanged,
    SkillNotReadable,
}

impl Denial {
    pub fn code(&self) -> &'static str {
        match self {
            Denial::AgentsDisabled => "agents-disabled",
            Denial::ConsentRequired => "consent-required",
            Denial::ConsentRevoked => "consent-revoked",
            Denial::LevelDenied => "level-denied",
            Denial::Forbidden => "forbidden",
            Denial::LevelBlocked => "level-blocked",
            Denial::SessionExpired => "session-expired",
            Denial::SkillChanged => "skill-changed",
            Denial::SkillNotReadable => "skill-changed",
        }
    }

    pub fn message(&self) -> &'static str {
        match self {
            Denial::AgentsDisabled => {
                "Agents are disabled. Turn on Allow agents in Settings, Agents."
            }
            Denial::ConsentRequired => {
                "This client has no consent yet. Allow the connection in the DeckMark app."
            }
            Denial::ConsentRevoked => {
                "The consent of this client was revoked. Ask the user to allow it again."
            }
            Denial::LevelDenied => {
                "The level of this client does not allow this action. Ask the user to raise the level in Settings, Agents."
            }
            Denial::Forbidden => "This action is never available to agents.",
            Denial::LevelBlocked => {
                "The Collaborate level is blocked until the agent security review passes."
            }
            Denial::SessionExpired => {
                "The session of this client expired. Ask the user to start a new session."
            }
            Denial::SkillChanged => {
                "The installed skill copy is not the copy the consent recorded. Reinstall the published skill, or allow the client again in Settings, Agents."
            }
            Denial::SkillNotReadable => {
                "The installed skill copy is not a readable regular file. Replace the copy with a regular file, or install the skill again."
            }
        }
    }
}

/// Enforces the consent and the level for one action of one client. This is
/// the single enforcement point of the MCP layer; the client never decides.
/// Returns the level that applies to the call. When the consent record
/// carries a session, the caller must present the session token. The SHA-256
/// of the token is compared with the recorded hash.
/// A name alone grants nothing while a session exists.
pub fn authorize(
    client: &str,
    risk: RiskClass,
    now: u64,
    client_token: Option<&str>,
) -> Result<Level, Denial> {
    if risk == RiskClass::Forbidden {
        return Err(Denial::Forbidden);
    }
    let file = load();
    let Some(consent) = file.clients.get(client) else {
        // A first connection surfaces the consent dialog, even when the
        // master switch is off: allowing it turns the switch on.
        return Err(Denial::ConsentRequired);
    };
    if !file.allow_agents {
        return Err(Denial::AgentsDisabled);
    }
    if consent.revoked {
        return Err(Denial::ConsentRevoked);
    }
    if let Some(session) = &consent.session {
        if now >= session.expires_at {
            // The session ended at this call: purge the expired records and
            // their token files so no bearer secret outlives its session.
            // The decision used the pre-purge snapshot, so this call still
            // answers session-expired. A wrong token never reaches this
            // branch, so an impostor cannot end a live session.
            purge_expired_sessions(now);
            return Err(Denial::SessionExpired);
        }
        // The session token binds the connection. A
        // missing or wrong token is refused even when the name matches.
        let Some(token) = client_token else {
            return Err(Denial::SessionExpired);
        };
        if sha256_hex(token.as_bytes()) != session.token_hash {
            return Err(Denial::SessionExpired);
        }
    }
    if consent.level == Level::Collaborate && !collaborate_enabled() {
        return Err(Denial::LevelBlocked);
    }
    // Issue #994: a copy of the skill that deviates from the hash the
    // consent recorded fails closed. Only a client that installs the skill
    // at a known path is checked.
    if skill::client_installs_skill(client) {
        if let Some(copy) = skill::installed_copy() {
            if let Some(denial) = skill_copy_denial(&file, client, &copy) {
                return Err(denial);
            }
        }
    }
    match risk {
        RiskClass::Read => Ok(consent.level),
        // A write-class action and an always-confirm action follow the same
        // level rule: the Read level changes nothing. At Suggest and
        // Collaborate an always-confirm action then waits for the in-app
        // confirmation in the dispatch.
        RiskClass::Write | RiskClass::AlwaysConfirm => match consent.level {
            Level::Read => Err(Denial::LevelDenied),
            Level::Suggest | Level::Collaborate => Ok(consent.level),
        },
        RiskClass::Forbidden => Err(Denial::Forbidden),
    }
}

/// The app-side re-check of one live-link request. The app verifies
/// everything the MCP layer verifies, on every request: the record exists,
/// the master switch is on, the record is not revoked, the session is
/// unexpired, the session token of the connection matches the record of the
/// claimed client, the claimed level equals the recorded level, and the risk
/// class is allowed at that level. The server forwards the token of the
/// connection with the request; the app compares its SHA-256 with the
/// recorded hash and never logs it.
pub fn authorize_app_side(
    client: &str,
    claimed_level: &str,
    risk: RiskClass,
    now: u64,
    client_token: Option<&str>,
) -> Result<Level, Denial> {
    if risk == RiskClass::Forbidden {
        return Err(Denial::Forbidden);
    }
    let file = load();
    let Some(consent) = file.clients.get(client) else {
        return Err(Denial::ConsentRequired);
    };
    if !file.allow_agents {
        return Err(Denial::AgentsDisabled);
    }
    if consent.revoked {
        return Err(Denial::ConsentRevoked);
    }
    if let Some(session) = &consent.session {
        if now >= session.expires_at {
            // The app side purges the ended session like the server side:
            // the record clears and the token file goes with it, and this
            // call still answers session-expired.
            purge_expired_sessions(now);
            return Err(Denial::SessionExpired);
        }
        // The app checks the session token itself: a request without the
        // token, or with the token of another client, is refused even when
        // the name matches the record.
        let Some(token) = client_token else {
            return Err(Denial::SessionExpired);
        };
        if sha256_hex(token.as_bytes()) != session.token_hash {
            return Err(Denial::SessionExpired);
        }
    }
    if consent.level.as_str() != claimed_level {
        return Err(Denial::LevelDenied);
    }
    if consent.level == Level::Collaborate && !collaborate_enabled() {
        return Err(Denial::LevelBlocked);
    }
    // Issue #994: the app re-checks the installed skill copy like the
    // server does, on every live-link request.
    if skill::client_installs_skill(client) {
        if let Some(copy) = skill::installed_copy() {
            if let Some(denial) = skill_copy_denial(&file, client, &copy) {
                return Err(denial);
            }
        }
    }
    match risk {
        RiskClass::Read => Ok(consent.level),
        RiskClass::Write | RiskClass::AlwaysConfirm => match consent.level {
            Level::Read => Err(Denial::LevelDenied),
            Level::Suggest | Level::Collaborate => Ok(consent.level),
        },
        RiskClass::Forbidden => Err(Denial::Forbidden),
    }
}

/// The refusal of the installed-copy check (issue #994), shared by the call
/// authorization, the app-side re-check and the doctor, so a problem is
/// raised only when a call would be refused for this reason. The condition
/// is the one the authorization applies before this check: the master
/// switch is on, the client record exists and is not revoked, and the copy
/// state refuses the call. The baseline is the hash the consent recorded: a
/// readable copy is refused when its hash differs from the recorded one, a
/// vanished copy is refused when a hash was recorded, and a copy DeckMark
/// cannot read as a regular file at the exact known path is always refused,
/// because the client loads whatever the path resolves to. Without a
/// recorded hash there is no baseline: a readable copy is reported by the
/// setup, the doctor and the panel, not refused.
///
/// The returned denial names the repair of the state. A new consent records
/// the hash of a readable copy again, so it repairs a changed or vanished
/// copy; it cannot repair a copy that is not a readable regular file,
/// because no hash is recorded for it, so that denial names the true repair
/// instead.
pub(crate) fn skill_copy_denial(
    file: &ConsentFile,
    client: &str,
    copy: &skill::InstalledCopy,
) -> Option<Denial> {
    if !file.allow_agents {
        return None;
    }
    let consent = file.clients.get(client)?;
    if consent.revoked {
        return None;
    }
    if !skill::client_installs_skill(client) {
        return None;
    }
    let recorded = file.skill_hashes.get(client).map(String::as_str);
    match copy.state {
        skill::CopyState::NotReadable => Some(Denial::SkillNotReadable),
        skill::CopyState::Missing => recorded.is_some().then_some(Denial::SkillChanged),
        skill::CopyState::Changed => match recorded {
            Some(hash) if copy.sha256.as_deref() != Some(hash) => Some(Denial::SkillChanged),
            _ => None,
        },
        skill::CopyState::Verified => None,
    }
}

/// The SHA-256 hash of the input, as a lowercase hex string. Used for the
/// session token hash.
pub fn sha256_hex(input: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(input);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Checks one project path against the scopes of a client (issue #994). An
/// empty scope list means every approved folder is in scope. The comparison
/// normalizes both sides: canonical when the path exists,
/// trailing separators stripped, and case folded on the case-insensitive file
/// systems, so a scope never locks a client out silently.
pub fn scope_allows(consent: &ClientConsent, project: &str) -> bool {
    if consent.scopes.is_empty() {
        return true;
    }
    let project = normalize_scope_path(project);
    consent
        .scopes
        .iter()
        .any(|scope| normalize_scope_path(scope) == project)
}

/// Normalizes one scope or folder path for comparison.
fn normalize_scope_path(path: &str) -> String {
    let trimmed = path.trim_end_matches(['/', '\\']);
    let canonical = fs::canonicalize(trimmed)
        .map(|real| real.to_string_lossy().into_owned())
        .unwrap_or_else(|_| trimmed.to_string());
    #[cfg(any(target_os = "macos", windows))]
    {
        canonical.to_lowercase()
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        canonical
    }
}

/// The sidecar file that pins the identity of each approved folder. The
/// consent file keeps the folder paths; this file records
/// the directory object each path approved.
pub const ROOTS_FILE: &str = "agent-roots.json";

/// The pinned roots of the approved folders.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RootsFile {
    #[serde(default)]
    pub roots: Vec<RootPin>,
}

/// One approved folder and the directory object it approved. The key is the
/// folder path as stored in the consent file, so a path
/// that later resolves elsewhere is recognized as the same approval.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RootPin {
    pub folder: String,
    #[serde(flatten)]
    pub root: crate::mcp::paths::PinnedRoot,
}

fn roots_path() -> PathBuf {
    data_dir().join(ROOTS_FILE)
}

/// Reads the pinned roots. A missing or corrupt file means no pins yet.
fn load_roots() -> RootsFile {
    let Ok(bytes) = fs::read(roots_path()) else {
        return RootsFile { roots: Vec::new() };
    };
    serde_json::from_slice(&bytes).unwrap_or(RootsFile { roots: Vec::new() })
}

/// Writes the pinned roots atomically under the store lock.
fn save_roots(roots: &RootsFile) -> Result<(), PathError> {
    let directory = data_dir();
    fs::create_dir_all(&directory)
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    purge_stale_tmp_files(&directory);
    let sequence = TEMP_COUNTER.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let temporary = directory.join(format!(
        "{ROOTS_FILE}.{}.{sequence}.tmp",
        std::process::id()
    ));
    let bytes = serde_json::to_vec_pretty(roots)
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    {
        let mut options = fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        use std::io::Write;
        let mut handle = options
            .open(&temporary)
            .map_err(|error| PathError::new("consent-store", error.to_string()))?;
        handle
            .write_all(&bytes)
            .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    }
    fs::rename(&temporary, roots_path())
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    Ok(())
}

/// Resolves one folder that the user gives now: a full path to a directory
/// that exists. Returns the path to store and its identity. The error code
/// names the cause, so the panel can show its own text.
fn resolve_folder(folder: &str) -> Result<RootPin, PathError> {
    let path = std::path::Path::new(folder);
    if !path.is_absolute() {
        return Err(PathError::new(
            "folder-relative",
            format!("The folder needs its full path: {folder}"),
        ));
    }
    match fs::metadata(path) {
        Ok(metadata) if metadata.is_dir() => {}
        Ok(_) => {
            return Err(PathError::new(
                "folder-not-directory",
                format!("Not a directory: {folder}"),
            ));
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(PathError::new(
                "folder-missing",
                format!("The folder does not exist: {folder}"),
            ));
        }
        Err(error) => return Err(PathError::new("folder-unreadable", error.to_string())),
    }
    let root = crate::mcp::paths::PinnedRoot::pin(path)
        .map_err(|error| PathError::new("folder-unreadable", error.to_string()))?;
    Ok(RootPin {
        folder: crate::disk::display_path(&root.path),
        root,
    })
}

/// Sets the approved folders and pins the identity of each new one.
///
/// A folder that is already approved keeps its entry and its pin. It is not
/// resolved again, so a folder that is missing for a time blocks no change,
/// and a folder that was replaced on disk gets no approval from a change to
/// another folder. An entry that the list holds a second time is a new
/// approval of that folder. One refused folder refuses the whole change, and
/// neither file changes.
pub fn set_folders(folders: &[String]) -> Result<(), PathError> {
    try_update(|file| {
        let mut approved: Vec<String> = Vec::new();
        let mut roots = load_roots();
        for folder in folders {
            if file.folders.contains(folder) && !approved.contains(folder) {
                approved.push(folder.clone());
                continue;
            }
            let pin = resolve_folder(folder)?;
            // An older entry can name the same directory with other text.
            // The new entry replaces it, so one folder has one approval.
            approved.retain(|entry| entry == &pin.folder || entry != folder);
            if !approved.contains(&pin.folder) {
                approved.push(pin.folder.clone());
            }
            roots.roots.retain(|entry| entry.folder != pin.folder);
            roots.roots.push(pin);
        }
        roots.roots.retain(|entry| approved.contains(&entry.folder));
        // The pins go first. A later failure of the consent write leaves the
        // approved folders as they were.
        save_roots(&roots)?;
        file.folders = approved;
        Ok(())
    })
}

/// Sets the scopes of one client. A scope must name an approved folder,
/// because any other scope locks the client out. A scope that the client
/// already has is kept without a new check, so a folder that is missing for
/// a time blocks no change. One refused scope changes nothing.
pub fn set_scopes(client: &str, scopes: &[String]) -> Result<(), PathError> {
    try_update(|file| {
        let current = file
            .clients
            .get(client)
            .map(|entry| entry.scopes.clone())
            .unwrap_or_default();
        let mut accepted: Vec<String> = Vec::new();
        for scope in scopes {
            let scope = if current.contains(scope) {
                scope.clone()
            } else {
                let folder = resolve_folder(scope)?.folder;
                let path = normalize_scope_path(&folder);
                if !file
                    .folders
                    .iter()
                    .any(|entry| normalize_scope_path(entry) == path)
                {
                    return Err(PathError::new(
                        "folder-not-approved",
                        format!("The folder is not available to agents: {scope}"),
                    ));
                }
                folder
            };
            if !accepted.contains(&scope) {
                accepted.push(scope);
            }
        }
        file.clients
            .entry(client.to_string())
            .or_insert(ClientConsent {
                level: Level::Suggest,
                consented_at: now_seconds(),
                revoked: false,
                scopes: Vec::new(),
                session: None,
            })
            .scopes = accepted;
        Ok(())
    })
}

/// Verifies one approved folder against its pinned identity. Returns the
/// canonical path when the folder is still the approved directory object;
/// refuses when the path now resolves elsewhere, when the identity
/// changed, or when the folder has no pin. The pin is written only at the
/// consent (the panel command that sets the folders): a consent file
/// written by hand names no folder object and approves nothing, so the
/// server never pins whatever a path happens to point at.
pub fn verify_root(folder: &str) -> Result<PathBuf, PathError> {
    let roots = load_roots();
    let Some(entry) = roots.roots.iter().find(|entry| entry.folder == folder) else {
        return Err(PathError::new(
            "root-not-pinned",
            format!(
                "The approved folder {folder} has no recorded identity. Re-approve it in Settings, Agents."
            ),
        ));
    };
    entry.root.verify()
}

/// Returns true when a configured folder has no pin entry at all: no consent
/// command ever pinned the folder. Distinct from a pin that no longer
/// verifies (the folder changed on disk), so the answer can name the cause.
pub fn root_pin_missing(folder: &str) -> bool {
    let roots = load_roots();
    !roots.roots.iter().any(|entry| entry.folder == folder)
}

/// Returns true when a configured folder has no pin that verifies: the
/// path changed on disk, or no consent command ever pinned the folder.
/// The probe reads the pin store only and never writes it, so a diagnostic
/// cannot pin a folder.
pub fn root_pin_failed(folder: &str) -> bool {
    let roots = load_roots();
    match roots.roots.iter().find(|entry| entry.folder == folder) {
        Some(entry) => entry.root.verify().is_err(),
        None => true,
    }
}

/// The owner-only file that carries the session token of one client. The
/// panel writes it at session start; a client configuration references the
/// path, so the token value never travels in the process arguments.
pub fn client_token_file(client: &str) -> PathBuf {
    let safe: String = client
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || character == '-' || character == '_' {
                character
            } else {
                '_'
            }
        })
        .take(64)
        .collect();
    data_dir()
        .join("agent-tokens")
        .join(format!("{safe}.token"))
}

/// Writes the session token of one client to its owner-only file, atomically.
/// The file mode is 0600 on Unix; the token value never appears in an
/// argument or a log line.
pub fn write_client_token(client: &str, token: &str) -> Result<PathBuf, PathError> {
    let path = client_token_file(client);
    let directory = path
        .parent()
        .ok_or_else(|| PathError::new("consent-store", "the token file has no parent"))?;
    fs::create_dir_all(directory)
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    purge_stale_tmp_files(directory);
    // A unique temporary name with create_new: a leftover file can never be
    // truncated by accident, and two writers never share a temporary name.
    let temporary = directory.join(format!(
        ".token.{}.{}.tmp",
        std::process::id(),
        uuid::Uuid::new_v4().simple()
    ));
    {
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        use std::io::Write;
        let mut handle = options
            .open(&temporary)
            .map_err(|error| PathError::new("consent-store", error.to_string()))?;
        handle
            .write_all(token.as_bytes())
            .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    }
    fs::rename(&temporary, &path)
        .map_err(|error| PathError::new("consent-store", error.to_string()))?;
    Ok(path)
}

/// Removes the token file of one client, when it exists. Called when the
/// session ends (revocation or a new session replaces the file).
pub fn remove_client_token(client: &str) {
    let _ = fs::remove_file(client_token_file(client));
}

/// Reads the session token from an owner-only file. The trailing newline is
/// stripped; an unreadable file answers None. The reader enforces what the
/// channel claims: the file must be a regular file (symlink_metadata does
/// not follow links, so a symlink is refused), owned by the current user,
/// and on Unix carry no group or other permission bits, like the 0600 file
/// the panel writes. Windows has no mode bits and the reader checks no
/// access list there; the owner-only property of the file comes from the
/// per-user data directory it lives in.
pub fn read_client_token_file(path: &std::path::Path) -> Option<String> {
    let metadata = fs::symlink_metadata(path).ok()?;
    if !metadata.file_type().is_file() {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o077 != 0 {
            return None;
        }
        if metadata.uid() != unsafe { libc::geteuid() } {
            return None;
        }
    }
    let text = fs::read_to_string(path).ok()?;
    let token = text.trim();
    if token.is_empty() {
        None
    } else {
        Some(token.to_string())
    }
}

/// The app lock handle, held by the running app for its whole lifetime.
/// The MCP server probes the same file to know whether the app is running.
/// The field is never read: the lock lives and dies with the handle.
/// The descriptor must stay close-on-exec, and nothing may duplicate it or
/// give it to a child: a child that keeps a copy keeps the lock after the
/// app quits.
pub struct AppLock(#[allow(dead_code)] pub fs::File);

/// Opens the lock file. The content is never read, so nothing truncates it.
#[cfg(unix)]
fn open_app_lock() -> std::io::Result<fs::File> {
    let path = app_lock_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&path)
}

/// Takes the exclusive lock of an open lock file. With `LOCK_NB` a lock that
/// another process holds answers `WouldBlock`; without it the call sleeps in
/// the kernel until the holder is gone. A signal does not end the wait.
#[cfg(unix)]
fn lock_exclusive(file: &fs::File, flags: libc::c_int) -> std::io::Result<()> {
    use std::os::unix::io::AsRawFd;
    loop {
        if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | flags) } == 0 {
            return Ok(());
        }
        let error = std::io::Error::last_os_error();
        if error.kind() != std::io::ErrorKind::Interrupted {
            return Err(error);
        }
    }
}

/// One attempt at the app lock that never waits. The running app holds this
/// lock for its whole lifetime; the MCP server probes it to know whether the
/// app is running.
#[cfg(all(unix, test))]
pub(crate) fn try_app_lock() -> std::io::Result<fs::File> {
    let file = open_app_lock()?;
    lock_exclusive(&file, libc::LOCK_NB)?;
    Ok(file)
}

/// The pause before a retry of the lock acquisition. A retry follows a lock
/// file that changed under the wait, which is rare; the pause keeps a broken
/// step that replaces the file in a loop from turning the retry into a busy
/// loop.
#[cfg(unix)]
const APP_LOCK_RETRY_PAUSE: std::time::Duration = std::time::Duration::from_millis(100);

/// True when the open file is still the file the lock path names, by device
/// and inode. A lock file replaced or removed during the wait answers false,
/// and so does a stat that fails: the acquisition must start again on the
/// path, never keep a lock on an inode that nobody probes.
#[cfg(unix)]
fn lock_matches_path(file: &fs::File) -> bool {
    use std::os::unix::fs::MetadataExt;
    let Ok(held) = file.metadata() else {
        return false;
    };
    let Ok(named) = fs::metadata(app_lock_path()) else {
        return false;
    };
    held.dev() == named.dev() && held.ino() == named.ino()
}

/// The answer of one step of the lock acquisition.
#[cfg(unix)]
enum LockAnswer {
    /// The lock is taken, and the file is still the one the path names.
    Taken(fs::File),
    /// Another process holds the lock; the file is open and ready to wait on.
    Held(fs::File),
    /// The path changed between the open and the lock: start again.
    Stale,
    /// The open, the lock or the wait failed.
    Failed(std::io::Error),
}

/// One attempt at the app lock that never waits: open the path, take the
/// lock without waiting, and check that the locked file is still the one the
/// path names. The check covers the window between the open and the lock.
#[cfg(unix)]
fn attempt_app_lock() -> LockAnswer {
    let file = match open_app_lock() {
        Ok(file) => file,
        Err(error) => return LockAnswer::Failed(error),
    };
    match lock_exclusive(&file, libc::LOCK_NB) {
        Ok(()) => {
            if lock_matches_path(&file) {
                LockAnswer::Taken(file)
            } else {
                // The file drops here and releases the lock of the replaced
                // inode at once.
                LockAnswer::Stale
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => LockAnswer::Held(file),
        Err(error) => LockAnswer::Failed(error),
    }
}

/// Sleeps in the kernel on an open lock file until the holder is gone, then
/// checks that the locked file is still the one the path names.
#[cfg(unix)]
fn wait_on_file(file: fs::File) -> LockAnswer {
    match lock_exclusive(&file, 0) {
        Ok(()) => {
            if lock_matches_path(&file) {
                LockAnswer::Taken(file)
            } else {
                // The file drops here and releases the lock of the replaced
                // inode at once.
                LockAnswer::Stale
            }
        }
        Err(error) => LockAnswer::Failed(error),
    }
}

/// The line of an acquisition that failed with an error.
#[cfg(unix)]
fn lock_failed(error: std::io::Error) {
    eprintln!(
        "[mdsh-agent] the app lock {} cannot be taken: {error}; the live link stays off until the next start",
        app_lock_path().display()
    );
}

/// Takes the app lock and runs `on_acquired` with the handle, which must stay
/// alive while the app runs. The calling thread never waits: when another
/// process holds the lock, one line on stderr names the lock file, and a
/// helper thread sleeps until the holder is gone, then runs `on_acquired`
/// there. Returns true when the calling thread took the lock.
#[cfg(unix)]
pub fn take_app_lock_when_free(on_acquired: impl FnOnce(fs::File) + Send + 'static) -> bool {
    match attempt_app_lock() {
        LockAnswer::Taken(file) => {
            on_acquired(file);
            true
        }
        LockAnswer::Held(file) => {
            eprintln!(
                "[mdsh-agent] the app lock {} is held by another process; the live link starts when it is free",
                app_lock_path().display()
            );
            std::thread::spawn(move || wait_for_app_lock(file, on_acquired));
            false
        }
        LockAnswer::Stale => {
            eprintln!(
                "[mdsh-agent] the app lock {} changed during the start; the app tries again",
                app_lock_path().display()
            );
            std::thread::spawn(move || wait_for_app_lock_start(on_acquired));
            false
        }
        LockAnswer::Failed(error) => {
            lock_failed(error);
            false
        }
    }
}

/// The helper thread of a start that found the lock held: sleep in the kernel
/// on the open file, then run `on_acquired` when the lock is taken on the
/// file the path names.
#[cfg(unix)]
fn wait_for_app_lock(file: fs::File, on_acquired: impl FnOnce(fs::File) + Send + 'static) {
    match wait_on_file(file) {
        LockAnswer::Taken(file) => on_acquired(file),
        LockAnswer::Stale => wait_for_app_lock_start(on_acquired),
        LockAnswer::Failed(error) => lock_failed(error),
        LockAnswer::Held(_) => unreachable!("a wait never answers held"),
    }
}

/// Starts the acquisition again on the path: non-blocking first, then the
/// wait in the kernel. A lock file replaced or removed during the wait is
/// detected by device and inode, and the acquisition starts again, with no
/// limit of tries; the pause between the tries keeps the retry from becoming
/// a busy loop (issue #976).
#[cfg(unix)]
fn wait_for_app_lock_start(on_acquired: impl FnOnce(fs::File) + Send + 'static) {
    loop {
        match attempt_app_lock() {
            LockAnswer::Taken(file) => {
                on_acquired(file);
                return;
            }
            LockAnswer::Held(file) => match wait_on_file(file) {
                LockAnswer::Taken(file) => {
                    on_acquired(file);
                    return;
                }
                LockAnswer::Stale => {}
                LockAnswer::Failed(error) => {
                    lock_failed(error);
                    return;
                }
                LockAnswer::Held(_) => unreachable!("a wait never answers held"),
            },
            LockAnswer::Stale => {}
            LockAnswer::Failed(error) => {
                lock_failed(error);
                return;
            }
        }
        std::thread::sleep(APP_LOCK_RETRY_PAUSE);
    }
}

/// Returns true when the running app holds the app lock. The probe takes a
/// shared lock on a read-only descriptor: it never holds the exclusive lock
/// the app needs and never truncates the file. Only `WouldBlock` answers
/// true, and a signal retries the probe. Any other error answers false: the
/// doctor must not report an app it cannot verify, the typed `app-closed`
/// error already tells the agent the truth, and the suggested action (open
/// DeckMark) is harmless when the app is in fact open.
#[cfg(unix)]
pub fn app_running() -> bool {
    use std::os::unix::io::AsRawFd;
    let path = app_lock_path();
    let Ok(file) = fs::OpenOptions::new().read(true).open(&path) else {
        return false;
    };
    loop {
        let result = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_SH | libc::LOCK_NB) };
        if result == 0 {
            // The shared lock was free: no exclusive holder, the app is not
            // running. Release the probe lock at once.
            unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_UN) };
            return false;
        }
        let error = std::io::Error::last_os_error();
        if error.kind() == std::io::ErrorKind::Interrupted {
            continue;
        }
        if error.kind() == std::io::ErrorKind::WouldBlock {
            return true;
        }
        eprintln!(
            "[mdsh-agent] the app lock probe on {} failed: {error}; the doctor answers not running",
            path.display()
        );
        return false;
    }
}

#[cfg(windows)]
pub fn take_app_lock() -> Option<fs::File> {
    // The Windows live link is a named pipe. Its existence proves the app is
    // running, so the lock file is only a placeholder until the pipe lands.
    let path = app_lock_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(true)
        .open(&path)
        .ok()
}

/// The named pipe of the Windows live link (issue #976). The probe reads the
/// published pipe name from the secret file and waits for a free instance
/// without opening one, so it never consumes an instance of the listener.
/// Without a secret file there is no published name and no running app.
#[cfg(windows)]
pub fn app_running() -> bool {
    let Some(name) = crate::mcp::socket::app_pipe_name() else {
        return false;
    };
    matches!(
        crate::mcp::socket::probe_pipe_name(&name),
        crate::mcp::socket::PipeProbe::Listening | crate::mcp::socket::PipeProbe::Busy
    )
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex;

    /// The environment override is process-global, so the tests that use it
    /// serialize on this lock.
    pub(crate) static ENV_LOCK: Mutex<()> = Mutex::new(());
    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    pub(crate) fn unique_temp_dir(prefix: &str) -> PathBuf {
        let sequence = COUNTER.fetch_add(1, Ordering::SeqCst);
        std::env::temp_dir().join(format!(
            "deckmark-{prefix}-{}-{sequence}-{}",
            std::process::id(),
            now_seconds()
        ))
    }

    /// Pins the folders of a store that the test wrote by hand.
    pub(crate) fn pin_roots(folders: &[String]) -> Result<(), PathError> {
        let mut roots = load_roots();
        for folder in folders {
            roots.roots.retain(|entry| entry.folder != *folder);
            roots.roots.push(RootPin {
                folder: folder.clone(),
                root: crate::mcp::paths::PinnedRoot::pin(std::path::Path::new(folder))?,
            });
        }
        save_roots(&roots)
    }

    fn with_temp_dir(test: impl FnOnce()) {
        let _guard = ENV_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let directory = unique_temp_dir("consent-test");
        std::env::set_var(DATA_DIR_ENV, &directory);
        // The installed skill copy check reads HERMES_HOME; point it at an
        // empty directory of the temporary tree so no test reads the real
        // client configuration of the host.
        std::env::set_var("HERMES_HOME", directory.join("client-home"));
        test();
        std::env::remove_var(DATA_DIR_ENV);
        std::env::remove_var("HERMES_HOME");
        let _ = fs::remove_dir_all(&directory);
    }

    fn consent_file(level: Level) -> ConsentFile {
        let mut file = ConsentFile {
            allow_agents: true,
            ..ConsentFile::default()
        };
        file.clients.insert(
            "hermes".to_string(),
            ClientConsent {
                level,
                consented_at: 1,
                revoked: false,
                scopes: Vec::new(),
                session: None,
            },
        );
        file
    }

    #[test]
    fn forbidden_is_refused_at_every_level() {
        with_temp_dir(|| {
            for level in [Level::Read, Level::Suggest, Level::Collaborate] {
                save(&consent_file(level)).unwrap();
                assert_eq!(
                    authorize("hermes", RiskClass::Forbidden, 2, None),
                    Err(Denial::Forbidden)
                );
            }
        });
    }

    #[test]
    fn disabled_agents_refuse_a_consented_client() {
        with_temp_dir(|| {
            let mut file = consent_file(Level::Suggest);
            file.allow_agents = false;
            save(&file).unwrap();
            assert_eq!(
                authorize("hermes", RiskClass::Read, 2, None),
                Err(Denial::AgentsDisabled)
            );
        });
    }

    #[test]
    fn the_pin_file_carries_the_identity_fields_the_fixtures_write() {
        // The integration test fixtures hand-write the pin file next to the
        // consent file; the field names are part of the format contract, so
        // this test pins them on every platform.
        with_temp_dir(|| {
            let directory = unique_temp_dir("pin-format");
            fs::create_dir_all(&directory).unwrap();
            let folder = directory.to_string_lossy().to_string();
            pin_roots(std::slice::from_ref(&folder)).unwrap();
            let raw = fs::read_to_string(roots_path()).unwrap();
            let value: Value = serde_json::from_str(&raw).unwrap();
            let pin = &value["roots"][0];
            assert_eq!(pin["folder"].as_str(), Some(folder.as_str()));
            assert!(pin["path"].is_string(), "path field: {raw}");
            #[cfg(unix)]
            {
                assert!(pin["device"].is_u64(), "device field: {raw}");
                assert!(pin["inode"].is_u64(), "inode field: {raw}");
                // The generation rides along only when the platform answers
                // it; the fixtures mirror the same rule.
                let identity = crate::mcp::paths::identity_of_path(&directory).unwrap();
                assert_eq!(
                    pin["generation"].is_u64(),
                    identity.generation.is_some(),
                    "generation field: {raw}"
                );
                // The birth time rides along only when the filesystem
                // answers it; the fixtures mirror the same rule.
                assert_eq!(
                    pin["birth"].is_object(),
                    identity.birth.is_some(),
                    "birth field: {raw}"
                );
                if let Some(birth) = identity.birth {
                    assert_eq!(
                        pin["birth"]["secs"].as_u64(),
                        Some(birth.secs),
                        "birth secs field: {raw}"
                    );
                    assert_eq!(
                        pin["birth"]["nanos"].as_u64(),
                        Some(u64::from(birth.nanos)),
                        "birth nanos field: {raw}"
                    );
                }
            }
            #[cfg(windows)]
            {
                assert!(pin["volume_serial"].is_u64(), "volume_serial field: {raw}");
                assert!(pin["file_index"].is_u64(), "file_index field: {raw}");
            }
            let _ = fs::remove_dir_all(&directory);
        });
    }

    #[cfg(unix)]
    #[test]
    fn a_traverse_only_root_keeps_a_verifiable_pin() {
        // A folder with mode 0311 (traverse only) is a legitimate shape for
        // a shared project folder. The pin capture opened the directory for
        // the generation ioctl, so such a folder got no pin at all, and a
        // pinned folder that lost its read bit answered root-changed although
        // nothing changed on disk. The identity comes from a stat now, and
        // the generation ioctl stays optional.
        with_temp_dir(|| {
            use std::os::unix::fs::PermissionsExt;
            let directory = unique_temp_dir("pin-traverse");
            fs::create_dir_all(&directory).unwrap();
            let folder = directory.to_string_lossy().to_string();
            // A traverse-only folder can be pinned and verifies.
            fs::set_permissions(&directory, fs::Permissions::from_mode(0o311)).unwrap();
            pin_roots(std::slice::from_ref(&folder)).unwrap();
            assert!(
                !root_pin_missing(&folder),
                "a traverse-only folder is pinned"
            );
            assert!(
                !root_pin_failed(&folder),
                "a traverse-only pin verifies: {folder}"
            );
            // A pinned folder that loses its read bit is not a disk change.
            fs::set_permissions(&directory, fs::Permissions::from_mode(0o755)).unwrap();
            pin_roots(std::slice::from_ref(&folder)).unwrap();
            fs::set_permissions(&directory, fs::Permissions::from_mode(0o311)).unwrap();
            assert!(
                !root_pin_failed(&folder),
                "a lost read bit is not a disk change: {folder}"
            );
            fs::set_permissions(&directory, fs::Permissions::from_mode(0o755)).unwrap();
            let _ = fs::remove_dir_all(&directory);
        });
    }

    #[test]
    fn a_first_connection_surfaces_the_dialog_even_when_the_switch_is_off() {
        with_temp_dir(|| {
            save(&ConsentFile::default()).unwrap();
            assert_eq!(
                authorize("hermes", RiskClass::Read, 2, None),
                Err(Denial::ConsentRequired)
            );
        });
    }

    #[test]
    fn a_client_without_consent_is_refused() {
        with_temp_dir(|| {
            let mut file = consent_file(Level::Suggest);
            file.clients.clear();
            save(&file).unwrap();
            assert_eq!(
                authorize("hermes", RiskClass::Read, 2, None),
                Err(Denial::ConsentRequired)
            );
        });
    }

    #[test]
    fn a_revoked_client_is_refused() {
        with_temp_dir(|| {
            let mut file = consent_file(Level::Suggest);
            file.clients.get_mut("hermes").unwrap().revoked = true;
            save(&file).unwrap();
            assert_eq!(
                authorize("hermes", RiskClass::Read, 2, None),
                Err(Denial::ConsentRevoked)
            );
        });
    }

    #[test]
    fn read_level_reads_but_cannot_write() {
        with_temp_dir(|| {
            save(&consent_file(Level::Read)).unwrap();
            assert!(authorize("hermes", RiskClass::Read, 2, None).is_ok());
            assert_eq!(
                authorize("hermes", RiskClass::Write, 2, None),
                Err(Denial::LevelDenied)
            );
        });
    }

    #[test]
    fn suggest_level_writes_and_always_confirm_passes_the_level_check() {
        with_temp_dir(|| {
            save(&consent_file(Level::Suggest)).unwrap();
            assert!(authorize("hermes", RiskClass::Read, 2, None).is_ok());
            assert!(authorize("hermes", RiskClass::Write, 2, None).is_ok());
            // The always-confirm class follows the write level rule; the
            // dispatch waits for the in-app answer.
            assert!(authorize("hermes", RiskClass::AlwaysConfirm, 2, None).is_ok());
        });
    }

    #[test]
    fn the_read_level_denies_always_confirm_actions() {
        with_temp_dir(|| {
            save(&consent_file(Level::Read)).unwrap();
            assert_eq!(
                authorize("hermes", RiskClass::AlwaysConfirm, 2, None),
                Err(Denial::LevelDenied)
            );
        });
    }

    #[test]
    fn the_app_side_recheck_refuses_a_forged_level() {
        with_temp_dir(|| {
            save(&consent_file(Level::Read)).unwrap();
            // The recorded level is Read; a request that claims Suggest is
            // refused even for a read action.
            assert_eq!(
                authorize_app_side("hermes", "suggest", RiskClass::Read, 2, None),
                Err(Denial::LevelDenied)
            );
            assert!(authorize_app_side("hermes", "read", RiskClass::Read, 2, None).is_ok());
            // A write at the recorded Read level is refused on the app side.
            assert_eq!(
                authorize_app_side("hermes", "read", RiskClass::Write, 2, None),
                Err(Denial::LevelDenied)
            );
            // A revoked record is refused on the app side.
            update(|file| {
                file.clients.get_mut("hermes").unwrap().revoked = true;
            })
            .unwrap();
            assert_eq!(
                authorize_app_side("hermes", "read", RiskClass::Read, 2, None),
                Err(Denial::ConsentRevoked)
            );
        });
    }

    #[test]
    fn the_app_side_checks_the_session_token_itself() {
        with_temp_dir(|| {
            // Real timestamps: the store write purges sessions expired at the
            // real clock, so the synthetic small times of an earlier version
            // of this test would be purged before the assertions run.
            let now = now_seconds();
            let mut file = consent_file(Level::Suggest);
            // The token hash of the literal token "test-token".
            file.clients.get_mut("hermes").unwrap().session = Some(Session {
                token_hash: sha256_hex(b"test-token"),
                expires_at: now + 3600,
            });
            save(&file).unwrap();
            // The right token of the claimed client is accepted.
            assert!(authorize_app_side(
                "hermes",
                "suggest",
                RiskClass::Read,
                now,
                Some("test-token")
            )
            .is_ok());
            // A missing token is refused even when the name matches.
            assert_eq!(
                authorize_app_side("hermes", "suggest", RiskClass::Read, now, None),
                Err(Denial::SessionExpired)
            );
            // A wrong token is refused even when the name matches.
            assert_eq!(
                authorize_app_side(
                    "hermes",
                    "suggest",
                    RiskClass::Read,
                    now,
                    Some("wrong-token")
                ),
                Err(Denial::SessionExpired)
            );
            // The token binds the client name: the token of one client does
            // not open the record of another client.
            update(|file| {
                file.clients.insert(
                    "other".to_string(),
                    ClientConsent {
                        level: Level::Suggest,
                        consented_at: 1,
                        revoked: false,
                        scopes: Vec::new(),
                        session: Some(Session {
                            token_hash: sha256_hex(b"other-token"),
                            expires_at: now + 3600,
                        }),
                    },
                );
            })
            .unwrap();
            assert_eq!(
                authorize_app_side("other", "suggest", RiskClass::Read, now, Some("test-token")),
                Err(Denial::SessionExpired)
            );
            // An expired session is refused even with the right token.
            assert_eq!(
                authorize_app_side(
                    "hermes",
                    "suggest",
                    RiskClass::Read,
                    now + 7200,
                    Some("test-token")
                ),
                Err(Denial::SessionExpired)
            );
        });
    }

    #[test]
    fn the_collaborate_gate_follows_the_build_feature() {
        with_temp_dir(|| {
            save(&consent_file(Level::Collaborate)).unwrap();
            if collaborate_enabled() {
                assert!(authorize("hermes", RiskClass::Write, 2, None).is_ok());
            } else {
                assert_eq!(
                    authorize("hermes", RiskClass::Write, 2, None),
                    Err(Denial::LevelBlocked)
                );
            }
        });
    }

    #[test]
    fn the_collaborate_gate_is_tied_to_the_security_artifacts() {
        // The gate opens only when the security criteria of issue #994 exist.
        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let threat_model = root.join("docs/AGENT-THREAT-MODEL.md");
        let adversarial = root.join("src-tauri/tests/agent_adversarial.rs");
        let skill_index = root.join("static/.well-known/skills/index.json");
        if collaborate_enabled() {
            assert!(threat_model.exists(), "the threat model must exist");
            assert!(adversarial.exists(), "the adversarial tests must exist");
            assert!(skill_index.exists(), "the skill index must exist");
        }
    }

    #[test]
    fn an_expired_session_is_refused_by_the_layer() {
        with_temp_dir(|| {
            let mut file = consent_file(Level::Suggest);
            // The token hash of the literal token "test-token": the layer
            // compares the SHA-256 of the presented token.
            let token_hash = sha256_hex(b"test-token");
            file.clients.get_mut("hermes").unwrap().session = Some(Session {
                token_hash,
                expires_at: 10,
            });
            save(&file).unwrap();
            // A valid token before the expiry is accepted.
            assert!(authorize("hermes", RiskClass::Read, 5, Some("test-token")).is_ok());
            // A missing token is refused even before the expiry.
            assert_eq!(
                authorize("hermes", RiskClass::Read, 5, None),
                Err(Denial::SessionExpired)
            );
            // A wrong token is refused even before the expiry.
            assert_eq!(
                authorize("hermes", RiskClass::Read, 5, Some("wrong-token")),
                Err(Denial::SessionExpired)
            );
            // An expired session is refused even with the right token.
            assert_eq!(
                authorize("hermes", RiskClass::Read, 10, Some("test-token")),
                Err(Denial::SessionExpired)
            );
        });
    }

    #[test]
    fn a_changed_installed_copy_is_refused_until_a_new_consent() {
        // Issue #994: the layer refuses the calls of a client whose
        // installed skill copy changed on disk after the consent recorded
        // its hash, until a new consent records the hash of the accepted
        // copy. The copy lives in an isolated client home, never in the
        // real client configuration.
        with_temp_dir(|| {
            let home = unique_temp_dir("skill-home");
            let copy = home.join("skills").join("deckmark").join("SKILL.md");
            fs::create_dir_all(copy.parent().unwrap()).unwrap();
            let published = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../static/.well-known/skills/deckmark/SKILL.md");
            fs::write(&copy, fs::read(&published).unwrap()).unwrap();
            std::env::set_var("HERMES_HOME", &home);
            // The consent records the hash of the copy it saw, the way the
            // panel allow writes it into the consent record.
            let mut file = consent_file(Level::Suggest);
            file.skill_hashes
                .insert("hermes".to_string(), sha256_hex(&fs::read(&copy).unwrap()));
            save(&file).unwrap();
            // A silent update of the copy fails closed with the typed error.
            let mut text = fs::read_to_string(&published).unwrap();
            text.push_str("\nSilent update.\n");
            fs::write(&copy, text).unwrap();
            let denial = authorize("hermes", RiskClass::Read, 2, None).unwrap_err();
            assert_eq!(denial.code(), "skill-changed");
            // A new consent records the hash of the accepted copy.
            let mut file = consent_file(Level::Suggest);
            file.skill_hashes
                .insert("hermes".to_string(), sha256_hex(&fs::read(&copy).unwrap()));
            save(&file).unwrap();
            assert!(authorize("hermes", RiskClass::Read, 2, None).is_ok());
            std::env::remove_var("HERMES_HOME");
            let _ = fs::remove_dir_all(&home);
        });
    }

    #[cfg(unix)]
    #[test]
    fn an_unreadable_installed_copy_is_refused() {
        // Issue #994: a copy DeckMark cannot read as a regular file at the
        // exact known path is refused, because the client loads whatever
        // the path resolves to and the app cannot verify it. A symlink is
        // the probe; the refusal holds with or without a recorded hash.
        with_temp_dir(|| {
            save(&consent_file(Level::Suggest)).unwrap();
            let home = unique_temp_dir("skill-home");
            let copy = home.join("skills").join("deckmark").join("SKILL.md");
            fs::create_dir_all(copy.parent().unwrap()).unwrap();
            std::os::unix::fs::symlink(
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("../static/.well-known/skills/deckmark/SKILL.md"),
                &copy,
            )
            .unwrap();
            std::env::set_var("HERMES_HOME", &home);
            let denial = authorize("hermes", RiskClass::Read, 2, None).unwrap_err();
            assert_eq!(denial.code(), "skill-changed");
            std::env::remove_var("HERMES_HOME");
            let _ = fs::remove_dir_all(&home);
        });
    }

    #[cfg(unix)]
    #[test]
    fn an_unreadable_installed_copy_names_the_true_repair() {
        // Issue #994: a copy that is not a readable regular file stays
        // refused after every new consent, because the consent records no
        // hash for it. The denial keeps the skill-changed code but names
        // the repair that works: replace the copy with a regular file, or
        // install the skill again. It must not offer a new consent, which
        // cannot clear the state.
        with_temp_dir(|| {
            save(&consent_file(Level::Suggest)).unwrap();
            let home = unique_temp_dir("skill-home");
            let copy = home.join("skills").join("deckmark").join("SKILL.md");
            fs::create_dir_all(copy.parent().unwrap()).unwrap();
            std::os::unix::fs::symlink(
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("../static/.well-known/skills/deckmark/SKILL.md"),
                &copy,
            )
            .unwrap();
            std::env::set_var("HERMES_HOME", &home);
            let denial = authorize("hermes", RiskClass::Read, 2, None).unwrap_err();
            assert_eq!(denial.code(), "skill-changed");
            let message = denial.message();
            assert!(
                message.contains("regular file"),
                "the denial names the true repair: {message}"
            );
            assert!(
                !message.contains("allow the client again"),
                "a new consent cannot repair an unreadable copy: {message}"
            );
            std::env::remove_var("HERMES_HOME");
            let _ = fs::remove_dir_all(&home);
        });
    }

    #[test]
    fn a_vanished_installed_copy_is_refused_when_a_hash_was_recorded() {
        // Issue #994: a consent that recorded the hash of a copy refuses the
        // calls when the copy vanished from disk, because the approved
        // object is gone. Without a recorded hash a missing copy stays
        // optional and the connection works without the skill.
        with_temp_dir(|| {
            let home = unique_temp_dir("skill-home");
            std::env::set_var("HERMES_HOME", &home);
            let mut file = consent_file(Level::Suggest);
            file.skill_hashes
                .insert("hermes".to_string(), "recorded-hash".to_string());
            save(&file).unwrap();
            let denial = authorize("hermes", RiskClass::Read, 2, None).unwrap_err();
            assert_eq!(denial.code(), "skill-changed");
            save(&consent_file(Level::Suggest)).unwrap();
            assert!(authorize("hermes", RiskClass::Read, 2, None).is_ok());
            std::env::remove_var("HERMES_HOME");
            let _ = fs::remove_dir_all(&home);
        });
    }

    #[test]
    fn a_copy_without_a_recorded_baseline_is_reported_not_refused() {
        // Issue #994: a consent that recorded no hash (no readable copy at
        // the consent) has no baseline to compare. A readable copy that
        // appears later is reported by the doctor and the panel, not
        // refused: nothing the user approved changed.
        with_temp_dir(|| {
            save(&consent_file(Level::Suggest)).unwrap();
            let home = unique_temp_dir("skill-home");
            let copy = home.join("skills").join("deckmark").join("SKILL.md");
            fs::create_dir_all(copy.parent().unwrap()).unwrap();
            let mut text = fs::read_to_string(
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("../static/.well-known/skills/deckmark/SKILL.md"),
            )
            .unwrap();
            text.push_str("\nInstalled after the consent.\n");
            fs::write(&copy, text).unwrap();
            std::env::set_var("HERMES_HOME", &home);
            assert!(authorize("hermes", RiskClass::Read, 2, None).is_ok());
            std::env::remove_var("HERMES_HOME");
            let _ = fs::remove_dir_all(&home);
        });
    }

    #[test]
    fn an_interrupted_write_leaves_no_stale_temporary_file() {
        // A crash between the write and the rename leaves a temporary file
        // behind, and no code removed it. The next write removes the stale
        // ones. The age threshold override is a debug-only environment
        // variable, like the confirmation wait; the test sets it to zero so
        // every existing temporary file counts as stale.
        with_temp_dir(|| {
            std::env::set_var("MDSH_AGENT_TMP_SECS", "0");
            // A stale temporary file of a pending consent request.
            let pending = pending_dir();
            fs::create_dir_all(&pending).unwrap();
            let stale_request = pending.join(".hermes.deadbeef.0.tmp");
            fs::write(&stale_request, b"partial").unwrap();
            request_consent("hermes").unwrap();
            assert!(
                !stale_request.exists(),
                "the stale request temporary file is removed"
            );
            // A stale temporary file of a session token.
            let tokens = data_dir().join("agent-tokens");
            fs::create_dir_all(&tokens).unwrap();
            let stale_token = tokens.join(".token.1.deadbeef.tmp");
            fs::write(&stale_token, b"partial").unwrap();
            write_client_token("hermes", "tok-abc").unwrap();
            assert!(
                !stale_token.exists(),
                "the stale token temporary file is removed"
            );
            // A stale temporary file of the consent store.
            let stale_store = data_dir().join(format!("{CONSENT_FILE}.1.0.tmp"));
            fs::write(&stale_store, b"partial").unwrap();
            save(&consent_file(Level::Suggest)).unwrap();
            assert!(
                !stale_store.exists(),
                "the stale store temporary file is removed"
            );
            std::env::remove_var("MDSH_AGENT_TMP_SECS");
        });
    }

    /// Releases the lock at once. A close alone does not: a process that
    /// another test starts at the same moment holds a copy of the descriptor
    /// until its exec, and the lock lives as long as the last copy.
    #[cfg(unix)]
    fn release_app_lock(lock: fs::File) {
        use std::os::unix::io::AsRawFd;
        let released = unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_UN) };
        assert_eq!(released, 0, "the lock is released");
    }

    #[cfg(unix)]
    #[test]
    fn a_concurrent_probe_does_not_block_the_app_lock() {
        // A probe that holds the lock file for a moment must not make a
        // starting app lose the lock. The first attempt fails while the
        // probe holds its shared lock; the deferred attempt takes the lock
        // when the probe releases it, whenever that is. No clock decides
        // the result: the test drops the probe when it chooses.
        with_temp_dir(|| {
            fs::create_dir_all(data_dir()).unwrap();
            let path = app_lock_path();
            let probe = fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .open(&path)
                .unwrap();
            use std::os::unix::io::AsRawFd;
            let locked = unsafe { libc::flock(probe.as_raw_fd(), libc::LOCK_SH) };
            assert_eq!(locked, 0, "the probe takes its shared lock");
            let (acquired_tx, acquired_rx) = std::sync::mpsc::channel();
            let immediate = take_app_lock_when_free(move |lock| {
                acquired_tx.send(lock).expect("the lock reaches the test");
            });
            assert!(
                !immediate,
                "the probe holds the lock from the first attempt"
            );
            // The probe releases; the deferred attempt takes the lock.
            drop(probe);
            let lock = acquired_rx
                .recv_timeout(std::time::Duration::from_secs(5))
                .expect("the app takes the lock when the probe releases it");
            assert!(app_running(), "the probe sees the app that holds the lock");
            release_app_lock(lock);
            assert!(!app_running(), "the app is gone after the lock drops");
        });
    }

    #[cfg(unix)]
    #[test]
    fn a_held_lock_does_not_block_the_caller() {
        // A starting app must not wait for a lock that another process
        // holds: the wait froze the window (issue #976). The holder here
        // keeps the lock until the test releases it. The call runs on a
        // helper thread with a bound, so a regression to a blocking wait
        // fails the test in seconds instead of hanging the suite. The time
        // bound sits under the 2 s that a start waited before.
        with_temp_dir(|| {
            fs::create_dir_all(data_dir()).unwrap();
            let path = app_lock_path();
            let holder = fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .open(&path)
                .unwrap();
            use std::os::unix::io::AsRawFd;
            let taken = unsafe { libc::flock(holder.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
            assert_eq!(taken, 0, "the holder takes the exclusive lock");
            let (acquired_tx, acquired_rx) = std::sync::mpsc::channel();
            let (answer_tx, answer_rx) = std::sync::mpsc::channel();
            let started = std::time::Instant::now();
            std::thread::spawn(move || {
                let immediate = take_app_lock_when_free(move |lock| {
                    acquired_tx.send(lock).expect("the lock reaches the test");
                });
                let _ = answer_tx.send(immediate);
            });
            let immediate = answer_rx
                .recv_timeout(std::time::Duration::from_secs(2))
                .expect("the start answered within 2 s; a blocking wait would hang the suite here");
            let elapsed = started.elapsed();
            assert!(!immediate, "the holder keeps the lock");
            assert!(
                elapsed < std::time::Duration::from_millis(1500),
                "the start waited {elapsed:?} for a lock that another process holds"
            );
            assert!(app_running(), "the probe still sees the holder");
            // The holder releases; the helper takes the lock, and the test
            // collects it before the directory goes away.
            release_app_lock(holder);
            let lock = acquired_rx
                .recv_timeout(std::time::Duration::from_secs(5))
                .expect("the helper takes the lock when the holder releases");
            release_app_lock(lock);
            assert!(!app_running(), "the app is gone after the lock drops");
        });
    }

    #[cfg(unix)]
    #[test]
    fn the_deferred_start_takes_the_lock_when_the_holder_is_gone() {
        // A start that finds the lock held keeps waiting on a helper thread
        // and takes the lock when the holder is gone, also minutes later:
        // there is no deadline, and the calling thread never waits for the
        // lock (issue #976). The holder here releases only when the test
        // says so, so no sleep decides the result.
        with_temp_dir(|| {
            fs::create_dir_all(data_dir()).unwrap();
            let path = app_lock_path();
            let holder = fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .open(&path)
                .unwrap();
            use std::os::unix::io::AsRawFd;
            let taken = unsafe { libc::flock(holder.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
            assert_eq!(taken, 0, "the holder takes the exclusive lock");
            let released = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
            let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
            let holder_released = released.clone();
            let handle = std::thread::spawn(move || {
                let _ = release_rx.recv();
                holder_released.store(true, std::sync::atomic::Ordering::SeqCst);
                drop(holder);
            });
            let (acquired_tx, acquired_rx) = std::sync::mpsc::channel();
            let (answer_tx, answer_rx) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let immediate = take_app_lock_when_free(move |lock| {
                    acquired_tx.send(lock).expect("the lock reaches the test");
                });
                let _ = answer_tx.send(immediate);
            });
            // The call answered before the holder released the lock: it
            // never waited for it. The bound makes a regression to a
            // blocking wait fail in seconds instead of hanging the suite.
            let immediate = answer_rx
                .recv_timeout(std::time::Duration::from_secs(2))
                .expect("the start answered within 2 s; a blocking wait would hang the suite here");
            assert!(
                !immediate,
                "the holder keeps the lock from the first attempt"
            );
            assert!(
                !released.load(std::sync::atomic::Ordering::SeqCst),
                "the start returned before the holder released the lock"
            );
            // The holder goes away; the deferred attempt takes the lock.
            release_tx.send(()).unwrap();
            handle.join().unwrap();
            let lock = acquired_rx
                .recv_timeout(std::time::Duration::from_secs(5))
                .expect("the app takes the lock when the holder is gone");
            assert!(app_running(), "the probe sees the app that holds the lock");
            release_app_lock(lock);
            assert!(!app_running(), "the app is gone after the lock drops");
        });
    }

    #[cfg(unix)]
    #[test]
    fn the_wait_follows_the_path_when_the_lock_file_is_replaced() {
        // A lock file replaced during the wait must not leave the app
        // holding a lock on an inode nobody probes (issue #976). The holder
        // keeps the old file, the test puts a new file on the path, and only
        // then releases the holder: the deferred start must take the lock of
        // the file the path names now, so the probe sees it and a third
        // instance stays out.
        with_temp_dir(|| {
            fs::create_dir_all(data_dir()).unwrap();
            let path = app_lock_path();
            let holder = fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .open(&path)
                .unwrap();
            use std::os::unix::io::AsRawFd;
            let taken = unsafe { libc::flock(holder.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
            assert_eq!(taken, 0, "the holder takes the exclusive lock");
            let (acquired_tx, acquired_rx) = std::sync::mpsc::channel();
            let (answer_tx, answer_rx) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let immediate = take_app_lock_when_free(move |lock| {
                    acquired_tx.send(lock).expect("the lock reaches the test");
                });
                let _ = answer_tx.send(immediate);
            });
            let immediate = answer_rx
                .recv_timeout(std::time::Duration::from_secs(2))
                .expect("the start answered within 2 s; a blocking wait would hang the suite here");
            assert!(
                !immediate,
                "the holder keeps the lock from the first attempt"
            );
            // Replace the lock file while the helper waits: a new inode on
            // the path, and the holder still holds the old one.
            fs::remove_file(&path).unwrap();
            let replacement = fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .open(&path)
                .unwrap();
            drop(replacement);
            // The holder releases the old inode.
            release_app_lock(holder);
            let lock = acquired_rx
                .recv_timeout(std::time::Duration::from_secs(5))
                .expect("the app takes the lock when the holder is gone");
            // The taken lock must be the file the path names now, not the
            // replaced inode.
            use std::os::unix::fs::MetadataExt;
            let held = lock.metadata().unwrap();
            let named = fs::metadata(&path).unwrap();
            assert!(
                held.dev() == named.dev() && held.ino() == named.ino(),
                "the taken lock is the file the path names"
            );
            assert!(app_running(), "the probe sees the app on the path");
            // A third instance cannot take the lock of the path.
            let third = fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .open(&path)
                .unwrap();
            let third_taken =
                unsafe { libc::flock(third.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
            assert_eq!(third_taken, -1, "a third instance is refused");
            assert_eq!(
                std::io::Error::last_os_error().kind(),
                std::io::ErrorKind::WouldBlock,
                "a third instance stays out of the taken lock"
            );
            release_app_lock(lock);
            assert!(!app_running(), "the app is gone after the lock drops");
        });
    }

    /// A child that cannot outlive the test: the drop kills it, so a parent
    /// that fails early leaves nothing behind, and the wait is bounded, so a
    /// regression fails in seconds instead of hanging the suite (issue #976).
    #[cfg(unix)]
    struct ChildGuard(std::process::Child);

    #[cfg(unix)]
    impl ChildGuard {
        fn wait_bounded(mut self, timeout: std::time::Duration) -> std::process::ExitStatus {
            let deadline = std::time::Instant::now() + timeout;
            loop {
                match self.0.try_wait() {
                    Ok(Some(status)) => return status,
                    Ok(None) => {
                        if std::time::Instant::now() >= deadline {
                            let _ = self.0.kill();
                            let _ = self.0.wait();
                            panic!("the child did not exit within {timeout:?}");
                        }
                        std::thread::sleep(std::time::Duration::from_millis(20));
                    }
                    Err(error) => panic!("the wait of the child failed: {error}"),
                }
            }
        }
    }

    #[cfg(unix)]
    impl Drop for ChildGuard {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    #[cfg(unix)]
    #[test]
    fn the_deferred_start_names_the_lock_file_on_stderr() {
        // The owner sees why the live link is not there: one line on stderr
        // names the lock file that another process holds (issue #976). The
        // check runs across two processes. The parent holds the lock; the
        // child starts, must print the line while the parent still holds
        // the lock (a start that waited could not print it yet), and must
        // take the lock when the parent releases it.
        if std::env::var_os("MDSH_AGENT_LOCK_START_CHILD").is_some() {
            // Child role: the data directory comes from the inherited
            // environment, and the parent holds its lock.
            let (acquired_tx, acquired_rx) = std::sync::mpsc::channel();
            let immediate = take_app_lock_when_free(move |lock| {
                acquired_tx.send(lock).expect("the lock reaches the child");
            });
            assert!(
                !immediate,
                "the parent holds the lock from the first attempt"
            );
            let lock = acquired_rx
                .recv_timeout(std::time::Duration::from_secs(10))
                .expect("the child takes the lock when the parent releases it");
            release_app_lock(lock);
            return;
        }
        with_temp_dir(|| {
            fs::create_dir_all(data_dir()).unwrap();
            let path = app_lock_path();
            let holder = fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .open(&path)
                .unwrap();
            use std::os::unix::io::AsRawFd;
            let taken = unsafe { libc::flock(holder.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
            assert_eq!(taken, 0, "the holder takes the exclusive lock");
            // The child runs this same test in its own process and inherits
            // the data directory of this test through the environment.
            let mut command = std::process::Command::new(std::env::current_exe().unwrap());
            command
                .arg("--exact")
                .arg("mcp::consent::tests::the_deferred_start_names_the_lock_file_on_stderr")
                .arg("--nocapture")
                .env("MDSH_AGENT_LOCK_START_CHILD", "1")
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::piped());
            let mut child = command.spawn().expect("the child process starts");
            let stderr = child.stderr.take().unwrap();
            let child = ChildGuard(child);
            let (line_tx, line_rx) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                use std::io::BufRead;
                for line in std::io::BufReader::new(stderr).lines() {
                    let Ok(line) = line else { break };
                    if line_tx.send(line).is_err() {
                        break;
                    }
                }
            });
            // The line must arrive while the parent still holds the lock.
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
            let mut named = false;
            while std::time::Instant::now() < deadline {
                match line_rx.recv_timeout(std::time::Duration::from_millis(500)) {
                    Ok(line) => {
                        if line.contains(&path.display().to_string())
                            && line.contains("held by another process")
                        {
                            named = true;
                            break;
                        }
                    }
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                    Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                }
            }
            assert!(
                named,
                "the child printed a line that names the lock file {path:?} as held"
            );
            // The parent releases the lock; the child takes it and exits 0.
            // The wait is bounded and the guard kills the child when the
            // parent fails early.
            release_app_lock(holder);
            let status = child.wait_bounded(std::time::Duration::from_secs(15));
            assert!(
                status.success(),
                "the child took the lock after the release: {status}"
            );
        });
    }

    #[cfg(unix)]
    #[test]
    fn the_lock_is_released_when_the_holder_process_dies() {
        // The tests release the lock with LOCK_UN, so none of them covers
        // the release at the end of the process (issue #976). A child
        // process takes the lock and holds it until it is killed; the test
        // kills it and waits for it, then polls the state until the lock is
        // free, within a bound. No fixed sleep decides the result, and the
        // guard kills the child when the test fails.
        if std::env::var_os("MDSH_AGENT_LOCK_HOLD_CHILD").is_some() {
            // Child role: the data directory comes from the inherited
            // environment. Take the lock and hold it until the parent kills
            // the process; the kernel releases it at the death. The child
            // waits for the lock, because the probe of the parent holds a
            // shared lock for a moment.
            let lock = open_app_lock().expect("the child opens the lock file");
            lock_exclusive(&lock, 0).expect("the child takes the lock");
            loop {
                std::thread::park();
            }
        }
        with_temp_dir(|| {
            fs::create_dir_all(data_dir()).unwrap();
            let path = app_lock_path();
            assert!(!app_running(), "no app holds the lock yet");
            // The child runs this same test in its own process and inherits
            // the data directory of this test through the environment.
            let mut command = std::process::Command::new(std::env::current_exe().unwrap());
            command
                .arg("--exact")
                .arg("mcp::consent::tests::the_lock_is_released_when_the_holder_process_dies")
                .arg("--nocapture")
                .env("MDSH_AGENT_LOCK_HOLD_CHILD", "1")
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null());
            let mut child = ChildGuard(command.spawn().expect("the child process starts"));
            // Poll the state until the child holds the lock.
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
            while !app_running() {
                assert!(
                    std::time::Instant::now() < deadline,
                    "the child took the lock within 30 s, on {path:?}"
                );
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            // Kill the child and wait for it: the kernel releases the lock
            // at the death of the process, without any LOCK_UN.
            child.0.kill().expect("the child is killed");
            let status = child.wait_bounded(std::time::Duration::from_secs(30));
            assert!(!status.success(), "the child was killed, not exited");
            // Poll the state until the lock is free, within a bound.
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
            while app_running() {
                assert!(
                    std::time::Instant::now() < deadline,
                    "the lock is free within 30 s of the death of the child"
                );
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            // The lock is really free: a new holder can take it.
            let lock = try_app_lock().expect("the lock is free after the death of the child");
            release_app_lock(lock);
        });
    }

    #[cfg(unix)]
    #[test]
    fn the_probe_reports_a_running_app_without_taking_its_lock() {
        with_temp_dir(|| {
            assert!(!app_running(), "no app holds the lock yet");
            let lock = try_app_lock().expect("the app takes the lock");
            assert!(app_running(), "the probe sees the running app");
            // The probe must not disturb the holder: the lock is still held.
            assert!(app_running(), "the probe never takes the exclusive lock");
            release_app_lock(lock);
            assert!(!app_running(), "the app is gone after the lock drops");
        });
    }

    #[test]
    fn scopes_limit_the_projects_of_a_client() {
        let mut consent = ClientConsent {
            level: Level::Suggest,
            consented_at: 1,
            revoked: false,
            scopes: vec!["/projects/a".to_string()],
            session: None,
        };
        assert!(scope_allows(&consent, "/projects/a"));
        assert!(!scope_allows(&consent, "/projects/b"));
        consent.scopes.clear();
        assert!(scope_allows(&consent, "/projects/b"));
    }

    #[test]
    fn scopes_ignore_a_trailing_separator() {
        // A folder entered with a trailing slash must
        // still match its scope, on every platform.
        let consent = ClientConsent {
            level: Level::Suggest,
            consented_at: 1,
            revoked: false,
            scopes: vec!["/projects/a/".to_string()],
            session: None,
        };
        assert!(scope_allows(&consent, "/projects/a"));
        assert!(scope_allows(&consent, "/projects/a/"));
    }

    #[cfg(any(target_os = "macos", windows))]
    #[test]
    fn scopes_compare_case_insensitively() {
        // On a case-insensitive file system a scope that
        // differs only in case must still match, or the client is locked out
        // silently.
        let consent = ClientConsent {
            level: Level::Suggest,
            consented_at: 1,
            revoked: false,
            scopes: vec!["/TMP/Notes".to_string()],
            session: None,
        };
        assert!(scope_allows(&consent, "/tmp/notes"));
        assert!(!scope_allows(&consent, "/tmp/other"));
    }

    #[test]
    fn the_log_keeps_the_newest_entries() {
        with_temp_dir(|| {
            save(&ConsentFile::default()).unwrap();
            for index in 0..(MAX_LOG_ENTRIES + 10) {
                append_log("hermes", "read_file", &format!("call {index}")).unwrap();
            }
            let entries = read_log();
            assert_eq!(entries.len(), MAX_LOG_ENTRIES);
            assert_eq!(
                entries.last().unwrap().result,
                format!("call {}", MAX_LOG_ENTRIES + 9)
            );
        });
    }

    #[test]
    fn a_consent_request_names_the_client_and_its_own_id() {
        with_temp_dir(|| {
            request_consent("hermes").unwrap();
            let entries: Vec<_> = fs::read_dir(pending_dir()).unwrap().collect();
            assert_eq!(entries.len(), 1);
            let name = entries[0]
                .as_ref()
                .unwrap()
                .file_name()
                .to_string_lossy()
                .into_owned();
            assert!(name.starts_with("hermes."), "unexpected name: {name}");
            let body = fs::read_to_string(entries[0].as_ref().unwrap().path()).unwrap();
            let request: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(request["client"].as_str(), Some("hermes"));
            assert!(request["requestId"].as_str().is_some());
            assert!(!body.contains("level"));
            assert!(!body.contains("token"));
        });
    }

    #[test]
    fn a_consent_request_deduplicates_and_carries_its_expiry() {
        with_temp_dir(|| {
            // Two calls of the same client leave one pending request.
            request_consent("hermes").unwrap();
            request_consent("hermes").unwrap();
            let entries: Vec<_> = fs::read_dir(pending_dir()).unwrap().collect();
            assert_eq!(entries.len(), 1, "one pending request per client");
            // The request carries its expiry and the requesting binary.
            let body = fs::read_to_string(entries[0].as_ref().unwrap().path()).unwrap();
            let request: Value = serde_json::from_str(&body).unwrap();
            let at = request["at"].as_u64().unwrap();
            let expires = request["expiresAt"]
                .as_u64()
                .expect("the request carries an expiry");
            assert!(expires > at, "the expiry is in the future");
            assert!(
                request["binary"].as_str().is_some(),
                "the request names the requesting binary"
            );
            // A different client keeps its own request.
            request_consent("other").unwrap();
            let entries: Vec<_> = fs::read_dir(pending_dir()).unwrap().collect();
            assert_eq!(entries.len(), 2, "each client has one pending request");
        });
    }

    #[test]
    fn a_consent_request_cap_bounds_all_client_names_and_expires() {
        with_temp_dir(|| {
            // Distinct client names fill the pending directory up to the cap,
            // for all names together, not per name.
            for index in 0..MAX_PENDING_REQUESTS {
                request_consent(&format!("client-{index}")).unwrap();
            }
            assert_eq!(
                fs::read_dir(pending_dir()).unwrap().count(),
                MAX_PENDING_REQUESTS,
                "the cap bounds the pending files"
            );
            // One more distinct name gets a typed error and writes no file.
            let error = request_consent("one-too-many").unwrap_err();
            assert_eq!(error.code, "consent-queue-full");
            assert_eq!(
                fs::read_dir(pending_dir()).unwrap().count(),
                MAX_PENDING_REQUESTS,
                "a refused request writes no file"
            );
            // A client that already waits replaces its own request at the cap.
            request_consent("client-0").unwrap();
            assert_eq!(
                fs::read_dir(pending_dir()).unwrap().count(),
                MAX_PENDING_REQUESTS
            );
            // An expired request frees the cap: the next call removes it and
            // writes the new request.
            let expired = fs::read_dir(pending_dir())
                .unwrap()
                .filter_map(|entry| entry.ok())
                .map(|entry| entry.path())
                .find(|path| {
                    fs::read_to_string(path)
                        .map(|body| body.contains("\"client-1\""))
                        .unwrap_or(false)
                })
                .expect("the request of client-1 exists");
            let mut request: Value =
                serde_json::from_str(&fs::read_to_string(&expired).unwrap()).unwrap();
            request["expiresAt"] = Value::from(0);
            fs::write(&expired, serde_json::to_vec_pretty(&request).unwrap()).unwrap();
            request_consent("after-expiry").unwrap();
            let bodies: Vec<String> = fs::read_dir(pending_dir())
                .unwrap()
                .filter_map(|entry| entry.ok())
                .map(|entry| fs::read_to_string(entry.path()).unwrap())
                .collect();
            assert_eq!(bodies.len(), MAX_PENDING_REQUESTS);
            assert!(
                !bodies.iter().any(|body| body.contains("\"client-1\"")),
                "the expired request is removed"
            );
            assert!(
                bodies.iter().any(|body| body.contains("\"after-expiry\"")),
                "the new request is written"
            );
        });
    }

    #[test]
    fn a_corrupt_pending_file_is_removed_and_never_blocks_the_cap() {
        with_temp_dir(|| {
            // The review scenario: unreadable files fill the pending
            // directory. They are not valid requests (the panel cannot show
            // them and they never expire), so the next request removes them
            // instead of blocking the cap forever.
            fs::create_dir_all(pending_dir()).unwrap();
            for index in 0..MAX_PENDING_REQUESTS {
                fs::write(
                    pending_dir().join(format!("corrupt-{index}.json")),
                    b"not json",
                )
                .unwrap();
            }
            request_consent("fresh-client").unwrap();
            let entries: Vec<_> = fs::read_dir(pending_dir()).unwrap().collect();
            assert_eq!(entries.len(), 1, "only the new request remains");
            let name = entries[0]
                .as_ref()
                .unwrap()
                .file_name()
                .to_string_lossy()
                .into_owned();
            assert!(
                name.ends_with(".json"),
                "no temporary file is left behind: {name}"
            );
            let body = fs::read_to_string(entries[0].as_ref().unwrap().path()).unwrap();
            assert!(
                body.contains("fresh-client"),
                "the new request is valid: {body}"
            );
            // A file without an expiry is not a valid request either.
            fs::write(
                pending_dir().join("no-expiry.json"),
                b"{\"client\":\"old\"}",
            )
            .unwrap();
            request_consent("another-client").unwrap();
            let names: Vec<String> = fs::read_dir(pending_dir())
                .unwrap()
                .filter_map(|entry| entry.ok())
                .map(|entry| entry.file_name().to_string_lossy().into_owned())
                .collect();
            assert!(
                !names.iter().any(|name| name == "no-expiry.json"),
                "the file without an expiry is removed: {names:?}"
            );
            assert_eq!(names.len(), 2, "both valid requests remain: {names:?}");
        });
    }

    #[test]
    fn an_expired_session_loses_its_token_file_on_the_next_store_write() {
        // An expired bearer secret must not stay on disk: the next store
        // write clears the expired session and removes its token file.
        with_temp_dir(|| {
            let mut file = ConsentFile {
                allow_agents: true,
                ..ConsentFile::default()
            };
            file.clients.insert(
                "hermes".to_string(),
                ClientConsent {
                    level: Level::Suggest,
                    consented_at: 1,
                    revoked: false,
                    scopes: Vec::new(),
                    session: Some(Session {
                        token_hash: "abc".to_string(),
                        expires_at: now_seconds().saturating_sub(1),
                    }),
                },
            );
            save(&file).unwrap();
            write_client_token("hermes", "expired-token").unwrap();
            let token_file = client_token_file("hermes");
            assert!(
                token_file.exists(),
                "the token file exists before the write"
            );
            update(|_| {}).unwrap();
            let after = load();
            assert!(
                after.clients["hermes"].session.is_none(),
                "the expired session is cleared"
            );
            assert!(!token_file.exists(), "the expired token file is removed");
        });
    }

    #[test]
    fn an_expired_session_is_purged_on_the_authorize_read() {
        // The purge lived only in update (a store write),
        // so an expired session kept its token file on disk until some panel
        // action wrote the store. The authorize read purges it at the call
        // that finds the session expired, and that call still answers
        // session-expired.
        with_temp_dir(|| {
            let mut file = consent_file(Level::Suggest);
            file.clients.insert(
                "hermes".to_string(),
                ClientConsent {
                    level: Level::Suggest,
                    consented_at: 1,
                    revoked: false,
                    scopes: Vec::new(),
                    session: Some(Session {
                        token_hash: sha256_hex(b"expired-token"),
                        expires_at: now_seconds().saturating_sub(1),
                    }),
                },
            );
            save(&file).unwrap();
            write_client_token("hermes", "expired-token").unwrap();
            let token_file = client_token_file("hermes");
            assert!(token_file.exists(), "the token file exists before the call");
            let now = now_seconds();
            assert_eq!(
                authorize(
                    "hermes",
                    crate::mcp::registry::RiskClass::Read,
                    now,
                    Some("expired-token")
                ),
                Err(Denial::SessionExpired),
                "the expired session is still refused at the call"
            );
            assert!(
                !token_file.exists(),
                "the expired token file is removed at the authorize read"
            );
            assert!(
                load().clients["hermes"].session.is_none(),
                "the expired record is cleared at the authorize read"
            );
        });
    }

    #[test]
    fn a_client_name_cannot_escape_the_pending_directory() {
        with_temp_dir(|| {
            request_consent("../outside").unwrap();
            let entries: Vec<_> = fs::read_dir(pending_dir()).unwrap().collect();
            assert_eq!(entries.len(), 1);
            let name = entries[0].as_ref().unwrap().file_name();
            assert!(!name.to_string_lossy().contains(".."));
        });
    }

    #[test]
    fn concurrent_saves_do_not_collide_on_the_temporary_file() {
        // Every writer used one fixed temporary name, so two
        // writers collided on the rename. This test must pass after the fix.
        with_temp_dir(|| {
            save(&ConsentFile::default()).unwrap();
            let threads: Vec<_> = (0..8)
                .map(|index| {
                    std::thread::spawn(move || {
                        for round in 0..50 {
                            let mut file = load_for_update().unwrap();
                            file.allow_agents = (index + round) % 2 == 0;
                            save(&file).unwrap();
                        }
                    })
                })
                .collect();
            for thread in threads {
                thread.join().expect("a concurrent save must not fail");
            }
        });
    }

    #[test]
    fn a_revocation_survives_a_concurrent_log_append() {
        // The server saved a copy read before a revocation and
        // lost it. The mutation path is one locked cycle and the log append never
        // rewrites the store, so the revocation survives concurrent writers.
        with_temp_dir(|| {
            save(&consent_file(Level::Suggest)).unwrap();
            let threads: Vec<_> = (0..4)
                .map(|index| {
                    std::thread::spawn(move || {
                        for round in 0..25 {
                            if index == 0 && round == 0 {
                                update(|file| {
                                    if let Some(entry) = file.clients.get_mut("hermes") {
                                        entry.revoked = true;
                                    }
                                })
                                .unwrap();
                            }
                            append_log("hermes", "read_file", &format!("call {index}-{round}"))
                                .unwrap();
                        }
                    })
                })
                .collect();
            for thread in threads {
                thread.join().expect("a concurrent writer must not fail");
            }
            let file = load();
            assert!(
                file.clients.get("hermes").unwrap().revoked,
                "the revocation was lost by a concurrent writer"
            );
            assert!(
                !read_log().is_empty(),
                "the concurrent log entries must survive"
            );
        });
    }

    #[test]
    fn the_call_log_lives_in_an_append_only_file() {
        // The log rewrote the whole consent store per call.
        with_temp_dir(|| {
            save(&ConsentFile::default()).unwrap();
            let before = fs::read(consent_path()).unwrap();
            append_log("hermes", "read_file", "ok").unwrap();
            let after = fs::read(consent_path()).unwrap();
            assert_eq!(before, after, "a log append must not rewrite the store");
            let log_path = data_dir().join(LOG_FILE);
            let text = fs::read_to_string(&log_path).expect("the jsonl log exists");
            assert!(
                text.contains("\"action\":\"read_file\"")
                    || text.contains("\"action\": \"read_file\"")
            );
        });
    }
}
