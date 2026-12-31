//! The live link tests of issue #976.
//!
//! A mock app listens on the local socket with owner-only permissions, and
//! the real binary connects to it with `--mcp --client hermes`. The tests
//! prove the dispatch chain: the registry decision, the level enforcement,
//! the socket transport, and the observation and action answers. The socket
//! is a Unix domain socket in a temporary directory; no network port exists.

#![cfg(unix)]

use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixListener;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

static COUNTER: AtomicUsize = AtomicUsize::new(0);

/// Writes the pin file the panel writes at approval time, next to the
/// consent file: the consent approves the folder object, not the path
/// text. The identity fields mirror the serialization of the Rust pin
/// store (the pin format test in consent.rs pins the field names).
fn write_pin(dir: &std::path::Path, folder: &std::path::Path) {
    use std::os::unix::fs::MetadataExt;
    let canonical = fs::canonicalize(folder).unwrap();
    let metadata = fs::metadata(&canonical).unwrap();
    let pin = json!({
        "folder": folder.to_string_lossy(),
        "path": canonical.to_string_lossy(),
        "device": metadata.dev(),
        "inode": metadata.ino(),
    });
    // The birth time mirrors the Rust pin store: a stat answers it without
    // a read permission on the folder, so a traverse-only folder still
    // records one.
    let pin = {
        let mut pin = pin;
        if let Ok(created) = metadata.created() {
            if let Ok(since) = created.duration_since(std::time::UNIX_EPOCH) {
                pin.as_object_mut().unwrap().insert(
                    "birth".to_string(),
                    json!({ "secs": since.as_secs(), "nanos": since.subsec_nanos() }),
                );
            }
        }
        pin
    };
    // The generation mirrors the Rust pin store: a recreated directory can
    // reuse the inode number. The ioctl encodes a C long payload, so the
    // buffer matches that size.
    #[cfg(target_os = "linux")]
    let pin = {
        use std::os::unix::io::AsRawFd;
        let file = fs::File::open(&canonical).unwrap();
        let mut generation: libc::c_long = 0;
        let result =
            unsafe { libc::ioctl(file.as_raw_fd(), libc::FS_IOC_GETVERSION, &mut generation) };
        let mut pin = pin;
        if result == 0 {
            if let Ok(generation) = u32::try_from(generation) {
                pin.as_object_mut()
                    .unwrap()
                    .insert("generation".to_string(), json!(generation));
            }
        }
        pin
    };
    let roots = json!({ "roots": [pin] });
    fs::write(
        dir.join("agent-roots.json"),
        serde_json::to_string_pretty(&roots).unwrap(),
    )
    .unwrap();
}

/// How the mock app answers a `confirm` request.
#[derive(Clone, Copy, PartialEq, Eq)]
enum ConfirmMode {
    Approve,
    Refuse,
    /// Answers approved only after the confirmation expiry.
    Late,
}

/// How the mock app answers every request of the live link.
#[derive(Clone)]
enum MockAnswer {
    /// Answers observation, action and confirm requests.
    Respond(ConfirmMode),
    /// Answers every request with this error string, like the real app
    /// answers `app-timeout` when its own wait for the web view elapses.
    Error(String),
    /// Answers every request with this result value, like an app that
    /// answers the drain of Stop with a success value that carries the stop
    /// status.
    Value(Value),
    /// Accepts the connection and never answers, like an app that does not
    /// answer in time.
    Silent,
}

struct MockApp {
    dir: PathBuf,
    socket: PathBuf,
    handle: Option<std::thread::JoinHandle<()>>,
    /// Every method the mock app saw, in order.
    methods: Arc<Mutex<Vec<String>>>,
}

impl MockApp {
    /// Starts a mock app that answers observation and action requests.
    fn start(level: &str) -> Self {
        Self::start_with_confirm(level, ConfirmMode::Approve)
    }

    fn start_with_confirm(level: &str, confirm_mode: ConfirmMode) -> Self {
        Self::start_with(level, MockAnswer::Respond(confirm_mode))
    }

    /// Starts a mock app that answers every request with one error string.
    fn start_answering_error(level: &str, error: &str) -> Self {
        Self::start_with(level, MockAnswer::Error(error.to_string()))
    }

    /// Starts a mock app that accepts the connection and never answers.
    fn start_silent(level: &str) -> Self {
        Self::start_with(level, MockAnswer::Silent)
    }

