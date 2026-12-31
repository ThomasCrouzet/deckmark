<script lang="ts" module>
	import type { DocumentKind } from '#lib/document-kind.js';
	import type { EditMode } from '#lib/types.js';
	import type { EditorWidth } from '#lib/ui/editor-width.svelte.js';
	import { EDITOR } from '#lib/config.js';
	import type { MenuEntry, MenuItem } from './Menu.svelte';
	import { filesStore } from '#lib/files.svelte.js';
	import { spinnerStore } from '#lib/spinner.svelte.js';
	import { isDiskLinkingAvailable } from '#lib/disk-linking.js';
	import { keyboardStore } from '#lib/ui/keyboard.svelte.js';
	import { actionNameForId, dispatchAction } from '#lib/ui/dispatcher.js';
	import { themeStore } from '#lib/ui/theme.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import {
		Archive,
		Braces,
		Copy,
		CopyPlus,
		Download,
		FileOutput,
		FilePlus,
		Files,
		Focus,
		FolderOpen,
		HardDriveDownload,
		History,
		Keyboard,
		Layers,
		Link2,
		List,
		Moon,
		MoveHorizontal,
		Printer,
		Save,
		Search,
		Settings,
		Sun,
		Upload,
		Workflow
	} from '@lucide/svelte';

	/**
	 * Handlers and state of the shell commands. The page passes the same
	 * handlers to the command palette, so a menu item and the palette command
	 * with the same id run the same code.
	 */
	export type ShellCommands = {
		kind: DocumentKind;
		mode: EditMode;
		focusMode: boolean;
		tocVisible: boolean;
		/** The width preset in use, or null for a width set with the drag handle. */
		isActiveWidth: (width: EditorWidth) => boolean;
		onSetEditorWidth: (width: EditorWidth) => void;
		onNew: () => void;
		onImport: () => void;
		onEditOriginal: () => void;
		onEditCopy: () => void;
		onOpenLibrary: () => void;
		onOpenSnippets: () => void;
		onSaveSnippetSelection: () => void;
		onSaveSnippetFile: () => void;
		onOpenSearch: () => void;
		onOpenInFileSearch: () => void;
		onOpenOutline: () => void;
		onOpenHistory: () => void;
		onSave: () => void;
		onSaveAs: () => void;
		onSaveToDisk: () => void;
		onExport: () => void;
		onExportPDF: () => void;
		onExportHTML: () => void;
		onExportAll: () => void;
		onOpenSettings: () => void;
		onOpenWorkspaces: () => void;
		onOpenGraph: () => void;
		onToggleFocus: () => void;
		onToggleToc: () => void;
		onOpenPalette: () => void;
	};

	// The ids are the command palette ids. The availability rules are the
	// rules of the Actions view of the palette (CommandPalette.svelte,
	// `isAvailable` and the `enabled` callbacks).
	const NEEDS_DOCUMENT = new Set([
		'export-md',
		'export-pdf',
		'export-html',
		'search-in-file',
		'history',
		'save',
		'save-as',
		'save-disk',
		'edit-copy',
		'edit-original',
		'outline'
	]);

	function disabled(id: string, commands: ShellCommands): boolean {
		const active = filesStore.active;
		if (NEEDS_DOCUMENT.has(id) && !active) return true;
		if (id === 'export-all' && filesStore.library.length === 0) return true;
		if (id.startsWith('export-') && spinnerStore.visible) return true;
		if (id === 'edit-original')
			return !active || !(isDiskLinkingAvailable() || !!active.sourceFileId);
		if (id === 'snippet-save-selection' || id === 'snippet-save-file')
			return !active || (commands.kind !== 'note' && commands.kind !== 'code');
		return false;
	}

	// The palette hides these commands for a document that is not a note
	// (CommandPalette.svelte, `matches`). Focus mode is for notes in Read
	// mode only, as in 3.1.0.
	const NOTE_ONLY = new Set(['outline', 'search-in-file', 'graph', 'toc', 'focus', 'width']);

	function available(entry: MenuEntry, commands: ShellCommands): boolean {
		if (entry.kind === 'separator' || entry.kind === 'group') return true;
		if (entry.id === 'focus') return commands.kind === 'note' && commands.mode === 'read';
		return commands.kind === 'note' || !NOTE_ONLY.has(entry.id);
	}

	function item(
		commands: ShellCommands,
		id: string,
		label: string,
		icon: NonNullable<MenuItem['icon']>,
		onSelect: () => void,
		shortcutId?: string
	): MenuItem {
		const shortcut = shortcutId ? keyboardStore.label(shortcutId) : null;
		return {
			id,
			label,
			icon,
			...(shortcut ? { shortcut } : {}),
			disabled: disabled(id, commands),
			// The single execution path (issue #975): the menu dispatches
			// through the same dispatcher as the shortcuts, the palette, the
			// native menu and the agent bridge. The inline onSelect stays as
			// the transition fallback; the parity test fails on an exposed
			// registry action without a handler.
			onSelect: () => {
				void dispatchAction(actionNameForId(id)).catch(() => onSelect());
			}
		};
	}

	/** The "Save and export" group of the Actions view, in product order. */
	export function exportItems(commands: ShellCommands): MenuEntry[] {
		return [
			{ kind: 'group', id: 'group-export', label: t('actions.export') },
			item(commands, 'save', t('palette.save'), Save, commands.onSave, 'save'),
			item(commands, 'save-as', t('palette.saveAs'), CopyPlus, commands.onSaveAs, 'save-as'),
			...(isDiskLinkingAvailable()
				? [
						item(
							commands,
							'save-disk',
							t('palette.saveToDisk'),
							HardDriveDownload,
							commands.onSaveToDisk
						)
					]
				: []),
			{ kind: 'separator', id: 'sep-export-save' },
			item(commands, 'export-md', t('palette.download'), Download, commands.onExport, 'export-md'),
			item(
				commands,
				'export-pdf',
				t('palette.exportPdf'),
				Printer,
				commands.onExportPDF,
				'export-pdf'
			),
			item(commands, 'export-html', t('palette.exportHtml'), FileOutput, commands.onExportHTML),
			{ kind: 'separator', id: 'sep-export-all' },
			item(commands, 'export-all', t('palette.exportAll'), Files, commands.onExportAll),
			item(commands, 'backup', t('actions.backups'), Archive, commands.onOpenSettings)
		];
	}

	// The width commands of the palette (`width-*`), in the order of the
	// Settings width control and the More frame. The labels are the short
	// Settings labels.
	const WIDTHS = [
		['narrow', 'settings.widthNarrow'],
		['prose', 'settings.widthProse'],
		['medium', 'settings.widthMedium'],
		['wide', 'settings.widthWide'],
		['pdf', 'settings.widthPdf'],
		['full', 'settings.widthFull']
	] as const;

	function widthItem(commands: ShellCommands): MenuItem {
		const submenu: MenuItem[] = WIDTHS.map(([key, label]) => {
			const width = EDITOR.widthPresets[key];
			return {
				id: `width-${key}`,
				label: t(label),
				checked: commands.isActiveWidth(width),
				onSelect: () => commands.onSetEditorWidth(width)
			};
		});
		const current = submenu.find((entry) => entry.checked);
		return {
			id: 'width',
			label: t('settings.width'),
			icon: MoveHorizontal,
			...(current ? { meta: current.label } : {}),
			submenu
		};
	}

	/** Every group of the Actions view, then the theme and the command list. */
	export function moreItems(commands: ShellCommands): MenuEntry[] {
		const dark = themeStore.effective === 'dark';
		const entries: MenuEntry[] = [
			item(commands, 'new', t('documents.new'), FilePlus, commands.onNew, 'new'),
			item(commands, 'import', t('palette.importMd'), Upload, commands.onImport, 'import'),
			item(commands, 'open-local', t('palette.openLocalFile'), FolderOpen, commands.onImport),
			item(commands, 'edit-original', t('palette.editOriginal'), Link2, commands.onEditOriginal),
			item(commands, 'edit-copy', t('palette.editCopy'), Copy, commands.onEditCopy),
			item(commands, 'library', t('library.title'), Files, commands.onOpenLibrary),
			item(commands, 'snippets', t('snippets.open'), Braces, commands.onOpenSnippets),
			item(
				commands,
				'snippet-save-selection',
				t('snippets.saveSelection'),
				Braces,
				commands.onSaveSnippetSelection
			),
			item(
				commands,
				'snippet-save-file',
				t('snippets.saveFile'),
				Braces,
				commands.onSaveSnippetFile
			),
			item(
				commands,
				'search',
				t('palette.searchCrossFiles'),
				Search,
				commands.onOpenSearch,
				'search'
			),
			item(
				commands,
				'search-in-file',
				t('palette.searchInFile'),
				Search,
				commands.onOpenInFileSearch,
				'search-in-file'
			),
			item(commands, 'outline', t('navigation.outline'), List, commands.onOpenOutline),
			item(commands, 'history', t('palette.versionHistory'), History, commands.onOpenHistory),
			{ kind: 'separator', id: 'sep-more-export' },
			...exportItems(commands).filter(
				(entry) => entry.kind !== 'separator' && entry.kind !== 'group'
			),
			{ kind: 'separator', id: 'sep-more-workspace' },
			item(
				commands,
				'workspaces-open',
				t('palette.loadWorkspace'),
				Layers,
				commands.onOpenWorkspaces
			),
			item(commands, 'graph', t('palette.linksGraph'), Workflow, commands.onOpenGraph),
			item(
				commands,
				'focus',
				commands.focusMode ? t('palette.disableFocusMode') : t('palette.enableFocusMode'),
				Focus,
				commands.onToggleFocus,
				'focus'
			),
			item(
				commands,
				'toc',
				commands.tocVisible ? t('palette.hideToc') : t('palette.showToc'),
				List,
				commands.onToggleToc
			),
			widthItem(commands),
			item(
				commands,
				'theme-toggle',
				dark ? t('toolbar.switchToLight') : t('toolbar.switchToDark'),
				dark ? Sun : Moon,
				() => themeStore.set(dark ? 'light' : 'dark')
			),
			item(
				commands,
				'settings',
				t('palette.settings'),
				Settings,
				commands.onOpenSettings,
				'settings'
			),
			{ kind: 'separator', id: 'sep-more-all' },
			item(
				commands,
				'all-commands',
				t('actions.allCommands'),
				Keyboard,
				commands.onOpenPalette,
				'palette'
			)
		];
		return entries.filter((entry) => available(entry, commands));
	}
</script>

<script lang="ts">
	import Menu from './Menu.svelte';

	let {
		open = $bindable(false),
		anchor,
		commands,
		initialFocus = 'first'
	}: {
		open?: boolean;
		anchor: HTMLElement | null;
		commands: ShellCommands;
		initialFocus?: 'first' | 'last';
	} = $props();

	// Build the rows when the menu opens, so labels and states are current.
	const items = $derived(open ? moreItems(commands) : []);
</script>

<Menu
	bind:open
	{anchor}
	{items}
	{initialFocus}
	id="more-menu"
	label={t('actions.title')}
	placement="bottom-end"
	testid="more-menu"
/>
