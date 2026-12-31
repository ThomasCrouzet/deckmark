//! The JSON-RPC stdio server of `DeckMark --mcp`.
//!
//! The protocol contract mirrors the deprecated Node server and
//! `cli/mcp.test.ts`: newline-delimited JSON-RPC 2.0 on stdin and stdout, a
//! 1 MiB line cap, protocol messages answered inline, and one tool job at a
//! time on a worker. A tool job starts only after the input chunk that
//! carried it has been fully processed, so a `ping` that shares the chunk
//! answers first, like the Node event loop did.

use crate::mcp::consent::{self, Denial};
use crate::mcp::paths::{parse_roots, PathError, MAX_REQUEST_BYTES};
use crate::mcp::registry::{self, RiskClass};
use crate::mcp::tools::{call_file_tool, ToolOutput};
use serde_json::{json, Map, Value};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};

/// One queued tool call.
struct ToolJob {
    id: Value,
    name: String,
    arguments: Map<String, Value>,
    /// The input epoch when the job was queued. The worker waits for the
    /// epoch to advance past this value before it starts the job.
    epoch: usize,
}

/// The mode of the server process.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Mode {
    /// The script mode: `--root` directories, the six file tools, and the
    /// read-only contract of cli/mcp.test.ts. The user grants the roots on
    /// the command line, so no consent check applies to the file tools.
    Script,
    /// The app mode: `--client <name>`, the folders of the consent file, and
    /// the level enforcement of the MCP layer on every call. The session
    /// token binds the connection to the consent record:
    /// a name alone grants nothing when a session exists.
    App {
        client: String,
        client_token: Option<String>,
    },
}

/// The shared state of one server process.
pub struct ServerContext {
    pub mode: Mode,
    /// The script-mode roots, pinned by identity at start. The app mode
    /// recomputes its roots on every call instead.
    pub roots: Vec<crate::mcp::paths::PinnedRoot>,
    /// The client name from the `initialize` params, when given.
    pub client_name: Mutex<Option<String>>,
}

impl ServerContext {
    fn new(mode: Mode, roots: Vec<crate::mcp::paths::PinnedRoot>) -> Self {
        Self {
            mode,
            roots,
            client_name: Mutex::new(None),
        }
    }

    /// The client name of this connection: the `--client` flag in app mode,
    /// else the `initialize` clientInfo name.
    fn client(&self) -> String {
        match &self.mode {
            Mode::App { client, .. } => client.clone(),
            Mode::Script => self
                .client_name
                .lock()
                .map(|name| name.clone().unwrap_or_else(|| "unknown".to_string()))
                .unwrap_or_else(|_| "unknown".to_string()),
        }
    }

    /// The session token of this connection. The MCP
    /// layer hashes it and compares it with the consent record on every call.
    fn client_token(&self) -> Option<&str> {
        match &self.mode {
            Mode::App { client_token, .. } => client_token.as_deref(),
            Mode::Script => None,
        }
    }

    /// The approved roots of this connection. In the app mode they are
    /// re-resolved on every call, so a folder removal or a scope revocation
    /// takes effect on the next call, not on the next start. In the script
    /// mode the roots pinned at start are re-verified on every call.
    fn current_roots(&self) -> Vec<PathBuf> {
        match &self.mode {
            Mode::Script => self
                .roots
                .iter()
                .filter_map(|root| root.verify().ok())
                .collect(),
            Mode::App { client, .. } => approved_roots(client),
        }
    }
}

/// The approved roots of one client: the consent folders intersected with the
/// per-project scopes of the client (issue #994). Each folder is verified
/// against its pinned identity on every call, so a root
/// replaced by a symlink or recreated at the same path is refused.
fn approved_roots(client: &str) -> Vec<PathBuf> {
    let file = consent::load();
    let client_consent = file.clients.get(client);
    let mut resolved: Vec<PathBuf> = Vec::new();
    for folder in &file.folders {
        let in_scope = client_consent
            .map(|consent| consent::scope_allows(consent, folder))
            .unwrap_or(false);
        if !in_scope {
            continue;
        }
        if let Ok(real) = consent::verify_root(folder) {
            if real.is_dir() && !resolved.contains(&real) {
                resolved.push(real);
            }
        }
    }
    resolved
}

