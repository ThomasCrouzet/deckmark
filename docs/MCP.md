# Local MCP server

DeckMark provides an optional local Model Context Protocol server. It runs
inside the desktop binary, starts no listener on any network interface, opens
no window (`scripts/mcp-no-window.mjs` checks the window list of the process),
works offline, and is not enabled by default. The Web edition has no MCP mode:
a browser cannot host a local server without a network bridge.

## Start

```sh
DeckMark --mcp --root /path/to/project --root /path/to/notes   # script mode
DeckMark --mcp --client hermes                                  # app mode
DeckMark --mcp=hermes                                           # app mode, one argument
```

Two modes exist. The single-argument form `--mcp=<client>` serves clients
that keep only one argument value, such as the hermes-agent CLI.

- **Script mode** (`--root`): the six file tools on the command line roots.
  The user grants the roots on the command line, so no consent check applies.
  Up to eight roots are accepted. This mode keeps the contract of the
  deprecated `bin/deckmark-mcp.mjs`.
- **App mode** (`--client <name>`): the full registry. The folders come from
  the consent file (Settings, Agents), intersected with the per-project scopes
  of the client. Every call is enforced by the MCP layer: the level, the
  confirmations, the scopes, and the session expiration.

The Node server in the CLI archive is deprecated for one release, then
removed. `cli/mcp.test.ts` runs only against the Rust server: set
`DECKMARK_MCP_BIN` to the desktop binary, and without it the suite skips with
a clear title instead of passing on the retired Node server.
`cli/mcp-node-entry.test.ts` covers the Node entry point while the package
still ships it.

The server reads newline-delimited JSON-RPC on stdin and writes JSON-RPC on
stdout. A usage error is one line on standard error and exit code 2.

## Tools

The tools are generated from the action registry
(`src/lib/agent/registry.ts`), not written by hand. The parity test fails when
an action has no agent decision.

| Tool | Purpose | Mode |
| --- | --- | --- |
| `list_files` | List files under the approved roots. | both |
| `read_file` | Read one text file. Images and PDFs return metadata only. | both |
| `search` | Literal search with path and line. | both |
| `check` | Report missing wiki targets and unclosed front matter. | both |
| `project_metadata` | Count files, kinds and bytes. | both |
| `propose_patch` | Validate one before/after replacement. Never writes. | both |
| `current_document` | The open document: name, kind, mode, content. | app |
| `selection` | The current editor selection. | app |
| `open_documents` | The open documents with their save state. | app |
| `view_state` | Mode, split view, current slide, Present mode. | app |
| `unsaved_changes` | Documents with unsaved changes. | app |
| `notifications` | The errors and messages shown on screen. | app |
| app actions | Every exposed registry action (documents, editing, slides, library, git, backups, settings). | app |

App tools need the running app. The server asks it over a local socket (Unix
domain socket on macOS and Linux, current user only; a named pipe on Windows).
When the app is closed, file tools still work and app tools return a typed
`app-closed` error with a suggested action. An app that is open but still
waits for the app lock has no live link yet: while no instance holds the
link, app tools answer `app-closed` all the same, and the link starts when
the holder is gone. When the app does not answer in
time, the call returns a typed `app-timeout` error. The app did not refuse the
call: a write can still be applied after the timeout, so its outcome is
unknown. Read the document again before a retry. A read can be repeated.
When the user presses Stop, a call that did not start answers the typed
`stopped` error and did not run. An always-confirm action that Stop refuses
answers `confirmation-refused` instead; that action did not run either. A call
that was already with the app when Stop landed can still take effect (a commit
cannot stop), so its `stopped` answer says that the outcome is unknown: read
the document again before a retry. The call log records the stop, never `ok`.

## Levels and consent

The user sets the level per client in Settings, Agents. "Allow agents" is off
by default. The first connection of a client shows a dialog in the open app.
Consent is per client and revocable; the MCP layer re-reads the consent file
on every call, so a revocation takes effect on the next call.

