//! The Tauri commands of the Agents panel.
//!
//! The panel is the only writer of the consent file. The MCP server reads the
//! file and enforces it; no agent path reaches these commands, so an agent can
//! never raise its own level or give consent. The window gate of lib.rs
//! answers these commands to the main window only.

use crate::mcp::cmd;
use crate::mcp::consent::{self, ClientConsent, Level};
use crate::mcp::skill;
use crate::mcp::socket::Responder;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::sync::{Arc, Mutex};
use tauri::Emitter;
use tauri_plugin_dialog::DialogExt;

/// The stop state of the live link (docs/AGENT-THREAT-MODEL.md, Stop row). The Stop button sets
/// it; every new request is rejected while it is set, and the pending queries
/// are answered with the stop result (queue rejection).
#[derive(Default)]
pub struct StopState {
    stopped: std::sync::atomic::AtomicBool,
}

impl StopState {
    pub fn stop(&self) {
        self.stopped
            .store(true, std::sync::atomic::Ordering::SeqCst);
    }

    pub fn resume(&self) {
        self.stopped
            .store(false, std::sync::atomic::Ordering::SeqCst);
    }

    pub fn is_stopped(&self) -> bool {
        self.stopped.load(std::sync::atomic::Ordering::SeqCst)
    }
}

/// The pending webview queries of the live link. The socket responder emits
/// an `agent-query` event to the main window and waits for the answer that
/// the webview sends back through `agent_answer`.
#[derive(Default)]
pub struct PendingQueries {
    map: Mutex<HashMap<String, std::sync::mpsc::Sender<Value>>>,
}

impl PendingQueries {
    fn register(&self, query_id: &str) -> std::sync::mpsc::Receiver<Value> {
        let (sender, receiver) = std::sync::mpsc::channel();
        if let Ok(mut map) = self.map.lock() {
            map.insert(query_id.to_string(), sender);
        }
        receiver
    }

    fn complete(&self, query_id: &str, result: Value) -> bool {
        let sender = self
            .map
            .lock()
            .ok()
            .and_then(|mut map| map.remove(query_id));
        match sender {
            Some(sender) => sender.send(result).is_ok(),
            None => false,
        }
    }

    /// Waits for the answer of one query. A wait that elapses drops the
    /// query and answers `app-timeout`. The web view can still apply the
    /// call; its late answer finds no sender. A stop answer is the typed
    /// error, never a success value, so the agent learns that the call did
    /// not run and the call log does not say ok. The drain of Stop carries
    /// no `started` field, because the call was already emitted to the web
    /// view and an action that runs cannot stop: its outcome is unknown. A
    /// web view that refused the call before it started answers
    /// `started: false`, and that call did not run.
    fn wait(
        &self,
        query_id: &str,
        receiver: &std::sync::mpsc::Receiver<Value>,
        timeout: std::time::Duration,
    ) -> Result<Value, String> {
        match receiver.recv_timeout(timeout) {
            Ok(value) => {
                if value.get("status").and_then(Value::as_str) == Some("stopped") {
                    if value.get("started").and_then(Value::as_bool) == Some(false) {
                        return Err("stopped".to_string());
                    }
                    return Err("stopped-unknown".to_string());
                }
                Ok(value)
            }
            Err(_) => {
                self.cancel(query_id);
                Err("app-timeout".to_string())
            }
        }
    }

    /// Drops a pending query without an answer, so a timed-out wait does not
    /// leak its slot.
    fn cancel(&self, query_id: &str) {
        if let Ok(mut map) = self.map.lock() {
            map.remove(query_id);
        }
    }

    /// Answers every pending query with the same value and clears the map
    /// (queue rejection on Stop, docs/AGENT-THREAT-MODEL.md, Stop row).
    fn drain_with(&self, value: Value) {
        let senders: Vec<std::sync::mpsc::Sender<Value>> = match self.map.lock() {
            Ok(mut map) => map.drain().map(|(_, sender)| sender).collect(),
            Err(_) => Vec::new(),
        };
        for sender in senders {
            let _ = sender.send(value.clone());
        }
    }
}

/// The socket responder that asks the webview. Each question becomes an
/// `agent-query` event; the answer arrives through `agent_answer`.
pub struct WebviewResponder {
    app: tauri::AppHandle,
    pending: Arc<PendingQueries>,
    stop: Arc<StopState>,
}

impl WebviewResponder {
    pub fn new(app: tauri::AppHandle, pending: Arc<PendingQueries>, stop: Arc<StopState>) -> Self {
        Self { app, pending, stop }
    }

    /// Answers one always-confirm request: re-check consent, emit the
    /// `agent-confirmation` event, wait for the web view answer, record it in
    /// the confirmation file, and return it over the live link.
    fn respond_confirm(&self, params: &Value) -> Result<Value, String> {
        let request_id = params
            .get("requestId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        if request_id.is_empty() {
            return Err("parse".to_string());
        }
        let expires_at = params.get("expiresAt").and_then(Value::as_u64).unwrap_or(0);
        let receiver = self.pending.register(&request_id);
        let emitted = self.app.emit_to(
            "main",
            "agent-confirmation",
            json!({
                "requestId": request_id,
                "client": params.get("client").cloned().unwrap_or(Value::Null),
                "action": params.get("action").cloned().unwrap_or(Value::Null),
                "summary": params.get("summary").cloned().unwrap_or(Value::Null),
                "expiresAt": expires_at,
            }),
        );
        if let Err(error) = emitted {
            self.pending.cancel(&request_id);
            return Err(format!("app-closed: {error}"));
        }
        let wait_secs = expires_at.saturating_sub(consent::now_seconds()) + 5;
        match receiver.recv_timeout(std::time::Duration::from_secs(wait_secs.max(1))) {
            Ok(value) => {
                match confirm_answer(&value) {
                    Ok(answer) => {
                        let _ = consent::answer_confirmation(&request_id, &answer);
                        Ok(json!({ "answer": answer }))
                    }
                    Err(error) => {
                        // A stopped confirm is recorded as a refusal in the
                        // confirmation file; the server maps the stopped
                        // answer to confirmation-refused.
                        let _ = consent::answer_confirmation(&request_id, "refused");
                        Err(error)
                    }
                }
            }
            Err(_) => {
                self.pending.cancel(&request_id);
                Err("app-timeout".to_string())
            }
        }
    }
}

