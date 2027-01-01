# Connect your agent

DeckMark Desktop can work with an agent through a local MCP server. The
server runs inside the app. It opens no network port and it works offline.
The Web edition has no agent mode.

This page shows what you do in the app. For the server commands and the tool
list, see [Local MCP server](MCP.md).

## 1. Allow agents

Open **Settings**, then **Agents**. Set **Allow agents** to on. Agents are off
by default. A client can connect only after you allow it.

The panel also shows two safety rules:

- The secrets vault, the update installation, and the Agents panel are never
  available to agents.
- Some actions always need your confirmation in the app: delete or trash, git
  commit, overwrite a file outside DeckMark, and restore a backup.

## 2. Choose the folders

Under **Folders available to agents**, add the folders the agent may read and
change. **Add folder** opens the system folder dialog and saves the full path.
Each entry is removable.

The approval belongs to the folder that you select, not to its path. If another
folder takes the same path, agents cannot use it until you add it again. A
folder that is missing for a time, such as a folder on an unmounted disk, keeps
its approval and does not block a change to the other folders.

## 3. Connect a client

Start DeckMark in app mode with a client name:

```sh
DeckMark --mcp --client hermes
```

The client name appears under **Connected clients**. For each client you can:

- set the consent level: **Read**, **Suggest**, or **Collaborate**;
- add or remove **scopes** (the folders this client can reach). Enter the full
  path of an approved folder. The panel refuses any other text and shows the
  cause;
- **Revoke** the client. Revocation clears its session. The next call is
  refused;
- start a **session**. The app shows a token one time and writes it to an
  owner-only token file. Run **Connect** again for this client: the generated
  command references the token file, so the client works without pasting the
  token. A hand-written configuration sets the `DECKMARK_CLIENT_TOKEN`
  environment variable to the token, or `DECKMARK_CLIENT_TOKEN_FILE` to the
  token file path. A hand-written token file must be a regular file owned by
  you with mode 0600 (`chmod 600 <file>`); the reader refuses a group- or
  world-readable file and a symlink, and the client exits with
  `Cannot read the token file`. The token never travels in the process
  arguments. The panel shows when the session expires. A call with an
  expired token is refused. The server and the app each check the token on
  every call.

A process of the same user that reads the 0600 files stays outside this
protection.

The **Collaborate** level is blocked until the agent security review passes.
The panel shows a warning if a client has this level.

![The Agents panel with a client, a scope, and a session token](agent-panel.webp)

## 4. What you see during work

**Read** level: the agent can only look. It cannot change anything.

**Suggest** level: each agent document edit waits as an inline suggestion below
the status bar. The document does not change until you accept. Every other
write is refused with `level-denied`.

![An agent suggestion with Accept and Reject](agent-suggestion.webp)

- The suggestion shows the full **Current text** and the full **New text**.
- Edit and Source also show the change in its place. The current text has a
  line through it, and the new text is underlined. Read mode, slides and the
  front matter in Edit show the change only in the suggestion.
- **Show in the document** scrolls to the place of the change.
- With more than one suggestion, use **Previous suggestion** and **Next
  suggestion**. **Accept suggestion** and **Reject suggestion** apply to the
  one on the screen.
- **Accept suggestion** applies the change as one undo step. One undo removes
  only the agent change.
- **Reject suggestion** discards the change.
- If the document changes while the suggestion waits, the suggestion becomes
  stale. This also occurs when you accept another suggestion for the same
  document. The app marks it stale and you cannot apply it.

**Agent text**: after you accept a suggestion, or when the agent writes at the
Collaborate level, the app marks the text that the agent wrote. The marks show
in Edit, Source and Read, with a background, a dotted underline and a label for
screen readers.

- The app marks only the words that changed. Text that the agent sent without a
  change is not marked. A deletion has no mark.
- Text that you type is not marked. The agent text around it stays marked.
- Undo removes the mark with the change. Redo restores both.
- The marks stay after you close the document or restart the app.
- **Show agent changes** in the top bar hides or shows all marks. It is on by
  default and keeps its state. The app also records marks while it is off.
- **Previous agent change** and **Next agent change** go from mark to mark.
- After another program changes the file, a mark stays only when the app finds
  its text with certainty.
- Edit and Read do not mark an image, a formula or a diagram, because they have
  no source text there. Source marks them.
- The marks stay on this device, in the local database of the app. The
  document, the saved file, the exports, the backups and copied text do not
  contain them.

**Always confirmed actions**: the app shows a dialog that names the agent and
the action. **Refuse** runs nothing. **Allow once** runs the action one time.
If you do not answer, the request times out after 120 seconds and the action
is not run.

![The confirmation dialog that names the agent and the action](agent-confirmation.webp)

**Stop the agent**: the status bar shows a **Stop the agent** button while an
agent works. Stop refuses the calls that did not start and stops waiting for
the one that runs; that call can still take effect.

## 5. Call log

The Agents panel shows the call log. Revoke a client to clear its session and
to refuse its next call.