/// The in-scope folders of the client whose pinned identity no longer
/// verifies: the path changed on disk. These folders are not roots, and the
/// dispatch answers root-changed for them instead of no-folders. A folder
/// that was never pinned is not a change: it answers root-not-pinned.
fn changed_roots(client: &str) -> Vec<String> {
    let file = consent::load();
    let client_consent = file.clients.get(client);
    file.folders
        .iter()
        .filter(|folder| {
            let in_scope = client_consent
                .map(|consent| consent::scope_allows(consent, folder))
                .unwrap_or(false);
            in_scope && consent::root_pin_failed(folder) && !consent::root_pin_missing(folder)
        })
        .cloned()
        .collect()
}

/// The in-scope folders of the client that no consent command ever pinned.
/// The dispatch answers root-not-pinned for them: the approval is missing,
/// not changed.
fn unpinned_roots(client: &str) -> Vec<String> {
    let file = consent::load();
    let client_consent = file.clients.get(client);
    file.folders
        .iter()
        .filter(|folder| {
            let in_scope = client_consent
                .map(|consent| consent::scope_allows(consent, folder))
                .unwrap_or(false);
            in_scope && consent::root_pin_missing(folder)
        })
        .cloned()
        .collect()
}

fn send_line(stdout: &Arc<Mutex<()>>, line: String) {
    let _guard = stdout.lock().unwrap_or_else(|error| error.into_inner());
    let mut out = std::io::stdout().lock();
    let _ = out.write_all(line.as_bytes());
    let _ = out.write_all(b"\n");
    let _ = out.flush();
}

fn send_value(stdout: &Arc<Mutex<()>>, value: Value) {
    send_line(stdout, serde_json::to_string(&value).unwrap_or_default());
}

fn send_invalid(stdout: &Arc<Mutex<()>>) {
    send_value(
        stdout,
        json!({"jsonrpc": "2.0", "id": Value::Null, "error": {"code": -32600, "message": "Invalid Request"}}),
    );
}

fn send_parse_error(stdout: &Arc<Mutex<()>>) {
    send_value(
        stdout,
        json!({"jsonrpc": "2.0", "id": Value::Null, "error": {"code": -32700, "message": "Parse error"}}),
    );
}

fn tool_result_value(output: ToolOutput) -> Value {
    let mut result = json!({
        "content": [{"type": "text", "text": output.text}],
    });
    if output.is_error {
        result["isError"] = json!(true);
    }
    result
}

/// Records one call in the append-only log. A write failure does not fail the
/// call; the doctor surfaces a persistently unwritable log as `log-unwritable`
///.
fn log_call(client: &str, action: &str, result: &str) {
    let _ = consent::append_log(client, action, result);
}

/// The grace period added to the confirmation wait on the socket, so the app
/// side can answer at the expiry edge.
const CONFIRM_GRACE_SECS: u64 = 5;

/// The answer of a call that Stop interrupted after the app had received
/// it. An action that already runs cannot stop (a commit), so the answer
/// must say that its outcome is unknown, not that it did not run.
const STOPPED_UNKNOWN_MESSAGE: &str = "The user pressed Stop in DeckMark. The outcome is unknown: the call can still take effect. Read the document again before a retry.";

/// The answer of a call that Stop refused before it started: the call did
/// not run.
const STOPPED_DID_NOT_RUN_MESSAGE: &str =
    "The user pressed Stop in DeckMark. The action did not run.";