/// The risk class of one live-link method. The class comes from the
/// registry, never from the request text. An unknown method answers the
/// protocol error unknown-method before any consent check.
fn method_risk(method: &str, action_name: &str) -> Result<crate::mcp::registry::RiskClass, String> {
    match method {
        "observation" | "action" | "confirm" => Ok(crate::mcp::registry::get(action_name)
            .map(|action| action.risk)
            .unwrap_or(crate::mcp::registry::RiskClass::Forbidden)),
        _ => Err("unknown-method".to_string()),
    }
}

/// The live-link answer of one confirm request. Stop drains the pending
/// queries with the stop status: the confirm answers stopped, and the
/// server maps that answer to confirmation-refused (docs/MCP.md, Levels and consent).
/// A value without an answer field is a refusal.
fn confirm_answer(value: &Value) -> Result<String, String> {
    if value.get("status").and_then(Value::as_str) == Some("stopped") {
        return Err("stopped".to_string());
    }
    Ok(value
        .get("answer")
        .and_then(Value::as_str)
        .unwrap_or("refused")
        .to_string())
}

impl Responder for WebviewResponder {
    fn respond(&self, method: &str, params: &Value) -> Result<Value, String> {
        // Stop rejects every new request before it reaches the web view
        // (docs/AGENT-THREAT-MODEL.md, Stop row).
        if self.stop.is_stopped() {
            return Err("stopped".to_string());
        }
        // The app re-checks the consent record on every live-link request, so
        // a forged or confused server cannot drive the web view. The risk class
        // comes from the registry, never from the request text.
        let client = params
            .get("client")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let claimed_level = params
            .get("level")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let action_name = params
            .get("action")
            .or_else(|| params.get("tool"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        // The session token of the connection, forwarded by the server. The
        // app checks it itself against the record of the claimed client; it
        // never reaches the web view and is never logged.
        let client_token = params.get("token").and_then(Value::as_str);
        let risk = method_risk(method, action_name)?;
        if let Err(denial) = consent::authorize_app_side(
            client,
            claimed_level,
            risk,
            consent::now_seconds(),
            client_token,
        ) {
            return Err(denial.code().to_string());
        }
        if method == "confirm" {
            return self.respond_confirm(params);
        }
        let query_id = uuid::Uuid::new_v4().to_string();
        let receiver = self.pending.register(&query_id);
        // The web view never sees the session token: the emitted params are
        // a copy without the token field.
        let mut forwarded = params.clone();
        if let Value::Object(map) = &mut forwarded {
            map.remove("token");
        }
        let emitted = self.app.emit_to(
            "main",
            "agent-query",
            json!({ "queryId": query_id, "method": method, "params": forwarded }),
        );
        if let Err(error) = emitted {
            self.pending.cancel(&query_id);
            return Err(format!("app-closed: {error}"));
        }
        self.pending
            .wait(&query_id, &receiver, std::time::Duration::from_secs(10))
    }
}

/// The answer of the webview to one `agent-query` event.
#[tauri::command]
pub fn agent_answer(
    query_id: String,
    result: Value,
    pending: tauri::State<'_, Arc<PendingQueries>>,
) -> bool {
    pending.complete(&query_id, result)
}

/// The answer of the webview to one `agent-confirmation` event. The answer
/// is `approved` or `refused`.
#[tauri::command]
pub fn agent_confirmation_answer(
    request_id: String,
    answer: String,
    pending: tauri::State<'_, Arc<PendingQueries>>,
) -> bool {
    if answer != "approved" && answer != "refused" {
        return false;
    }
    pending.complete(&request_id, json!({ "answer": answer }))
}

/// The Stop button (docs/AGENT-THREAT-MODEL.md, Stop row): sets the stop state and answers every
/// pending query with the stop result (queue rejection).
#[tauri::command]
pub fn agent_stop(
    stop: tauri::State<'_, Arc<StopState>>,
    pending: tauri::State<'_, Arc<PendingQueries>>,
) -> bool {
    stop.stop();
    pending.drain_with(json!({ "status": "stopped" }));
    true
}

/// Clears the stop state (docs/AGENT-THREAT-MODEL.md, Stop row).
#[tauri::command]
pub fn agent_resume(stop: tauri::State<'_, Arc<StopState>>) -> bool {
    stop.resume();
    true
}

/// Returns the stop state of the live link. The web view reads it on mount,
/// so the Stop control shows while the app reports stopped, including after
/// a web view reload that lost the local state.
#[tauri::command]
pub fn agent_stop_state(stop: tauri::State<'_, Arc<StopState>>) -> bool {
    stop.is_stopped()
}

/// Returns the consent file as JSON for the panel.
#[tauri::command]
pub fn agent_consent_get() -> Value {
    // The load purges the sessions expired by now, so the panel never shows
    // a dead session and no token file outlives its session.
    let file = consent::purge_expired_sessions(consent::now_seconds());
    json!({
        "allowAgents": file.allow_agents,
        "clients": file.clients.iter().map(|(name, consent)| {
            json!({
                "name": name,
                "level": consent.level.as_str(),
                "consentedAt": consent.consented_at,
                "revoked": consent.revoked,
                "scopes": consent.scopes,
                "hasSession": consent.session.is_some(),
            })
        }).collect::<Vec<_>>(),
        "folders": file.folders,
    })
}

/// Turns Allow agents on or off.
#[tauri::command]
pub fn agent_set_allow(allow: bool) -> Result<(), String> {
    // Turning agents off ends every session: the records clear and the token
    // files go with them, so no bearer secret outlives the switch.
    let mut ended: Vec<String> = Vec::new();
    consent::update(|file| {
        file.allow_agents = allow;
        if !allow {
            for (name, record) in file.clients.iter_mut() {
                if record.session.is_some() {
                    record.session = None;
                    ended.push(name.clone());
                }
            }
        }
    })
    .map_err(|error| error.to_string())?;
    for name in &ended {
        consent::remove_client_token(name);
    }
    Ok(())
}

/// Records the hash of the installed skill copy at a new consent (Allow),
/// so a copy that deviates later fails closed until the next consent
/// (issue #994). The consent records the baseline exactly as it is now: a
/// readable copy records its hash, and no readable copy clears the recorded
/// hash. Only the Allow answer records it: a level change alone must not
/// turn a copy replaced since the last consent into the approved baseline.
/// A copy that is not a readable regular file records no hash and stays
/// refused, because a new consent cannot clear that state.
fn record_skill_hash(file: &mut consent::ConsentFile, client: &str) {
    match skill::installed_copy().and_then(|copy| copy.sha256) {
        Some(hash) => {
            file.skill_hashes.insert(client.to_string(), hash);
        }
        None => {
            file.skill_hashes.remove(client);
        }
    }
}

/// Sets the level of one client. The Collaborate level stays refused while
/// the security review is blocked. A level change ends the session of the
/// client, but it records no new skill baseline: only a new consent (Allow)
/// records the hash of the installed copy (issue #994).
#[tauri::command]
pub fn agent_set_level(client: String, level: String) -> Result<(), String> {
    let Some(level) = Level::parse(&level) else {
        return Err(format!("Unknown level: {level}"));
    };
    if level == Level::Collaborate && !consent::collaborate_enabled() {
        return Err(
            "The Collaborate level is blocked until the agent security review passes.".to_string(),
        );
    }
    let mut ended_session = false;
    consent::update(|file| {
        let entry = file.clients.entry(client.clone()).or_insert(ClientConsent {
            level: Level::Suggest,
            consented_at: consent::now_seconds(),
            revoked: false,
            scopes: Vec::new(),
            session: None,
        });
        // The level is part of the trust decision of a session: a change ends
        // the session, and the token file goes with it.
        if entry.level != level && entry.session.is_some() {
            entry.session = None;
            ended_session = true;
        }
        entry.level = level;
        entry.revoked = false;
    })
    .map_err(|error| error.to_string())?;
    if ended_session {
        consent::remove_client_token(&client);
    }
    consent::append_log(&client, "consent", &format!("level:{}", level.as_str()))
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// Revokes the consent of one client. The MCP layer refuses the next call.
/// A client with no record gets a revoked record, so the refusal is visible
/// in the log and the next call answers `consent-revoked`.
#[tauri::command]
pub fn agent_revoke(client: String) -> Result<(), String> {
    consent::update(|file| {
        let entry = file.clients.entry(client.clone()).or_insert(ClientConsent {
            level: Level::Suggest,
            consented_at: consent::now_seconds(),
            revoked: false,
            scopes: Vec::new(),
            session: None,
        });
        entry.revoked = true;
        entry.session = None;
    })
    .map_err(|error| error.to_string())?;
    // The revocation ends the session: the token file goes with it.
    consent::remove_client_token(&client);
    consent::append_log(&client, "consent", "revoked").map_err(|error| error.to_string())?;
    Ok(())
}

/// Opens the system folder dialog and returns the full path of the selected
/// folder, or nothing when the user cancels. It changes no approval.
#[tauri::command]
pub async fn agent_pick_folder(
    app: tauri::AppHandle,
    title: String,
) -> Result<Option<String>, String> {
    let selected = tauri::async_runtime::spawn_blocking(move || {
        app.dialog().file().set_title(title).blocking_pick_folder()
    })
    .await
    .map_err(|error| error.to_string())?;
    selected
        .map(|path| {
            path.into_path()
                .map(|path| crate::disk::display_path(&path))
                .map_err(|error| error.to_string())
        })
        .transpose()
}

/// The answer of a refused folder: the code of the cause. The panel holds the
/// text in each language. A store error keeps its own message.
fn folder_error(error: crate::mcp::paths::PathError) -> String {
    if error.code.starts_with("folder-") {
        error.code.to_string()
    } else {
        error.to_string()
    }
}

/// Sets the folders available to agents. The identity of each new folder is
/// pinned at approval time. A refused folder changes nothing.
#[tauri::command]
pub fn agent_set_folders(folders: Vec<String>) -> Result<(), String> {
    consent::set_folders(&folders).map_err(folder_error)
}

/// Sets the per-project scopes of one client (issue #994). Each scope is an
/// approved folder; an empty list means every approved folder is in scope.
/// A refused scope changes nothing.
#[tauri::command]
pub fn agent_set_scopes(client: String, scopes: Vec<String>) -> Result<(), String> {
    consent::set_scopes(&client, &scopes).map_err(folder_error)?;
    consent::append_log(&client, "consent", "scopes").map_err(|error| error.to_string())?;
    Ok(())
}

/// Starts a session for one client (issue #994). The
/// token is returned once; the store keeps only its SHA-256 and the expiry.
/// A client without consent, or a revoked client, gets an error.
#[tauri::command]
pub fn agent_start_session(client: String, ttl_seconds: u64) -> Result<Value, String> {
    let ttl = ttl_seconds.clamp(60, 30 * 24 * 3600);
    let token = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let expires_at = consent::now_seconds() + ttl;
    let token_hash = consent::sha256_hex(token.as_bytes());
    // The owner-only token file carries the value, so a generated client
    // configuration references the path and the token never travels in the
    // process arguments. The file is written inside the store update, under
    // the store lock: two concurrent starts cannot leave the file of one
    // call and the recorded hash of the other.
    let mut started = false;
    let mut token_file: Option<std::path::PathBuf> = None;
    let mut write_error: Option<crate::mcp::paths::PathError> = None;
    let updated = consent::update(|file| {
        if let Some(entry) = file.clients.get_mut(&client) {
            if !entry.revoked {
                match consent::write_client_token(&client, &token) {
                    Ok(path) => {
                        token_file = Some(path);
                        entry.session = Some(consent::Session {
                            token_hash: token_hash.clone(),
                            expires_at,
                        });
                        started = true;
                    }
                    Err(error) => write_error = Some(error),
                }
            }
        }
    });
    if let Some(error) = write_error {
        consent::remove_client_token(&client);
        return Err(error.to_string());
    }
    if let Err(error) = updated {
        consent::remove_client_token(&client);
        return Err(error.to_string());
    }
    if !started {
        consent::remove_client_token(&client);
        return Err(format!("The client {client} has no active consent."));
    }
    consent::append_log(&client, "consent", "session").map_err(|error| error.to_string())?;
    Ok(json!({
        "token": token,
        "expiresAt": expires_at,
        "tokenFile": token_file.map(|path| path.to_string_lossy().into_owned()).unwrap_or_default(),
    }))
}

/// Returns the call log, newest first. The log lives in the append-only
/// `agent-log.jsonl` file.
#[tauri::command]
pub fn agent_log() -> Value {
    let entries: Vec<Value> = consent::read_log()
        .iter()
        .rev()
        .map(|entry| {
            json!({
                "at": entry.at,
                "client": entry.client,
                "action": entry.action,
                "result": entry.result,
            })
        })
        .collect();
    json!({ "entries": entries })
}

/// Lists the pending consent requests. The panel polls this list and shows
/// the consent dialog for each new request. Only files that carry a request
/// id are listed, so a foreign file in the directory cannot make the dialog
/// appear with a name of its choosing.
#[tauri::command]
pub fn agent_pending() -> Value {
    let directory = consent::pending_dir();
    let now = consent::now_seconds();
    let mut requests: Vec<Value> = Vec::new();
    if let Ok(entries) = fs::read_dir(&directory) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|extension| extension.to_str()) != Some("json") {
                continue;
            }
            if let Ok(bytes) = fs::read(&path) {
                if let Ok(value) = serde_json::from_slice::<Value>(&bytes) {
                    if value.get("requestId").and_then(Value::as_str).is_some() {
                        // An expired request is removed and never listed; a
                        // request without an expiry (an older file) stays.
                        let expired = value
                            .get("expiresAt")
                            .and_then(Value::as_u64)
                            .map(|expires| now >= expires)
                            .unwrap_or(false);
                        if expired {
                            let _ = fs::remove_file(&path);
                            continue;
                        }
                        requests.push(value);
                    }
                }
            }
        }
    }
    json!({ "requests": requests })
}

