import { render, waitFor, cleanup } from '@testing-library/svelte';
import { afterEach, beforeAll, it, expect, vi } from 'vitest';
import CommandPalette from './CommandPalette.svelte';
import { registerActionHandler, clearActionHandlers } from '#lib/ui/dispatcher.js';
import { notify } from '#lib/notify.svelte.js';
import { t } from '#lib/i18n/index.js';

beforeAll(() => {
	// jsdom does not implement scrollIntoView; the palette scrolls the
	// selected option into view.
	Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
	cleanup();
	clearActionHandlers();
	onToggleToc.mockClear();
	vi.restoreAllMocks();
});

const noop = () => {};
const onToggleToc = vi.fn();

/**
 * Renders the palette open, with the query prefilled and the selected
 * command submitted on open, so one registered handler runs.
 */
function renderPaletteSubmitting(initialQuery: string) {
	return render(CommandPalette, {
		kind: 'note',
		mode: 'wysiwyg',
		open: true,
		initialQuery,
		initialSubmit: true,
		onClose: noop,
		onCreate: async () => {},
		onNew: noop,
		onImport: noop,
		onExportMd: noop,
		onExportHtml: noop,
		onExportPdf: noop,
		onExportAll: noop,
		onSave: noop,
		onSaveAs: noop,
		onEditCopy: noop,
		onEditOriginal: noop,
		onSaveToDisk: noop,
		onToggleSidebar: noop,
		onSetMode: noop,
		onOpenSearch: noop,
		onOpenInFileSearch: noop,
		onSetEditorWidth: noop,
		onResetEditorWidth: noop,
		focusMode: false,
		onToggleFocus: noop,
		typewriterMode: false,
		onToggleTypewriter: noop,
		tocVisible: false,
		onToggleToc,
		onOpenDiskLinks: noop,
		onOpenWorkspaces: noop,
		onOpenSettings: noop,
		onOpenHistory: noop,
		onOpenGraph: noop,
		onOpenAi: noop,
		onOpenProperties: noop,
		onOpenComments: noop,
		onOpenExportProfiles: noop,
		onOpenLinkedBlocks: noop,
		onOpenSemantic: noop,
		onOpenCollection: noop,
		onOpenDocsCheck: noop,
		onOpenSnippets: noop,
		onSaveSnippetSelection: noop,
		onSaveSnippetFile: noop,
		onOpenDocsSite: noop,
		onPresent: noop,
		onAdvancedSource: noop
	});
}

it('shows a notification when a palette handler rejects', async () => {
	// Issue #975: a rejected handler runs no inline fallback and must not
	// vanish silently either: the error shows through the notification
	// mechanism of the app, with a translated text.
	registerActionHandler('toc', () => Promise.reject(new Error('boom')));
	const error = vi.spyOn(notify, 'error');
	renderPaletteSubmitting(t('palette.showToc'));
	await waitFor(() => {
		expect(error).toHaveBeenCalledWith(t('palette.commandFailed'));
	});
	// The inline run never happens: the prop callback stays untouched, so a
	// command that throws after a partial effect never runs twice.
	expect(onToggleToc).not.toHaveBeenCalled();
	expect(notify.toasts.some((toast) => toast.level === 'error')).toBe(true);
});