/// Runs the in-app confirmation round trip of one always-confirm action
///. Returns Ok when the user approved before the expiry;
/// otherwise the typed refusal to return to the agent. A timeout is a
/// refusal: the action never runs without a timely approval.
fn run_confirmation(
    client: &str,
    action: &registry::RegistryAction,
    level: consent::Level,
    client_token: Option<&str>,
) -> Result<(), PathError> {
    let request_id = uuid::Uuid::new_v4().to_string();
    let created_at = consent::now_seconds();
    let wait_secs = consent::confirm_timeout_secs();
    let expires_at = created_at + wait_secs;
    let summary = action.description.clone();
    consent::request_confirmation(
        &request_id,
        client,
        &action.name,
        &summary,
        created_at,
        expires_at,
    )
    .map_err(|error| PathError::new("confirmation-error", error.message))?;
    let params = json!({
        "requestId": request_id,
        "client": client,
        "action": action.name,
        "summary": summary,
        "expiresAt": expires_at,
        "level": level.as_str(),
        "token": client_token,
    });
    let result = crate::mcp::socket::query_app(
        "confirm",
        &params,
        std::time::Duration::from_secs(wait_secs + CONFIRM_GRACE_SECS),
    );
    // The round trip is over: the confirmation file is removed, the call log
    // keeps the outcome.
    let _ = consent::resolve_confirmation(&request_id);
    match result {
        Ok(value) => {
            let answer = value.get("answer").and_then(Value::as_str).unwrap_or("");
            if answer == "approved" && consent::now_seconds() <= expires_at {
                Ok(())
            } else if answer == "approved" {
                Err(PathError::new(
                    "confirmation-timeout",
                    "The confirmation expired before the approval arrived. The action did not run.",
                ))
            } else {
                Err(PathError::new(
                    "confirmation-refused",
                    "The user refused the action in DeckMark. The action did not run.",
                ))
            }
        }
        Err(error) if error == "app-closed" => Err(PathError::new(
            "app-closed",
            format!(
                "The DeckMark app is not running. Open DeckMark, then retry the {} call.",
                action.name
            ),
        )),
        Err(error) if error.contains("timeout") => Err(PathError::new(
            "confirmation-timeout",
            "The confirmation wait expired. The action did not run.",
        )),
        Err(_) => Err(PathError::new(
            "confirmation-refused",
            "The app could not confirm the action. The action did not run.",
        )),
    }
}

