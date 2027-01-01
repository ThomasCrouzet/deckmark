//! The agent-facing commands: `DeckMark mcp doctor` and `DeckMark mcp setup`.
//!
//! Both commands read the same consent file as the server. `setup` writes a
//! client configuration only inside the paths the user owns; the tests
//! override those paths with environment variables and temporary folders.

use crate::mcp::consent::{self, Level};
use crate::mcp::skill;
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;

/// The application version, read from the package file at compile time.
pub fn app_version() -> String {
    let package = include_str!("../../../package.json");
    serde_json::from_str::<Value>(package)
        .ok()
        .and_then(|value| {
            value
                .get("version")
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .unwrap_or_else(|| "0.0.0".to_string())
}

/// The path of the running binary.
pub fn app_path() -> PathBuf {
    std::env::current_exe().unwrap_or_else(|_| PathBuf::from("deckmark"))
}

/// One problem of the doctor report, with a stable code and a suggested action.
struct Problem {
    code: &'static str,
    message: String,
    action: &'static str,
}

impl Problem {
    fn to_json(&self) -> Value {
        json!({
            "code": self.code,
            "message": self.message,
            "action": self.action,
        })
    }
}

/// The parsed arguments of the `mcp` subcommands.
struct CmdArgs {
    subcommand: String,
    json: bool,
    client: Option<String>,
    print: bool,
    ssh: Option<String>,
}

fn parse_cmd_args(args: &[String]) -> Result<CmdArgs, String> {
    let Some(subcommand) = args.first() else {
        return Err("Usage: deckmark mcp <doctor|setup|link> [options]".to_string());
    };
    let mut parsed = CmdArgs {
        subcommand: subcommand.clone(),
        json: false,
        client: None,
        print: false,
        ssh: None,
    };
    let mut index = 1;
    while index < args.len() {
        match args[index].as_str() {
            "--json" => parsed.json = true,
            "--print" => parsed.print = true,
            "--client" => {
                index += 1;
                parsed.client = Some(
                    args.get(index)
                        .ok_or_else(|| "Missing --client value.".to_string())?
                        .clone(),
                );
            }
            "--ssh" => {
                index += 1;
                parsed.ssh = Some(
                    args.get(index)
                        .ok_or_else(|| "Missing --ssh value.".to_string())?
                        .clone(),
                );
            }
            other => return Err(format!("Unknown argument: {other}.")),
        }
        index += 1;
    }
    Ok(parsed)
}

/// Runs the `mcp` subcommands. Returns the process exit code.
pub fn run(args: &[String]) -> i32 {
    // The skill subcommand parses its own arguments.
    if args.first().map(String::as_str) == Some("skill") {
        return skill(&args[1..]);
    }
    let parsed = match parse_cmd_args(args) {
        Ok(parsed) => parsed,
        Err(message) => {
            eprintln!("deckmark: {message}");
            return 2;
        }
    };
    match parsed.subcommand.as_str() {
        "doctor" => doctor(&parsed),
        "setup" => setup(&parsed),
        "link" => link(&parsed),
        other => {
            eprintln!(
                "deckmark: Unknown mcp subcommand: {other}. Use doctor, setup, link, or skill."
            );
            2
        }
    }
}

/// The optional per-user binary link of issue #975: `~/.local/bin/deckmark`,
/// so a non-interactive SSH session finds the binary. It is created only when
/// the user runs `mcp link` (that run is the consent), and an existing entry
/// that does not point at this binary is never overwritten.
#[cfg(unix)]
fn local_bin_link_path() -> Option<PathBuf> {
    dirs::home_dir().map(|home| home.join(".local").join("bin").join("deckmark"))
}

#[cfg(unix)]
fn create_local_bin_link() -> Result<PathBuf, String> {
    let target = local_bin_link_path().ok_or_else(|| "no home directory".to_string())?;
    let binary = app_path();
    if let Ok(metadata) = fs::symlink_metadata(&target) {
        if metadata.file_type().is_symlink() {
            if let Ok(existing) = fs::read_link(&target) {
                let existing_real = fs::canonicalize(&existing).unwrap_or(existing);
                let binary_real = fs::canonicalize(&binary).unwrap_or_else(|_| binary.clone());
                if existing_real == binary_real {
                    return Ok(target);
                }
            }
        }
        return Err(format!(
            "{} already exists and does not point at this binary; refusing to overwrite it",
            target.display()
        ));
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    std::os::unix::fs::symlink(&binary, &target).map_err(|error| error.to_string())?;
    Ok(target)
}

#[cfg(unix)]
fn link(parsed: &CmdArgs) -> i32 {
    let Some(path) = local_bin_link_path() else {
        eprintln!("deckmark: no home directory.");
        return 1;
    };
    if parsed.print {
        println!("{}", path.display());
        println!("--print: no link was created. Run `deckmark mcp link` to create it.");
        return 0;
    }
    match create_local_bin_link() {
        Ok(path) => {
            println!("Linked {}", path.display());
            0
        }
        Err(message) => {
            eprintln!("deckmark: {message}");
            1
        }
    }
}

#[cfg(not(unix))]
fn link(_parsed: &CmdArgs) -> i32 {
    eprintln!("deckmark: the local bin link is supported on macOS and Linux only.");
    1
}

/// The display line of the embedded skill entry, printed by the setup
/// command for every client form.
fn skill_line() -> Option<String> {
    let entry = skill::skill_info("deckmark")?;
    let version = entry.get("version")?.as_str()?;
    let hash = entry.get("sha256")?.as_str()?;
    Some(format!(
        "Agent skill: deckmark version {version}, sha256 {hash}. The app reads this index only; verify a downloaded copy with: deckmark mcp skill verify --file <SKILL.md>."
    ))
}

/// The display line of the installed copy, printed by the setup command
/// next to the index line: the version, the hash and one state of the copy
/// the client installed, with the command that checks it (issue #994).
fn installed_skill_line() -> Option<String> {
    let copy = skill::installed_copy()?;
    let path = copy.path.to_string_lossy();
    let check = skill::check_command(&copy.path);
    match copy.state {
        skill::CopyState::Missing => Some(format!(
            "Installed copy: none at {path} (state missing). Check it with: {check}."
        )),
        skill::CopyState::NotReadable => Some(format!(
            "Installed copy: {path} is not readable by DeckMark (state not-readable). Check it with: {check}."
        )),
        skill::CopyState::Verified | skill::CopyState::Changed => Some(format!(
            "Installed copy: {path} version {}, sha256 {}, state {}. Check it with: {check}.",
            copy.version.as_deref().unwrap_or("0.0.0"),
            copy.sha256.as_deref().unwrap_or(""),
            copy.state.as_str()
        )),
    }
}

/// Verifies one downloaded SKILL.md against the index. The version and the
/// SHA-256 must match the index entry; a mismatch fails closed.
fn skill(rest: &[String]) -> i32 {
    if rest.first().map(String::as_str) != Some("verify") {
        eprintln!("deckmark: Usage: deckmark mcp skill verify --file <SKILL.md> [--name <name>]");
        return 2;
    }
    let mut file: Option<String> = None;
    // The override is assigned only in the test build.
    #[allow(unused_mut)]
    let mut index: Option<String> = None;
    let mut name = "deckmark".to_string();
    let mut position = 1;
    while position < rest.len() {
        match rest[position].as_str() {
            "--file" => {
                position += 1;
                file = rest.get(position).cloned();
            }
            "--index" => {
                // The trust root of the skill hash is the
                // index embedded in the installed binary, never a file the
                // caller chooses. The override exists only in the test build.
                #[cfg(not(test))]
                {
                    eprintln!(
                        "deckmark: --index is not accepted: the trust root is the skill index embedded in the installed app."
                    );
                    return 2;
                }
                #[cfg(test)]
                {
                    position += 1;
                    index = rest.get(position).cloned();
                }
            }
            "--name" => {
                position += 1;
                if let Some(value) = rest.get(position) {
                    name = value.clone();
                }
            }
            other => {
                eprintln!("deckmark: Unknown argument: {other}.");
                return 2;
            }
        }
        position += 1;
    }
    let Some(file) = file else {
        eprintln!("deckmark: skill verify needs --file <SKILL.md>.");
        return 2;
    };
    let bytes = match fs::read(&file) {
        Ok(bytes) => bytes,
        Err(error) => {
            eprintln!("deckmark: cannot read {file}: {error}");
            return 1;
        }
    };
    let text = String::from_utf8_lossy(&bytes);
    let hash = {
        use sha2::Digest;
        sha2::Sha256::digest(&bytes)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
    };
    let version = skill::skill_version(&text).unwrap_or_else(|| "0.0.0".to_string());
    // The index: the explicit file when given, else the embedded one.
    let index_text = match &index {
        Some(path) => match fs::read_to_string(path) {
            Ok(text) => text,
            Err(error) => {
                eprintln!("deckmark: cannot read {path}: {error}");
                return 1;
            }
        },
        None => skill::EMBEDDED_SKILL_INDEX.to_string(),
    };
    let index_value: Value = match serde_json::from_str(&index_text) {
        Ok(value) => value,
        Err(error) => {
            eprintln!("deckmark: cannot parse the skill index: {error}");
            return 1;
        }
    };
    let entry = index_value
        .get("skills")
        .and_then(Value::as_array)
        .and_then(|skills| {
            skills
                .iter()
                .find(|skill| skill.get("name").and_then(Value::as_str) == Some(name.as_str()))
        })
        .cloned();
    let Some(entry) = entry else {
        println!(
            "{}",
            json!({ "name": name, "ok": false, "error": "unknown-skill" })
        );
        return 1;
    };
    let expected_version = entry.get("version").and_then(Value::as_str).unwrap_or("");
    let expected_hash = entry.get("sha256").and_then(Value::as_str).unwrap_or("");
    let ok = version == expected_version && hash == expected_hash;
    println!(
        "{}",
        json!({
            "name": name,
            "version": version,
            "sha256": hash,
            "expectedVersion": expected_version,
            "expectedSha256": expected_hash,
            "ok": ok,
        })
    );
    if ok {
        0
    } else {
        1
    }
}

/// Builds the doctor report.
pub fn doctor_report(client: Option<&str>) -> Value {
    let file = consent::load();
    // A secret file without a listener means the app that wrote it is gone:
    // the doctor treats that state as app-closed, even when a leftover lock
    // still answers the probe.
    let running = consent::app_running() && !super::socket::stale_live_link();
    let mut problems: Vec<Problem> = Vec::new();
    if !running {
        problems.push(Problem {
            code: "app-not-running",
            message: "The DeckMark app is not running.".to_string(),
            action: "Open DeckMark, then run the doctor again.",
        });
    }
    if !file.allow_agents {
        problems.push(Problem {
            code: "agents-disabled",
            message: "Allow agents is off.".to_string(),
            action: "Turn on Allow agents in Settings, Agents.",
        });
    }
    if let Some(client) = client {
        match file.clients.get(client) {
            None => problems.push(Problem {
                code: "consent-missing",
                message: format!("The client {client} has no consent."),
                action: "Connect the client and allow it in the DeckMark app.",
            }),
            Some(consent) if consent.revoked => problems.push(Problem {
                code: "consent-revoked",
                message: format!("The consent of {client} was revoked."),
                action: "Allow the client again in Settings, Agents.",
            }),
            Some(consent)
                if consent.level == Level::Collaborate && !consent::collaborate_enabled() =>
            {
                problems.push(Problem {
                    code: "level-blocked",
                    message: "The Collaborate level is blocked.".to_string(),
                    action: "Wait for the agent security review, or use the Suggest level.",
                });
            }
            Some(_) => {}
        }
    }
    if file.folders.is_empty() {
        problems.push(Problem {
            code: "no-folders",
            message: "No folder is available to agents.".to_string(),
            action: "Add a folder in Settings, Agents.",
        });
    }
    // A configured folder whose pin is missing or no longer verifies surfaces
    // here with its path and the cause, so the panel can name it. The probe
    // never pins a folder.
    for folder in &file.folders {
        if consent::root_pin_missing(folder) {
            problems.push(Problem {
                code: "root-not-pinned",
                message: format!("The approved folder {folder} has no recorded identity."),
                action: "Re-approve the folder in Settings, Agents.",
            });
        } else if consent::root_pin_failed(folder) {
            problems.push(Problem {
                code: "root-changed",
                message: format!("The approved folder {folder} changed on disk."),
                action: "Re-approve the folder in Settings, Agents.",
            });
        }
    }
    // A persistently unwritable call log surfaces here, so a silent log
    // failure reaches the panel. The probe creates nothing: it reads the
    // metadata of the directory and the file instead of opening the log for
    // append. A fresh install has no data directory yet and reports no
    // problem; the first real append creates the directory and the log with
    // owner-only permissions.
    let directory = consent::data_dir();
    let log_path = directory.join(consent::LOG_FILE);
    let log_writable = if !directory.is_dir() {
        true
    } else if let Ok(metadata) = fs::metadata(&log_path) {
        metadata.is_file() && !metadata.permissions().readonly()
    } else {
        fs::metadata(&directory)
            .map(|metadata| !metadata.permissions().readonly())
            .unwrap_or(false)
    };
    if !log_writable {
        problems.push(Problem {
            code: "log-unwritable",
            message: "The agent call log cannot be written.".to_string(),
            action: "Check the permissions of the DeckMark data folder.",
        });
    }
    let clients: Vec<Value> = file
        .clients
        .iter()
        .map(|(name, consent)| {
            json!({
                "name": name,
                "level": consent.level.as_str(),
                "revoked": consent.revoked,
            })
        })
        .collect();
    #[cfg(unix)]
    let local_bin_link = local_bin_link_path()
        .map(|path| fs::symlink_metadata(&path).is_ok())
        .unwrap_or(false);
    #[cfg(not(unix))]
    let local_bin_link = false;
    // A client with an active session needs its token on every call. The
    // report names the channels, so a client that presents nothing can be
    // repaired without reading the code. The token value never appears. A
    // session whose token file is missing is a problem with a repair action,
    // not a working channel.
    let mut session_hint = None;
    for (name, record) in &file.clients {
        let Some(session) = record.session.as_ref() else {
            continue;
        };
        if record.revoked || session.expires_at <= consent::now_seconds() {
            continue;
        }
        let token_path = consent::client_token_file(name);
        // The reader decides what counts as a working channel: a file the
        // reader refuses (group-readable, a symlink, another owner) is not
        // one, and announcing it would send the user to a client that
        // cannot start.
        if consent::read_client_token_file(&token_path).is_some() {
            session_hint = Some(format!(
                "The client {name} has an active session. Present its token with the {} environment variable or the token file {}.",
                consent::CLIENT_TOKEN_ENV,
                token_path.to_string_lossy()
            ));
        } else {
            problems.push(Problem {
                code: "session-token-missing",
                message: format!("The session of {name} has no token file."),
                action: "Start a new session in Settings, Agents, then run Connect again.",
            });
            session_hint = Some(format!(
                "The client {name} has an active session but its token file is missing. Start a new session in Settings, Agents."
            ));
        }
        break;
    }
    // Issue #994: the report carries the index entry and the state of the
    // copy the client installed. A copy that deviates from the hash the
    // consent recorded is a problem with a stable code and a repair action.
    // The problem is raised only when a call would be refused, and the
    // message names the side that changed.
    let skill_report = skill::skill_report();
    if let Some(copy) = skill::installed_copy() {
        for name in file.clients.keys() {
            let Some(denial) = consent::skill_copy_denial(&file, name, &copy) else {
                continue;
            };
            let message = match copy.state {
                skill::CopyState::NotReadable => format!(
                    "The installed skill copy of {name} is not a regular file DeckMark can read."
                ),
                skill::CopyState::Missing => {
                    format!("The installed skill copy of {name} vanished from disk.")
                }
                _ => {
                    format!("The installed skill copy of {name} changed on disk since the consent.")
                }
            };
            // The repair names the state: a new consent records a readable
            // copy again, but it cannot repair a copy that is not a readable
            // regular file.
            let action = match denial {
                consent::Denial::SkillNotReadable => {
                    "Replace the copy with a regular file, or install the skill again."
                }
                _ => {
                    "Reinstall the published skill, or allow the client again in Settings, Agents."
                }
            };
            problems.push(Problem {
                code: denial.code(),
                message,
                action,
            });
        }
    }
    let mut report = json!({
        "appPath": app_path().to_string_lossy(),
        "version": app_version(),
        "appRunning": running,
        "allowAgents": file.allow_agents,
        "localBinLink": local_bin_link,
        "clients": clients,
        "folders": file.folders,
        "problems": problems.iter().map(Problem::to_json).collect::<Vec<_>>(),
    });
    if let Some(skill_report) = skill_report {
        report["skill"] = skill_report;
    }
    if let Some(hint) = session_hint {
        report["sessionTokenHint"] = Value::String(hint);
    }
    report
}

fn doctor(parsed: &CmdArgs) -> i32 {
    let report = doctor_report(parsed.client.as_deref());
    if parsed.json {
        println!(
            "{}",
            serde_json::to_string_pretty(&report).unwrap_or_default()
        );
    } else {
        println!(
            "DeckMark {}",
            report.get("version").and_then(Value::as_str).unwrap_or("")
        );
        println!(
            "App: {}",
            report.get("appPath").and_then(Value::as_str).unwrap_or("")
        );
        println!(
            "App running: {}",
            report
                .get("appRunning")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        );
        println!(
            "Allow agents: {}",
            report
                .get("allowAgents")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        );
        // The skill line: the index version and hash, and the state of the
        // copy the client installed (issue #994).
        if let Some(skill) = report.get("skill") {
            let name = skill
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("deckmark");
            let version = skill.get("version").and_then(Value::as_str).unwrap_or("");
            let hash = skill.get("sha256").and_then(Value::as_str).unwrap_or("");
            println!("Skill: {name} version {version}, sha256 {hash}");
            if let Some(installed) = skill.get("installed") {
                let path = installed.get("path").and_then(Value::as_str).unwrap_or("");
                let state = installed.get("state").and_then(Value::as_str).unwrap_or("");
                println!("Installed copy: {path} (state {state})");
            }
        }
        let problems = report
            .get("problems")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if problems.is_empty() {
            println!("Problems: none");
        } else {
            for problem in problems {
                println!(
                    "Problem {}: {} {}",
                    problem.get("code").and_then(Value::as_str).unwrap_or(""),
                    problem.get("message").and_then(Value::as_str).unwrap_or(""),
                    problem.get("action").and_then(Value::as_str).unwrap_or("")
                );
            }
        }
    }
    // The doctor exits non-zero when a problem needs the user.
    let has_problems = report
        .get("problems")
        .and_then(Value::as_array)
        .is_some_and(|problems| !problems.is_empty());
    if has_problems {
        1
    } else {
        0
    }
}

/// The clients that `setup` knows.
const CLIENTS: &[&str] = &[
    "hermes",
    "claude-code",
    "codex",
    "claude-desktop",
    "cursor",
    "vscode",
    "json",
];

/// One setup preview for the panel: the kind of output and its text.
pub struct SetupPreview {
    pub kind: &'static str,
    pub text: String,
}

/// Builds the setup preview of one client. The CLI and the panel share this
/// logic, so the button and the command never drift.
pub fn setup_preview(client: &str, ssh: Option<&str>) -> Result<SetupPreview, String> {
    if !CLIENTS.contains(&client) {
        return Err(format!("Unknown client: {client}"));
    }
    match client {
        "claude-desktop" => {
            let (previous, next) = claude_config_texts(ssh)?;
            Ok(SetupPreview {
                kind: "diff",
                text: format!("--- previous\n{previous}\n--- new\n{next}"),
            })
        }
        "json" => Ok(SetupPreview {
            kind: "json",
            text: serde_json::to_string_pretty(&json_block("json", ssh)).unwrap_or_default(),
        }),
        "cursor" | "vscode" => Ok(SetupPreview {
            kind: "link",
            text: deep_link(client, ssh),
        }),
        other => Ok(SetupPreview {
            kind: "command",
            text: add_command_line(other, ssh),
        }),
    }
}

/// The add command line of one client, for display. The setup spawn uses the
/// argument vector (add_command_parts), so a path with a space stays one
/// argument.
pub fn add_command_line(client: &str, ssh: Option<&str>) -> String {
    shell_join(&add_command_parts(client, ssh))
}

/// The add command of one client as an argument vector: the program first,
/// then its arguments. The spawn uses this vector
/// directly and never splits a shell line on spaces.
///
/// The hermes form uses `--command <path> --args=--mcp=<client>`: the
/// hermes-agent CLI keeps only one `--args` value, so the whole server
/// invocation travels as that single argument (verified against
/// hermes-agent 0.15.2). The SSH form is a shell line for the user to run
/// on the remote host, not a hermes invocation.
fn add_command_parts(client: &str, ssh: Option<&str>) -> Vec<String> {
    if client == "hermes" && ssh.is_none() {
        let path = app_path().to_string_lossy().into_owned();
        let mut parts = vec![
            "hermes".to_string(),
            "mcp".to_string(),
            "add".to_string(),
            "deckmark".to_string(),
            "--command".to_string(),
            path,
            format!("--args=--mcp={client}"),
        ];
        // Hermes keeps one args value, so the token channel travels as an
        // environment entry, not as extra arguments.
        if let Some(file) = session_token_file(client) {
            parts.push("--env".to_string());
            parts.push(format!("{}={file}", consent::CLIENT_TOKEN_FILE_ENV));
        }
        return parts;
    }
    let mut parts = vec![
        match client {
            "hermes" => "hermes",
            "claude-code" => "claude",
            _ => "codex",
        }
        .to_string(),
        "mcp".to_string(),
        "add".to_string(),
        "deckmark".to_string(),
        "--".to_string(),
    ];
    parts.extend(server_command_for_setup(client, ssh));
    parts
}

/// The MCP install deep link of an editor.
pub fn deep_link(client: &str, ssh: Option<&str>) -> String {
    let block = json_block(client, ssh);
    let payload = serde_json::to_string(&block).unwrap_or_default();
    let encoded: String = payload
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (byte as char).to_string()
            }
            other => format!("%{other:02X}"),
        })
        .collect();
    let scheme = if client == "cursor" {
        "cursor"
    } else {
        "vscode"
    };
    format!("{scheme}:mcp/install?{encoded}")
}