    fn start_with(level: &str, answer: MockAnswer) -> Self {
        let sequence = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir =
            std::env::temp_dir().join(format!("deckmark-live-{}-{sequence}", std::process::id()));
        let root = dir.join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("note.md"), "# Hello\n").unwrap();
        let socket = dir.join("agent.sock");
        let consent = json!({
            "version": 1,
            "allowAgents": true,
            "clients": {
                "hermes": {
                    "level": level,
                    "consentedAt": 1,
                    "revoked": false,
                    "scopes": [],
                    "session": Value::Null,
                }
            },
            "folders": [root.to_string_lossy()],
            "log": [],
        });
        fs::write(
            dir.join("agent-consent.json"),
            serde_json::to_string_pretty(&consent).unwrap(),
        )
        .unwrap();
        write_pin(&dir, &root);
        // The mock app writes the per-run secret like the real app does at
        // bind time; the client presents it in every
        // request.
        fs::write(dir.join("agent-app.secret"), "mock-app-secret").unwrap();
        let methods = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&methods);
        let listener = UnixListener::bind(&socket).unwrap();
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&socket, fs::Permissions::from_mode(0o600)).unwrap();
        let handle = std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { break };
                let mut writer = match stream.try_clone() {
                    Ok(writer) => writer,
                    Err(_) => continue,
                };
                let mut reader = BufReader::new(stream);
                let mut line = String::new();
                loop {
                    line.clear();
                    match reader.read_line(&mut line) {
                        Ok(0) | Err(_) => break,
                        Ok(_) => {}
                    }
                    let Ok(request) = serde_json::from_str::<Value>(line.trim()) else {
                        continue;
                    };
                    let id = request.get("id").cloned().unwrap_or(json!(0));
                    let method = request
                        .get("method")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string();
                    seen.lock().unwrap().push(method.clone());
                    let response = match &answer {
                        MockAnswer::Silent => continue,
                        MockAnswer::Error(error) => json!({ "id": id, "error": error }),
                        MockAnswer::Value(value) => json!({ "id": id, "result": value }),
                        MockAnswer::Respond(confirm_mode) => match method.as_str() {
                            "observation" => {
                                let tool = request
                                    .get("params")
                                    .and_then(|params| params.get("tool"))
                                    .and_then(Value::as_str)
                                    .unwrap_or_default();
                                json!({
                                    "id": id,
                                    "result": {
                                        "tool": tool,
                                        "content": "# Mock document",
                                        "mode": "wysiwyg",
                                    }
                                })
                            }
                            "action" => {
                                let action = request
                                    .get("params")
                                    .and_then(|params| params.get("action"))
                                    .and_then(Value::as_str)
                                    .unwrap_or_default();
                                json!({ "id": id, "result": { "applied": true, "action": action } })
                            }
                            "confirm" => match confirm_mode {
                                ConfirmMode::Approve => {
                                    json!({ "id": id, "result": { "answer": "approved" } })
                                }
                                ConfirmMode::Refuse => {
                                    json!({ "id": id, "result": { "answer": "refused" } })
                                }
                                ConfirmMode::Late => {
                                    // Answer after a one-second confirmation expiry.
                                    std::thread::sleep(std::time::Duration::from_secs(2));
                                    json!({ "id": id, "result": { "answer": "approved" } })
                                }
                            },
                            _ => json!({ "id": id, "error": "unknown-method" }),
                        },
                    };
                    if writer
                        .write_all(format!("{response}\n").as_bytes())
                        .is_err()
                    {
                        break;
                    }
                    let _ = writer.flush();
                }
            }
        });
        Self {
            dir,
            socket,
            handle: Some(handle),
            methods,
        }
    }

    /// The methods the mock app saw, in order.
    fn seen(&self) -> Vec<String> {
        self.methods.lock().unwrap().clone()
    }

    /// Runs one tool call through the real binary against the mock app.
    fn call(&self, tool: &str, arguments: Value) -> (String, bool) {
        self.call_env(tool, arguments, &[])
    }

    /// Runs one tool call with extra environment for the child process.
    fn call_env(&self, tool: &str, arguments: Value, extra_env: &[(&str, &str)]) -> (String, bool) {
        let request = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": { "name": tool, "arguments": arguments },
        });
        let mut command = Command::new(env!("CARGO_BIN_EXE_deckmark"));
        command
            .arg("--mcp")
            .arg("--client")
            .arg("hermes")
            .env("MDSH_AGENT_DATA_DIR", &self.dir)
            .env("MDSH_AGENT_SOCKET", &self.socket)
            // The installed skill copy check reads HERMES_HOME; point it at
            // an empty directory of the fixture unless the test names its
            // own, so no test reads the real client configuration of the
            // host.
            .env("HERMES_HOME", self.dir.join("client-home"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        for (key, value) in extra_env {
            command.env(key, value);
        }
        let mut child = command.spawn().expect("the binary spawns");
        child
            .stdin
            .as_mut()
            .unwrap()
            .write_all(format!("{request}\n").as_bytes())
            .unwrap();
        let output = child.wait_with_output().expect("the server answers");
        let text = String::from_utf8_lossy(&output.stdout);
        for line in text.lines() {
            let Ok(value) = serde_json::from_str::<Value>(line) else {
                continue;
            };
            if value.get("id").and_then(Value::as_u64) != Some(1) {
                continue;
            }
            let result = value.get("result").cloned().unwrap_or(Value::Null);
            let is_error = result
                .get("isError")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let body = result
                .get("content")
                .and_then(Value::as_array)
                .and_then(|content| content.first())
                .and_then(|entry| entry.get("text"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            return (body, is_error);
        }
        panic!("no response for {tool}: {text}");
    }
}

impl Drop for MockApp {
    fn drop(&mut self) {
        if let Some(handle) = self.handle.take() {
            drop(handle);
        }
        let _ = fs::remove_file(&self.socket);
        let _ = fs::remove_dir_all(&self.dir);
    }
}

#[test]
fn an_observation_tool_answers_through_the_socket() {
    let app = MockApp::start("read");
    let (body, is_error) = app.call("current_document", json!({}));
    assert!(!is_error, "the observation must work: {body}");
    assert!(body.contains("# Mock document"), "unexpected: {body}");
    assert!(body.contains("current_document"), "unexpected: {body}");
}

#[test]
fn the_collaborate_answer_follows_the_build_feature() {
    // The gate is closed in a build without the test feature and open in a
    // build that enables it; the answer follows the build. The constant of
    // the layer stays false, so the feature alone decides.
    let app = MockApp::start("collaborate");
    let (body, is_error) = app.call("edit-text", json!({ "before": "Hello", "after": "Bye" }));
    if cfg!(feature = "agent-collaborate-test") {
        assert!(!is_error, "the open gate applies the action: {body}");
    } else {
        assert!(is_error, "the collaborate level must be blocked: {body}");
        assert!(body.contains("level-blocked"), "unexpected: {body}");
    }
}

#[test]
fn an_action_is_refused_at_the_read_level_before_the_socket() {
    let app = MockApp::start("read");
    let (body, is_error) = app.call("edit-text", json!({ "before": "a", "after": "b" }));
    assert!(is_error, "the read level must refuse the write");
    assert!(body.contains("level-denied"), "unexpected: {body}");
    assert!(
        app.seen().is_empty(),
        "a refused call must not reach the app: {:?}",
        app.seen()
    );
}

#[test]
fn an_always_confirm_action_runs_after_the_user_approves() {
    // The call waits for the in-app answer, then runs.
    let app = MockApp::start_with_confirm("suggest", ConfirmMode::Approve);
    let (body, is_error) = app.call("git-commit", json!({ "message": "x" }));
    assert!(!is_error, "an approved commit must run: {body}");
    assert!(body.contains("applied"), "unexpected: {body}");
    let seen = app.seen();
    assert_eq!(
        seen,
        vec!["confirm".to_string(), "action".to_string()],
        "the app must see the confirm request before the action: {seen:?}"
    );
}

#[test]
fn an_always_confirm_action_returns_a_typed_refusal_when_the_user_refuses() {
    // A refusal is a typed error and the action never runs.
    let app = MockApp::start_with_confirm("suggest", ConfirmMode::Refuse);
    let (body, is_error) = app.call("git-commit", json!({ "message": "x" }));
    assert!(is_error, "a refused commit must not run: {body}");
    assert!(body.contains("confirmation-refused"), "unexpected: {body}");
    assert_eq!(
        app.seen(),
        vec!["confirm".to_string()],
        "a refused action must not reach the app: {:?}",
        app.seen()
    );
}

#[test]
fn an_always_confirm_action_times_out_as_a_refusal() {
    // A timeout is a refusal. The mock app answers after
    // the one-second expiry, so the approval arrives too late.
    let app = MockApp::start_with_confirm("suggest", ConfirmMode::Late);
    let (body, is_error) = app.call_env(
        "git-commit",
        json!({ "message": "x" }),
        &[("MDSH_AGENT_CONFIRM_SECS", "1")],
    );
    assert!(is_error, "a late approval must not run the action: {body}");
    assert!(body.contains("confirmation-timeout"), "unexpected: {body}");
    assert_eq!(
        app.seen(),
        vec!["confirm".to_string()],
        "a timed-out action must not reach the app: {:?}",
        app.seen()
    );
}

#[test]
fn an_always_confirm_action_without_the_app_returns_app_closed() {
    // The confirmation needs the running app; without it the error is typed.
    let sequence = COUNTER.fetch_add(1, Ordering::SeqCst);
    let dir = std::env::temp_dir().join(format!(
        "deckmark-live-confirm-closed-{}-{sequence}",
        std::process::id()
    ));
    let root = dir.join("root");
    fs::create_dir_all(&root).unwrap();
    let consent = json!({
        "version": 1,
        "allowAgents": true,
        "clients": {
            "hermes": { "level": "suggest", "consentedAt": 1, "revoked": false, "scopes": [], "session": Value::Null }
        },
        "folders": [root.to_string_lossy()],
        "log": [],
    });
    fs::write(
        dir.join("agent-consent.json"),
        serde_json::to_string_pretty(&consent).unwrap(),
    )
    .unwrap();
    write_pin(&dir, &root);
    let request = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": { "name": "git-commit", "arguments": { "message": "x" } },
    });
    let mut child = Command::new(env!("CARGO_BIN_EXE_deckmark"))
        .arg("--mcp")
        .arg("--client")
        .arg("hermes")
        .env("MDSH_AGENT_DATA_DIR", &dir)
        .env("MDSH_AGENT_SOCKET", dir.join("absent.sock"))
        // The installed skill copy check reads HERMES_HOME; point it at an
        // empty directory of the fixture, never at the real client home.
        .env("HERMES_HOME", dir.join("client-home"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("the binary spawns");
    child
        .stdin
        .as_mut()
        .unwrap()
        .write_all(format!("{request}\n").as_bytes())
        .unwrap();
    let output = child.wait_with_output().expect("the server answers");
    let text = String::from_utf8_lossy(&output.stdout);
    assert!(text.contains("app-closed"), "unexpected: {text}");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_settings_change_of_the_agent_keys_is_forbidden() {
    // Settings-set must not reach the Agents settings.
    for level in ["read", "suggest"] {
        let app = MockApp::start(level);
        let (body, is_error) = app.call(
            "settings-set",
            json!({ "key": "agents.level", "value": "collaborate" }),
        );
        assert!(is_error, "agents keys must be refused at {level}: {body}");
        assert!(body.contains("forbidden"), "unexpected: {body}");
        assert!(
            app.seen().is_empty(),
            "a forbidden call must not reach the app: {:?}",
            app.seen()
        );
    }
}

#[test]
fn a_registry_action_without_the_mcp_surface_is_not_callable() {
    // The dispatch must refuse actions the MCP surface does not expose.
    let app = MockApp::start("suggest");
    let (body, is_error) = app.call("export-md", json!({}));
    assert!(is_error, "export-md is not an MCP tool: {body}");
    assert!(body.contains("unknown-tool"), "unexpected: {body}");
    assert!(
        app.seen().is_empty(),
        "a non-exposed action must not reach the app: {:?}",
        app.seen()
    );
}

#[test]
fn a_closed_app_returns_the_typed_app_closed_error() {
    let sequence = COUNTER.fetch_add(1, Ordering::SeqCst);
    let dir = std::env::temp_dir().join(format!(
        "deckmark-live-closed-{}-{sequence}",
        std::process::id()
    ));
    let root = dir.join("root");
    fs::create_dir_all(&root).unwrap();
    fs::write(root.join("note.md"), "# Hello\n").unwrap();
    let consent = json!({
        "version": 1,
        "allowAgents": true,
        "clients": {
            "hermes": { "level": "suggest", "consentedAt": 1, "revoked": false, "scopes": [], "session": Value::Null }
        },
        "folders": [root.to_string_lossy()],
        "log": [],
    });
    fs::write(
        dir.join("agent-consent.json"),
        serde_json::to_string_pretty(&consent).unwrap(),
    )
    .unwrap();
    write_pin(&dir, &root);
    let request = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": { "name": "current_document", "arguments": {} },
    });
    let mut child = Command::new(env!("CARGO_BIN_EXE_deckmark"))
        .arg("--mcp")
        .arg("--client")
        .arg("hermes")
        .env("MDSH_AGENT_DATA_DIR", &dir)
        .env("MDSH_AGENT_SOCKET", dir.join("absent.sock"))
        // The installed skill copy check reads HERMES_HOME; point it at an
        // empty directory of the fixture, never at the real client home.
        .env("HERMES_HOME", dir.join("client-home"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("the binary spawns");
    child
        .stdin
        .as_mut()
        .unwrap()
        .write_all(format!("{request}\n").as_bytes())
        .unwrap();
    let output = child.wait_with_output().expect("the server answers");
    let text = String::from_utf8_lossy(&output.stdout);
    assert!(text.contains("app-closed"), "unexpected: {text}");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn an_app_timeout_answer_returns_the_typed_error_for_a_read() {
    // The real app answers the error app-timeout when its own wait for the
    // web view elapses (agent.rs). The agent must read the typed app-timeout
    // code and its sentence, never a refusal.
    let app = MockApp::start_answering_error("suggest", "app-timeout");
    let (body, is_error) = app.call("current_document", json!({}));
    assert!(is_error, "a timed-out read is an error: {body}");
    assert!(body.contains("app-timeout"), "unexpected: {body}");
    assert!(
        body.contains("did not answer in time"),
        "unexpected: {body}"
    );
    assert!(body.contains("can be repeated"), "unexpected: {body}");
    assert!(!body.contains("refused"), "unexpected: {body}");
}

#[test]
fn an_app_timeout_answer_for_a_write_says_the_outcome_is_unknown() {
    // A write that times out can still be applied later by the app, so the
    // sentence must say that the outcome is unknown and name the re-read
    // before a retry.
    let app = MockApp::start_answering_error("suggest", "app-timeout");
    let (body, is_error) = app.call("edit-text", json!({ "before": "a", "after": "b" }));
    assert!(is_error, "a timed-out write is an error: {body}");
    assert!(body.contains("app-timeout"), "unexpected: {body}");
    assert!(
        body.contains("did not answer in time"),
        "unexpected: {body}"
    );
    assert!(body.contains("outcome is unknown"), "unexpected: {body}");
    assert!(
        body.contains("Read the document again before a retry"),
        "unexpected: {body}"
    );
    assert!(!body.contains("refused"), "unexpected: {body}");
}

#[test]
fn a_stop_value_that_arrives_as_a_result_is_not_an_ok_call() {
    // An app that answers the drain of Stop with a success value that
    // carries the stop status must not produce an ok call: the agent gets
    // the typed error stopped, and the call log records the stop, not ok.
    let app = MockApp::start_with("suggest", MockAnswer::Value(json!({ "status": "stopped" })));
    let (body, is_error) = app.call("edit-text", json!({ "before": "a", "after": "b" }));
    assert!(is_error, "a stop value is an error, not a success: {body}");
    assert!(body.starts_with("stopped"), "unexpected: {body}");
    // The call log lives in the data directory of the mock app; the last
    // line of one call is its outcome.
    let log = fs::read_to_string(app.dir.join("agent-log.jsonl")).expect("the call log exists");
    let last = log.lines().last().unwrap_or("");
    assert!(
        last.contains("stopped"),
        "the log must record the stop: {last}"
    );
    assert!(
        !last.contains("\"ok\""),
        "the log must not say ok for a stopped call: {last}"
    );
}

/// The result field of the last line of the call log, parsed as JSON.
fn last_log_result(app: &MockApp) -> String {
    let log = fs::read_to_string(app.dir.join("agent-log.jsonl")).expect("the call log exists");
    let last = log.lines().last().unwrap_or("");
    let entry: Value = serde_json::from_str(last).expect("the log line is JSON");
    entry
        .get("result")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

#[test]
fn a_stop_result_with_started_false_logs_stopped_and_says_the_call_did_not_run() {
    // The web view refused the call before it started (started: false) in
    // the short race around Stop: the call did not run. The log records
    // `stopped`, not `stopped-unknown`, and the message says that the call
    // did not run (issue #1024).
    let app = MockApp::start_with(
        "suggest",
        MockAnswer::Value(json!({ "status": "stopped", "started": false })),
    );
    let (body, is_error) = app.call("edit-text", json!({ "before": "a", "after": "b" }));
    assert!(is_error, "a stop value is an error, not a success: {body}");
    assert!(body.starts_with("stopped"), "unexpected: {body}");
    assert!(
        body.contains("did not run"),
        "the answer must say that the call did not run: {body}"
    );
    assert!(
        !body.contains("outcome is unknown"),
        "the answer must not claim an unknown outcome: {body}"
    );
    assert_eq!(
        last_log_result(&app),
        "stopped",
        "the log must record stopped, not stopped-unknown"
    );
}

#[test]
fn a_stop_result_with_started_true_keeps_the_unknown_outcome() {
    // The call was already with the web view when Stop landed (started:
    // true): an action that runs cannot stop (a commit), so the outcome
    // stays unknown and the log records stopped-unknown.
    let app = MockApp::start_with(
        "suggest",
        MockAnswer::Value(json!({ "status": "stopped", "started": true })),
    );
    let (body, is_error) = app.call("edit-text", json!({ "before": "a", "after": "b" }));
    assert!(is_error, "a stop value is an error, not a success: {body}");
    assert!(body.starts_with("stopped"), "unexpected: {body}");
    assert!(
        body.contains("outcome is unknown"),
        "the answer must say that the outcome is unknown: {body}"
    );
    assert!(
        !body.contains("did not run"),
        "the answer must not claim that the action did not run: {body}"
    );
    assert_eq!(
        last_log_result(&app),
        "stopped-unknown",
        "the log must record stopped-unknown"
    );
}

#[test]
fn a_stop_result_without_started_keeps_the_unknown_outcome() {
    // The drain of Stop carries no started field: the call was already
    // emitted to the web view, so the outcome stays unknown and the log
    // records stopped-unknown.
    let app = MockApp::start_with("suggest", MockAnswer::Value(json!({ "status": "stopped" })));
    let (body, is_error) = app.call("edit-text", json!({ "before": "a", "after": "b" }));
    assert!(is_error, "a stop value is an error, not a success: {body}");
    assert!(body.starts_with("stopped"), "unexpected: {body}");
    assert!(
        body.contains("outcome is unknown"),
        "the answer must say that the outcome is unknown: {body}"
    );
    assert!(
        !body.contains("did not run"),
        "the answer must not claim that the action did not run: {body}"
    );
    assert_eq!(
        last_log_result(&app),
        "stopped-unknown",
        "the log must record stopped-unknown"
    );
}

#[test]
fn a_stopped_call_that_may_still_run_says_the_outcome_is_unknown() {
    // Stop during a call that was already emitted to the app: an action
    // that runs cannot stop (a commit), so the answer must say that its
    // outcome is unknown, not that it did not run.
    let app = MockApp::start_answering_error("suggest", "stopped-unknown");
    let (body, is_error) = app.call("edit-text", json!({ "before": "a", "after": "b" }));
    assert!(is_error, "a stopped call is an error: {body}");
    assert!(body.starts_with("stopped"), "unexpected: {body}");
    assert!(
        body.contains("outcome is unknown"),
        "the answer must say that the outcome is unknown: {body}"
    );
    assert!(
        !body.contains("did not run"),
        "the answer must not claim that the action did not run: {body}"
    );
}

#[test]
fn a_silent_app_returns_the_typed_app_timeout_error() {
    // The mock app accepts the connection and never answers: the read of the
    // Unix socket times out in the client (socket.rs), and the agent reads
    // the typed app-timeout sentence, not a refusal.
    let app = MockApp::start_silent("read");
    let (body, is_error) = app.call("current_document", json!({}));
    assert!(is_error, "a silent app is an error: {body}");
    assert!(body.contains("app-timeout"), "unexpected: {body}");
    assert!(
        body.contains("did not answer in time"),
        "unexpected: {body}"
    );
    assert!(!body.contains("refused"), "unexpected: {body}");
}

#[test]
fn the_socket_file_is_owner_only() {
    let app = MockApp::start("read");
    use std::os::unix::fs::PermissionsExt;
    let mode = fs::metadata(&app.socket).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode, 0o600, "the socket must be owner-only");
}
