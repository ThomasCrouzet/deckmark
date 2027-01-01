// English messages of the Agents panel. Loaded with the panel, not with the
// startup catalog. The French dictionary defines exactly the same keys.
export const agentEn = {
	'agent.title': 'Agents',
	'agent.help':
		'An agent works with this workspace through a local MCP server. The server binds no network port and works offline.',
	'agent.desktopOnly':
		'Agents connect on the desktop editions. The web edition cannot host a local server.',
	'agent.allow': 'Allow agents',
	'agent.allowHint': 'Off by default. A client connects only after you allow it.',
	'agent.folders': 'Folders available to agents',
	'agent.foldersHint': 'By default the projects open in DeckMark. Each entry is removable.',
	'agent.addFolder': 'Add folder',
	'agent.removeFolder': 'Remove folder {name}',
	'agent.noFolders': 'No folder is available to agents.',
	'agent.folderRelative': 'Enter the full path of the folder. “{folder}” is not a full path.',
	'agent.folderMissing': 'The folder “{folder}” does not exist.',
	'agent.folderNotDirectory': '“{folder}” is a file, not a folder.',
	'agent.folderUnreadable': 'DeckMark cannot read the folder “{folder}”. Check its permissions.',
	'agent.folderNotApproved':
		'“{folder}” is not in the folders available to agents. Add the folder first.',
	'agent.clients': 'Connected clients',
	'agent.noClients': 'No client has connected yet.',
	'agent.level': 'Level',
	'agent.levelRead': 'Read',
	'agent.levelReadHint': 'Read and observe everything.',
	'agent.levelSuggest': 'Suggest',
	'agent.levelSuggestHint':
		'Read, plus proposals for document edits that you accept or reject. Every other write is refused.',
	'agent.levelCollaborate': 'Collaborate',
	'agent.levelCollaborateHint': 'Act directly, with undo and a call log.',
	'agent.levelBlocked': 'The Collaborate level is blocked until the agent security review passes.',
	'agent.revoke': 'Revoke',
	'agent.revoked': 'Revoked',
	'agent.log': 'Call log',
	'agent.noLog': 'No calls yet.',
	'agent.connect': 'Connect',
	'agent.connectHint': 'Show the command or the config block for this client.',
	'agent.skillInfo':
		'Agent skill: {name} version {version}, sha256 {hash}. The app reads this index only; verify a downloaded copy with deckmark mcp skill verify.',
	'agent.skillCopyVerified':
		'Installed copy at {path}: version {version}, sha256 {hash}. State: verified. The copy matches the published index.',
	'agent.skillCopyChanged':
		'Installed copy at {path}: version {version}, sha256 {hash}. State: changed. The copy does not match the published index. Reinstall the published skill, or allow the client again.',
	'agent.skillCopyMissing': 'No installed copy at {path}. State: missing.',
	'agent.skillCopyUnreadable':
		'The installed copy at {path} is not readable by DeckMark. State: not readable. Check it with: {check}. Replace the copy with a regular file, or install the skill again.',
	'agent.testConnection': 'Test connection',
	'agent.testing': 'Testing the connection.',
	'agent.testOk': 'The connection works. {n} tools are available.',
	'agent.testFailed': 'The connection failed. Run the doctor for the cause.',
	'agent.copy': 'Copy',
	'agent.copied': 'Copied.',
	'agent.writeConfig': 'Write config',
	'agent.configWritten': 'Config written. Backup: {path}',
	'agent.configFailed': 'The config write failed.',
	'agent.doctor': 'Diagnostics',
	'agent.doctorHint': 'Show the connection state and the problems.',
	'agent.consentTitle': '{client} asks for access to DeckMark. Allow?',
	'agent.consentHint':
		'The agent gets the level you choose. Delete, git commit, and backup restore always ask for a confirmation. You can revoke the access at any time.',
	'agent.allowButton': 'Allow',
	'agent.refuseButton': 'Refuse',
	'agent.alwaysConfirm':
		'Always confirmed in the app: delete or trash, git commit, overwrite a file outside DeckMark, restore a backup.',
	'agent.neverAvailable':
		'Never available to agents: the secrets vault, update installation, this panel.',
	'agent.status': 'Status',
	'agent.appRunning': 'App running',
	'agent.appNotRunning': 'App not running',
	'agent.problem': '{code}: {message}',
	'agent.confirmTitle': '{client} asks to run {action}. Allow?',
	'agent.confirmHint':
		'This action is always confirmed. Refuse keeps the document and the app unchanged.',
	'agent.confirmAllow': 'Allow once',
	'agent.confirmRefuse': 'Refuse',
	'agent.confirmTimeoutHint':
		'Without an answer, the request times out after {seconds} seconds and the action is not run.',
	'agent.resolveFailed': 'The consent answer could not be saved. Try again from the Agents panel.',
	'agent.scopes': 'Scopes',
	'agent.scopesHint': 'The folders this client can reach. Empty means every approved folder.',
	'agent.addScope': 'Add scope',
	'agent.scopePlaceholder': 'Folder path',
	'agent.removeScope': 'Remove scope {name}',
	'agent.startSession': 'Start session',
	'agent.sessionTokenMissingHint':
		'The session of {client} has no usable token file. Start a new session in Settings, Agents, then connect again. A hand-written token file must be a regular file you own with mode 0600.',
	'agent.sessionTokenHint':
		'Token for {client} (shown once): {token}. The Connect command references the token file {file}; a hand-written configuration sets DECKMARK_CLIENT_TOKEN to the token.',
	'agent.sessionExpiry': 'Expires {date}',
	'agent.copyToken': 'Copy token',
	'agent.consentOrigin': 'Requested at {time} by {binary}',
	'agent.sameUserLimit':
		'A process of the same user that reads the 0600 files stays outside this protection.',
	'agent.announceSuggested': 'Agent suggestion received.',
	'agent.announceApplied': 'Agent change applied.',
	'agent.announceAccepted': 'Suggestion accepted.',
	'agent.announceRejected': 'Suggestion rejected.',
	'agent.announceStale': 'The suggestion is stale and was not applied.',
	'agent.announceStopped': 'Agent stopped.',
	'agent.suggestionLabel': 'Agent suggestion: {action} on {document}',
	'agent.acceptSuggestion': 'Accept suggestion',
	'agent.rejectSuggestion': 'Reject suggestion',
	'agent.suggestionStale':
		'This suggestion is stale: the document changed since the agent read it.',
	'agent.closeStale': 'Close this message',
	'agent.currentText': 'Current text',
	'agent.newText': 'New text',
	'agent.suggestionPosition': 'Suggestion {n} of {count}',
	'agent.previousSuggestion': 'Previous suggestion',
	'agent.nextSuggestion': 'Next suggestion',
	'agent.showSuggestion': 'Show in the document',
	'agent.notInView': 'This view cannot show the change in place. The full text is here.',
	'agent.markLabel': 'Agent text: ',
	'agent.showChanges': 'Show agent changes',
	'agent.previousChange': 'Previous agent change',
	'agent.nextChange': 'Next agent change',
	'agent.changePosition': 'Agent change {n} of {count}: {text}',
	'agent.stopAgent': 'Stop the agent',
	'agent.resumeAgent': 'Resume the agent',
	'agent.stoppedLabel': 'Agent stopped'
} as const;

export type AgentMessageKey = keyof typeof agentEn;
