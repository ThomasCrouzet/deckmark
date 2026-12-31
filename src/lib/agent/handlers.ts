// The agent-side action handlers of the live collaboration link (issues #975
// and #976).
//
// This module registers the handlers of every exposed registry action that
// the running app answers over the local socket. The observation handlers
// read the app stores. The edit handlers apply attributed editor transactions
// on the live document. The app surface handlers (new, save, export, ...) are
// registered by src/routes/+page.svelte in the same dispatcher, so the agent
// and every user surface share one execution path.
//
// The six file tools (list_files, read_file, search, check, project_metadata,
// propose_patch) are answered by the Rust MCP server directly; they never
// reach the webview and need no handler here.
//
// The parity test in src/lib/agent/dispatcher.test.ts imports this module and
// fails when an exposed registry action that routes to the app has no
// registered handler.

import { filesStore } from '#lib/files.svelte.js';
import { notify } from '#lib/notify.svelte.js';
import { documentKindForFile } from '#lib/document-kind.js';
import { projectExplorer } from '#lib/project-explorer.svelte.js';
import { registerActionHandler } from '#lib/ui/dispatcher.js';
import { agentViewState } from '#lib/agent/view-state.svelte.js';
import { isAgentSettingsKey } from '#lib/agent/settings-keys.js';
import {
	applyAgentEdit,
	applyAgentEditDirect,
	rejectQueuedAgentCalls,
	agentEditState,
	type AgentEditRequest
} from '#lib/agent/editor-transactions.svelte.js';

// ---------------------------------------------------------------------------
// Observation handlers. Each reads the app stores and changes nothing.
// ---------------------------------------------------------------------------

registerActionHandler('current_document', () => {
	const active = filesStore.active;
	if (!active) return { available: false, reason: 'no-active-document' };
	return {
		available: true,
		id: active.id,
		name: active.name,
		kind: active.kind ?? documentKindForFile(active),
		content: active.content,
		dirty: active.dirty,
		projectId: active.projectId ?? null,
		relativePath: active.relativePath ?? null
	};
});

registerActionHandler('selection', () => {
	const active = filesStore.active;
	if (!active) return { available: false, reason: 'no-active-document' };
	// The live DOM selection of the webview is the editor selection: the
	// editors are contenteditable surfaces, so the browser selection is the
	// real caret and range, not a cached copy.
	if (typeof window === 'undefined' || typeof window.getSelection !== 'function') {
		return { available: false, reason: 'selection-unavailable' };
	}
	const selection = window.getSelection();
	return {
		available: true,
		documentId: active.id,
		text: selection?.toString() ?? '',
		collapsed: selection?.isCollapsed ?? true,
		rangeCount: selection?.rangeCount ?? 0
	};
});

registerActionHandler('open_documents', () => ({
	available: true,
	documents: filesStore.files.map((file) => ({
		id: file.id,
		name: file.name,
		kind: file.kind ?? documentKindForFile(file),
		dirty: file.dirty,
		active: file.id === filesStore.activeId
	}))
}));

registerActionHandler('view_state', () => ({
	available: true,
	activeId: filesStore.activeId,
	openCount: filesStore.files.length,
	mode: agentViewState.mode,
	kind: agentViewState.kind,
	presenting: agentViewState.presenting
}));

registerActionHandler('unsaved_changes', () => ({
	available: true,
	documents: filesStore.files
		.filter((file) => file.dirty)
		.map((file) => ({ id: file.id, name: file.name }))
}));

registerActionHandler('notifications', () => ({
	available: true,
	notifications: notify.toasts.map((toast) => ({
		level: toast.level,
		message: toast.message
	}))
}));

registerActionHandler('pdf-view', () => {
	const active = filesStore.active;
	if (!active) return { available: false, reason: 'no-active-document' };
	const kind = active.kind ?? documentKindForFile(active);
	if (kind !== 'pdf') return { available: false, reason: 'not-a-pdf' };
	return { available: true, id: active.id, name: active.name };
});

