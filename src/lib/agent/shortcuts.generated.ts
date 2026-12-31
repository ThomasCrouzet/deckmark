// Generated from src/lib/agent/registry.ts by scripts/export-agent-registry.mjs.
// Edit the registry, then run node scripts/export-agent-registry.mjs --write.
// The boot graph reads this projection so the full registry stays lazy.

import type { MessageKey } from '#lib/i18n/index.js';

export interface GeneratedShortcut {
	id: string;
	action: string;
	label: MessageKey;
	key: string;
	shift: boolean;
	shortcut: string;
	document: boolean;
}

export const generatedShortcuts: GeneratedShortcut[] = [
	{
		id: 'new',
		action: 'new',
		label: 'palette.newFile',
		key: 'n',
		shift: false,
		shortcut: '⌘N',
		document: false
	},
	{
		id: 'import',
		action: 'import',
		label: 'palette.importMd',
		key: 'o',
		shift: false,
		shortcut: '⌘O',
		document: false
	},
	{
		id: 'save',
		action: 'save',
		label: 'palette.save',
		key: 's',
		shift: false,
		shortcut: '⌘S',
		document: true
	},
	{
		id: 'save-as',
		action: 'save-as',
		label: 'palette.saveAs',
		key: 's',
		shift: true,
		shortcut: '⌘⇧S',
		document: true
	},
	{
		id: 'export-md',
		action: 'export-md',
		label: 'palette.download',
		key: 'e',
		shift: true,
		shortcut: '⌘⇧E',
		document: true
	},
	{
		id: 'export-pdf',
		action: 'export-pdf',
		label: 'palette.exportPdf',
		key: 'p',
		shift: false,
		shortcut: '⌘P',
		document: true
	},
	{
		id: 'sidebar',
		action: 'sidebar',
		label: 'toolbar.panel',
		key: 'x',
		shift: true,
		shortcut: '⌘⇧X',
		document: false
	},
	{
		id: 'mode-wysiwyg',
		action: 'mode-wysiwyg',
		label: 'toolbar.modeEdit',
		key: 'y',
		shift: true,
		shortcut: '⌘⇧Y',
		document: true
	},
	{
		id: 'mode-read',
		action: 'mode-read',
		label: 'toolbar.modeRead',
		key: 'r',
		shift: false,
		shortcut: '⌘R',
		document: true
	},
	{
		id: 'mode-source',
		action: 'mode-source',
		label: 'toolbar.modeSource',
		key: '/',
		shift: false,
		shortcut: '⌘/',
		document: true
	},
	{
		id: 'palette',
		action: 'palette',
		label: 'toolbar.commands',
		key: 'p',
		shift: true,
		shortcut: '⌘⇧P',
		document: false
	},
	{
		id: 'settings',
		action: 'settings',
		label: 'palette.settings',
		key: ',',
		shift: false,
		shortcut: '⌘,',
		document: false
	},
	{
		id: 'search',
		action: 'search-documents',
		label: 'palette.searchCrossFiles',
		key: 'f',
		shift: true,
		shortcut: '⌘⇧F',
		document: false
	},
	{
		id: 'search-in-file',
		action: 'search-in-file',
		label: 'palette.searchInFile',
		key: 'f',
		shift: false,
		shortcut: '⌘F',
		document: true
	},
	{
		id: 'focus',
		action: 'focus',
		label: 'settings.focusMode',
		key: '.',
		shift: true,
		shortcut: '⌘⇧.',
		document: false
	},
	{
		id: 'presentation',
		action: 'presentation',
		label: 'slides.presentActive',
		key: 'l',
		shift: true,
		shortcut: '⌘⇧L',
		document: true
	},
	{
		id: 'close-file',
		action: 'close-file',
		label: 'palette.closeFile',
		key: 'w',
		shift: false,
		shortcut: '⌘W',
		document: true
	}
];