/// The server command line of one client, with the optional SSH prefix.
fn server_command(client: &str, ssh: Option<&str>) -> Vec<String> {
    server_command_with(client, ssh, &app_path().to_string_lossy())
}

/// The server command line with an explicit binary path, so the tests can
/// exercise a path that contains a space.
fn server_command_with(client: &str, ssh: Option<&str>, path: &str) -> Vec<String> {
    let mut parts: Vec<String> = Vec::new();
    if let Some(host) = ssh {
        parts.push("ssh".to_string());
        parts.push(host.to_string());
    }
    parts.push(path.to_string());
    parts.push("--mcp".to_string());
    parts.push("--client".to_string());
    parts.push(client.to_string());
    parts
}

/// The server command of a generated client configuration: the plain command
/// plus the token file reference when the client has an active session. The
/// SSH form skips the reference: the file lives on this machine, not on the
/// remote host.
fn server_command_for_setup(client: &str, ssh: Option<&str>) -> Vec<String> {
    let mut parts = server_command(client, ssh);
    if ssh.is_none() {
        if let Some(file) = session_token_file(client) {
            parts.push("--client-token-file".to_string());
            parts.push(file);
        }
    }
    parts
}

/// The token file reference of a client with an active session, for the
/// generated client configuration. None when the client has no session, is
/// revoked, the session expired, or the token file does not exist or the
/// reader refuses it: a configuration that references an unusable file
/// produces a client that cannot start, so the reference is omitted and the
/// repair is named instead. The value never appears: the record stores only
/// its hash.
fn session_token_file(client: &str) -> Option<String> {
    let file = consent::load();
    let record = file.clients.get(client)?;
    let session = record.session.as_ref()?;
    if record.revoked || session.expires_at <= consent::now_seconds() {
        return None;
    }
    let path = consent::client_token_file(client);
    consent::read_client_token_file(&path)?;
    Some(path.to_string_lossy().into_owned())
}