/// Runs one tool call and returns the result value. The consent and level
/// enforcement of the MCP layer lives here, at the single dispatch point.
fn dispatch(context: &ServerContext, name: &str, arguments: &Map<String, Value>) -> Value {
    let action = registry::get(name);
    let client = context.client();
    let roots = context.current_roots();
    // The enforcement applies in the app mode. The script mode keeps the
    // read-only file contract of the command line roots.
    // The level of the call, for the app to enforce the suggestion flow.
    // The app must know the level and the client name, or
    // it cannot show a suggestion at Suggest or attribute the change.
    let mut call_level: Option<consent::Level> = None;
    if let Mode::App { .. } = context.mode {
        let Some(action) = action else {
            return tool_result_value(ToolOutput::error(&PathError::new(
                "unknown-tool",
                format!("Unknown tool: {name}"),
            )));
        };
        // A forbidden action returns its typed error at every level, whether
        // or not the MCP surface lists it (issue #975).
        if action.risk == RiskClass::Forbidden {
            log_call(&client, name, "forbidden");
            return tool_result_value(ToolOutput::error(&PathError::new(
                "forbidden",
                format!("The action {} is never available to agents.", action.name),
            )));
        }
        // Only the actions the MCP surface exposes are callable. A registry
        // action without the mcp surface is not a tool, whatever its name.
        let exposed = action.agent.status == registry::AgentStatus::Exposed
            && action.surfaces.iter().any(|surface| surface == "mcp");
        if !exposed {
            return tool_result_value(ToolOutput::error(&PathError::new(
                "unknown-tool",
                format!("Unknown tool: {name}"),
            )));
        }
        // Settings-set must never reach the Agents
        // settings, so an agent cannot raise its own level or grant consent.
        if action.name == "settings-set" {
            let key = arguments
                .get("key")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if registry::is_agent_settings_key(key) {
                log_call(&client, name, "forbidden");
                return tool_result_value(ToolOutput::error(&PathError::new(
                    "forbidden",
                    "The Agents settings are never available to agents.",
                )));
            }
        }
        match consent::authorize(
            &client,
            action.risk,
            consent::now_seconds(),
            context.client_token(),
        ) {
            Ok(level) => {
                call_level = Some(level);
                log_call(&client, name, &format!("allowed:{}", level.as_str()));
            }
            Err(denial) => {
                if denial == Denial::ConsentRequired {
                    // The open app reads the pending directory and shows the
                    // consent dialog. The request names the client only. When
                    // the pending queue is full, the call answers the typed
                    // cap error instead of consent-required.
                    if let Err(error) = consent::request_consent(&client) {
                        log_call(&client, name, error.code);
                        return tool_result_value(ToolOutput::error(&error));
                    }
                }
                log_call(&client, name, denial.code());
                return tool_result_value(ToolOutput::error(&PathError::new(
                    denial.code(),
                    denial.message(),
                )));
            }
        }
        // An always-confirm action waits for the in-app answer and runs only
        // after an approval; a refusal and a timeout are typed refusals
        //.
        if action.risk == RiskClass::AlwaysConfirm {
            let level = call_level.unwrap_or(consent::Level::Read);
            if let Err(error) = run_confirmation(&client, action, level, context.client_token()) {
                log_call(&client, name, error.code);
                return tool_result_value(ToolOutput::error(&error));
            }
        }
        if roots.is_empty() && is_file_tool(name) {
            // A configured folder that was never pinned answers
            // root-not-pinned with its path: the approval is missing, not
            // changed. A folder whose pin no longer verifies answers
            // root-changed: the folder exists, but it is no longer the
            // approved directory object.
            if let Some(folder) = unpinned_roots(&client).first() {
                log_call(&client, name, "root-not-pinned");
                return tool_result_value(ToolOutput::error(&PathError::new(
                    "root-not-pinned",
                    format!(
                        "The approved folder {folder} has no recorded identity. Re-approve it in Settings, Agents."
                    ),
                )));
            }
            if let Some(folder) = changed_roots(&client).first() {
                log_call(&client, name, "root-changed");
                return tool_result_value(ToolOutput::error(&PathError::new(
                    "root-changed",
                    format!(
                        "The approved folder {folder} changed on disk. Re-approve it in Settings, Agents."
                    ),
                )));
            }
            log_call(&client, name, "no-folders");
            return tool_result_value(ToolOutput::error(&PathError::new(
                "no-folders",
                "No folder is available to agents. Add a folder in Settings, Agents.",
            )));
        }
    }
    // The six file tools keep their contract and work while the app is closed.
    if let Some(result) = call_file_tool(&roots, name, arguments) {
        let output = match result {
            Ok(value) => ToolOutput::value(value),
            Err(error) => ToolOutput::error(&error),
        };
        if let Mode::App { .. } = context.mode {
            log_call(&client, name, if output.is_error { "error" } else { "ok" });
        }
        return tool_result_value(output);
    }
    let Some(action) = action else {
        return tool_result_value(ToolOutput::error(&PathError::new(
            "unknown-tool",
            format!("Unknown tool: {name}"),
        )));
    };
    if action.risk == RiskClass::Forbidden {
        return tool_result_value(ToolOutput::error(&PathError::new(
            "forbidden",
            format!("The action {} is never available to agents.", action.name),
        )));
    }
    // App tools need the running app. The live link asks it over the local
    // socket; when the app is closed, the error is typed with a suggestion.
    if let Mode::App { .. } = context.mode {
        let method = if action.category == "observation" {
            "observation"
        } else {
            "action"
        };
        // The request carries the client name, the level and the session
        // token of the connection. The app re-checks
        // all three before it executes anything: at Suggest a write becomes
        // an inline suggestion, never a direct change.
        let level = call_level
            .map(|level| level.as_str().to_string())
            .unwrap_or_else(|| "read".to_string());
        let params = if method == "observation" {
            json!({
                "tool": action.name,
                "client": client,
                "level": level,
                "token": context.client_token(),
            })
        } else {
            json!({
                "action": action.name,
                "params": Value::Object(arguments.clone()),
                "client": client,
                "level": level,
                "token": context.client_token(),
            })
        };
        match crate::mcp::socket::query_app(method, &params, std::time::Duration::from_secs(10)) {
            Ok(result) => {
                // A stop value that still arrives as a result (an app that
                // answers the drain of Stop with a success value) is the
                // typed error stopped, never an ok call: the agent must
                // learn that the call did not run, and the call log must not
                // say ok.
                if result.get("status").and_then(Value::as_str) == Some("stopped") {
                    // The answer names whether the call started. A call
                    // that Stop refused before it started did not run; a
                    // call already with the web view can still take effect
                    // (a commit cannot stop), so its outcome is unknown.
                    if result.get("started").and_then(Value::as_bool) == Some(false) {
                        log_call(&client, name, "stopped");
                        return tool_result_value(ToolOutput::error(&PathError::new(
                            "stopped",
                            STOPPED_DID_NOT_RUN_MESSAGE,
                        )));
                    }
                    log_call(&client, name, "stopped-unknown");
                    return tool_result_value(ToolOutput::error(&PathError::new(
                        "stopped",
                        STOPPED_UNKNOWN_MESSAGE,
                    )));
                }
                log_call(&client, name, "ok");
                return tool_result_value(ToolOutput::value(result));
            }
            Err(error) => {
                log_call(&client, name, &error);
                // Stop answers every request with `stopped` while the flag is
                // set; the agent gets a typed error (docs/AGENT-THREAT-MODEL.md,
                // mechanisms table, Stop row).
                let (code, message) = match error.as_str() {
                    "app-closed" => (
                        "app-closed",
                        format!(
                            "The DeckMark app is not running. Open DeckMark, then retry the {} call.",
                            action.name
                        ),
                    ),
                    // The request never reached the web view, or the web view
                    // refused it before it started: the action did not run.
                    "stopped" => ("stopped", STOPPED_DID_NOT_RUN_MESSAGE.to_string()),
                    // The call was already emitted to the web view when Stop
                    // landed: an action that runs cannot stop, so its outcome
                    // is unknown.
                    "stopped-unknown" => ("stopped", STOPPED_UNKNOWN_MESSAGE.to_string()),
                    // A timeout is not a refusal. The app can still apply the
                    // call after the wait elapses, because nothing stops the
                    // dispatch of the web view. The wait is not named: the
                    // server and the app each set their own bound.
                    "app-timeout" => {
                        let message = if method == "observation" {
                            "The DeckMark app did not answer in time. The read can be repeated."
                                .to_string()
                        } else {
                            "The DeckMark app did not answer in time. The outcome is unknown: the call can still take effect. Read the document again before a retry."
                                .to_string()
                        };
                        ("app-timeout", message)
                    }
                    _ => (
                        "app-error",
                        format!("The app refused the {} call: {error}", action.name),
                    ),
                };
                return tool_result_value(ToolOutput::error(&PathError::new(code, message)));
            }
        }
    }
    tool_result_value(ToolOutput::error(&PathError::new(
        "app-closed",
        format!(
            "The DeckMark app is not running. Open DeckMark, then retry the {} call.",
            action.name
        ),
    )))
}

