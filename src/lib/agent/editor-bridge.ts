// The editor bridge of the live collaboration link (issue #976,
// docs/CONNECT-YOUR-AGENT.md).
//
// The active editor registers one adapter here when it mounts (Edit mode:
// ProseMirror in Editor.svelte, Source mode: CodeMirror in
// SourceEditor.svelte). The agent edit handlers apply their changes through
// the adapter, so an agent edit is one attributed editor transaction with
// its own undo step on the live document, and the user can keep typing at
// the same time. When no editor is active for the document (Read mode), the
// edit handlers fall back to the document model.

import type { AgentMark } from './marks';

export interface AgentEditorAdapter {
	/** The document this editor shows. */
	readonly documentId: string;
	/** The editor surface: wysiwyg (ProseMirror) or source (CodeMirror). */
	readonly mode: 'wysiwyg' | 'source';
	/** The live content of the editor right now. */
	liveContent(): string;
	/**
	 * Applies one agent edit as one attributed editor transaction with its
	 * own undo step. Replaces the first occurrence of `before` with `after`
	 * in the live content. Returns the new live content, or a reason when
	 * the before text is not found.
	 */
	applyAgentTransaction(
		before: string,
		after: string
	): { ok: boolean; content?: string; reason?: string };
	/**
	 * Shows the agent text and the waiting change of `content` (issue #1031).
	 * Returns false when the waiting change has no visible place here.
	 */
	showAgentText(
		content: string,
		marks: readonly AgentMark[],
		preview: AgentPreview | null
	): boolean;
	/** Scrolls to one range of `content` and puts the caret at its start. */
	revealAgentText(content: string, range: AgentMark): boolean;
}

/** One waiting change: `after` replaces the range. */
export interface AgentPreview extends AgentMark {
	readonly after: string;
}

let active: AgentEditorAdapter | null = null;
const listeners = new Set<() => void>();

/** Calls `listener` when another editor becomes active. */
export function onAgentEditorChange(listener: () => void): () => void {
	listeners.add(listener);
	return () => void listeners.delete(listener);
}

/**
 * The source of the recent text changes of a document. The editors write it,
 * and the agent marks read it. An editor publishes its text with a delay, and
 * the user can type again in that time. So the origin stays valid for longer
 * than that delay, and no reader consumes it. No origin means that the change
 * came from outside.
 */
const textOrigins = new Map<string, { origin: TextOrigin; until: number }>();
/** Longer than the publish delay of each editor, which is below 1.5 s. */
const ORIGIN_MS = 2500;

export type TextOrigin = 'typed' | 'history';

export function noteTextOrigin(documentId: string, origin: TextOrigin): void {
	const recent = textOrigin(documentId);
	textOrigins.set(documentId, {
		origin: recent === 'history' ? recent : origin,
		until: performance.now() + ORIGIN_MS
	});
}

export function textOrigin(documentId: string): TextOrigin | null {
	const entry = textOrigins.get(documentId);
	return entry && performance.now() < entry.until ? entry.origin : null;
}

export function clearTextOrigin(documentId: string): void {
	textOrigins.delete(documentId);
}

/**
 * Registers the adapter of the mounted editor. Returns the unregister
 * function; the editor calls it when it unmounts.
 */
export function registerAgentEditor(adapter: AgentEditorAdapter): () => void {
	active = adapter;
	for (const listener of listeners) listener();
	return () => {
		if (active === adapter) active = null;
	};
}

/** The adapter of the mounted editor, when one is active. */
export function activeAgentEditor(): AgentEditorAdapter | null {
	return active;
}

/** The adapter of the editor that shows one document, when it is active. */
export function agentEditorFor(documentId: string): AgentEditorAdapter | null {
	return active && active.documentId === documentId ? active : null;
}