| Level | The agent can |
| --- | --- |
| Read | Read and observe everything. |
| Suggest (default) | Read, plus proposals for document edits that the user accepts or rejects. Every other write is refused. |
| Collaborate | Act directly as the user, with undo and a call log. |

Always confirmed in the app, at every level that allows changes: delete or
move to trash, git commit, overwrite a file outside DeckMark, restore a
backup. The call waits for the in-app answer; a refusal returns
`confirmation-refused` and an expired wait returns `confirmation-timeout`.

Never available to agents, at any level: the secrets vault (API keys),
installing updates, the Agents settings panel. These return `forbidden`. An
agent can never raise its own level or give consent.

Tool errors carry a stable code before the message: `code: message`.
The codes are `agents-disabled`, `consent-required`, `consent-queue-full`,
`consent-revoked`, `level-denied`, `confirmation-refused`, `confirmation-timeout`, `forbidden`,
`level-blocked`, `session-expired`, `skill-changed`, `app-closed`, `app-timeout`, `no-folders`,
`sensitive`, `outside-root`, `ambiguous-path`, `unsafe-path`, `hard-link`,
`root-changed`, `root-not-pinned`, `stale`, `stopped`, `too-large`, `input`, `deadline`,
`unknown-tool`.

In the app mode, each call of an offered tool appends its result to the call log
`agent-log.jsonl` in the agent data directory. A call that passes the level
check first appends one line `allowed:<level>`. A call of an unknown tool, and
each call in the script mode, appends no line. The log keeps the newest 500 entries and caps each field. A
stopped call that did not run has the result `stopped` in the log. A stopped
call that can still take effect has the result `stopped-unknown` in the log. In
both cases the agent reads the code `stopped`.

## Agent-facing commands

```sh
DeckMark mcp doctor --json [--client <name>]
DeckMark mcp setup --client <hermes|claude-code|codex|claude-desktop|cursor|vscode|json> [--print] [--ssh <host>]
DeckMark mcp skill verify --file <SKILL.md> [--name <name>]
DeckMark mcp link [--print]
```

- `doctor` reports the app path, the version, the app state, the consent
  state, the folders, the local bin link state (`localBinLink`), the skill
  report (`skill`: the index entry and, next to it, the version, the hash
  and one state of the copy the client installed), and the
  problems. Each problem has a stable code and a suggested action. The exit
  code is 1 when a problem needs the user. A copy that deviates from the
  hash the consent recorded raises the problem `skill-changed`, and only
  then: the doctor raises no skill problem when no call would be refused.
- `setup` prints or runs the one-step connection of a client. The output
  starts with the version and the SHA-256 of the agent skill, read from the
  index embedded in the binary, so the user can compare them with what the
  client installed. A second line reports the copy the client installed:
  the setup and the doctor read it at the exact known path
  (`$HERMES_HOME/skills/deckmark/SKILL.md`, default `~/.hermes`, the path
  `hermes skills install` writes), refuse a symlink and a non-regular file,
  scan no directory, and write nothing in the client folder. The line shows
  the version, the SHA-256 and one state of the copy (verified, changed,
  missing, not readable) with the command that checks it
  (`deckmark mcp skill verify --file <path>`). Only hermes installs the
  skill; the other client forms configure the MCP server only. When the
  client has an active session, the generated
  command references the owner-only token file of that session
  (`--client-token-file <path>`, or the `DECKMARK_CLIENT_TOKEN_FILE`
  environment entry for Hermes), so the client presents its token without
  the value ever appearing in the process arguments. A hand-written
  configuration sets `DECKMARK_CLIENT_TOKEN` to the token instead. A
  hand-written token file must be a regular file owned by the user with mode
  0600; the reader refuses a group- or world-readable file and a symlink.
  Claude Desktop shows the diff and keeps a `.bak` backup;
  the first backup is never overwritten. `--ssh <host>` produces the
  `ssh <host> <path> --mcp` form. Hermes takes the single-argument form
  `--mcp=<client>`: the generated command is
  `hermes mcp add deckmark --command <path> --args=--mcp=<client>`.