/// True when the client has an active session but no token file the reader
/// accepts (the upgrade case: a session recorded by a build that wrote no
/// file, or a hand-written file with the wrong mode or owner). The setup
/// output and the doctor name the repair instead of a dead reference.
pub fn session_lacks_token_file(client: &str) -> bool {
    let file = consent::load();
    let Some(record) = file.clients.get(client) else {
        return false;
    };
    let Some(session) = record.session.as_ref() else {
        return false;
    };
    if record.revoked || session.expires_at <= consent::now_seconds() {
        return false;
    }
    consent::read_client_token_file(&consent::client_token_file(client)).is_none()
}

fn shell_join(parts: &[String]) -> String {
    parts
        .iter()
        .map(|part| {
            if part.contains(' ') {
                format!("\"{part}\"")
            } else {
                part.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// The JSON block of one client configuration.
fn json_block(client: &str, ssh: Option<&str>) -> Value {
    let parts = server_command_for_setup(client, ssh);
    let (command, args) = match parts.split_first() {
        Some((first, rest)) => (first.clone(), rest.to_vec()),
        None => ("deckmark".to_string(), Vec::new()),
    };
    json!({
        "mcpServers": {
            "deckmark": {
                "command": command,
                "args": args,
            }
        }
    })
}

/// The Claude Desktop config path. The environment override serves the tests
/// and is compiled out of release builds.
fn claude_desktop_config_path() -> PathBuf {
    #[cfg(debug_assertions)]
    if let Some(override_path) = std::env::var_os("DECKMARK_CLAUDE_CONFIG") {
        return PathBuf::from(override_path);
    }
    dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Claude")
        .join("claude_desktop_config.json")
}

/// The previous and next Claude Desktop config texts. An existing file that
/// does not parse is refused, never replaced by an empty object. The error
/// names the position and the action to take.
pub fn claude_config_texts(ssh: Option<&str>) -> Result<(String, String), String> {
    let path = claude_desktop_config_path();
    let previous = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => "{}".to_string(),
        Err(error) => return Err(format!("cannot read {}: {error}", path.display())),
    };
    let mut config: Value = serde_json::from_str(&previous).map_err(|error| {
        format!(
            "the Claude Desktop config does not parse at line {} column {}. Fix the file or remove it; no write happened. ({error})",
            error.line(),
            error.column()
        )
    })?;
    let block = json_block("claude-desktop", ssh);
    if !config.is_object() {
        config = json!({});
    }
    // Merge the DeckMark server into the existing servers, never replace them.
    let mut servers = config
        .get("mcpServers")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    if let Some(deckmark) = block
        .get("mcpServers")
        .and_then(Value::as_object)
        .and_then(|servers| servers.get("deckmark"))
    {
        servers.insert("deckmark".to_string(), deckmark.clone());
    }
    config["mcpServers"] = Value::Object(servers);
    let next = serde_json::to_string_pretty(&config).unwrap_or_default();
    Ok((previous, next))
}

/// The sequence number of the temporary files of the config write.
static CONFIG_TEMP_COUNTER: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// Writes the Claude Desktop config and keeps a backup of the previous file.
/// The first backup is kept forever; later backups are timestamped and never
/// overwritten. The write itself is atomic with owner-only permissions
///. Returns the config path and the backup path.
pub fn write_claude_config(ssh: Option<&str>) -> Result<(PathBuf, PathBuf), String> {
    let path = claude_desktop_config_path();
    let (previous, next) = claude_config_texts(ssh)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let first_backup = path.with_extension("json.bak");
    let backup = if !first_backup.exists() {
        // The first backup is kept forever.
        first_backup.clone()
    } else {
        // The first backup exists: keep it and write a timestamped one.
        let stamp = consent::now_seconds();
        let mut candidate = path.with_extension(format!("json.bak.{stamp}"));
        let mut counter = 1_usize;
        while candidate.exists() {
            candidate = path.with_extension(format!("json.bak.{stamp}.{counter}"));
            counter += 1;
        }
        candidate
    };
    if path.exists() {
        fs::copy(&path, &backup).map_err(|error| error.to_string())?;
    } else {
        fs::write(&backup, &previous).map_err(|error| error.to_string())?;
    }
    // The atomic write: a unique temporary file in the same directory, mode
    // 0600, then a rename.
    let sequence = CONFIG_TEMP_COUNTER.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let temporary = path.with_extension(format!("json.{}.{sequence}.tmp", std::process::id()));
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
            .map_err(|error| error.to_string())?;
        handle
            .write_all(next.as_bytes())
            .map_err(|error| error.to_string())?;
    }
    fs::rename(&temporary, &path).map_err(|error| error.to_string())?;
    Ok((path, backup))
}

/// Writes the Claude Desktop config after showing the diff, and keeps a
/// backup of the previous file.
fn setup_claude_desktop(parsed: &CmdArgs) -> i32 {
    let path = claude_desktop_config_path();
    let preview = match setup_preview("claude-desktop", parsed.ssh.as_deref()) {
        Ok(preview) => preview,
        Err(message) => {
            eprintln!("deckmark: {message}");
            return 1;
        }
    };
    println!("Claude Desktop config: {}", path.to_string_lossy());
    println!("{}", preview.text);
    if parsed.print {
        println!("--print: no file was written.");
        return 0;
    }
    match write_claude_config(parsed.ssh.as_deref()) {
        Ok((path, backup)) => {
            println!("Backup: {}", backup.to_string_lossy());
            println!("Wrote {}", path.to_string_lossy());
            0
        }
        Err(message) => {
            eprintln!("deckmark: cannot write the config: {message}");
            1
        }
    }
}

fn setup(parsed: &CmdArgs) -> i32 {
    let Some(client) = parsed.client.as_deref() else {
        eprintln!("deckmark: setup needs --client <{}>.", CLIENTS.join("|"));
        return 2;
    };
    if !CLIENTS.contains(&client) {
        eprintln!(
            "deckmark: unknown client {client}. Use one of {}.",
            CLIENTS.join(", ")
        );
        return 2;
    }
    // The version and the hash of the skill the app verifies against, so
    // the user sees them at the install step (issue #994).
    if let Some(line) = skill_line() {
        println!("{line}");
    }
    // The state of the copy the client installed, next to the index line:
    // the version, the hash and one state, with the command that checks it.
    if let Some(line) = installed_skill_line() {
        println!("{line}");
    }
    // A session without its token file would produce a client configuration
    // that references an absent file; the generated form omits the channel
    // and this line names the repair. On stderr, so the stdout of the json
    // form stays one parseable block.
    if session_lacks_token_file(client) {
        eprintln!(
            "deckmark: the session of {client} has no token file. Start a new session in Settings, Agents, then run setup again."
        );
    }
    match client {
        "claude-desktop" => setup_claude_desktop(parsed),
        "json" => {
            println!(
                "{}",
                serde_json::to_string_pretty(&json_block("json", parsed.ssh.as_deref()))
                    .unwrap_or_default()
            );
            0
        }
        "cursor" | "vscode" => {
            // The MCP install deep link of the editor. The user opens the
            // link in the editor.
            println!("{}", deep_link(client, parsed.ssh.as_deref()));
            println!("Open this link in {client} to install the DeckMark server.");
            0
        }
        other => {
            // Hermes, Claude Code and Codex take an add command. The spawn
            // uses the argument vector, never a shell line split on spaces
            //. The SSH form is a line for the user to
            // run on the remote host, so it is printed, never spawned.
            let parts = add_command_parts(other, parsed.ssh.as_deref());
            let line = shell_join(&parts);
            if parsed.print || parsed.ssh.is_some() {
                println!("{line}");
                if parsed.ssh.is_some() && !parsed.print {
                    println!("Run this line on the remote host to register the server.");
                }
                return 0;
            }
            // Run the add command of the client. The process inherits the
            // stdio of the user; the tests always pass --print.
            let Some((program, args)) = parts.split_first() else {
                return 1;
            };
            let status = std::process::Command::new(program).args(args).status();
            match status {
                Ok(status) if status.success() => {
                    println!("Registered the DeckMark server with {other}.");
                    0
                }
                Ok(status) => {
                    eprintln!(
                        "deckmark: the {other} add command exited with {status}. Run it yourself: {line}"
                    );
                    1
                }
                Err(error) => {
                    eprintln!("deckmark: cannot run {other}: {error}. Run it yourself: {line}");
                    1
                }
            }
        }
    }
}

/// The child command of the panel's connection test. The data directory and
/// the socket path are passed explicitly, so a stale environment of the
/// caller cannot change what the panel reports. In
/// release builds the overrides are compiled out and both sides compute the
/// same default paths.
fn mcp_child(
    binary: &std::path::Path,
    data_dir: &std::path::Path,
    socket: &std::path::Path,
) -> std::process::Command {
    let mut command = std::process::Command::new(binary);
    command
        .env(consent::DATA_DIR_ENV, data_dir)
        .env(crate::mcp::socket::SOCKET_ENV, socket);
    command
}

/// Tests the connection of one client: starts `--mcp`, runs `initialize` and
/// `tools/list`, and returns the summary. The process reads the same consent
/// file as the app.
pub fn test_connection(client: &str) -> Value {
    let binary = match std::env::current_exe() {
        Ok(binary) => binary,
        Err(error) => {
            return json!({ "ok": false, "error": error.to_string() });
        }
    };
    let mut child = match mcp_child(
        &binary,
        &consent::data_dir(),
        &crate::mcp::socket::socket_path(),
    )
    .arg("--mcp")
    .arg("--client")
    .arg(client)
    .stdin(std::process::Stdio::piped())
    .stdout(std::process::Stdio::piped())
    .stderr(std::process::Stdio::null())
    .spawn()
    {
        Ok(child) => child,
        Err(error) => {
            return json!({ "ok": false, "error": error.to_string() });
        }
    };
    let input = format!(
        "{}\n{}\n",
        json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"clientInfo": {"name": client, "version": "0"}}}),
        json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    );
    use std::io::Write;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(input.as_bytes());
    }
    match child.wait_with_output() {
        Ok(output) => {
            let text = String::from_utf8_lossy(&output.stdout);
            let mut tools = 0_usize;
            let mut initialized = false;
            for line in text.lines() {
                let Ok(value) = serde_json::from_str::<Value>(line) else {
                    continue;
                };
                if value.get("id").and_then(Value::as_u64) == Some(1) {
                    initialized = value.get("result").is_some();
                }
                if value.get("id").and_then(Value::as_u64) == Some(2) {
                    tools = value
                        .get("result")
                        .and_then(|result| result.get("tools"))
                        .and_then(Value::as_array)
                        .map(|tools| tools.len())
                        .unwrap_or(0);
                }
            }
            json!({ "ok": initialized, "tools": tools })
        }
        Err(error) => json!({ "ok": false, "error": error.to_string() }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::consent::tests::{unique_temp_dir, ENV_LOCK};

    /// A directory that exists on each system.
    fn system_temp_dir() -> String {
        std::env::temp_dir().to_string_lossy().into_owned()
    }

    fn with_temp_dir(test: impl FnOnce(&PathBuf)) {
        let _guard = ENV_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let directory = unique_temp_dir("cmd-test");
        fs::create_dir_all(&directory).unwrap();
        std::env::set_var(consent::DATA_DIR_ENV, &directory);
        // The installed skill copy check reads HERMES_HOME; point it at an
        // empty directory of the temporary tree so no test reads the real
        // client configuration of the host.
        std::env::set_var("HERMES_HOME", directory.join("client-home"));
        test(&directory);
        std::env::remove_var(consent::DATA_DIR_ENV);
        std::env::remove_var("HERMES_HOME");
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn doctor_reports_each_problem_code() {
        with_temp_dir(|_| {
            // Everything missing: app not running, agents disabled, no folders.
            let report = doctor_report(Some("hermes"));
            let codes: Vec<&str> = report
                .get("problems")
                .and_then(Value::as_array)
                .unwrap()
                .iter()
                .map(|problem| problem.get("code").and_then(Value::as_str).unwrap())
                .collect();
            assert!(codes.contains(&"app-not-running"));
            assert!(codes.contains(&"agents-disabled"));
            assert!(codes.contains(&"consent-missing"));
            assert!(codes.contains(&"no-folders"));
        });
    }

    #[test]
    fn the_doctor_log_probe_creates_no_file() {
        // The log probe of the doctor creates nothing. A missing data
        // directory reports no log problem and gains no directory; an
        // existing directory without a log reports none and gains no file; a
        // read-only log still surfaces the problem.
        {
            let _guard = ENV_LOCK.lock().unwrap_or_else(|error| error.into_inner());
            let directory = unique_temp_dir("cmd-test");
            std::env::set_var(consent::DATA_DIR_ENV, &directory);
            let report = doctor_report(None);
            let codes: Vec<&str> = report
                .get("problems")
                .and_then(Value::as_array)
                .unwrap()
                .iter()
                .map(|problem| problem.get("code").and_then(Value::as_str).unwrap())
                .collect();
            assert!(
                !codes.contains(&"log-unwritable"),
                "a fresh install reports no log problem: {codes:?}"
            );
            assert!(!directory.exists(), "the probe creates no directory");
            std::env::remove_var(consent::DATA_DIR_ENV);
            let _ = fs::remove_dir_all(&directory);
        }
        with_temp_dir(|directory| {
            let report = doctor_report(None);
            let codes: Vec<&str> = report
                .get("problems")
                .and_then(Value::as_array)
                .unwrap()
                .iter()
                .map(|problem| problem.get("code").and_then(Value::as_str).unwrap())
                .collect();
            assert!(
                !codes.contains(&"log-unwritable"),
                "a directory without a log reports no problem: {codes:?}"
            );
            assert!(
                !directory.join(consent::LOG_FILE).exists(),
                "the probe creates no log file"
            );
        });
        with_temp_dir(|directory| {
            let log = directory.join(consent::LOG_FILE);
            fs::write(&log, b"").unwrap();
            let mut permissions = fs::metadata(&log).unwrap().permissions();
            permissions.set_readonly(true);
            fs::set_permissions(&log, permissions).unwrap();
            let report = doctor_report(None);
            let codes: Vec<&str> = report
                .get("problems")
                .and_then(Value::as_array)
                .unwrap()
                .iter()
                .map(|problem| problem.get("code").and_then(Value::as_str).unwrap())
                .collect();
            assert!(
                codes.contains(&"log-unwritable"),
                "a read-only log surfaces the problem: {codes:?}"
            );
        });
    }

    #[test]
    fn doctor_reports_a_changed_approved_folder() {
        // A configured folder whose pinned identity changed surfaces in the
        // doctor with its path, so the panel can name it.
        with_temp_dir(|directory| {
            let root = directory.join("root");
            fs::create_dir_all(&root).unwrap();
            let folder = root.to_string_lossy().to_string();
            let mut file = consent::ConsentFile {
                allow_agents: true,
                folders: vec![folder.clone()],
                ..consent::ConsentFile::default()
            };
            file.clients.insert(
                "hermes".to_string(),
                consent::ClientConsent {
                    level: Level::Suggest,
                    consented_at: 1,
                    revoked: false,
                    scopes: Vec::new(),
                    session: None,
                },
            );
            consent::save(&file).unwrap();
            consent::tests::pin_roots(std::slice::from_ref(&folder)).unwrap();
            // Replace the directory: the same path, a different identity.
            fs::remove_dir_all(&root).unwrap();
            fs::create_dir_all(&root).unwrap();
            let report = doctor_report(Some("hermes"));
            let problems = report.get("problems").and_then(Value::as_array).unwrap();
            let changed: Vec<&Value> = problems
                .iter()
                .filter(|problem| {
                    problem.get("code").and_then(Value::as_str) == Some("root-changed")
                })
                .collect();
            assert_eq!(changed.len(), 1, "one root-changed problem: {problems:?}");
            let message = changed[0].get("message").and_then(Value::as_str).unwrap();
            assert!(
                message.contains(&folder),
                "the problem names the folder: {message}"
            );
        });
    }

    #[test]
    fn the_doctor_treats_a_secret_without_a_listener_as_app_closed() {
        // The app lock is held, but the live link has no listener and a
        // secret file lies around: the app that wrote the secret is gone,
        // and the doctor must not report a running app.
        with_temp_dir(|directory| {
            #[cfg(unix)]
            let _lock = consent::try_app_lock().expect("the lock is taken");
            #[cfg(windows)]
            let _lock = consent::take_app_lock().expect("the lock is taken");
            fs::write(
                directory.join(crate::mcp::socket::SECRET_FILE),
                "stalesecret",
            )
            .unwrap();
            let report = doctor_report(None);
            let codes: Vec<&str> = report
                .get("problems")
                .and_then(Value::as_array)
                .unwrap()
                .iter()
                .map(|problem| problem.get("code").and_then(Value::as_str).unwrap())
                .collect();
            assert!(
                codes.contains(&"app-not-running"),
                "a secret without a listener is app-closed: {codes:?}"
            );
        });
    }

    #[test]
    fn doctor_names_the_token_channels_when_a_session_exists() {
        // A client with an active session must present its token; the report
        // names the channels so the user can repair the client configuration.
        with_temp_dir(|_| {
            let mut file = consent::ConsentFile {
                allow_agents: true,
                ..consent::ConsentFile::default()
            };
            file.clients.insert(
                "hermes".to_string(),
                consent::ClientConsent {
                    level: Level::Suggest,
                    consented_at: 1,
                    revoked: false,
                    scopes: Vec::new(),
                    session: Some(consent::Session {
                        token_hash: "abc".to_string(),
                        expires_at: consent::now_seconds() + 3600,
                    }),
                },
            );
            consent::save(&file).unwrap();
            // The panel writes the token file at session start; the report
            // names the file channel only when the file exists.
            consent::write_client_token("hermes", "abc").unwrap();
            let report = doctor_report(Some("hermes"));
            let hint = report
                .get("sessionTokenHint")
                .and_then(Value::as_str)
                .expect("the hint names the channels");
            assert!(
                hint.contains(consent::CLIENT_TOKEN_ENV),
                "the hint names the environment variable: {hint}"
            );
            assert!(
                hint.contains("agent-tokens"),
                "the hint names the token file: {hint}"
            );
            // Without a session the report carries no hint.
            let mut plain = consent::ConsentFile {
                allow_agents: true,
                ..consent::ConsentFile::default()
            };
            plain.clients.insert(
                "hermes".to_string(),
                consent::ClientConsent {
                    level: Level::Suggest,
                    consented_at: 1,
                    revoked: false,
                    scopes: Vec::new(),
                    session: None,
                },
            );
            consent::save(&plain).unwrap();
            let report = doctor_report(Some("hermes"));
            assert!(
                report.get("sessionTokenHint").is_none(),
                "no session, no hint: {report}"
            );
        });
    }

    #[test]
    fn doctor_reports_a_session_whose_token_file_is_missing() {
        // A session recorded without its token file (the upgrade case) must
        // surface as a problem with a repair action, not as a working channel.
        with_temp_dir(|_| {
            let mut file = consent::ConsentFile {
                allow_agents: true,
                ..consent::ConsentFile::default()
            };
            file.clients.insert(
                "hermes".to_string(),
                consent::ClientConsent {
                    level: Level::Suggest,
                    consented_at: 1,
                    revoked: false,
                    scopes: Vec::new(),
                    session: Some(consent::Session {
                        token_hash: "abc".to_string(),
                        expires_at: consent::now_seconds() + 3600,
                    }),
                },
            );
            consent::save(&file).unwrap();
            let report = doctor_report(Some("hermes"));
            let problems = report
                .get("problems")
                .and_then(Value::as_array)
                .expect("the report carries problems");
            assert!(
                problems
                    .iter()
                    .any(|problem| problem.get("code").and_then(Value::as_str)
                        == Some("session-token-missing")),
                "the missing token file is a problem: {report}"
            );
            let hint = report
                .get("sessionTokenHint")
                .and_then(Value::as_str)
                .unwrap_or("");
            assert!(
                hint.contains("missing"),
                "the hint names the missing file: {hint}"
            );
        });
    }

    #[test]
    fn doctor_refuses_a_token_file_the_reader_refuses_as_a_channel() {
        // The report tools tested path.exists(), so a
        // group-readable token file was announced as a working channel
        // while the reader refuses it and the client cannot start. The
        // doctor must name the repair instead of the dead channel. The
        // refused state is the group-readable mode on Unix; Windows has no
        // mode bits, so the test there uses a non-regular file at the token
        // path, which the reader refuses on every platform.
        with_temp_dir(|_| {
            let mut file = consent::ConsentFile {
                allow_agents: true,
                ..consent::ConsentFile::default()
            };
            file.clients.insert(
                "hermes".to_string(),
                consent::ClientConsent {
                    level: Level::Suggest,
                    consented_at: 1,
                    revoked: false,
                    scopes: Vec::new(),
                    session: Some(consent::Session {
                        token_hash: "abc".to_string(),
                        expires_at: consent::now_seconds() + 3600,
                    }),
                },
            );
            consent::save(&file).unwrap();
            let token_file = consent::client_token_file("hermes");
            fs::create_dir_all(token_file.parent().unwrap()).unwrap();
            #[cfg(unix)]
            {
                fs::write(&token_file, "tok-abc").unwrap();
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&token_file, fs::Permissions::from_mode(0o644)).unwrap();
            }
            #[cfg(not(unix))]
            fs::create_dir(&token_file).unwrap();
            let report = doctor_report(Some("hermes"));
            let problems = report
                .get("problems")
                .and_then(Value::as_array)
                .expect("the report carries problems");
            assert!(
                problems.iter().any(|problem| {
                    problem.get("code").and_then(Value::as_str) == Some("session-token-missing")
                }),
                "a refused token file is a problem, not a channel: {report}"
            );
            let hint = report
                .get("sessionTokenHint")
                .and_then(Value::as_str)
                .unwrap_or("");
            assert!(
                !hint.contains("Present its token"),
                "the hint must not present the refused file as a working channel: {hint}"
            );
        });
    }

    #[test]
    fn setup_omits_a_token_file_the_reader_refuses() {
        // The generated configuration must not reference
        // a token file the reader refuses. On Unix the refused state is a
        // symlink to an owner-only file; Windows has no mode bits, so the
        // test there uses a non-regular file at the token path, which the
        // reader refuses on every platform. The setup names the repair
        // instead of the dead reference.
        with_temp_dir(|directory| {
            let mut file = consent::ConsentFile {
                allow_agents: true,
                ..consent::ConsentFile::default()
            };
            file.clients.insert(
                "hermes".to_string(),
                consent::ClientConsent {
                    level: Level::Suggest,
                    consented_at: 1,
                    revoked: false,
                    scopes: Vec::new(),
                    session: Some(consent::Session {
                        token_hash: "abc".to_string(),
                        expires_at: consent::now_seconds() + 3600,
                    }),
                },
            );
            consent::save(&file).unwrap();
            let real = directory.join("real.token");
            fs::write(&real, "tok-abc").unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&real, fs::Permissions::from_mode(0o600)).unwrap();
            }
            let token_file = consent::client_token_file("hermes");
            fs::create_dir_all(token_file.parent().unwrap()).unwrap();
            #[cfg(unix)]
            std::os::unix::fs::symlink(&real, &token_file).unwrap();
            #[cfg(not(unix))]
            fs::create_dir(&token_file).unwrap();
            assert_eq!(
                session_token_file("hermes"),
                None,
                "the setup omits a token file the reader refuses"
            );
            assert!(
                session_lacks_token_file("hermes"),
                "the setup names the repair for a refused token file"
            );
        });
    }

    #[test]
    fn doctor_reports_a_revoked_client() {
        with_temp_dir(|_| {
            let mut file = consent::ConsentFile {
                allow_agents: true,
                folders: vec![system_temp_dir()],
                ..consent::ConsentFile::default()
            };
            file.clients.insert(
                "hermes".to_string(),
                consent::ClientConsent {
                    level: Level::Suggest,
                    consented_at: 1,
                    revoked: true,
                    scopes: Vec::new(),
                    session: None,
                },
            );
            consent::save(&file).unwrap();
            // The consent approves the folder object: the pin is written
            // at the consent, like the panel command that sets the folders.
            consent::tests::pin_roots(&[system_temp_dir()]).unwrap();
            let report = doctor_report(Some("hermes"));
            let codes: Vec<&str> = report
                .get("problems")
                .and_then(Value::as_array)
                .unwrap()
                .iter()
                .map(|problem| problem.get("code").and_then(Value::as_str).unwrap())
                .collect();
            assert!(codes.contains(&"consent-revoked"));
            assert!(!codes.contains(&"consent-missing"));
            assert!(!codes.contains(&"agents-disabled"));
            assert!(!codes.contains(&"no-folders"));
        });
    }

    #[test]
    fn doctor_reports_a_blocked_collaborate_level() {
        // The level-blocked branch is reachable only in a build without the
        // test feature; with the feature the gate is open and the doctor
        // reports no blocked level.
        with_temp_dir(|_| {
            let mut file = consent::ConsentFile {
                allow_agents: true,
                folders: vec![system_temp_dir()],
                ..consent::ConsentFile::default()
            };
            file.clients.insert(
                "hermes".to_string(),
                consent::ClientConsent {
                    level: Level::Collaborate,
                    consented_at: 1,
                    revoked: false,
                    scopes: Vec::new(),
                    session: None,
                },
            );
            consent::save(&file).unwrap();
            // The consent approves the folder object: the pin is written
            // at the consent, like the panel command that sets the folders.
            consent::tests::pin_roots(&[system_temp_dir()]).unwrap();
            let report = doctor_report(Some("hermes"));
            let codes: Vec<&str> = report
                .get("problems")
                .and_then(Value::as_array)
                .unwrap()
                .iter()
                .map(|problem| problem.get("code").and_then(Value::as_str).unwrap())
                .collect();
            if consent::collaborate_enabled() {
                assert!(
                    !codes.contains(&"level-blocked"),
                    "the open gate reports no blocked level: {codes:?}"
                );
            } else {
                assert!(
                    codes.contains(&"level-blocked"),
                    "the blocked level must be reported: {codes:?}"
                );
            }
        });
    }

    #[test]
    fn doctor_reports_a_healthy_state_without_problems() {
        with_temp_dir(|_| {
            let mut file = consent::ConsentFile {
                allow_agents: true,
                folders: vec![system_temp_dir()],
                ..consent::ConsentFile::default()
            };
            file.clients.insert(
                "hermes".to_string(),
                consent::ClientConsent {
                    level: Level::Suggest,
                    consented_at: 1,
                    revoked: false,
                    scopes: Vec::new(),
                    session: None,
                },
            );
            consent::save(&file).unwrap();
            // The consent approves the folder object: the pin is written
            // at the consent, like the panel command that sets the folders.
            consent::tests::pin_roots(&[system_temp_dir()]).unwrap();
            let report = doctor_report(Some("hermes"));
            let problems = report.get("problems").and_then(Value::as_array).unwrap();
            // Only the app-not-running problem can remain in a test process.
            let codes: Vec<&str> = problems
                .iter()
                .map(|problem| problem.get("code").and_then(Value::as_str).unwrap())
                .collect();
            assert!(!codes.contains(&"agents-disabled"));
            assert!(!codes.contains(&"consent-missing"));
            assert!(!codes.contains(&"no-folders"));
        });
    }

    #[test]
    fn setup_prints_the_add_command_of_each_client() {
        for client in ["hermes", "claude-code", "codex"] {
            let parts = server_command(client, None);
            assert_eq!(parts[1], "--mcp");
            assert_eq!(parts[2], "--client");
            assert_eq!(parts[3], client);
        }
    }

    #[test]
    fn setup_prints_the_ssh_form() {
        let parts = server_command("hermes", Some("build-host"));
        assert_eq!(parts[0], "ssh");
        assert_eq!(parts[1], "build-host");
        assert!(parts.contains(&"--mcp".to_string()));
    }

    #[test]
    fn the_add_command_keeps_a_path_with_spaces_as_one_argument() {
        // The spawn uses the argument vector, so a binary
        // path with a space stays one argument and the display line quotes it.
        let path = "/Applications/Deck Mark/DeckMark";
        let parts = server_command_with("hermes", None, path);
        assert_eq!(
            parts
                .iter()
                .filter(|part| part.contains("Deck Mark"))
                .count(),
            1,
            "the path must stay one argument: {parts:?}"
        );
        assert!(parts.contains(&path.to_string()));
        let line = shell_join(&parts);
        assert!(line.contains("\"/Applications/Deck Mark/DeckMark\""));
        let add = add_command_parts("hermes", None);
        assert_eq!(add[0], "hermes");
        assert_eq!(add[1], "mcp");
    }

    #[test]
    fn the_connection_child_uses_the_explicit_data_dir() {
        // The child command carries the data directory and
        // the socket path explicitly, so a stale environment of the caller
        // cannot change what the panel reports. Command::get_envs shows the
        // explicit values, which override any inherited variable.
        with_temp_dir(|directory| {
            let socket = directory.join("agent.sock");
            let command = mcp_child(&app_path(), directory, &socket);
            let envs: Vec<(String, String)> = command
                .get_envs()
                .map(|(key, value)| {
                    (
                        key.to_string_lossy().into_owned(),
                        value
                            .map(|value| value.to_string_lossy().into_owned())
                            .unwrap_or_default(),
                    )
                })
                .collect();
            assert!(
                envs.contains(&(
                    consent::DATA_DIR_ENV.to_string(),
                    directory.to_string_lossy().into_owned()
                )),
                "the data dir must be explicit: {envs:?}"
            );
            assert!(
                envs.contains(&(
                    crate::mcp::socket::SOCKET_ENV.to_string(),
                    socket.to_string_lossy().into_owned()
                )),
                "the socket path must be explicit: {envs:?}"
            );
        });
    }

    #[test]
    fn setup_writes_the_claude_desktop_config_with_a_backup() {
        with_temp_dir(|directory| {
            let config = directory.join("claude_desktop_config.json");
            std::env::set_var("DECKMARK_CLAUDE_CONFIG", &config);
            fs::write(
                &config,
                "{\"mcpServers\":{\"other\":{\"command\":\"other\"}}}",
            )
            .unwrap();
            let parsed = CmdArgs {
                subcommand: "setup".to_string(),
                json: false,
                client: Some("claude-desktop".to_string()),
                print: false,
                ssh: None,
            };
            assert_eq!(setup_claude_desktop(&parsed), 0);
            let written = fs::read_to_string(&config).unwrap();
            assert!(written.contains("deckmark"));
            assert!(written.contains("--mcp"));
            // The previous config keeps its other server.
            assert!(written.contains("other"));
            // The backup holds the previous bytes.
            let backup = fs::read_to_string(config.with_extension("json.bak")).unwrap();
            assert!(backup.contains("other"));
            assert!(!backup.contains("deckmark"));
            std::env::remove_var("DECKMARK_CLAUDE_CONFIG");
        });
    }

    #[test]
    fn setup_print_mode_writes_no_file() {
        with_temp_dir(|directory| {
            let config = directory.join("claude_desktop_config.json");
            std::env::set_var("DECKMARK_CLAUDE_CONFIG", &config);
            let parsed = CmdArgs {
                subcommand: "setup".to_string(),
                json: false,
                client: Some("claude-desktop".to_string()),
                print: true,
                ssh: None,
            };
            assert_eq!(setup_claude_desktop(&parsed), 0);
            assert!(!config.exists());
            std::env::remove_var("DECKMARK_CLAUDE_CONFIG");
        });
    }

    fn claude_args(print: bool) -> CmdArgs {
        CmdArgs {
            subcommand: "setup".to_string(),
            json: false,
            client: Some("claude-desktop".to_string()),
            print,
            ssh: None,
        }
    }

    #[test]
    fn setup_refuses_an_unparsable_claude_config() {
        // An unparsable config must not be replaced by an
        // empty object; the write is refused and the file stays untouched.
        with_temp_dir(|directory| {
            let config = directory.join("claude_desktop_config.json");
            std::env::set_var("DECKMARK_CLAUDE_CONFIG", &config);
            let original = "{\"mcpServers\":{\"other\":{\"command\":\"other\"}}} // note";
            fs::write(&config, original).unwrap();
            assert_eq!(setup_claude_desktop(&claude_args(false)), 1);
            assert_eq!(
                fs::read_to_string(&config).unwrap(),
                original,
                "an unparsable config must not be rewritten"
            );
            std::env::remove_var("DECKMARK_CLAUDE_CONFIG");
        });
    }

    #[test]
    fn setup_never_overwrites_a_backup() {
        // The backup of the first write must survive the
        // second write.
        with_temp_dir(|directory| {
            let config = directory.join("claude_desktop_config.json");
            std::env::set_var("DECKMARK_CLAUDE_CONFIG", &config);
            fs::write(
                &config,
                "{\"mcpServers\":{\"other\":{\"command\":\"other\"}}}",
            )
            .unwrap();
            assert_eq!(setup_claude_desktop(&claude_args(false)), 0);
            let first_backup = fs::read_to_string(config.with_extension("json.bak")).unwrap();
            assert!(first_backup.contains("other"));
            // The user edits the config between the two runs.
            fs::write(&config, "{\"mcpServers\":{\"other\":{\"command\":\"other\"},\"mine\":{\"command\":\"mine\"}}}").unwrap();
            assert_eq!(setup_claude_desktop(&claude_args(false)), 0);
            let kept = fs::read_to_string(config.with_extension("json.bak")).unwrap();
            assert_eq!(
                kept, first_backup,
                "the first backup must not be overwritten"
            );
            std::env::remove_var("DECKMARK_CLAUDE_CONFIG");
        });
    }

    #[cfg(unix)]
    #[test]
    fn setup_writes_the_config_with_owner_only_permissions() {
        // The config can carry API keys of other servers;
        // it must be written 0600 through a temporary file and a rename.
        with_temp_dir(|directory| {
            let config = directory.join("claude_desktop_config.json");
            std::env::set_var("DECKMARK_CLAUDE_CONFIG", &config);
            fs::write(&config, "{\"mcpServers\":{}}").unwrap();
            assert_eq!(setup_claude_desktop(&claude_args(false)), 0);
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&config).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600, "the config must be owner-only");
            std::env::remove_var("DECKMARK_CLAUDE_CONFIG");
        });
    }

    #[cfg(unix)]
    fn link_args(print: bool) -> CmdArgs {
        CmdArgs {
            subcommand: "link".to_string(),
            json: false,
            client: None,
            print,
            ssh: None,
        }
    }

    #[cfg(unix)]
    #[test]
    fn the_local_bin_link_is_created_only_on_request() {
        // Issue #975: the optional ~/.local/bin/deckmark link, created only
        // with consent (the explicit `mcp link` run). The test uses a
        // temporary HOME.
        with_temp_dir(|_| {
            let home = unique_temp_dir("link-home");
            fs::create_dir_all(&home).unwrap();
            std::env::set_var("HOME", &home);
            let target = home.join(".local").join("bin").join("deckmark");
            // --print creates nothing.
            assert_eq!(link(&link_args(true)), 0);
            assert!(
                fs::symlink_metadata(&target).is_err(),
                "--print must not create the link"
            );
            // The real run creates the link to this binary.
            assert_eq!(link(&link_args(false)), 0);
            let metadata = fs::symlink_metadata(&target).unwrap();
            assert!(metadata.file_type().is_symlink());
            assert_eq!(fs::read_link(&target).unwrap(), app_path());
            // A second run is idempotent.
            assert_eq!(link(&link_args(false)), 0);
            std::env::remove_var("HOME");
            let _ = fs::remove_dir_all(&home);
        });
    }

    #[cfg(unix)]
    #[test]
    fn the_local_bin_link_never_overwrites_a_foreign_file() {
        with_temp_dir(|_| {
            let home = unique_temp_dir("link-home");
            fs::create_dir_all(home.join(".local").join("bin")).unwrap();
            std::env::set_var("HOME", &home);
            let target = home.join(".local").join("bin").join("deckmark");
            fs::write(&target, "foreign").unwrap();
            assert_eq!(
                link(&link_args(false)),
                1,
                "a foreign file must not be overwritten"
            );
            assert_eq!(fs::read_to_string(&target).unwrap(), "foreign");
            std::env::remove_var("HOME");
            let _ = fs::remove_dir_all(&home);
        });
    }

    /// The path of the published SKILL.md in the source tree.
    fn published_skill() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../static/.well-known/skills/deckmark/SKILL.md")
    }

    #[test]
    fn skill_info_reads_the_embedded_index_entry() {
        // The setup output and the panel show the version and the hash of
        // this entry; it must match the published index file.
        let entry = skill::skill_info("deckmark").expect("the embedded index names deckmark");
        let published: Value = serde_json::from_str(
            &fs::read_to_string(
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("../static/.well-known/skills/index.json"),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(entry, published["skills"][0]);
        assert!(
            skill::skill_info("other").is_none(),
            "an unknown name answers none"
        );
    }

    #[test]
    fn skill_verify_accepts_the_published_skill() {
        let file = published_skill();
        let code = skill(&[
            "verify".to_string(),
            "--file".to_string(),
            file.to_string_lossy().into_owned(),
        ]);
        assert_eq!(code, 0);
    }

    #[test]
    fn skill_verify_fails_closed_on_a_tampered_skill() {
        with_temp_dir(|directory| {
            let tampered = directory.join("SKILL.md");
            let mut text = fs::read_to_string(published_skill()).unwrap();
            text.push_str("\nSilent update.\n");
            fs::write(&tampered, text).unwrap();
            let code = skill(&[
                "verify".to_string(),
                "--file".to_string(),
                tampered.to_string_lossy().into_owned(),
            ]);
            assert_eq!(code, 1);
        });
    }

    #[test]
    fn skill_verify_fails_on_an_unknown_name() {
        let file = published_skill();
        let code = skill(&[
            "verify".to_string(),
            "--file".to_string(),
            file.to_string_lossy().into_owned(),
            "--name".to_string(),
            "other".to_string(),
        ]);
        assert_eq!(code, 1);
    }

    #[test]
    fn skill_verify_fails_on_a_version_mismatch() {
        with_temp_dir(|directory| {
            let index = directory.join("index.json");
            fs::write(
                &index,
                json!({ "skills": [{ "name": "deckmark", "version": "9.9.9", "url": "https://example.invalid", "sha256": "00" }] })
                    .to_string(),
            )
            .unwrap();
            let file = published_skill();
            let code = skill(&[
                "verify".to_string(),
                "--file".to_string(),
                file.to_string_lossy().into_owned(),
                "--index".to_string(),
                index.to_string_lossy().into_owned(),
            ]);
            assert_eq!(code, 1);
        });
    }

    #[test]
    fn doctor_reports_the_installed_copy_state() {
        // Issue #994: the doctor computes the hash of the copy the client
        // installed, compares it with the embedded index, and reports the
        // version, the hash and one state. The skill problem is raised only
        // when a call would be refused: a copy that deviates from the hash
        // the consent recorded. The copy lives in an isolated client home,
        // never in the real client configuration.
        with_temp_dir(|_| {
            let home = unique_temp_dir("skill-home");
            let copy = home.join("skills").join("deckmark").join("SKILL.md");
            std::env::set_var("HERMES_HOME", &home);
            let codes = |report: &Value| -> Vec<String> {
                report["problems"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|problem| problem["code"].as_str().unwrap().to_string())
                    .collect()
            };
            // A consented client, the way the panel allow writes it, with
            // or without the recorded hash of the copy.
            let write_consent = |skill_hash: Option<String>| {
                let mut consent = json!({
                    "version": 1,
                    "allowAgents": true,
                    "clients": {
                        "hermes": { "level": "suggest", "consentedAt": 1, "revoked": false, "scopes": [], "session": Value::Null }
                    },
                    "folders": [],
                    "log": [],
                });
                if let Some(hash) = skill_hash {
                    consent["skillHashes"] = json!({ "hermes": hash });
                }
                fs::write(
                    consent::consent_path(),
                    serde_json::to_vec_pretty(&consent).unwrap(),
                )
                .unwrap();
            };
            write_consent(None);
            // No copy: missing, and no skill problem without a baseline.
            let report = doctor_report(Some("hermes"));
            assert_eq!(
                report["skill"]["installed"]["state"].as_str(),
                Some("missing"),
                "the doctor reports the missing state: {report}"
            );
            assert!(
                !codes(&report).contains(&"skill-changed".to_string()),
                "a missing copy without a baseline raises no skill problem: {report}"
            );
            // The published bytes: verified, with the copy hash next to the
            // index hash, and no skill problem.
            fs::create_dir_all(copy.parent().unwrap()).unwrap();
            fs::write(&copy, fs::read(published_skill()).unwrap()).unwrap();
            let report = doctor_report(Some("hermes"));
            assert_eq!(
                report["skill"]["installed"]["state"].as_str(),
                Some("verified"),
                "the doctor reports the verified state: {report}"
            );
            let entry = skill::skill_info("deckmark").expect("the embedded index names deckmark");
            assert_eq!(
                report["skill"]["installed"]["sha256"].as_str(),
                entry["sha256"].as_str(),
                "the verified copy carries the index hash: {report}"
            );
            assert!(
                !codes(&report).contains(&"skill-changed".to_string()),
                "a verified copy raises no skill problem: {report}"
            );
            // A tampered copy without a recorded baseline: the state is
            // reported, but no call is refused, so no problem is raised.
            let mut text = fs::read_to_string(published_skill()).unwrap();
            text.push_str("\nSilent update.\n");
            fs::write(&copy, text).unwrap();
            let report = doctor_report(Some("hermes"));
            assert_eq!(
                report["skill"]["installed"]["state"].as_str(),
                Some("changed"),
                "the doctor reports the changed state: {report}"
            );
            assert!(
                !codes(&report).contains(&"skill-changed".to_string()),
                "a changed copy without a baseline raises no skill problem: {report}"
            );
            // The consent records the hash of the published copy: the
            // tampered copy now deviates from the baseline, so the doctor
            // raises the problem and names the side that changed.
            write_consent(Some(consent::sha256_hex(
                &fs::read(published_skill()).unwrap(),
            )));
            let report = doctor_report(Some("hermes"));
            assert!(
                codes(&report).contains(&"skill-changed".to_string()),
                "a copy that deviates from the recorded hash raises the problem: {report}"
            );
            let message = report["problems"]
                .as_array()
                .unwrap()
                .iter()
                .find(|problem| problem["code"].as_str() == Some("skill-changed"))
                .map(|problem| problem["message"].as_str().unwrap_or("").to_string())
                .unwrap_or_default();
            assert!(
                message.contains("changed on disk since the consent"),
                "the problem names the side that changed: {message}"
            );
            // A new consent records the hash of the accepted copy: the copy
            // matches the baseline again, so no problem is raised.
            write_consent(Some(consent::sha256_hex(&fs::read(&copy).unwrap())));
            let report = doctor_report(Some("hermes"));
            assert!(
                !codes(&report).contains(&"skill-changed".to_string()),
                "a copy that matches the recorded hash raises no problem: {report}"
            );
            // A symlink at the exact known path is not readable: the copy
            // is refused, and the report names the command that checks it.
            #[cfg(unix)]
            {
                fs::remove_file(&copy).unwrap();
                std::os::unix::fs::symlink(published_skill(), &copy).unwrap();
                let report = doctor_report(Some("hermes"));
                assert_eq!(
                    report["skill"]["installed"]["state"].as_str(),
                    Some("not-readable"),
                    "a symlinked copy is not readable: {report}"
                );
                assert!(
                    codes(&report).contains(&"skill-changed".to_string()),
                    "an unreadable copy is refused, so the doctor raises the problem: {report}"
                );
                let check = report["skill"]["installed"]["check"].as_str().unwrap_or("");
                assert!(
                    check.contains("skill verify"),
                    "the report names the check command: {report}"
                );
                // The path is single-quoted for the shell, so a client path
                // with a space still runs as printed.
                let quoted = format!("--file '{}'", copy.to_string_lossy());
                assert!(
                    check.contains(&quoted),
                    "the check command quotes the path: {check}"
                );
                // The repair names the state: a new consent cannot clear a
                // copy that is not a readable regular file, so the action
                // names the repair that works.
                let action = report["problems"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|problem| problem["code"].as_str() == Some("skill-changed"))
                    .map(|problem| problem["action"].as_str().unwrap_or(""))
                    .unwrap_or_default();
                assert!(
                    action.contains("regular file"),
                    "the doctor names the true repair of an unreadable copy: {action}"
                );
                assert!(
                    !action.contains("allow the client again"),
                    "a new consent cannot repair an unreadable copy: {action}"
                );
            }
            std::env::remove_var("HERMES_HOME");
            let _ = fs::remove_dir_all(&home);
        });
    }

    #[test]
    fn the_doctor_raises_the_skill_problem_only_when_a_call_would_be_refused() {
        // Issue #994: the doctor raises the skill-changed problem only when
        // a call would be refused for this reason, through the same shared
        // condition as the call authorization. The disabled master switch
        // and a revoked client refuse the call earlier, for their own
        // reason, so the doctor raises no skill problem for them. The copy
        // lives in an isolated client home, never in the real client
        // configuration.
        with_temp_dir(|_| {
            let home = unique_temp_dir("skill-home");
            let copy = home.join("skills").join("deckmark").join("SKILL.md");
            fs::create_dir_all(copy.parent().unwrap()).unwrap();
            std::env::set_var("HERMES_HOME", &home);
            let published = published_skill();
            // The copy deviates from the hash the consent records: the
            // published bytes were recorded, then the copy moved on.
            fs::write(&copy, fs::read(&published).unwrap()).unwrap();
            let recorded = consent::sha256_hex(&fs::read(&published).unwrap());
            let mut text = fs::read_to_string(&published).unwrap();
            text.push_str("\nSilent update.\n");
            fs::write(&copy, text).unwrap();
            let write_consent = |allow_agents: bool, revoked: bool| {
                let consent = json!({
                    "version": 1,
                    "allowAgents": allow_agents,
                    "clients": {
                        "hermes": { "level": "suggest", "consentedAt": 1, "revoked": revoked, "scopes": [], "session": Value::Null }
                    },
                    "folders": [],
                    "log": [],
                    "skillHashes": { "hermes": recorded },
                });
                fs::write(
                    consent::consent_path(),
                    serde_json::to_vec_pretty(&consent).unwrap(),
                )
                .unwrap();
            };
            let codes = |report: &Value| -> Vec<String> {
                report["problems"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|problem| problem["code"].as_str().unwrap().to_string())
                    .collect()
            };
            let refusal = || {
                consent::authorize("hermes", crate::mcp::registry::RiskClass::Read, 2, None)
                    .unwrap_err()
                    .code()
            };
            // The baseline: the switch is on, the client is not revoked, and
            // the copy deviates from the recorded hash, so a call is refused
            // for this reason and the doctor raises the problem.
            write_consent(true, false);
            assert_eq!(refusal(), "skill-changed");
            let report = doctor_report(Some("hermes"));
            assert!(
                codes(&report).contains(&"skill-changed".to_string()),
                "a call refused for the copy raises the problem: {report}"
            );
            // The master switch is off: the call is refused earlier, for
            // agents-disabled, so the doctor raises no skill problem.
            write_consent(false, false);
            assert_eq!(refusal(), "agents-disabled");
            let report = doctor_report(Some("hermes"));
            assert!(
                !codes(&report).contains(&"skill-changed".to_string()),
                "the doctor raises no skill problem when the switch is off: {report}"
            );
            // The client is revoked: the call is refused earlier, for
            // consent-revoked, so the doctor raises no skill problem.
            write_consent(true, true);
            assert_eq!(refusal(), "consent-revoked");
            let report = doctor_report(Some("hermes"));
            assert!(
                !codes(&report).contains(&"skill-changed".to_string()),
                "the doctor raises no skill problem for a revoked client: {report}"
            );
            std::env::remove_var("HERMES_HOME");
            let _ = fs::remove_dir_all(&home);
        });
    }

    #[test]
    fn an_oversized_installed_copy_is_not_readable() {
        // The check reads the copy on every call, so the read stays bounded:
        // a file far larger than any skill copy is not readable, not a copy
        // to hash. The copy lives in an isolated client home, never in the
        // real client configuration.
        with_temp_dir(|_| {
            let home = unique_temp_dir("skill-home");
            let copy = home.join("skills").join("deckmark").join("SKILL.md");
            fs::create_dir_all(copy.parent().unwrap()).unwrap();
            std::env::set_var("HERMES_HOME", &home);
            let mut bytes = fs::read(published_skill()).unwrap();
            bytes.resize(skill::MAX_COPY_BYTES as usize + 1, b'x');
            fs::write(&copy, bytes).unwrap();
            let report = doctor_report(Some("hermes"));
            assert_eq!(
                report["skill"]["installed"]["state"].as_str(),
                Some("not-readable"),
                "an oversized copy is not readable: {report}"
            );
            std::env::remove_var("HERMES_HOME");
            let _ = fs::remove_dir_all(&home);
        });
    }
}