// ---------------------------------------------------------------------------
// Edit handlers (issue #976). Each applies an attributed editor transaction
// on the live document. At the Suggest level the change becomes an inline
// suggestion with Accept and Reject; at the Collaborate level it applies
// directly with attribution and its own undo step. The Rust MCP layer
// enforces the level before the call reaches this handler.
// ---------------------------------------------------------------------------

// Every edit-* action applies a before/after text replacement on the live
// document through the same attributed transaction path. The action name
// records which editor feature the agent targeted.
//
// The protocol suggestion flow: the level travels with the request and the
// dispatcher enforces it in one place (it refuses Read and every write
// without a suggestion form at Suggest). Here the level only chooses the
// form: at Suggest the change becomes an inline suggestion with Accept and
// Reject, never a direct change; at Collaborate it applies as one attributed
// editor transaction with its own undo step.
for (const editAction of [
	'edit-text',
	'edit-table',
	'edit-task-list',
	'edit-katex',
	'edit-mermaid',
	'edit-frontmatter',
	'edit-tags',
	'edit-wiki-link',
	'format-code',
	'annotate-image',
	'slide-text',
	'slide-shape',
	'slide-image',
	'slide-connector',
	'slide-notes'
] as const) {
	registerActionHandler(editAction, async (params) => {
		const level = (params?._agentLevel as string | undefined) ?? 'suggest';
		const request: AgentEditRequest = {
			action: editAction,
			documentId: (params?.documentId as string | undefined) ?? filesStore.activeId ?? '',
			before: (params?.before as string | undefined) ?? '',
			after: (params?.after as string | undefined) ?? '',
			baseHash: (params?.baseHash as string | undefined) ?? ''
		};
		if (level === 'collaborate') {
			return applyAgentEditDirect(request);
		}
		return applyAgentEdit(request);
	});
}

// Read-only observation of the active project git state. The git commands
// run in the Rust layer through the same typed wrappers the Git panel uses;
// the webview resolves the native root of the active project.

/** The native root id of the active project, when it has one. */
function activeNativeRootId(): string | null {
	const projectId = filesStore.active?.projectId;
	if (!projectId) return null;
	return projectExplorer.projects.find((project) => project.id === projectId)?.nativeRootId ?? null;
}

registerActionHandler('project-status', async () => {
	const rootId = activeNativeRootId();
	if (!rootId) return { available: false, reason: 'no-active-project' };
	try {
		const { gitStatus } = await import('#lib/git-native.js');
		return { available: true, rootId, status: await gitStatus(rootId) };
	} catch (error) {
		return { available: false, reason: String(error) };
	}
});

registerActionHandler('project-diff', async (params) => {
	const rootId = activeNativeRootId();
	if (!rootId) return { available: false, reason: 'no-active-project' };
	try {
		const { gitDiff } = await import('#lib/git-native.js');
		const path = (params?.path as string | undefined) ?? null;
		const staged = params?.staged === true;
		return { available: true, rootId, diff: await gitDiff(rootId, path, staged) };
	} catch (error) {
		return { available: false, reason: String(error) };
	}
});

registerActionHandler('project-log', async (params) => {
	const rootId = activeNativeRootId();
	if (!rootId) return { available: false, reason: 'no-active-project' };
	try {
		const { gitLog } = await import('#lib/git-native.js');
		const limit = typeof params?.limit === 'number' ? params.limit : 20;
		return { available: true, rootId, log: await gitLog(rootId, limit) };
	} catch (error) {
		return { available: false, reason: String(error) };
	}
});

registerActionHandler('backlinks', (params) => {
	const target = (params?.target as string | undefined) ?? filesStore.active?.name ?? '';
	if (!target) return { available: false, reason: 'no-target' };
	const backlinks = filesStore.files
		.filter((file) => file.content.includes(`[[${target}]]`))
		.map((file) => ({ id: file.id, name: file.name }));
	return { available: true, target, backlinks };
});