/// Returns true when the name is one of the six file tools.
fn is_file_tool(name: &str) -> bool {
    matches!(
        name,
        "list_files" | "read_file" | "search" | "check" | "project_metadata" | "propose_patch"
    )
}

fn run_worker(
    context: Arc<ServerContext>,
    receiver: std::sync::mpsc::Receiver<ToolJob>,
    stdout: Arc<Mutex<()>>,
    epoch: Arc<AtomicUsize>,
) {
    while let Ok(job) = receiver.recv() {
        // Wait until the input chunk that carried this job has been fully
        // processed, so protocol messages of that chunk answer first.
        while epoch.load(Ordering::SeqCst) <= job.epoch {
            std::thread::sleep(std::time::Duration::from_millis(1));
        }
        let result = dispatch(&context, &job.name, &job.arguments);
        send_value(
            &stdout,
            json!({"jsonrpc": "2.0", "id": job.id, "result": result}),
        );
    }
}

/// The tools/list result, generated from the registry.
fn tools_list_value() -> Value {
    let tools: Vec<Value> = registry::exposed_mcp_tools()
        .iter()
        .map(|tool| {
            json!({
                "name": tool.name,
                "description": tool.description,
                "inputSchema": tool.input_schema,
            })
        })
        .collect();
    json!({ "tools": tools })
}

