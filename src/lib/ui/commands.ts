import { generatedShortcuts } from '#lib/agent/shortcuts.generated.js';
import type { MessageKey } from '#lib/i18n/index.js';

// Shared metadata for shortcuts, the command palette, and shortcut help.
// The action registry is the single source: this file reads the generated
// projection of its shortcut metadata, so the full registry stays out of the
// startup bundle. The parity test asserts the projection matches the registry.
// A shortcut id without projection metadata fails the module load.

const SHORTCUT_IDS = [
	'new',
	'import',
	'save',
	'save-as',
	'export-md',
	'export-pdf',
	'sidebar',
	'mode-wysiwyg',
	'mode-read',
	'mode-source',
	'palette',
	'settings',
	'search',
	'search-in-file',
	'focus',
	'presentation',
	'close-file'
] as const;

const byId = new Map(generatedShortcuts.map((entry) => [entry.id, entry]));

export const coreCommands = SHORTCUT_IDS.map((id) => {
	const entry = byId.get(id);
	if (!entry) {
		throw new Error(`The registry has no shortcut metadata for the command ${id}.`);
	}
	return {
		id,
		label: entry.label,
		key: entry.key,
		shift: entry.shift,
		shortcut: entry.shortcut,
		document: entry.document
	};
}) satisfies {
	id: string;
	label: MessageKey;
	key: string;
	shift: boolean;
	shortcut: string;
	document: boolean;
}[];

export function normalizeCommandSearch(value: string): string {
	return value
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLocaleLowerCase();
}
