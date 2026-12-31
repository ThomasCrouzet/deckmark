// The app-shell action handlers of the single dispatcher (issue #975).
//
// src/routes/+page.svelte calls registerAppActionHandlers() at component init
// with its handler functions. The parity test calls the same function with
// mock handlers, so it can verify that every exposed registry action has a
// registered handler without mounting the app.
//
// The agent-side handlers (observation, edit transactions) register in
// src/lib/agent/handlers.ts at module import. Together the two modules cover
// every exposed action that routes to the running app; the six file tools are
// answered by the Rust MCP server directly.

import { EDITOR } from '#lib/config.js';
import type { DocumentKind } from '#lib/document-kind.js';
import { reportWarning } from '#lib/report.js';
import type { SnippetCapture } from '#lib/snippets.js';
import type { EditMode } from '#lib/types.js';
import type { EditorWidth } from '#lib/ui/editor-width.svelte.js';
import { registerActionHandler } from '#lib/ui/dispatcher.js';

/** The handler functions and stores the app shell registers. */
export interface AppActionHandlers {
	handleNew: () => void;
	handleNewPresentation: () => void;
	/** Creates one document of the kind directly, like the palette items. */
	handleCreate: (kind: DocumentKind) => Promise<void> | void;
	handleImport: () => Promise<void> | void;
	handleSave: () => Promise<void> | void;
	handleSaveAs: () => Promise<void> | void;
	handleSaveToDisk: () => Promise<void> | void;
	handleExport: () => void;
	handleExportPDF: () => Promise<void> | void;
	handleExportHTML: () => Promise<void> | void;
	handleExportAll: () => Promise<void> | void;
	handleEditOriginal: (id?: string) => Promise<void> | void;
	handleEditCopy: (id?: string) => void;
	/** Renames one document. Without a name, the handler asks for one. */
	handleRenameFile: (id: string, name?: string) => void | Promise<void>;
	/** Deletes one document after the in-app confirmation. */
	handleDeleteFile: (id: string, opts?: { confirmed?: boolean }) => void | Promise<void>;
	/** Moves one document onto the target row of the sidebar list. */
	handleMoveFile: (id: string, target: string) => void;
	toggleSidebar: () => void;
	requestMode: (mode: EditMode) => Promise<void> | void;
	presentationAction: (action: string) => void;
	openInFileSearch: () => void;
	openOutline: () => void;
	openSnippetPanel: (capture?: SnippetCapture | null) => void;
	snippetCapture: (source: 'selection' | 'file') => SnippetCapture | null;
	modals: {
		openPalette: () => void;
		openSettings: () => void;
		openSearch: () => void;
		openLibrary: () => void;
		openHistory: () => void;
		openGraph: () => void;
		openWorkspaces: () => void;
	};
	prefs: {
		toggleFocusMode: () => void;
		toggleToc: () => void;
	};
	filesStore: {
		readonly activeId: string | null;
		close: (id: string) => void;
	};
	editorWidth: {
		setEditorWidth: (width: EditorWidth) => void;
		resetEditorWidth: () => void;
		isActiveWidth: (width: EditorWidth) => boolean;
	};
	getKind: () => string;
	getMode: () => EditMode;
}

/**
 * Registers every app-shell action handler in the dispatcher. Called once at
 * component init in +page.svelte; called with mocks in the parity test.
 */