/// Resolves one pending consent request by its request id: allow grants the
/// level, refuse records a revocation. The level is validated first, the
/// record and the master switch are written in one update, and the request
/// file is removed only after the write succeeded, so a refused or failed
/// answer leaves the request in place for a new answer.
#[tauri::command]
pub fn agent_resolve_pending(
    request_id: String,
    client: String,
    level: String,
    allow: bool,
) -> Result<(), String> {
    let directory = consent::pending_dir();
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
    let safe_id: String = request_id
        .chars()
        .filter(|character| character.is_ascii_alphanumeric() || *character == '-')
        .take(64)
        .collect();
    if safe_id.is_empty() {
        return Err("Bad request id.".to_string());
    }
    let path = directory.join(format!("{safe}.{safe_id}.json"));
    if allow {
        // The level is validated before anything is written.
        let Some(parsed) = Level::parse(&level) else {
            return Err(format!("Unknown level: {level}"));
        };
        if parsed == Level::Collaborate && !consent::collaborate_enabled() {
            return Err(
                "The Collaborate level is blocked until the agent security review passes."
                    .to_string(),
            );
        }
        // Allowing the first connection turns the master switch on. The
        // switch and the record are one update: a failed write leaves both
        // unchanged.
        consent::update(|file| {
            file.allow_agents = true;
            let entry = file.clients.entry(client.clone()).or_insert(ClientConsent {
                level: Level::Suggest,
                consented_at: consent::now_seconds(),
                revoked: false,
                scopes: Vec::new(),
                session: None,
            });
            entry.level = parsed;
            entry.revoked = false;
            record_skill_hash(file, &client);
        })
        .map_err(|error| error.to_string())?;
        consent::append_log(&client, "consent", &format!("level:{}", parsed.as_str()))
            .map_err(|error| error.to_string())?;
    } else {
        agent_revoke(client)?;
    }
    match fs::remove_file(&path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("cannot remove the pending request: {error}")),
    }
    Ok(())
}