/// Handles one validated request line. Returns nothing; responses go to
/// stdout. Protocol messages answer inline; tool calls join the worker queue.
#[allow(clippy::too_many_arguments)]
fn handle_line(
    line: &str,
    context: &Arc<ServerContext>,
    stdout: &Arc<Mutex<()>>,
    queue: &Sender<ToolJob>,
    epoch: &Arc<AtomicUsize>,
) {
    if line.trim().is_empty() {
        return;
    }
    let request: Value = match serde_json::from_str(line) {
        Ok(request) => request,
        Err(_) => {
            send_parse_error(stdout);
            return;
        }
    };
    let Value::Object(map) = &request else {
        send_invalid(stdout);
        return;
    };
    // The envelope rules mirror the Node server: jsonrpc must be "2.0", the
    // method a string, the id a string, a finite number or null, and the
    // params an object or an array when present.
    let jsonrpc_ok = matches!(map.get("jsonrpc"), Some(Value::String(version)) if version == "2.0");
    let method_ok = matches!(map.get("method"), Some(Value::String(_)));
    let id_ok = match map.get("id") {
        None => true,
        Some(Value::Null) => true,
        Some(Value::String(_)) => true,
        Some(Value::Number(number)) => number.as_f64().is_some_and(|value| value.is_finite()),
        Some(_) => false,
    };
    let params_ok = match map.get("params") {
        None => true,
        Some(Value::Object(_)) => true,
        Some(Value::Array(_)) => true,
        Some(_) => false,
    };
    if !jsonrpc_ok || !method_ok || !id_ok || !params_ok {
        send_invalid(stdout);
        return;
    }
    // A valid notification has no id and produces no response.
    let Some(id) = map.get("id") else {
        return;
    };
    let method = map
        .get("method")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let params = map.get("params");
    match method {
        "initialize" => {
            if let Some(client) = params
                .and_then(|params| params.get("clientInfo"))
                .and_then(|info| info.get("name"))
                .and_then(Value::as_str)
            {
                if let Ok(mut name) = context.client_name.lock() {
                    *name = Some(client.to_string());
                }
            }
            send_value(
                stdout,
                json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "protocolVersion": "2024-11-05",
                        "capabilities": { "tools": {} },
                        "serverInfo": { "name": "deckmark-mcp", "version": "1.0.0" },
                        "instructions": registry::INITIALIZE_INSTRUCTIONS,
                    }
                }),
            );
        }
        "ping" => {
            send_value(stdout, json!({"jsonrpc": "2.0", "id": id, "result": {}}));
        }
        "tools/list" => {
            send_value(
                stdout,
                json!({"jsonrpc": "2.0", "id": id, "result": tools_list_value()}),
            );
        }
        "tools/call" => {
            let call = params.and_then(Value::as_object);
            let name = match call.and_then(|call| call.get("name")) {
                Some(Value::String(name)) => name.clone(),
                Some(other) => other.to_string(),
                None => "undefined".to_string(),
            };
            let arguments = call
                .and_then(|call| call.get("arguments"))
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            let job = ToolJob {
                id: id.clone(),
                name,
                arguments,
                epoch: epoch.load(Ordering::SeqCst),
            };
            let _ = queue.send(job);
        }
        _ => {
            send_value(
                stdout,
                json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32601, "message": "Method not found"}}),
            );
        }
    }
}

