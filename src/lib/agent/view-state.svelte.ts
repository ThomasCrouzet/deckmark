// The view state the agent observation tools report (issue #976).
//
// +page.svelte publishes the mode, the document kind and the Present mode
// here on every change; the observation handlers in handlers.ts read it.
// The module stays separate from the editor transaction state so the
// observation path stays read-only, and it carries no document content.

export const agentViewState = $state({
	/** The active edit mode: wysiwyg, source or read. */
	mode: 'read' as string,
	/** The kind of the active document: note, presentation, code, ... */
	kind: 'note' as string,
	/** True while Present mode runs. */
	presenting: false
});