/// Returns the doctor report for the panel.
#[tauri::command]
pub fn agent_doctor() -> Value {
    cmd::doctor_report(None)
}

/// Returns the skill report: the embedded index entry and the state of the
/// copy the client installed. The panel shows them next to the connect
/// buttons, so the user sees them at the install step (issue #994).
#[tauri::command]
pub fn agent_skill_info() -> Result<Value, String> {
    skill::skill_report().ok_or_else(|| "No skill index entry.".to_string())
}

/// Returns the setup preview of one client: what the Connect button shows.
#[tauri::command]
pub fn agent_setup_preview(client: String) -> Result<Value, String> {
    let preview = cmd::setup_preview(&client, None)?;
    let mut value = json!({ "kind": preview.kind, "text": preview.text });
    // A session without a token file the reader accepts would produce a
    // configuration that references an unusable file. The payload carries
    // the condition only; the panel renders the sentence from its message
    // catalogs, so every locale shows its own text.
    if cmd::session_lacks_token_file(&client) {
        value["sessionTokenMissing"] = Value::Bool(true);
    }
    Ok(value)
}

/// Writes the Claude Desktop config with a backup, after the panel showed
/// the diff. Returns the config path and the backup path.
#[tauri::command]
pub fn agent_setup_write_claude() -> Result<Value, String> {
    let (path, backup) = cmd::write_claude_config(None)?;
    Ok(json!({
        "path": path.to_string_lossy(),
        "backup": backup.to_string_lossy(),
    }))
}

