// The attributed editor transactions of the live collaboration link (issue
// #976, docs/CONNECT-YOUR-AGENT.md, sections 4 and 5).
//
// An agent edit applies as one editor transaction on the live document
// through the editor bridge (editor-bridge.ts), so the user keeps typing at
// the same time and both changes survive. Each agent change is attributed
// (the surface flashes the agent class and the agent marks show the text, see
// mark-store.ts), undoable on its own with the native undo, and written to the call
// log. At the Suggest level the change waits as an inline suggestion with
// Accept and Reject; Accept applies it as one undo step. A suggestion whose
// base hash no longer matches is marked stale and cannot be applied. The
// Stop control refuses the calls that did not start and rejects the
// suggestions that wait; a call already running can still take effect.
//
// The base hash is the SHA-256 of the live document content, hex-encoded.
// The Rust MCP layer enforces the consent level before a call reaches this
// module; this module owns the in-app suggestion flow, the attribution, the
// stale base detection and the call log. The tool schema is
// src-tauri/src/mcp/registry.json; the stopped answer follows
// docs/AGENT-THREAT-MODEL.md, mechanisms table, Stop row.

import { filesStore } from '#lib/files.svelte.js';
import { loadMarks, recordAgentEdit } from './mark-store';
import { refusePendingConfirmations } from './confirmations.svelte.js';
import { agentEditorFor } from './editor-bridge';

/** One agent edit request, as the MCP tool parameters carry it. */
export interface AgentEditRequest {
	action: string;
	documentId: string;
	before: string;
	after: string;
	/** The hash of the document content the agent based its edit on. */
	baseHash: string;
}

/** The status of one inline suggestion. */
export type SuggestionStatus = 'pending' | 'accepted' | 'rejected' | 'stale';

/** One inline suggestion shown in the app with Accept and Reject. */
export interface AgentSuggestion {
	id: string;
	action: string;
	documentId: string;
	documentName: string;
	before: string;
	after: string;
	baseHash: string;
	/** A short human-readable sentence of the change. */
	summary: string;
	status: SuggestionStatus;
	createdAt: number;
}

/** One entry of the agent call log. */
export interface AgentLogEntry {
	at: number;
	action: string;
	documentId: string;
	result: 'suggested' | 'applied' | 'accepted' | 'rejected' | 'stale' | 'stopped' | 'error';
	detail?: string;
}

/** The reactive state of the agent edit flow. */
export const agentEditState = $state({
	/** The inline suggestions, oldest first. */
	suggestions: [] as AgentSuggestion[],
	/** The number of suggestions waiting for Accept or Reject. */
	pendingCount: 0,
	/** True while the Stop control is active. */
	stopped: false,
	/** The call log, oldest first. */
	log: [] as AgentLogEntry[],
	/** The id of the last accepted or applied change, for the attribution. */
	lastChangeId: null as string | null,
	/** The message key of the last event, for the live region. */
	announcementKey: '' as string,
	/** A text for the live region instead of the last event. */
	announcement: ''
});

/** The live-region message key of one log result. */
const ANNOUNCE_KEYS: Record<AgentLogEntry['result'], string> = {
	suggested: 'agent.announceSuggested',
	applied: 'agent.announceApplied',
	accepted: 'agent.announceAccepted',
	rejected: 'agent.announceRejected',
	stale: 'agent.announceStale',
	stopped: 'agent.announceStopped',
	error: ''
};

/** The SHA-256 of the content, hex-encoded. */
export async function hashContent(content: string): Promise<string> {
	const bytes = new TextEncoder().encode(content);
	const digest = await crypto.subtle.digest('SHA-256', bytes);
	return Array.from(new Uint8Array(digest))
		.map((byte) => byte.toString(16).padStart(2, '0'))
		.join('');
}

function addLogEntry(
	action: string,
	documentId: string,
	result: AgentLogEntry['result'],
	detail?: string
): void {
	const entry: AgentLogEntry = { at: Date.now(), action, documentId, result };
	if (detail !== undefined) entry.detail = detail;
	agentEditState.log.push(entry);
	// The live region announces the event to screen readers.
	agentEditState.announcementKey = ANNOUNCE_KEYS[result];
	agentEditState.announcement = '';
	// Keep the log bounded: the panel shows the newest entries first.
	if (agentEditState.log.length > 200) {
		agentEditState.log.splice(0, agentEditState.log.length - 200);
	}
}

function refreshPendingCount(): void {
	agentEditState.pendingCount = agentEditState.suggestions.filter(
		(suggestion) => suggestion.status === 'pending'
	).length;
}

