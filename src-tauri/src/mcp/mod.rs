//! The MCP server mode of the DeckMark binary.
//!
//! `DeckMark --mcp` runs the stdio JSON-RPC server and returns before any
//! Tauri builder code runs: no window, no Dock or taskbar icon, no
//! single-instance lock, and stdout carries JSON-RPC only. `DeckMark mcp
//! <subcommand>` runs the agent-facing commands (doctor, setup).

pub mod cmd;
pub mod consent;
pub mod paths;
pub mod registry;
pub mod server;
pub mod skill;
pub mod socket;
pub mod tools;

/// Runs the MCP mode when the arguments request it. Returns the process exit
/// code, or None when the arguments do not request the MCP mode and the normal
/// application startup continues.
pub fn run_from_args(arguments: &[String]) -> Option<i32> {
    let first = arguments.get(1)?;
    match first.as_str() {
        "--mcp" => Some(server::run_stdio(&arguments[2..])),
        "mcp" => Some(cmd::run(&arguments[2..])),
        _ => {
            // The single-argument form `--mcp=<client>` lets one MCP client
            // CLI pass the whole server invocation as one argument (the
            // hermes-agent `--args` option keeps only one value).
            if let Some(client) = first.strip_prefix("--mcp=") {
                if client.is_empty() {
                    eprintln!("deckmark-mcp: empty client in --mcp=<client>.");
                    return Some(2);
                }
                let mut args = vec!["--client".to_string(), client.to_string()];
                args.extend(arguments[2..].iter().cloned());
                return Some(server::run_stdio(&args));
            }
            None
        }
    }
}

/// Collects the process arguments as lossy strings. Flag names are ASCII; a
/// root path that is not valid UTF-8 is replaced, and the canonicalize check
/// then fails closed with a usage error.
pub fn process_arguments() -> Vec<String> {
    std::env::args_os()
        .map(|argument| argument.to_string_lossy().into_owned())
        .collect()
}