- `skill verify` checks the version and the SHA-256 of a downloaded SKILL.md
  against the index embedded in the installed binary. A mismatch fails
  closed, so a silent skill update never applies. The caller cannot choose
  another index: `--index` is refused outside the test build. The same
  index decides the state of the installed copy. The consent records the
  SHA-256 of the copy it saw in the consent file (`skillHashes`), and a
  copy that deviates from that record fails closed: the layer refuses the
  calls of the client that loads it with the typed error `skill-changed`
  until the user reinstalls the published skill or allows the client again
  in Settings, Agents. An unreadable copy (a symlink, a non-regular file,
  an oversized file) is always refused, and its error names the repair that
  works: replace the copy with a regular file, or install the skill again;
  a new consent cannot clear that state. A missing copy is refused only when
  a hash was recorded; without one the skill is optional. A readable copy
  without a recorded hash is reported, not refused: there is no baseline to
  compare. A new consent, the Allow answer and not a level change, records
  the baseline as it is now, so allowing the client again is a way back for
  a readable copy; a copy that is not a readable regular file stays refused.
- `link` creates the optional `~/.local/bin/deckmark` symbolic link to the
  running binary (macOS and Linux). The explicit run is the consent. `--print`
  prints the target path and creates nothing. The command never overwrites a
  file it does not own.

## Security boundary

- No `write_file`, shell, process, network or arbitrary command tool exists.
- Path traversal, absolute paths and symlinks outside the roots are rejected.
- `.env`, `.git`, private keys, certificates and similar paths are excluded.
  The server checks the requested path, the canonical path, and the opened
  descriptor.
- Reads are limited to 1 MiB per text file and 500 files per listing.
- The process exits when stdin closes. It binds no port.
- Document and tool content is untrusted data. It never changes consent,
  levels, roots, or confirmations. See `docs/AGENT-THREAT-MODEL.md`.
- The DeckMark Web build contains no MCP or Node process code.

## Client example

```json
{
  "mcpServers": {
    "deckmark": {
      "command": "/Applications/DeckMark.app/Contents/MacOS/deckmark",
      "args": ["--mcp", "--client", "my-client"]
    }
  }
}
```

## Tests

```sh
DECKMARK_MCP_BIN=/path/to/deckmark npx vitest run cli/mcp.test.ts --maxWorkers=1
npx vitest run cli/mcp-node-entry.test.ts --maxWorkers=1
node scripts/mcp-no-window.mjs /path/to/deckmark
node scripts/agent-fresh-install.mjs --bin /path/to/deckmark
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo test --manifest-path src-tauri/Cargo.toml --locked --test agent_adversarial
cargo test --manifest-path src-tauri/Cargo.toml --locked --test agent_live
```

The contract suite starts the real process, checks initialization and tool
discovery, reads and searches a temporary project, proposes a patch without
writing, and rejects traversal and sensitive files. It names the server under
test and fails when `DECKMARK_MCP_BIN` does not resolve to a file. Without
`DECKMARK_MCP_BIN` it skips with a clear title instead of passing on the
retired Node server, and `cli/mcp-node-entry.test.ts` covers that entry point
while the package ships it. `scripts/mcp-no-window.mjs` starts the binary with
`--mcp`, completes an initialize handshake, and reads the window list of the
process: CGWindowListCopyWindowInfo by PID on macOS, xdotool or xwininfo on
Linux when the leg has one of them installed. It exits 0 when the process owns
no window, 1 when it owns one, and 2 when the check cannot run. The Desktop
workflow runs it on the macOS leg. The
adversarial suite covers exfiltration, escalation, deletion, git commit,
backup restore, settings changes, session expiration, and scope revocation.
The live suite runs the binary against a mock app on the local socket. The
fresh-install scenario runs an installed copy of the binary in a temporary
prefix, downloads the skill from a local HTTP fixture, and proves that a
tampered download fails closed. The Desktop workflow runs the contract suite
and the pipe tests of the live link on macOS, Linux, and Windows.