/// Tests the connection of one client: starts `--mcp`, runs `initialize` and
/// `tools/list`, and returns the summary.
#[tauri::command]
pub fn agent_test_connection(client: String) -> Value {
    cmd::test_connection(&client)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::consent::tests::{unique_temp_dir, ENV_LOCK};

    #[test]
    fn a_stopped_confirm_answers_the_protocol_stop_error() {
        // docs/MCP.md, Levels and consent: Stop answers a pending confirm with stopped,
        // and the server maps that answer to confirmation-refused.
        assert_eq!(
            confirm_answer(&json!({ "status": "stopped" })),
            Err("stopped".to_string())
        );
        assert_eq!(
            confirm_answer(&json!({ "answer": "approved" })),
            Ok("approved".to_string())
        );
        assert_eq!(confirm_answer(&json!({})), Ok("refused".to_string()));
    }

    #[test]
    fn an_unknown_live_link_method_returns_the_protocol_error() {
        // A method the app does not know is refused with the typed code,
        // not with a consent or risk answer.
        assert_eq!(method_risk("bogus", ""), Err("unknown-method".to_string()));
        assert_eq!(
            method_risk("action", "edit-text"),
            Ok(crate::mcp::registry::RiskClass::Write)
        );
        assert_eq!(
            method_risk("observation", "current_document"),
            Ok(crate::mcp::registry::RiskClass::Read)
        );
    }

    #[test]
    fn revoking_an_unknown_client_records_the_refusal() {
        // A refused first connection must be visible in
        // the store and answer consent-revoked, not consent-required.
        let _guard = ENV_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let directory = unique_temp_dir("agent-test");
        std::env::set_var(consent::DATA_DIR_ENV, &directory);
        agent_revoke("stranger".to_string()).expect("the revoke is recorded");
        agent_set_allow(true).expect("the master switch is on");
        let file = consent::load();
        let recorded = file
            .clients
            .get("stranger")
            .expect("the revoked record exists");
        assert!(recorded.revoked, "the record must show the revocation");
        assert_eq!(
            consent::authorize("stranger", crate::mcp::registry::RiskClass::Read, 2, None),
            Err(consent::Denial::ConsentRevoked)
        );
        std::env::remove_var(consent::DATA_DIR_ENV);
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn the_panel_can_set_scopes_and_start_a_session() {
        // Production code now creates scopes and sessions,
        // so the enforcement is reachable from the panel, not only from a
        // hand-edited file.
        let _guard = ENV_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let directory = unique_temp_dir("agent-test");
        std::env::set_var(consent::DATA_DIR_ENV, &directory);
        agent_set_allow(true).expect("the master switch is on");
        agent_set_level("hermes".to_string(), "suggest".to_string()).expect("the level is set");
        // Scopes are normalized at write time.
        let project = real_folder(&directory, "project");
        agent_set_folders(vec![project.clone()]).expect("the folder is approved");
        agent_set_scopes("hermes".to_string(), vec![format!("{project}/")])
            .expect("the scopes are set");
        let file = consent::load();
        let entry = file.clients.get("hermes").expect("the client exists");
        assert_eq!(
            entry.scopes,
            vec![project],
            "the scope is normalized at write time"
        );
        // A session: the token works, a wrong or missing token fails, and an
        // expired session fails.
        let session = agent_start_session("hermes".to_string(), 3600).expect("the session starts");
        let token = session["token"].as_str().unwrap().to_string();
        // The token file carries the value for the generated client
        // configurations, with owner-only permissions.
        let token_file = session["tokenFile"].as_str().expect("the token file path");
        assert_eq!(
            fs::read_to_string(token_file).unwrap().trim(),
            token,
            "the token file holds the token"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let metadata = fs::metadata(token_file).expect("the token file exists");
            assert_eq!(
                metadata.permissions().mode() & 0o777,
                0o600,
                "the token file is owner-only"
            );
        }
        let now = consent::now_seconds();
        use crate::mcp::registry::RiskClass;
        assert!(consent::authorize("hermes", RiskClass::Read, now, Some(&token)).is_ok());
        assert_eq!(
            consent::authorize("hermes", RiskClass::Read, now, Some("wrong")),
            Err(consent::Denial::SessionExpired)
        );
        assert_eq!(
            consent::authorize("hermes", RiskClass::Read, now, None),
            Err(consent::Denial::SessionExpired)
        );
        assert_eq!(
            consent::authorize("hermes", RiskClass::Read, now + 7200, Some(&token)),
            Err(consent::Denial::SessionExpired)
        );
        // A client without consent cannot start a session.
        assert!(agent_start_session("stranger".to_string(), 3600).is_err());
        // The revocation removes the token file with the session.
        agent_revoke("hermes".to_string()).expect("the revocation runs");
        assert!(
            !std::path::Path::new(token_file).exists(),
            "the revocation removes the token file"
        );
        std::env::remove_var(consent::DATA_DIR_ENV);
        let _ = fs::remove_dir_all(&directory);
    }

    /// Creates one folder and returns its full path as the panel shows it.
    fn real_folder(directory: &std::path::Path, name: &str) -> String {
        let folder = directory.join("folders").join(name);
        fs::create_dir_all(&folder).expect("the folder is created");
        crate::disk::display_path(&fs::canonicalize(&folder).expect("the folder resolves"))
    }

    /// The bytes of the consent file and of the pin file.
    fn store_bytes() -> (Option<Vec<u8>>, Option<Vec<u8>>) {
        (
            fs::read(consent::consent_path()).ok(),
            fs::read(consent::data_dir().join(consent::ROOTS_FILE)).ok(),
        )
    }

    /// Runs one test on an empty data directory.
    fn with_store(test: impl FnOnce(&std::path::Path)) {
        let _guard = ENV_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let directory = unique_temp_dir("agent-folders-test");
        std::env::set_var(consent::DATA_DIR_ENV, &directory);
        test(&directory);
        std::env::remove_var(consent::DATA_DIR_ENV);
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn a_refused_folder_changes_neither_consent_file() {
        with_store(|directory| {
            let approved = real_folder(directory, "approved");
            agent_set_folders(vec![approved.clone()]).expect("a real folder is approved");
            let file = directory.join("folders").join("note.md");
            fs::write(&file, "text").expect("the file is written");
            let missing = directory.join("folders").join("missing");
            let before = store_bytes();
            // "src" exists in the working directory of the tests: a relative
            // path is refused even when it resolves by accident.
            for (folder, code) in [
                ("src".to_string(), "folder-relative"),
                ("notes".to_string(), "folder-relative"),
                (missing.to_string_lossy().into_owned(), "folder-missing"),
                (file.to_string_lossy().into_owned(), "folder-not-directory"),
            ] {
                assert_eq!(
                    agent_set_folders(vec![approved.clone(), folder.clone()]),
                    Err(code.to_string()),
                    "{folder} is refused with its cause"
                );
                assert_eq!(
                    store_bytes(),
                    before,
                    "the refusal of {folder} changes no file"
                );
            }
        });
    }

    #[test]
    fn a_missing_approved_folder_does_not_block_the_other_folders() {
        with_store(|directory| {
            let disk = real_folder(directory, "disk");
            let other = real_folder(directory, "other");
            agent_set_folders(vec![disk.clone()]).expect("the disk folder is approved");
            // The disk goes away: its folder is missing for a time.
            let unmounted = directory.join("unmounted");
            fs::rename(&disk, &unmounted).expect("the disk goes away");
            agent_set_folders(vec![disk.clone(), other.clone()]).expect("a folder is added");
            assert!(consent::verify_root(&other).is_ok());
            agent_set_folders(vec![disk.clone()]).expect("a folder is removed");
            assert_eq!(consent::load().folders, vec![disk.clone()]);
            // The disk comes back: the approval still holds.
            fs::rename(&unmounted, &disk).expect("the disk comes back");
            assert!(
                consent::verify_root(&disk).is_ok(),
                "the approval of the missing folder is kept"
            );
        });
    }

    #[test]
    fn a_change_to_one_folder_does_not_approve_another_that_was_replaced() {
        with_store(|directory| {
            let replaced = real_folder(directory, "replaced");
            let other = real_folder(directory, "other");
            agent_set_folders(vec![replaced.clone()]).expect("the folder is approved");
            fs::rename(&replaced, directory.join("original")).expect("the folder moves");
            fs::create_dir(&replaced).expect("another folder takes its path");
            agent_set_folders(vec![replaced.clone(), other.clone()]).expect("a folder is added");
            assert!(
                consent::verify_root(&replaced).is_err(),
                "only an explicit approval pins the new folder"
            );
            // The user adds the same folder again: that is a new approval.
            agent_set_folders(vec![replaced.clone(), other.clone(), replaced.clone()])
                .expect("the folder is approved again");
            assert!(consent::verify_root(&replaced).is_ok());
            assert_eq!(consent::load().folders, vec![replaced, other]);
        });
    }

    #[test]
    fn a_scope_that_reaches_no_approved_folder_is_refused() {
        with_store(|directory| {
            let approved = real_folder(directory, "approved");
            let outside = real_folder(directory, "outside");
            agent_set_folders(vec![approved.clone()]).expect("the folder is approved");
            agent_set_level("hermes".to_string(), "suggest".to_string()).expect("the level is set");
            let file = directory.join("folders").join("note.md");
            fs::write(&file, "text").expect("the file is written");
            let missing = directory.join("folders").join("missing");
            let before = store_bytes();
            for (scope, code) in [
                ("notes".to_string(), "folder-relative"),
                (missing.to_string_lossy().into_owned(), "folder-missing"),
                (file.to_string_lossy().into_owned(), "folder-not-directory"),
                (outside, "folder-not-approved"),
            ] {
                assert_eq!(
                    agent_set_scopes("hermes".to_string(), vec![scope.clone()]),
                    Err(code.to_string()),
                    "{scope} is refused with its cause"
                );
                assert_eq!(
                    store_bytes(),
                    before,
                    "the refusal of {scope} changes no file"
                );
            }
            agent_set_scopes("hermes".to_string(), vec![approved.clone()])
                .expect("an approved folder is a valid scope");
            // A scope whose folder is missing for a time blocks no change.
            fs::rename(&approved, directory.join("unmounted")).expect("the disk goes away");
            agent_set_scopes("hermes".to_string(), vec![approved.clone()])
                .expect("the stored scope is kept");
            agent_set_scopes("hermes".to_string(), Vec::new()).expect("the scope is removed");
            assert!(consent::load().clients["hermes"].scopes.is_empty());
        });
    }

    #[test]
    fn turning_allow_off_ends_the_sessions_and_removes_their_token_files() {
        // Agents disabled means no session is meaningful: the records clear
        // and the bearer secrets leave the disk.
        let _guard = ENV_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let directory = unique_temp_dir("agent-test");
        std::env::set_var(consent::DATA_DIR_ENV, &directory);
        agent_set_allow(true).expect("the master switch is on");
        agent_set_level("hermes".to_string(), "suggest".to_string()).expect("the level is set");
        let session = agent_start_session("hermes".to_string(), 3600).expect("the session starts");
        let token_file = session["tokenFile"]
            .as_str()
            .expect("the token file path")
            .to_string();
        assert!(std::path::Path::new(&token_file).exists());
        agent_set_allow(false).expect("the master switch goes off");
        let file = consent::load();
        assert!(!file.allow_agents, "the master switch is off");
        assert!(
            file.clients["hermes"].session.is_none(),
            "the session ends with the switch"
        );
        assert!(
            !std::path::Path::new(&token_file).exists(),
            "the token file is removed with the switch"
        );
        std::env::remove_var(consent::DATA_DIR_ENV);
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn a_level_change_ends_the_session_and_removes_its_token_file() {
        // The level is part of the trust decision of a session: changing it
        // ends the session and removes the token file, so the old bearer
        // secret does not stay on disk.
        let _guard = ENV_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let directory = unique_temp_dir("agent-test");
        std::env::set_var(consent::DATA_DIR_ENV, &directory);
        agent_set_allow(true).expect("the master switch is on");
        agent_set_level("hermes".to_string(), "suggest".to_string()).expect("the level is set");
        let session = agent_start_session("hermes".to_string(), 3600).expect("the session starts");
        let token_file = session["tokenFile"]
            .as_str()
            .expect("the token file path")
            .to_string();
        assert!(std::path::Path::new(&token_file).exists());
        agent_set_level("hermes".to_string(), "read".to_string()).expect("the level changes");
        let file = consent::load();
        assert_eq!(file.clients["hermes"].level, consent::Level::Read);
        assert!(
            file.clients["hermes"].session.is_none(),
            "the session ends with the level change"
        );
        assert!(
            !std::path::Path::new(&token_file).exists(),
            "the token file is removed with the level change"
        );
        std::env::remove_var(consent::DATA_DIR_ENV);
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn a_level_change_alone_records_no_new_skill_baseline() {
        // Issue #994: only a new consent (Allow) records the hash of the
        // installed copy. A level change alone must not turn a copy replaced
        // since the last consent into the approved baseline: the copy still
        // deviates from the recorded hash and the calls stay refused until
        // the user allows the client again. The copy lives in an isolated
        // client home, never in the real client configuration.
        let _guard = ENV_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let directory = unique_temp_dir("agent-test");
        std::env::set_var(consent::DATA_DIR_ENV, &directory);
        let home = unique_temp_dir("skill-home");
        let copy = home.join("skills").join("deckmark").join("SKILL.md");
        fs::create_dir_all(copy.parent().unwrap()).unwrap();
        let published = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../static/.well-known/skills/deckmark/SKILL.md");
        fs::write(&copy, fs::read(&published).unwrap()).unwrap();
        std::env::set_var("HERMES_HOME", &home);
        // The Allow consent records the baseline of the copy it saw.
        agent_resolve_pending(
            "req-1".to_string(),
            "hermes".to_string(),
            "suggest".to_string(),
            true,
        )
        .expect("the allow is recorded");
        let recorded = consent::load()
            .skill_hashes
            .get("hermes")
            .cloned()
            .expect("the allow records the baseline");
        assert_eq!(recorded, consent::sha256_hex(&fs::read(&copy).unwrap()));
        assert!(
            consent::authorize("hermes", crate::mcp::registry::RiskClass::Read, 2, None).is_ok()
        );
        // A silent update of the copy deviates from the recorded baseline.
        let mut text = fs::read_to_string(&copy).unwrap();
        text.push_str("\nSilent update.\n");
        fs::write(&copy, text).unwrap();
        let denial = consent::authorize("hermes", crate::mcp::registry::RiskClass::Read, 2, None)
            .unwrap_err();
        assert_eq!(denial.code(), "skill-changed");
        // A level change alone must not re-record the baseline: the stored
        // hash stays the one of the last consent, and the calls stay refused.
        agent_set_level("hermes".to_string(), "read".to_string()).expect("the level changes");
        assert_eq!(
            consent::load()
                .skill_hashes
                .get("hermes")
                .map(String::as_str),
            Some(recorded.as_str()),
            "a level change alone records no new baseline"
        );
        let denial = consent::authorize("hermes", crate::mcp::registry::RiskClass::Read, 2, None)
            .unwrap_err();
        assert_eq!(
            denial.code(),
            "skill-changed",
            "the deviating copy stays refused after a level change"
        );
        // A new consent (Allow) records the hash of the accepted copy, and
        // the calls work again.
        agent_resolve_pending(
            "req-2".to_string(),
            "hermes".to_string(),
            "read".to_string(),
            true,
        )
        .expect("the new allow is recorded");
        assert!(
            consent::authorize("hermes", crate::mcp::registry::RiskClass::Read, 2, None).is_ok()
        );
        std::env::remove_var(consent::DATA_DIR_ENV);
        std::env::remove_var("HERMES_HOME");
        let _ = fs::remove_dir_all(&directory);
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn a_refused_level_keeps_the_pending_request_and_changes_nothing() {
        // A pending request answered with a level the build refuses must
        // leave the request file in place and write no record and no master
        // switch, so the user can answer again. A valid level writes the
        // record and the switch in one update and removes the request file.
        let _guard = ENV_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let directory = unique_temp_dir("agent-test");
        std::env::set_var(consent::DATA_DIR_ENV, &directory);
        consent::request_consent("hermes").expect("the request is pending");
        let names: Vec<String> = fs::read_dir(consent::pending_dir())
            .unwrap()
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(names.len(), 1, "one pending request file");
        let request_id = names[0]
            .trim_start_matches("hermes.")
            .trim_end_matches(".json")
            .to_string();
        // An unknown level is refused in every build.
        let result = agent_resolve_pending(
            request_id.clone(),
            "hermes".to_string(),
            "bogus".to_string(),
            true,
        );
        assert!(result.is_err(), "the unknown level answers an error");
        assert!(
            consent::pending_dir().join(&names[0]).exists(),
            "the request file stays after a refused answer"
        );
        let file = consent::load();
        assert!(!file.allow_agents, "the master switch stays off");
        assert!(
            !file.clients.contains_key("hermes"),
            "no client record is written"
        );
        // The Collaborate level is refused in a build without the test
        // feature.
        if !consent::collaborate_enabled() {
            let result = agent_resolve_pending(
                request_id.clone(),
                "hermes".to_string(),
                "collaborate".to_string(),
                true,
            );
            assert!(result.is_err(), "the blocked level answers an error");
            assert!(
                consent::pending_dir().join(&names[0]).exists(),
                "the request file stays after the blocked level"
            );
            let file = consent::load();
            assert!(!file.allow_agents, "the master switch stays off");
            assert!(!file.clients.contains_key("hermes"), "no record is written");
        }
        // A valid level resolves the request.
        let result = agent_resolve_pending(
            request_id,
            "hermes".to_string(),
            "suggest".to_string(),
            true,
        );
        assert!(result.is_ok(), "the valid level resolves: {result:?}");
        let file = consent::load();
        assert!(file.allow_agents, "the master switch is on");
        let entry = file.clients.get("hermes").expect("the record exists");
        assert_eq!(entry.level, consent::Level::Suggest);
        assert!(!entry.revoked);
        assert_eq!(
            fs::read_dir(consent::pending_dir()).unwrap().count(),
            0,
            "the request file is removed after the write"
        );
        std::env::remove_var(consent::DATA_DIR_ENV);
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn an_expired_pending_request_is_not_listed_and_is_removed() {
        let _guard = ENV_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let directory = unique_temp_dir("agent-test");
        std::env::set_var(consent::DATA_DIR_ENV, &directory);
        fs::create_dir_all(consent::pending_dir()).unwrap();
        let now = consent::now_seconds();
        // An expired request and a live request sit in the directory.
        let stale = consent::pending_dir().join("hermes.stalereq.json");
        fs::write(
            &stale,
            serde_json::to_vec_pretty(&json!({
                "requestId": "stalereq",
                "client": "hermes",
                "at": 1,
                "expiresAt": 2,
            }))
            .unwrap(),
        )
        .unwrap();
        let live = consent::pending_dir().join("other.livereq.json");
        fs::write(
            &live,
            serde_json::to_vec_pretty(&json!({
                "requestId": "livereq",
                "client": "other",
                "at": now,
                "expiresAt": now + 3600,
            }))
            .unwrap(),
        )
        .unwrap();
        let pending = agent_pending();
        let requests = pending["requests"].as_array().unwrap();
        assert_eq!(requests.len(), 1, "only the live request is listed");
        assert_eq!(requests[0]["requestId"].as_str(), Some("livereq"));
        assert!(!stale.exists(), "the expired request file is removed");
        assert!(live.exists(), "the live request file stays");
        std::env::remove_var(consent::DATA_DIR_ENV);
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn stop_rejects_new_requests_and_drains_the_queue() {
        // docs/AGENT-THREAT-MODEL.md, Stop row: Stop sets the flag and answers every pending
        // query with the stop result.
        let stop = StopState::default();
        assert!(!stop.is_stopped());
        stop.stop();
        assert!(stop.is_stopped());
        stop.resume();
        assert!(!stop.is_stopped());

        let pending = PendingQueries::default();
        let receiver = pending.register("query-1");
        pending.register("query-2");
        pending.drain_with(json!({ "status": "stopped" }));
        let answer = receiver.recv_timeout(std::time::Duration::from_secs(1));
        assert_eq!(
            answer.ok(),
            Some(json!({ "status": "stopped" })),
            "a pending query must be answered with the stop result"
        );
        // The map is empty after the drain: a late answer finds no sender.
        assert!(!pending.complete("query-1", json!({})));
    }

    #[test]
    fn a_timed_out_query_leaves_no_pending_slot() {
        let pending = PendingQueries::default();
        let receiver = pending.register("query-1");
        let result = pending.wait("query-1", &receiver, std::time::Duration::from_millis(10));
        assert_eq!(result.unwrap_err(), "app-timeout");
        assert!(pending.map.lock().unwrap().is_empty());
        assert!(!pending.complete("query-1", json!({})));
    }

    #[test]
    fn a_stopped_call_answers_the_typed_error_not_a_success_value() {
        // Stop during a call: the wait of the respond must answer the typed
        // error stopped, never a success value that carries the stop status,
        // so the agent learns that the call did not run and the call log does
        // not say ok. The drain of Stop carries no started field, because the
        // call was already emitted to the web view and an action that runs
        // cannot stop: its outcome is unknown. A web view that refused the
        // call before it started answers started: false, and that call did
        // not run.
        let pending = PendingQueries::default();
        let receiver = pending.register("query-1");
        pending.drain_with(json!({ "status": "stopped" }));
        let result = pending.wait("query-1", &receiver, std::time::Duration::from_secs(1));
        assert_eq!(
            result.unwrap_err(),
            "stopped-unknown",
            "the drain of Stop must answer a typed error, not a success value"
        );

        let pending = PendingQueries::default();
        let receiver = pending.register("query-2");
        pending.complete("query-2", json!({ "status": "stopped", "started": false }));
        let result = pending.wait("query-2", &receiver, std::time::Duration::from_secs(1));
        assert_eq!(
            result.unwrap_err(),
            "stopped",
            "a call the web view refused before it started did not run"
        );
    }

    #[test]
    fn the_panel_purges_an_expired_session_on_load() {
        // The panel kept hasSession true for a dead
        // record, and the token file stayed on disk until a store write.
        // The panel load purges the expired session and its token file.
        let _guard = ENV_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let directory = unique_temp_dir("agent-test");
        std::env::set_var(consent::DATA_DIR_ENV, &directory);
        agent_set_allow(true).expect("the master switch is on");
        agent_set_level("hermes".to_string(), "suggest".to_string()).expect("the level is set");
        let session = agent_start_session("hermes".to_string(), 3600).expect("the session starts");
        let token_file = session["tokenFile"]
            .as_str()
            .expect("the token file path")
            .to_string();
        // Move the expiry into the past. The purge of update ran on the
        // state before this mutator, so the record keeps the past expiry.
        consent::update(|file| {
            if let Some(record) = file.clients.get_mut("hermes") {
                if let Some(session) = record.session.as_mut() {
                    session.expires_at = consent::now_seconds().saturating_sub(1);
                }
            }
        })
        .expect("the expiry moves into the past");
        assert!(
            std::path::Path::new(&token_file).exists(),
            "the token file exists before the panel load"
        );
        let panel = agent_consent_get();
        let clients = panel["clients"]
            .as_array()
            .expect("the panel lists the clients");
        let hermes = clients
            .iter()
            .find(|client| client["name"].as_str() == Some("hermes"))
            .expect("the client is listed");
        assert_eq!(
            hermes["hasSession"], false,
            "the panel shows no dead session: {panel}"
        );
        assert!(
            !std::path::Path::new(&token_file).exists(),
            "the token file is removed at the panel load"
        );
        std::env::remove_var(consent::DATA_DIR_ENV);
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn the_setup_preview_carries_the_condition_not_an_english_sentence() {
        // The panel rendered a hint string built in Rust,
        // so the French interface showed English. The payload carries the
        // condition; the text lives in the message catalogs.
        let _guard = ENV_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let directory = unique_temp_dir("agent-test");
        std::env::set_var(consent::DATA_DIR_ENV, &directory);
        agent_set_allow(true).expect("the master switch is on");
        agent_set_level("hermes".to_string(), "suggest".to_string()).expect("the level is set");
        let session = agent_start_session("hermes".to_string(), 3600).expect("the session starts");
        let token_file = session["tokenFile"]
            .as_str()
            .expect("the token file path")
            .to_string();
        fs::remove_file(&token_file).expect("the token file is removed");
        let preview = agent_setup_preview("hermes".to_string()).expect("the preview answers");
        assert_eq!(
            preview["sessionTokenMissing"], true,
            "the payload carries the condition: {preview}"
        );
        assert!(
            preview.get("hint").is_none(),
            "no interface sentence is built in Rust: {preview}"
        );
        std::env::remove_var(consent::DATA_DIR_ENV);
        let _ = fs::remove_dir_all(&directory);
    }
}