/// The parsed arguments of the `--mcp` mode.
struct McpArgs {
    mode: Mode,
    roots: Vec<crate::mcp::paths::PinnedRoot>,
}

/// Parses the arguments of the `--mcp` mode. `--root <directory>` selects the
/// script mode; `--client <name>` selects the app mode. The two do not mix.
fn parse_mcp_args(args: &[String]) -> Result<McpArgs, PathError> {
    let mut roots: Vec<String> = Vec::new();
    let mut client: Option<String> = None;
    // The argument is assigned only in debug builds; a release build refuses
    // it at parse time.
    #[allow(unused_mut)]
    let mut client_token: Option<String> = None;
    let mut token_file: Option<String> = None;
    let mut index = 0;
    while index < args.len() {
        match args[index].as_str() {
            "--root" => {
                index += 1;
                let Some(value) = args.get(index) else {
                    return Err(PathError::new("usage", "Missing --root value."));
                };
                roots.push(value.clone());
            }
            "--client" => {
                index += 1;
                let Some(value) = args.get(index) else {
                    return Err(PathError::new("usage", "Missing --client value."));
                };
                client = Some(value.clone());
            }
            "--client-token" => {
                // Test-only channel, compiled into debug builds only. The
                // token never travels in the process arguments of a release
                // build, where ps shows them to every process of the user.
                #[cfg(not(debug_assertions))]
                {
                    return Err(PathError::new(
                        "usage",
                        "--client-token is a test-only argument. Set DECKMARK_CLIENT_TOKEN or DECKMARK_CLIENT_TOKEN_FILE in the client environment.",
                    ));
                }
                #[cfg(debug_assertions)]
                {
                    index += 1;
                    let Some(value) = args.get(index) else {
                        return Err(PathError::new("usage", "Missing --client-token value."));
                    };
                    client_token = Some(value.clone());
                }
            }
            "--client-token-file" => {
                // The owner-only token file the panel writes at session
                // start. The argument carries the path, never the value.
                index += 1;
                let Some(value) = args.get(index) else {
                    return Err(PathError::new(
                        "usage",
                        "Missing --client-token-file value.",
                    ));
                };
                token_file = Some(value.clone());
            }
            other => {
                return Err(PathError::new(
                    "usage",
                    format!(
                        "Unknown argument: {other}. Usage: deckmark-mcp --root <directory> [--root ...] or --client <name> [--client-token-file <path>]"
                    ),
                ));
            }
        }
        index += 1;
    }
    if client.is_some() && !roots.is_empty() {
        return Err(PathError::new(
            "usage",
            "Use either --root directories or --client <name>, not both.",
        ));
    }
    let client_token = resolve_client_token(client_token, token_file)?;
    match client {
        Some(client) => Ok(McpArgs {
            mode: Mode::App {
                client: client.clone(),
                client_token,
            },
            // The app mode recomputes its roots on every call.
            roots: Vec::new(),
        }),
        None => Ok(McpArgs {
            mode: Mode::Script,
            roots: parse_roots(&roots)?,
        }),
    }
}