registerActionHandler('validate-json', (params) => {
	const text = (params?.text as string | undefined) ?? '';
	try {
		JSON.parse(text);
		return { valid: true };
	} catch (error) {
		return { valid: false, error: String(error) };
	}
});

registerActionHandler('settings-get', (params) => {
	const key = (params?.key as string | undefined) ?? '';
	if (!key) return { error: 'missing-key' };
	// The agent settings namespace stays refused. An agent
	// never reads or changes its own consent, level or folders. The
	// server checks the same list before the call reaches the app.
	if (isAgentSettingsKey(key)) {
		return { error: 'forbidden', key };
	}
	try {
		const value = localStorage.getItem(key);
		return { key, value };
	} catch {
		return { error: 'storage-unavailable', key };
	}
});

registerActionHandler('settings-set', (params) => {
	const key = (params?.key as string | undefined) ?? '';
	const value = (params?.value as string | undefined) ?? '';
	if (!key) return { error: 'missing-key' };
	// The agent settings namespace stays refused. An agent
	// never raises its own level or grants itself consent. The
	// server checks the same list before the call reaches the app.
	if (isAgentSettingsKey(key)) {
		return { error: 'forbidden', key };
	}
	try {
		localStorage.setItem(key, value);
		return { key, value, applied: true };
	} catch {
		return { error: 'storage-unavailable', key };
	}
});

/**
 * The agent settings namespace. The consent store lives
 * in the native data directory, but a settings key that names the agent
 * feature stays refused in every case: an agent never reads or writes its
 * own consent, level, scopes or folders.
 */
// ---------------------------------------------------------------------------
// Palette and menu actions that the app shell owns. These dispatch a window
// event that the owning component listens for, so the agent triggers the same
// code path as the user click. The app shell registers the direct handlers in
// src/lib/ui/app-action-handlers.ts; the ones below need the component context
// and route through the event.
// ---------------------------------------------------------------------------

/** Dispatches a window event for a component-scoped action. */
function dispatchComponentEvent(action: string, detail?: Record<string, unknown>) {
	window.dispatchEvent(new CustomEvent(`mdsh:agent-action`, { detail: { action, ...detail } }));
	return { dispatched: true, action };
}

registerActionHandler('delete-welcome', () => dispatchComponentEvent('delete-welcome'));
registerActionHandler('import-dir', () => dispatchComponentEvent('import-dir'));
registerActionHandler('export-open', () => dispatchComponentEvent('export-open'));
registerActionHandler('docs-check', () => dispatchComponentEvent('docs-check'));
registerActionHandler('docs-site', () => dispatchComponentEvent('docs-site'));
registerActionHandler('advanced-source', () => dispatchComponentEvent('advanced-source'));
registerActionHandler('semantic-search', () => dispatchComponentEvent('semantic-search'));
registerActionHandler('linked-blocks', () => dispatchComponentEvent('linked-blocks'));
registerActionHandler('export-profiles', () => dispatchComponentEvent('export-profiles'));
registerActionHandler('collection', () => dispatchComponentEvent('collection'));
registerActionHandler('comments', () => dispatchComponentEvent('comments'));
registerActionHandler('properties', () => dispatchComponentEvent('properties'));
registerActionHandler('workspaces-save', () => dispatchComponentEvent('workspaces-save'));

// Clipboard actions read the active document and write the clipboard. A
// failed write (no user gesture, denied permission) answers a typed error
// instead of throwing, so the agent receives an honest result.
registerActionHandler('copy-md', async () => {
	const active = filesStore.active;
	if (!active) return { error: 'no-active-document' };
	try {
		const { copyMarkdown } = await import('#lib/services/clipboard.js');
		await copyMarkdown(active.content);
		return { copied: true, format: 'markdown' };
	} catch (error) {
		return { error: 'clipboard-failed', message: String(error) };
	}
});