/** Finds the document of one request, or returns the typed error. */
function findDocument(documentId: string) {
	const document = filesStore.files.find((file) => file.id === documentId);
	if (!document) return { error: 'document-not-found' as const };
	return { document };
}

/** The live content of one document: the editor when active, else the model. */
function liveContentOf(documentId: string, modelContent: string): string {
	const adapter = agentEditorFor(documentId);
	return adapter ? adapter.liveContent() : modelContent;
}

/** One short sentence of the change, for the suggestion and the dialog. */
function summarize(action: string, documentName: string, before: string): string {
	return before
		? `${action}: replace text in ${documentName}`
		: `${action}: add text to ${documentName}`;
}

/** The live content with the first occurrence of before replaced by after. */
function mergedContent(live: string, before: string, after: string): string | null {
	if (!before) return live + after;
	const index = live.indexOf(before);
	if (index === -1) return null;
	return live.slice(0, index) + after + live.slice(index + before.length);
}

/**
 * Applies one agent edit request at the Suggest level: the change becomes an
 * inline suggestion with Accept and Reject; nothing applies yet. Answers the
 * contract shape `{status: 'suggested', suggestion: {...}}`, or `stale` when
 * the carried base hash no longer matches the live document.
 */
export async function applyAgentEdit(request: AgentEditRequest): Promise<Record<string, unknown>> {
	if (agentEditState.stopped) {
		addLogEntry(request.action, request.documentId, 'stopped', 'the Stop control is active');
		return { status: 'stopped', started: false };
	}
	const found = findDocument(request.documentId);
	if ('error' in found) {
		addLogEntry(request.action, request.documentId, 'error', found.error);
		return { error: found.error, documentId: request.documentId };
	}
	const { document } = found;
	const live = liveContentOf(request.documentId, document.content);
	const currentHash = await hashContent(live);
	// The carried base hash is the read basis of the agent. A mismatch means
	// the document changed since the agent read it: stale, nothing applied.
	if (request.baseHash && request.baseHash !== currentHash) {
		addLogEntry(request.action, request.documentId, 'stale', 'the base hash no longer matches');
		return { status: 'stale', baseHash: request.baseHash, currentHash };
	}
	if (request.before && !live.includes(request.before)) {
		addLogEntry(request.action, request.documentId, 'error', 'the before text was not found');
		return { error: 'before-not-found', action: request.action };
	}
	const baseHash = request.baseHash || currentHash;
	const suggestion: AgentSuggestion = {
		id: crypto.randomUUID(),
		action: request.action,
		documentId: request.documentId,
		documentName: document.name,
		before: request.before,
		after: request.after,
		baseHash,
		summary: summarize(request.action, document.name, request.before),
		status: 'pending',
		createdAt: Date.now()
	};
	agentEditState.suggestions.push(suggestion);
	refreshPendingCount();
	addLogEntry(request.action, request.documentId, 'suggested');
	return {
		status: 'suggested',
		suggestion: {
			id: suggestion.id,
			action: suggestion.action,
			summary: suggestion.summary,
			baseHash: suggestion.baseHash
		}
	};
}

/**
 * Applies one agent edit request directly (Collaborate level): one
 * attributed editor transaction with its own undo step on the live document.
 * The replace runs against the live content at apply time, so a keystroke
 * the user typed while the agent worked survives when the before text is
 * still present. Answers `{status: 'applied', baseHash, result}`, or `stale`
 * when the carried base hash no longer matches.
 */
export async function applyAgentEditDirect(
	request: AgentEditRequest
): Promise<Record<string, unknown>> {
	if (agentEditState.stopped) {
		addLogEntry(request.action, request.documentId, 'stopped', 'the Stop control is active');
		return { status: 'stopped', started: false };
	}
	const found = findDocument(request.documentId);
	if ('error' in found) {
		addLogEntry(request.action, request.documentId, 'error', found.error);
		return { error: found.error, documentId: request.documentId };
	}
	const { document } = found;
	await loadMarks(request.documentId, () => document.content);
	const adapter = agentEditorFor(request.documentId);
	if (request.baseHash) {
		const currentHash = await hashContent(liveContentOf(request.documentId, document.content));
		if (request.baseHash !== currentHash) {
			addLogEntry(request.action, request.documentId, 'stale', 'the base hash no longer matches');
			return { status: 'stale', baseHash: request.baseHash, currentHash };
		}
	}
	// Read the text again: the user can type while the hash is computed.
	const live = liveContentOf(request.documentId, document.content);
	let newContent: string;
	if (adapter) {
		const result = adapter.applyAgentTransaction(request.before, request.after);
		if (!result.ok) {
			addLogEntry(request.action, request.documentId, 'error', result.reason);
			return { error: result.reason ?? 'apply-failed', action: request.action };
		}
		newContent = result.content ?? live;
	} else {
		// No editor is active (Read mode): the model update is the transaction.
		const merged = mergedContent(live, request.before, request.after);
		if (merged === null) {
			addLogEntry(request.action, request.documentId, 'error', 'the before text was not found');
			return { error: 'before-not-found', action: request.action };
		}
		newContent = merged;
		filesStore.updateContent(request.documentId, newContent);
	}
	recordAgentEdit(request.documentId, live, newContent);
	const baseHash = await hashContent(newContent);
	agentEditState.lastChangeId = crypto.randomUUID();
	addLogEntry(request.action, request.documentId, 'applied');
	return { status: 'applied', baseHash, result: { documentId: request.documentId } };
}