export function registerAppActionHandlers(h: AppActionHandlers): void {
	registerActionHandler('new', () => h.handleNew());
	// The palette items create the document directly; the handlers keep that
	// behavior instead of opening the type dialog that handleNew opens.
	registerActionHandler('new-note', () => void h.handleCreate('note'));
	registerActionHandler('new-presentation', () => void h.handleCreate('presentation'));
	registerActionHandler('import', () => void h.handleImport());
	registerActionHandler('open-local', () => void h.handleImport());
	registerActionHandler('save', () => void h.handleSave());
	registerActionHandler('save-as', () => void h.handleSaveAs());
	registerActionHandler('save-disk', () => void h.handleSaveToDisk());
	registerActionHandler('export-md', () => h.handleExport());
	registerActionHandler('export-pdf', () => void h.handleExportPDF());
	registerActionHandler('export-html', () => void h.handleExportHTML());
	registerActionHandler('export-all', () => void h.handleExportAll());
	registerActionHandler('export-zip', () => void h.handleExportAll());
	registerActionHandler('sidebar', () => h.toggleSidebar());
	registerActionHandler('mode-wysiwyg', () => void h.requestMode('wysiwyg'));
	registerActionHandler('mode-read', () => void h.requestMode('read'));
	registerActionHandler('mode-source', () => void h.requestMode('source'));
	registerActionHandler('palette', () => h.modals.openPalette());
	registerActionHandler('settings', () => h.modals.openSettings());
	registerActionHandler('search-documents', () => h.modals.openSearch());
	registerActionHandler('search-in-file', () => h.openInFileSearch());
	registerActionHandler('focus', () => {
		if (h.getKind() === 'note' && h.getMode() === 'read') h.prefs.toggleFocusMode();
	});
	registerActionHandler('presentation', () => h.presentationAction('present'));
	registerActionHandler('close-file', (params) => {
		const id =
			(params?.id as string | undefined) ??
			(params?.activeId as string | undefined) ??
			h.filesStore.activeId;
		if (!id) return { error: 'no-active-document' };
		h.filesStore.close(id);
		return { closed: id };
	});
	registerActionHandler('rename-file', (params) => {
		const id = (params?.id as string | undefined) ?? h.filesStore.activeId;
		if (id) void h.handleRenameFile(id, params?.name as string | undefined);
	});
	registerActionHandler('delete-file', (params) => {
		const id = (params?.id as string | undefined) ?? h.filesStore.activeId;
		if (!id) return;
		// The agent path arrives only after the server confirmation round trip
		// (docs/MCP.md, Levels and consent), so it deletes without a second prompt;
		// the user path keeps its own confirmation prompt.
		const agentPath = Boolean(params?._agentClient);
		void h.handleDeleteFile(id, { confirmed: agentPath });
	});
	for (const moveAction of ['move-up', 'move-down'] as const) {
		registerActionHandler(moveAction, (params) => {
			const id = params?.id as string | undefined;
			const target = params?.target as string | undefined;
			if (!id || !target) return { error: 'missing-move-params', action: moveAction };
			h.handleMoveFile(id, target);
			return { moved: id, target, direction: moveAction };
		});
	}
	registerActionHandler('outline', () => h.openOutline());
	registerActionHandler('library', () => h.modals.openLibrary());
	registerActionHandler('snippets', () => h.openSnippetPanel());
	registerActionHandler('snippet-save-selection', () => {
		const capture = h.snippetCapture('selection');
		if (capture) h.openSnippetPanel(capture);
	});
	registerActionHandler('snippet-save-file', () => {
		const capture = h.snippetCapture('file');
		if (capture) h.openSnippetPanel(capture);
	});
	registerActionHandler('backup', () => h.modals.openSettings());
	registerActionHandler(
		'edit-original',
		(params) => void h.handleEditOriginal(params?.id as string | undefined)
	);
	registerActionHandler('edit-copy', (params) =>
		h.handleEditCopy(params?.id as string | undefined)
	);
	registerActionHandler('history', () => h.modals.openHistory());
	registerActionHandler('graph', () => h.modals.openGraph());
	registerActionHandler('workspaces-open', () => h.modals.openWorkspaces());
	registerActionHandler('toc', () => h.prefs.toggleToc());
	registerActionHandler('report-problem', () => {
		// The palette item opened Settings before it emitted the event, with a
		// delay that lets the dialog mount; the handler keeps that exact order.
		h.modals.openSettings();
		setTimeout(() => window.dispatchEvent(new CustomEvent('mdsh:report-problem')), 500);
	});
	registerActionHandler('open-wiki-link', () => {
		window.dispatchEvent(new CustomEvent('mdsh:open-wiki-link'));
	});
	for (const preset of ['prose', 'narrow', 'pdf', 'medium', 'wide', 'full'] as const) {
		registerActionHandler(`width-${preset}`, () =>
			h.editorWidth.setEditorWidth(EDITOR.widthPresets[preset])
		);
	}
	registerActionHandler('width-reset', () => h.editorWidth.resetEditorWidth());
	// The width submenu parent of the More menu. Without a preset it reports
	// the active preset; with one it sets the width, like the width-* items.
	registerActionHandler('width', (params) => {
		const preset = params?.preset as string | undefined;
		if (preset && preset in EDITOR.widthPresets) {
			h.editorWidth.setEditorWidth(EDITOR.widthPresets[preset as keyof typeof EDITOR.widthPresets]);
			return { set: preset };
		}
		const active = (
			Object.keys(EDITOR.widthPresets) as Array<keyof typeof EDITOR.widthPresets>
		).find((key) => h.editorWidth.isActiveWidth(EDITOR.widthPresets[key]));
		return { preset: active ?? 'custom' };
	});

	registerNativeMenuActionHandlers();
}

/**
 * Registers the native menu window controls and edit commands (issue #975).
 * The native menu routes these through onMenuAction like every other item;
 * the handlers keep the exact native behavior that desktop-shell.ts had
 * inline before the single dispatcher existed. The Tauri imports stay
 * dynamic and run only when a handler is called on the desktop shell.
 * Exported on its own so the desktop-shell tests wire the full path.
 */
export function registerNativeMenuActionHandlers(): void {
	registerActionHandler('quit', async () => {
		const { invoke } = await import('@tauri-apps/api/core');
		await invoke('desktop_request_quit');
	});
	registerActionHandler('close-window', async () => {
		// The window close lives in #lib/desktop-shell.js because the web
		// edition aliases that module to a stub; a direct
		// `@tauri-apps/api/window` import here would leak the native bridge
		// into the web artifacts (scripts/check-edition-boundaries.mjs).
		const { closeAppWindow } = await import('#lib/desktop-shell.js');
		await closeAppWindow();
		return { closed: true };
	});
	for (const command of ['undo', 'redo'] as const) {
		registerActionHandler(command, () => {
			const target = document.activeElement;
			if (!target) return;
			const event = new InputEvent('beforeinput', {
				inputType: command === 'redo' ? 'historyRedo' : 'historyUndo',
				bubbles: true,
				cancelable: true
			});
			if (target.dispatchEvent(event)) document.execCommand(command);
		});
	}
	for (const command of ['cut', 'copy', 'paste', 'select-all'] as const) {
		registerActionHandler(command, () => {
			const ok = document.execCommand(command === 'select-all' ? 'selectAll' : command);
			if (!ok) {
				reportWarning(`desktop menu action "${command}"`, new Error('Edit command was rejected'));
			}
		});
	}
}
