// The editor bridge of the live collaboration link (issue #976,
// agent-protocol.md sections 4 and 5).
//
// The active editor registers one adapter here when it mounts (Edit mode:
// ProseMirror in Editor.svelte, Source mode: CodeMirror in
// SourceEditor.svelte). The agent edit handlers apply their changes through
// the adapter, so an agent edit is one attributed editor transaction with
// its own undo step on the live document, and the user can keep typing at
// the same time. When no editor is active for the document (Read mode), the
// edit handlers fall back to the document model.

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
}

let active: AgentEditorAdapter | null = null;

/**
 * Registers the adapter of the mounted editor. Returns the unregister
 * function; the editor calls it when it unmounts.
 */
export function registerAgentEditor(adapter: AgentEditorAdapter): () => void {
	active = adapter;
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