registerActionHandler('copy-html', async () => {
	const active = filesStore.active;
	if (!active) return { error: 'no-active-document' };
	try {
		const { copyRichHtml } = await import('#lib/services/clipboard.js');
		await copyRichHtml(active.content);
		return { copied: true, format: 'html' };
	} catch (error) {
		return { error: 'clipboard-failed', message: String(error) };
	}
});

// View preference actions. The theme store is module-level; the typewriter
// preference is component-scoped, so it routes through the component event.
registerActionHandler('typewriter', () => dispatchComponentEvent('typewriter'));

registerActionHandler('theme', async () => {
	// The palette command of the same id cycles the theme; the agent action
	// runs the same code path.
	const { themeStore } = await import('#lib/ui/theme.svelte.js');
	themeStore.cycle();
	return { toggled: true, theme: themeStore.pref, effective: themeStore.effective };
});

registerActionHandler('theme-toggle', async () => {
	const { themeStore } = await import('#lib/ui/theme.svelte.js');
	// The menu item this action serves switches between the dark and the
	// light theme, as its label and the registry description state. The
	// System preference stays a Settings choice, not a step of this toggle.
	themeStore.set(themeStore.effective === 'dark' ? 'light' : 'dark');
	return { toggled: true, theme: themeStore.pref };
});

registerActionHandler('disk-links', async () => {
	const { listDiskLinks } = await import('#lib/fsa.js');
	try {
		const links = await listDiskLinks();
		return { available: true, links };
	} catch {
		return { available: false, reason: 'disk-linking-unavailable' };
	}
});

registerActionHandler('template-save', () => dispatchComponentEvent('template-save'));

// ---------------------------------------------------------------------------
// Project git and backup actions. The git commands run through the same typed
// wrappers as the Git panel (src/lib/git-native.ts). The always-confirm
// actions run only after the server confirmation round trip
// (docs/MCP.md, Levels and consent); a refused or timed-out request never
// reaches the web view.
// ---------------------------------------------------------------------------

registerActionHandler('git-stage', async (params) => {
	const rootId = activeNativeRootId();
	if (!rootId) return { error: 'no-active-project' };
	const paths = Array.isArray(params?.paths)
		? (params.paths as string[])
		: [(params?.path as string | undefined) ?? ''];
	if (!paths[0]) return { error: 'missing-path' };
	try {
		const { gitStage } = await import('#lib/git-native.js');
		await gitStage(rootId, paths);
		return { staged: true, paths };
	} catch (error) {
		return { error: 'git-failed', message: String(error) };
	}
});

registerActionHandler('git-unstage', async (params) => {
	const rootId = activeNativeRootId();
	if (!rootId) return { error: 'no-active-project' };
	const paths = Array.isArray(params?.paths)
		? (params.paths as string[])
		: [(params?.path as string | undefined) ?? ''];
	if (!paths[0]) return { error: 'missing-path' };
	try {
		const { gitUnstage } = await import('#lib/git-native.js');
		await gitUnstage(rootId, paths);
		return { unstaged: true, paths };
	} catch (error) {
		return { error: 'git-failed', message: String(error) };
	}
});

registerActionHandler('git-commit', async (params) => {
	const message = (params?.message as string | undefined) ?? '';
	if (!message) return { error: 'missing-message' };
	// Always-confirm class (issue #975, docs/MCP.md, Levels and consent): the
	// server runs the confirmation round trip before this action arrives, so
	// the handler executes only an approved call. The dialog that named the
	// agent and the action is AgentConfirmDialog.
	const rootId = activeNativeRootId();
	if (!rootId) return { error: 'no-active-project' };
	try {
		const { gitStatus, gitCommit } = await import('#lib/git-native.js');
		// The commit reviews the exact index the status shows, like the Git
		// panel does before its own commit.
		const status = await gitStatus(rootId);
		if (!status.stagedTree) return { error: 'nothing-staged' };
		const result = await gitCommit(rootId, message, {
			tree: status.stagedTree,
			head: status.head,
			branch: status.branch
		});
		return { committed: true, hash: result.hash };
	} catch (error) {
		return { error: 'git-failed', message: String(error) };
	}
});