/**
 * Accepts one inline suggestion. The change applies as one attributed editor
 * transaction and therefore one undo step. A suggestion whose base hash no
 * longer matches the live document is marked stale and cannot be applied.
 */
export async function acceptSuggestion(id: string): Promise<boolean> {
	const suggestion = agentEditState.suggestions.find((entry) => entry.id === id);
	if (!suggestion || suggestion.status !== 'pending') return false;
	const found = findDocument(suggestion.documentId);
	if ('error' in found) {
		suggestion.status = 'stale';
		refreshPendingCount();
		addLogEntry(suggestion.action, suggestion.documentId, 'stale', found.error);
		return false;
	}
	const { document } = found;
	await loadMarks(suggestion.documentId, () => document.content);
	const adapter = agentEditorFor(suggestion.documentId);
	const live = adapter ? adapter.liveContent() : document.content;
	// Re-check the base hash at accept time: the user may have typed since.
	const currentHash = await hashContent(live);
	if (suggestion.baseHash !== currentHash) {
		suggestion.status = 'stale';
		refreshPendingCount();
		addLogEntry(suggestion.action, suggestion.documentId, 'stale', 'the base hash changed');
		return false;
	}
	// A second activation can arrive while the hash is computed.
	if (suggestion.status !== 'pending') return false;
	if (liveContentOf(suggestion.documentId, document.content) !== live) {
		suggestion.status = 'stale';
		refreshPendingCount();
		addLogEntry(suggestion.action, suggestion.documentId, 'stale', 'the base hash changed');
		return false;
	}
	let accepted: string;
	if (adapter) {
		const result = adapter.applyAgentTransaction(suggestion.before, suggestion.after);
		if (!result.ok) {
			suggestion.status = 'stale';
			refreshPendingCount();
			addLogEntry(suggestion.action, suggestion.documentId, 'stale', result.reason);
			return false;
		}
		accepted = result.content ?? live;
	} else {
		const merged = mergedContent(live, suggestion.before, suggestion.after);
		if (merged === null) {
			suggestion.status = 'stale';
			refreshPendingCount();
			addLogEntry(suggestion.action, suggestion.documentId, 'stale', 'before-not-found');
			return false;
		}
		accepted = merged;
		filesStore.updateContent(suggestion.documentId, merged);
	}
	recordAgentEdit(suggestion.documentId, live, accepted);
	suggestion.status = 'accepted';
	agentEditState.lastChangeId = suggestion.id;
	refreshPendingCount();
	addLogEntry(suggestion.action, suggestion.documentId, 'accepted');
	return true;
}

/** Rejects one suggestion or closes a stale one. The document does not change. */
export function rejectSuggestion(id: string): boolean {
	const suggestion = agentEditState.suggestions.find((entry) => entry.id === id);
	if (!suggestion || (suggestion.status !== 'pending' && suggestion.status !== 'stale'))
		return false;
	suggestion.status = 'rejected';
	refreshPendingCount();
	addLogEntry(suggestion.action, suggestion.documentId, 'rejected');
	return true;
}

/**
 * The Stop control: refuses every call that did not start, closes the open
 * confirmations as refused and rejects the suggestions that wait. A call already running can still take effect; its
 * answer says that the outcome is unknown. The agent receives a typed
 * `stopped` answer on its next call (docs/AGENT-THREAT-MODEL.md, Stop row);
 * the native command agent_stop sets the server flag, called by the Stop
 * button.
 */
export function rejectQueuedAgentCalls(): void {
	agentEditState.stopped = true;
	for (const suggestion of agentEditState.suggestions) {
		if (suggestion.status === 'pending') {
			suggestion.status = 'rejected';
			addLogEntry(suggestion.action, suggestion.documentId, 'stopped');
		}
	}
	refusePendingConfirmations();
	refreshPendingCount();
}

/** Clears the Stop state, for example when the user starts a new session. */
export function resumeAgentCalls(): void {
	agentEditState.stopped = false;
}
