<script lang="ts">
	// The Agents section of the settings panel. Desktop editions only: the web
	// edition cannot host a local MCP server. The panel is the only writer of
	// the consent file; the MCP layer enforces it on every call.
	import { onMount } from 'svelte';
	import { i18n } from '#lib/i18n/index.js';
	import { agentEn, type AgentMessageKey } from '#lib/i18n/messages/agent-en.js';
	import { agentFr } from '#lib/i18n/messages/agent-fr.js';
	import {
		agentPanel,
		type AgentConsentState,
		type AgentLogEntry,
		type AgentSetupPreview,
		type AgentSkillInfo
	} from '#lib/agent/panel.js';
	import { Bot, Copy, FolderPlus, Plug, RefreshCw, Trash2 } from '@lucide/svelte';

	const messages: Record<string, Record<string, string>> = { en: agentEn, fr: agentFr };
	function td(key: AgentMessageKey, params?: Record<string, string | number>): string {
		const template = messages[i18n.locale]?.[key] ?? agentEn[key] ?? key;
		return template.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`));
	}

	// The sentence of the installed skill copy, from the message catalogs
	// (issue #994). The state comes from the Rust report; the text stays in
	// the catalogs so every locale shows its own words.
	function skillInstalledText(installed: NonNullable<AgentSkillInfo['installed']>): string {
		const params = {
			path: installed.path,
			version: installed.version ?? '',
			hash: installed.sha256 ?? '',
			check: installed.check ?? ''
		};
		switch (installed.state) {
			case 'verified':
				return td('agent.skillCopyVerified', params);
			case 'changed':
				return td('agent.skillCopyChanged', params);
			case 'missing':
				return td('agent.skillCopyMissing', params);
			case 'not-readable':
				return td('agent.skillCopyUnreadable', params);
		}
	}

	let consent = $state<AgentConsentState>({ allowAgents: false, clients: [], folders: [] });
	let log = $state<AgentLogEntry[]>([]);
	let skillInfo = $state<AgentSkillInfo | null>(null);
	let status = $state('');
	let busy = $state(false);
	let folderError = $state('');
	let preview = $state<AgentSetupPreview | null>(null);
	let previewClient = $state('');
	let copied = $state(false);
	// Per-client scope drafts and the session tokens shown once
	// (docs/AGENT-THREAT-MODEL.md, Enforcement rules).
	let scopeDrafts = $state<Record<string, string>>({});
	let scopeErrors = $state<Record<string, string>>({});
	let sessionTokens = $state<
		Record<string, { token: string; expiresAt: number; tokenFile: string }>
	>({});

	const CLIENTS = ['hermes', 'claude-desktop', 'claude-code', 'codex', 'cursor', 'vscode', 'json'];
	const LEVELS = ['read', 'suggest', 'collaborate'] as const;

	async function refresh() {
		try {
			consent = await agentPanel.getConsent();
			const result = await agentPanel.getLog();
			log = result.entries;
			skillInfo = await agentPanel.skillInfo();
		} catch (error) {
			status = String(error);
		}
	}

	onMount(() => {
		void refresh();
	});

	async function run(work: () => Promise<void>) {
		if (busy) return;
		busy = true;
		status = '';
		try {
			await work();
			await refresh();
		} catch (error) {
			status = String(error);
		} finally {
			busy = false;
		}
	}

	function toggleAllow() {
		void run(() => agentPanel.setAllow(!consent.allowAgents));
	}

	// The refusal codes of the consent store (src-tauri/src/mcp/consent.rs).
	// The code names the cause; the text stays in the catalogs (issue #1030).
	const FOLDER_ERRORS: Record<string, AgentMessageKey> = {
		'folder-relative': 'agent.folderRelative',
		'folder-missing': 'agent.folderMissing',
		'folder-not-directory': 'agent.folderNotDirectory',
		'folder-unreadable': 'agent.folderUnreadable',
		'folder-not-approved': 'agent.folderNotApproved'
	};

	function folderErrorText(error: unknown, folder: string): string {
		const key = FOLDER_ERRORS[String(error)];
		return key ? td(key, { folder }) : String(error);
	}

	function addFolder() {
		void run(async () => {
			folderError = '';
			const folder = await agentPanel.pickFolder(td('agent.addFolder'));
			if (!folder) return;
			try {
				await agentPanel.setFolders([...consent.folders, folder]);
			} catch (error) {
				folderError = folderErrorText(error, folder);
			}
		});
	}

	function removeFolder(folder: string) {
		folderError = '';
		void run(() => agentPanel.setFolders(consent.folders.filter((entry) => entry !== folder)));
	}

	function setLevel(client: string, level: string) {
		void run(() => agentPanel.setLevel(client, level));
	}

	function revoke(client: string) {
		void run(() => agentPanel.revoke(client));
	}

	function addScope(client: string) {
		const scope = (scopeDrafts[client] ?? '').trim();
		if (!scope) return;
		const current = consent.clients.find((entry) => entry.name === client);
		const scopes = [...(current?.scopes ?? []), scope];
		void run(async () => {
			scopeErrors[client] = '';
			try {
				await agentPanel.setScopes(client, scopes);
				scopeDrafts[client] = '';
			} catch (error) {
				// The text stays in the field, so the user can correct it.
				scopeErrors[client] = folderErrorText(error, scope);
			}
		});
	}

	function removeScope(client: string, scope: string) {
		const current = consent.clients.find((entry) => entry.name === client);
		const scopes = (current?.scopes ?? []).filter((entry) => entry !== scope);
		void run(() => agentPanel.setScopes(client, scopes));
	}

	function startSession(client: string) {
		void run(async () => {
			// The token shows once (docs/AGENT-THREAT-MODEL.md, Enforcement rules); the user
			// pastes it into the client configuration as DECKMARK_CLIENT_TOKEN.
			const result = await agentPanel.startSession(client, 3600);
			sessionTokens[client] = result;
		});
	}

	async function copyToken(client: string) {
		const entry = sessionTokens[client];
		if (!entry) return;
		try {
			await navigator.clipboard.writeText(entry.token);
			copied = true;
		} catch {
			copied = false;
		}
	}

	function showPreview(client: string) {
		void run(async () => {
			preview = await agentPanel.setupPreview(client);
			previewClient = client;
			copied = false;
		});
	}

	function writeClaude() {
		void run(async () => {
			const result = await agentPanel.writeClaude();
			status = td('agent.configWritten', { path: result.backup });
		});
	}

	function testConnection(client: string) {
		void run(async () => {
			status = td('agent.testing');
			const result = await agentPanel.testConnection(client);
			status = result.ok ? td('agent.testOk', { n: result.tools ?? 0 }) : td('agent.testFailed');
		});
	}

	async function copyPreview() {
		if (!preview) return;
		try {
			await navigator.clipboard.writeText(preview.text);
			copied = true;
		} catch {
			copied = false;
		}
	}

	function levelLabel(level: string): string {
		if (level === 'read') return td('agent.levelRead');
		if (level === 'collaborate') return td('agent.levelCollaborate');
		return td('agent.levelSuggest');
	}
</script>

<div class="set-flow" data-testid="agent-settings">
	<p class="set-note">{td('agent.help')}</p>
	<p class="set-note set-note--warning">{td('agent.neverAvailable')}</p>
	<p class="set-note">{td('agent.alwaysConfirm')}</p>
	<p class="set-note" data-testid="agent-same-user-limit">{td('agent.sameUserLimit')}</p>

	<label class="set-row">
		<span class="set-row-text">
			<span class="set-row-label">{td('agent.allow')}</span>
			<span class="set-row-desc">{td('agent.allowHint')}</span>
		</span>
		<input
			type="checkbox"
			class="ui-switch"
			checked={consent.allowAgents}
			onchange={toggleAllow}
			aria-label={td('agent.allow')}
			data-testid="agent-allow"
		/>
	</label>

	<div class="set-row set-row--stack-phone">
		<span class="set-row-text">
			<span class="set-row-label">{td('agent.folders')}</span>
			<span class="set-row-desc">{td('agent.foldersHint')}</span>
		</span>
	</div>
	{#if consent.folders.length === 0}
		<p class="set-note" data-testid="agent-no-folders">{td('agent.noFolders')}</p>
	{/if}
	<ul class="set-list">
		{#each consent.folders as folder (folder)}
			<li class="set-row">
				<span class="set-row-text">
					<span class="set-row-label">{folder}</span>
				</span>
				<button
					type="button"
					class="ui-btn ui-btn--icon"
					onclick={() => removeFolder(folder)}
					aria-label={td('agent.removeFolder', { name: folder })}
				>
					<Trash2 size={16} aria-hidden="true" />
				</button>
			</li>
		{/each}
	</ul>
	<div class="set-row">
		<button type="button" class="ui-btn" onclick={addFolder} data-testid="agent-add-folder">
			<FolderPlus size={14} aria-hidden="true" />
			{td('agent.addFolder')}
		</button>
	</div>
	{#if folderError}
		<p class="set-note set-note--warning" role="alert" data-testid="agent-folder-error">
			{folderError}
		</p>
	{/if}

	<h3 class="set-heading">{td('agent.clients')}</h3>
	{#if consent.clients.length === 0}
		<p class="set-note" data-testid="agent-no-clients">{td('agent.noClients')}</p>
	{/if}
	<ul class="set-list">
		{#each consent.clients as client (client.name)}
			<li class="agent-client" data-testid="agent-client">
				<div class="set-row set-row--stack-phone">
					<span class="set-row-text">
						<span class="set-row-label">{client.name}</span>
						<span class="set-row-desc">
							{client.revoked ? td('agent.revoked') : levelLabel(client.level)}
						</span>
					</span>
					<label>
						<span class="visually-hidden">{td('agent.level')}</span>
						<select
							class="ui-select"
							value={client.level}
							onchange={(event) => setLevel(client.name, event.currentTarget.value)}
							aria-label={td('agent.level')}
							data-testid="agent-level"
						>
							{#each LEVELS as level (level)}
								<option value={level}>{levelLabel(level)}</option>
							{/each}
						</select>
					</label>
					<button
						type="button"
						class="ui-btn"
						onclick={() => revoke(client.name)}
						data-testid="agent-revoke"
					>
						{td('agent.revoke')}
					</button>
					<button
						type="button"
						class="ui-btn"
						onclick={() => testConnection(client.name)}
						data-testid="agent-test"
					>
						<RefreshCw size={14} aria-hidden="true" />
						{td('agent.testConnection')}
					</button>
				</div>
				<div class="agent-client-detail">
					<div class="set-row set-row--stack-phone">
						<span class="set-row-text">
							<span class="set-row-label">{td('agent.scopes')}</span>
							<span class="set-row-desc">{td('agent.scopesHint')}</span>
						</span>
					</div>
					{#each client.scopes as scope (scope)}
						<div class="set-row" data-testid="agent-scope-{client.name}">
							<span class="set-row-text">
								<span class="set-row-label">{scope}</span>
							</span>
							<button
								type="button"
								class="ui-btn ui-btn--icon"
								onclick={() => removeScope(client.name, scope)}
								aria-label={td('agent.removeScope', { name: scope })}
							>
								<Trash2 size={16} aria-hidden="true" />
							</button>
						</div>
					{/each}
					<div class="set-row set-row--wrap">
						<input
							type="text"
							class="ui-field"
							bind:value={scopeDrafts[client.name]}
							placeholder={td('agent.scopePlaceholder')}
							aria-label={td('agent.scopePlaceholder')}
							aria-invalid={scopeErrors[client.name] ? 'true' : undefined}
							aria-describedby={scopeErrors[client.name]
								? `agent-scope-error-${client.name}`
								: undefined}
							data-testid="agent-scope-draft-{client.name}"
						/>
						<button
							type="button"
							class="ui-btn"
							onclick={() => addScope(client.name)}
							data-testid="agent-scope-add-{client.name}"
						>
							{td('agent.addScope')}
						</button>
						<button
							type="button"
							class="ui-btn"
							onclick={() => startSession(client.name)}
							data-testid="agent-session-start-{client.name}"
						>
							{td('agent.startSession')}
						</button>
					</div>
					{#if scopeErrors[client.name]}
						<p
							class="set-note set-note--warning"
							role="alert"
							id="agent-scope-error-{client.name}"
							data-testid="agent-scope-error-{client.name}"
						>
							{scopeErrors[client.name]}
						</p>
					{/if}
					{#if sessionTokens[client.name]}
						{@const session = sessionTokens[client.name] as {
							token: string;
							expiresAt: number;
							tokenFile: string;
						}}
						<div class="set-row set-row--wrap" data-testid="agent-session-token-{client.name}">
							<span class="set-row-text">
								<span class="set-row-label">
									{td('agent.sessionTokenHint', {
										client: client.name,
										token: session.token,
										file: session.tokenFile
									})}
								</span>
								<span class="set-row-desc">
									{td('agent.sessionExpiry', {
										date: new Date(session.expiresAt * 1000).toLocaleString()
									})}
								</span>
							</span>
							<button
								type="button"
								class="ui-btn"
								onclick={() => copyToken(client.name)}
								data-testid="agent-session-copy-{client.name}"
							>
								<Copy size={14} aria-hidden="true" />
								{td('agent.copyToken')}
							</button>
						</div>
					{/if}
				</div>
			</li>
		{/each}
	</ul>
	{#if consent.clients.some((client) => client.level === 'collaborate')}
		<p class="set-note set-note--warning" role="status">{td('agent.levelBlocked')}</p>
	{/if}

	<h3 class="set-heading">{td('agent.connect')}</h3>
	<p class="set-note">{td('agent.connectHint')}</p>
	{#if skillInfo}
		<p class="set-note" data-testid="agent-skill-info">
			{td('agent.skillInfo', {
				name: skillInfo.name,
				version: skillInfo.version,
				hash: skillInfo.sha256
			})}
		</p>
		{#if skillInfo.installed}
			<p
				class="set-note"
				class:set-note--warning={skillInfo.installed.state === 'changed'}
				data-testid="agent-skill-installed"
			>
				{skillInstalledText(skillInfo.installed)}
			</p>
		{/if}
	{/if}
	<div class="set-row set-row--wrap">
		{#each CLIENTS as client (client)}
			<button
				type="button"
				class="ui-btn"
				onclick={() => showPreview(client)}
				data-testid="agent-connect-{client}"
			>
				<Plug size={14} aria-hidden="true" />
				{client}
			</button>
		{/each}
	</div>
	{#if preview}
		<div class="set-row set-row--stack-phone" data-testid="agent-preview">
			<span class="set-row-text">
				<span class="set-row-label">{previewClient}</span>
			</span>
			<button type="button" class="ui-btn" onclick={copyPreview} data-testid="agent-copy">
				<Copy size={14} aria-hidden="true" />
				{copied ? td('agent.copied') : td('agent.copy')}
			</button>
			{#if previewClient === 'claude-desktop'}
				<button type="button" class="ui-btn" onclick={writeClaude} data-testid="agent-write-claude">
					{td('agent.writeConfig')}
				</button>
			{/if}
		</div>
		<pre class="set-pre" data-testid="agent-preview-text">{preview.text}</pre>
		{#if preview.sessionTokenMissing}
			<p class="set-note set-note--warning" data-testid="agent-preview-hint">
				{td('agent.sessionTokenMissingHint', { client: previewClient })}
			</p>
		{/if}
	{/if}

	<h3 class="set-heading">{td('agent.log')}</h3>
	{#if log.length === 0}
		<p class="set-note" data-testid="agent-no-log">{td('agent.noLog')}</p>
	{/if}
	<ul class="set-list" data-testid="agent-log">
		<!-- The log records one entry per call with a second-granularity
		     timestamp, so two calls of the same action by the same client
		     inside one second share the timestamp, the action and the client.
		     A content key would collide and abort the render; the position is
		     the only unique identity of a log row. -->
		{#each log as entry, index (index)}
			<li class="set-row">
				<span class="set-row-text">
					<span class="set-row-label">{entry.action}</span>
					<span class="set-row-desc">{entry.client} - {entry.result}</span>
				</span>
			</li>
		{/each}
	</ul>

	{#if status}
		<p class="set-note" role="status" data-testid="agent-status">{status}</p>
	{/if}
	{#if busy}
		<p class="set-note" role="status"><Bot size={14} aria-hidden="true" /></p>
	{/if}
</div>

<style>
	.set-list {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.agent-client {
		display: block;
		padding: 0.5rem 0;
		border-bottom: 1px solid var(--mdsh-border, rgba(127, 127, 127, 0.2));
	}
	.agent-client-detail {
		display: flex;
		flex-direction: column;
		gap: 0.375rem;
		padding: 0.375rem 0 0.375rem 0.75rem;
	}
	.set-heading {
		font-size: 0.95rem;
		font-weight: 600;
		margin: 1rem 0 0.25rem;
	}
	.set-pre {
		white-space: pre-wrap;
		word-break: break-all;
		font-size: 0.8rem;
		padding: 0.5rem;
		border-radius: 6px;
		background: var(--mdsh-surface-2, rgba(127, 127, 127, 0.12));
		max-height: 16rem;
		overflow: auto;
	}
	.set-row--wrap {
		flex-wrap: wrap;
		gap: 0.375rem;
	}
	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
</style>