registerActionHandler('backup-list', async () => {
	// The app-local backup record: the last export and the last successful
	// backup check. The native backup vault list needs the native root that
	// only the user picks; that part stays with the protocol contract.
	try {
		const { readBackupChecks } = await import('#lib/backup-status.js');
		return { available: true, checks: readBackupChecks() };
	} catch (error) {
		return { available: false, reason: String(error) };
	}
});

registerActionHandler('backup-create', async () => {
	// A backup write needs the native backup root, which only the user picks
	// in the native folder dialog. No agent path can choose that root, so the
	// action answers a typed error until the protocol contract defines the
	// flow (issue #976).
	return {
		error: 'action-unavailable',
		action: 'backup-create',
		reason: 'the native backup root is chosen by the user only'
	};
});

registerActionHandler('backup-restore', async (params) => {
	const id = (params?.id as string | undefined) ?? '';
	if (!id) return { error: 'missing-id' };
	// Always-confirm class: the server runs the confirmation round trip
	// before this action arrives (docs/MCP.md, Levels and consent). The restore
	// write itself needs the native backup root, which only the user picks;
	// that part stays with the protocol contract.
	return {
		error: 'action-unavailable',
		action: 'backup-restore',
		reason: 'the native backup root is chosen by the user only'
	};
});

// Applying a template or restoring a version replaces the document content.
// Both route through the same attributed edit path as the edit-* actions.
// The dispatcher refuses them at Read and Suggest (they have no suggestion
// form of their own); at Collaborate the level chooses the direct apply.

registerActionHandler('templates', async (params) => {
	const level = (params?._agentLevel as string | undefined) ?? 'suggest';
	const active = filesStore.active;
	if (!active) return { error: 'no-active-document' };
	const name = (params?.name as string | undefined) ?? '';
	try {
		const { templatesStore } = await import('#lib/templates.svelte.js');
		await templatesStore.load();
		const choice = templatesStore.choices.find((entry) => entry.id === name || entry.name === name);
		if (!choice) return { error: 'template-not-found', name };
		const content = await templatesStore.contentFor(choice.id);
		if (content === null) return { error: 'template-not-found', name };
		const request: AgentEditRequest = {
			action: 'templates',
			documentId: active.id,
			before: active.content,
			after: content,
			baseHash: ''
		};
		return level === 'collaborate' ? applyAgentEditDirect(request) : applyAgentEdit(request);
	} catch (error) {
		return { error: 'template-failed', message: String(error) };
	}
});

registerActionHandler('version-restore', async (params) => {
	const level = (params?._agentLevel as string | undefined) ?? 'suggest';
	const active = filesStore.active;
	if (!active) return { error: 'no-active-document' };
	const id = (params?.id as string | undefined) ?? '';
	if (!id) return { error: 'missing-id' };
	try {
		const { getVersion } = await import('#lib/version-history.js');
		const version = await getVersion(id);
		if (!version || !('content' in version) || typeof version.content !== 'string') {
			return { error: 'version-not-found', id };
		}
		const request: AgentEditRequest = {
			action: 'version-restore',
			documentId: active.id,
			before: active.content,
			after: version.content,
			baseHash: ''
		};
		return level === 'collaborate' ? applyAgentEditDirect(request) : applyAgentEdit(request);
	} catch (error) {
		return { error: 'version-failed', message: String(error) };
	}
});

// ---------------------------------------------------------------------------
// The Stop control (issue #976). Refuses the calls that did not start and
// rejects every queued call; a call already running can still take effect.
// ---------------------------------------------------------------------------

registerActionHandler('agent-stop', () => {
	rejectQueuedAgentCalls();
	return { stopped: true, pending: agentEditState.pendingCount };
});