/// Resolves the session token of a client connection. The explicit argument
/// wins (debug builds only), then the token file argument, then the
/// environment. The environment channels keep the token value out of the
/// process arguments.
fn resolve_client_token(
    argument: Option<String>,
    token_file: Option<String>,
) -> Result<Option<String>, PathError> {
    if let Some(token) = argument {
        return Ok(Some(token));
    }
    if let Some(path) = token_file {
        return consent::read_client_token_file(std::path::Path::new(&path))
            .map(Some)
            .ok_or_else(|| PathError::new("usage", format!("Cannot read the token file: {path}")));
    }
    if let Ok(token) = std::env::var(consent::CLIENT_TOKEN_ENV) {
        if !token.trim().is_empty() {
            return Ok(Some(token));
        }
    }
    if let Ok(path) = std::env::var(consent::CLIENT_TOKEN_FILE_ENV) {
        if !path.trim().is_empty() {
            return consent::read_client_token_file(std::path::Path::new(&path))
                .map(Some)
                .ok_or_else(|| {
                    PathError::new("usage", format!("Cannot read the token file: {path}"))
                });
        }
    }
    Ok(None)
}

/// Runs the stdio server. Returns the process exit code.
pub fn run_stdio(args: &[String]) -> i32 {
    let parsed = match parse_mcp_args(args) {
        Ok(parsed) => parsed,
        Err(error) => {
            eprintln!("deckmark-mcp: {}", error.message);
            return 2;
        }
    };
    let context = Arc::new(ServerContext::new(parsed.mode, parsed.roots));
    let stdout = Arc::new(Mutex::new(()));
    let epoch = Arc::new(AtomicUsize::new(0));
    let (queue, receiver) = channel::<ToolJob>();
    let worker = {
        let context = Arc::clone(&context);
        let stdout = Arc::clone(&stdout);
        let epoch = Arc::clone(&epoch);
        std::thread::spawn(move || run_worker(context, receiver, stdout, epoch))
    };

    let stdin = std::io::stdin();
    let mut buffer: Vec<u8> = Vec::new();
    let mut discarding = false;
    let mut chunk = [0_u8; 8192];
    loop {
        let read = {
            let mut lock = stdin.lock();
            lock.read(&mut chunk).unwrap_or_default()
        };
        if read == 0 {
            break;
        }
        buffer.extend_from_slice(&chunk[..read]);
        // Process every complete line of this chunk before the epoch advances.
        while let Some(newline) = buffer.iter().position(|byte| *byte == b'\n') {
            let line: Vec<u8> = buffer.drain(..newline).collect();
            buffer.drain(..1);
            if discarding {
                discarding = false;
                continue;
            }
            if line.len() > MAX_REQUEST_BYTES {
                send_value(
                    &stdout,
                    json!({"jsonrpc": "2.0", "id": Value::Null, "error": {"code": -32600, "message": "Request exceeds 1 MiB"}}),
                );
                continue;
            }
            let text = String::from_utf8_lossy(&line);
            handle_line(&text, &context, &stdout, &queue, &epoch);
        }
        if buffer.len() > MAX_REQUEST_BYTES {
            buffer.clear();
            if !discarding {
                discarding = true;
                send_value(
                    &stdout,
                    json!({"jsonrpc": "2.0", "id": Value::Null, "error": {"code": -32600, "message": "Request exceeds 1 MiB"}}),
                );
            }
        }
        // The chunk is fully processed: queued tool jobs of this chunk may start.
        epoch.fetch_add(1, Ordering::SeqCst);
    }
    // Stdin closed: process a remaining buffered line, then let the worker
    // finish every queued job before the process exits.
    if !discarding && !buffer.is_empty() {
        let text = String::from_utf8_lossy(&buffer);
        if !text.trim().is_empty() {
            handle_line(&text, &context, &stdout, &queue, &epoch);
        }
    }
    epoch.fetch_add(1, Ordering::SeqCst);
    drop(queue);
    let _ = worker.join();
    0
}
