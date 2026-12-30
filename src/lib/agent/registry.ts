// The agent action registry: the single typed source for every user action.
//
// Menus, the command palette, shortcuts and the MCP server read this registry.
// Each action carries its parameter schema, result schema, category, risk
// class, and the agent decision. The parity test in registry.test.ts fails
// when a surface action has no registry entry or no agent decision.
//
// Risk classes:
// - read: observes state, changes nothing.
// - write: changes document or app state. At the Suggest level the app shows
//   a proposal; at the Collaborate level it applies with attribution.
// - always-confirm: the app asks the user at every level. Delete or trash,
//   git commit, overwrite a file outside DeckMark, restore a backup.
// - forbidden: never available to agents at any level.

import type { MessageKey } from '#lib/i18n/index.js';

export type RiskClass = 'read' | 'write' | 'always-confirm' | 'forbidden';
export type AgentStatus = 'exposed' | 'excluded' | 'pending';
export type ActionCategory =
	| 'document'
	| 'editing'
	| 'export'
	| 'view'
	| 'navigation'
	| 'library'
	| 'slides'
	| 'project'
	| 'git'
	| 'backup'
	| 'settings'
	| 'observation'
	| 'system';
export type ActionSurface = 'shortcut' | 'palette' | 'menu' | 'desktop-menu' | 'toolbar' | 'mcp';

export interface AgentDecision {
	status: AgentStatus;
	/** Written reason. Required for excluded and pending. */
	reason: string;
	/** The issue that owns a pending decision. */
	issue?: number;
}

export interface ShortcutMeta {
	label: MessageKey;
	key: string;
	shift: boolean;
	shortcut: string;
	document: boolean;
}

export interface RegistryAction {
	/** Unique action name. MCP tools generated from the registry use it. */
	name: string;
	/** Agent-facing description. English, short sentences. */
	description: string;
	category: ActionCategory;
	risk: RiskClass;
	/** JSON schema object for the parameters. */
	params: Record<string, unknown>;
	/** JSON schema object for the result. */
	result: Record<string, unknown>;
	agent: AgentDecision;
	/** Surfaces that reach this action. */
	surfaces: ActionSurface[];
	/** Shortcut metadata when a shortcut reaches this action. */
	shortcut?: ShortcutMeta;
}

const NO_PARAMS: Record<string, unknown> = {
	type: 'object',
	properties: {},
	additionalProperties: false
};
const OK_RESULT: Record<string, unknown> = { type: 'object' };

const exposed = (reason: string): AgentDecision => ({ status: 'exposed', reason });
const excluded = (reason: string): AgentDecision => ({ status: 'excluded', reason });

/** Document path parameter shared by the file tools. */
const PATH_PARAM = { path: { type: 'string' } };

/**
 * Every user action, in registry order. A new action needs one entry here
 * and an agent decision before it can reach a menu, the palette, a shortcut
 * or the MCP server.
 */
export const actionRegistry: RegistryAction[] = [
	// File tools of the MCP server. Their names are the tool contract of
	// cli/mcp.test.ts. They work when the app is closed.
	{
		name: 'list_files',
		description: 'List files under the approved roots.',
		category: 'observation',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Read-only listing inside the approved roots.'),
		surfaces: ['mcp']
	},
	{
		name: 'read_file',
		description: 'Read one text file. Images and PDFs return metadata only.',
		category: 'observation',
		risk: 'read',
		params: {
			type: 'object',
			properties: PATH_PARAM,
			required: ['path'],
			additionalProperties: false
		},
		result: OK_RESULT,
		agent: exposed('Read-only read inside the approved roots. Sensitive paths stay excluded.'),
		surfaces: ['mcp']
	},
	{
		name: 'search',
		description: 'Search text under the approved roots. Returns path and line.',
		category: 'observation',
		risk: 'read',
		params: {
			type: 'object',
			properties: {
				query: { type: 'string' },
				path: { type: 'string' },
				limit: { type: 'integer', minimum: 1, maximum: 100 }
			},
			required: ['query'],
			additionalProperties: false
		},
		result: OK_RESULT,
		agent: exposed('Read-only search inside the approved roots.'),
		surfaces: ['mcp']
	},
	{
		name: 'check',
		description: 'Report missing wiki targets and malformed front matter.',
		category: 'observation',
		risk: 'read',
		params: { type: 'object', properties: PATH_PARAM, additionalProperties: false },
		result: OK_RESULT,
		agent: exposed('Read-only diagnostic inside the approved roots.'),
		surfaces: ['mcp']
	},
	{
		name: 'project_metadata',
		description: 'Report document counts, kinds and bytes.',
		category: 'observation',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Read-only counts inside the approved roots.'),
		surfaces: ['mcp']
	},
	{
		name: 'propose_patch',
		description: 'Validate a proposed before/after replacement. Never writes the file.',
		category: 'editing',
		risk: 'write',
		params: {
			type: 'object',
			properties: {
				path: { type: 'string' },
				before: { type: 'string' },
				after: { type: 'string' }
			},
			required: ['path', 'before', 'after'],
			additionalProperties: false
		},
		result: OK_RESULT,
		agent: exposed('A proposal only. The user accepts or rejects it in the app.'),
		surfaces: ['mcp']
	},

	// Observation tools of the running app (issue #976).
	{
		name: 'current_document',
		description: 'Return the open document: name, kind, mode and content.',
		category: 'observation',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Observes the open document. Changes nothing.'),
		surfaces: ['mcp']
	},
	{
		name: 'selection',
		description: 'Return the current editor selection.',
		category: 'observation',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Observes the selection. Changes nothing.'),
		surfaces: ['mcp']
	},
	{
		name: 'open_documents',
		description: 'List the open documents with their save state.',
		category: 'observation',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Observes the open documents. Changes nothing.'),
		surfaces: ['mcp']
	},
	{
		name: 'view_state',
		description: 'Return the view state: mode, split view, current slide, Present mode.',
		category: 'observation',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Observes the view state. Changes nothing.'),
		surfaces: ['mcp']
	},
	{
		name: 'unsaved_changes',
		description: 'Report documents with unsaved changes.',
		category: 'observation',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Observes the save state. Changes nothing.'),
		surfaces: ['mcp']
	},
	{
		name: 'notifications',
		description: 'Return the errors and messages shown on screen.',
		category: 'observation',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Observes the notifications. Changes nothing.'),
		surfaces: ['mcp']
	},

	// Shortcut commands. The shortcut metadata lives here; commands.ts reads it.
	{
		name: 'new',
		description: 'Create a new document.',
		category: 'document',
		risk: 'write',
		params: { type: 'object', properties: { kind: { type: 'string' }, name: { type: 'string' } } },
		result: OK_RESULT,
		agent: exposed('Creates a document. At Suggest the user accepts first.'),
		surfaces: ['shortcut', 'palette', 'menu', 'desktop-menu'],
		shortcut: { label: 'palette.newFile', key: 'n', shift: false, shortcut: '⌘N', document: false }
	},
	{
		name: 'import',
		description: 'Import a Markdown file into DeckMark.',
		category: 'document',
		risk: 'write',
		params: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
		result: OK_RESULT,
		agent: exposed('Imports a file the user can see.'),
		surfaces: ['shortcut', 'palette', 'menu', 'desktop-menu'],
		shortcut: { label: 'palette.importMd', key: 'o', shift: false, shortcut: '⌘O', document: false }
	},
	{
		name: 'save',
		description: 'Save the active document.',
		category: 'document',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Saves the active document.'),
		surfaces: ['shortcut', 'palette', 'menu', 'desktop-menu'],
		shortcut: { label: 'palette.save', key: 's', shift: false, shortcut: '⌘S', document: true }
	},
	{
		name: 'save-as',
		description: 'Save the active document under a new name.',
		category: 'document',
		risk: 'write',
		params: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
		result: OK_RESULT,
		agent: exposed('Saves a copy with a new name.'),
		surfaces: ['shortcut', 'palette', 'menu', 'desktop-menu'],
		shortcut: { label: 'palette.saveAs', key: 's', shift: true, shortcut: '⌘⇧S', document: true }
	},
	{
		name: 'export-md',
		description: 'Export the active document as Markdown.',
		category: 'export',
		risk: 'write',
		params: { type: 'object', properties: { path: { type: 'string' } } },
		result: OK_RESULT,
		agent: exposed('Exports a file the user can see. At Suggest the user accepts first.'),
		surfaces: ['shortcut', 'palette', 'menu', 'desktop-menu'],
		shortcut: { label: 'palette.download', key: 'e', shift: true, shortcut: '⌘⇧E', document: true }
	},
	{
		name: 'export-pdf',
		description: 'Export the active document as PDF.',
		category: 'export',
		risk: 'write',
		params: { type: 'object', properties: { path: { type: 'string' } } },
		result: OK_RESULT,
		agent: exposed('Exports a file the user can see. At Suggest the user accepts first.'),
		surfaces: ['shortcut', 'palette', 'menu', 'desktop-menu'],
		shortcut: { label: 'palette.exportPdf', key: 'p', shift: false, shortcut: '⌘P', document: true }
	},
	{
		name: 'sidebar',
		description: 'Show or hide the sidebar.',
		category: 'view',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Changes the view state only.'),
		surfaces: ['shortcut', 'palette'],
		shortcut: { label: 'toolbar.panel', key: 'x', shift: true, shortcut: '⌘⇧X', document: false }
	},
	{
		name: 'mode-wysiwyg',
		description: 'Set the editor to the visual mode.',
		category: 'view',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Changes the view state only.'),
		surfaces: ['shortcut', 'palette'],
		shortcut: { label: 'toolbar.modeEdit', key: 'y', shift: true, shortcut: '⌘⇧Y', document: true }
	},
	{
		name: 'mode-read',
		description: 'Set the editor to the read mode.',
		category: 'view',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Changes the view state only.'),
		surfaces: ['shortcut', 'palette'],
		shortcut: { label: 'toolbar.modeRead', key: 'r', shift: false, shortcut: '⌘R', document: true }
	},
	{
		name: 'mode-source',
		description: 'Set the editor to the source mode.',
		category: 'view',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Changes the view state only.'),
		surfaces: ['shortcut', 'palette'],
		shortcut: {
			label: 'toolbar.modeSource',
			key: '/',
			shift: false,
			shortcut: '⌘/',
			document: true
		}
	},
	{
		name: 'palette',
		description: 'Open the command palette.',
		category: 'view',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Changes the view state only. The agent calls actions directly.'),
		surfaces: ['shortcut', 'menu'],
		shortcut: { label: 'toolbar.commands', key: 'p', shift: true, shortcut: '⌘⇧P', document: false }
	},
	{
		name: 'settings',
		description: 'Open the settings panel.',
		category: 'settings',
		risk: 'write',
		params: { type: 'object', properties: { section: { type: 'string' } } },
		result: OK_RESULT,
		agent: exposed('Opens settings. The Agents section stays forbidden (see agents-panel).'),
		surfaces: ['shortcut', 'palette', 'menu', 'desktop-menu'],
		shortcut: { label: 'palette.settings', key: ',', shift: false, shortcut: '⌘,', document: false }
	},
	{
		name: 'search-documents',
		description: 'Search across the open documents.',
		category: 'navigation',
		risk: 'read',
		params: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
		result: OK_RESULT,
		agent: exposed('Read-only search across open documents.'),
		surfaces: ['shortcut', 'palette', 'menu'],
		shortcut: {
			label: 'palette.searchCrossFiles',
			key: 'f',
			shift: true,
			shortcut: '⌘⇧F',
			document: false
		}
	},
	{
		name: 'search-in-file',
		description: 'Search inside the active document.',
		category: 'navigation',
		risk: 'read',
		params: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
		result: OK_RESULT,
		agent: exposed('Read-only search inside the active document.'),
		surfaces: ['shortcut', 'palette', 'menu'],
		shortcut: {
			label: 'palette.searchInFile',
			key: 'f',
			shift: false,
			shortcut: '⌘F',
			document: true
		}
	},
	{
		name: 'focus',
		description: 'Turn the focus mode on or off.',
		category: 'view',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Changes the view state only.'),
		surfaces: ['shortcut', 'palette', 'menu'],
		shortcut: {
			label: 'settings.focusMode',
			key: '.',
			shift: true,
			shortcut: '⌘⇧.',
			document: false
		}
	},
	{
		name: 'presentation',
		description: 'Start or navigate Present mode for the active deck.',
		category: 'slides',
		risk: 'write',
		params: { type: 'object', properties: { slide: { type: 'integer' } } },
		result: OK_RESULT,
		agent: exposed('Controls Present mode. The user sees each step.'),
		surfaces: ['shortcut', 'palette'],
		shortcut: {
			label: 'slides.presentActive',
			key: 'l',
			shift: true,
			shortcut: '⌘⇧L',
			document: true
		}
	},
	{
		name: 'close-file',
		description: 'Close the active document.',
		category: 'document',
		risk: 'write',
		params: { type: 'object', properties: { id: { type: 'string' } } },
		result: OK_RESULT,
		agent: exposed('Closes a document. Unsaved changes still guard the close.'),
		surfaces: ['shortcut', 'palette', 'menu', 'desktop-menu'],
		shortcut: { label: 'palette.closeFile', key: 'w', shift: false, shortcut: '⌘W', document: true }
	},

	// Palette and menu actions without a shortcut.
	{
		name: 'outline',
		description: 'Return the outline of the active document.',
		category: 'navigation',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Read-only outline data.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'library',
		description: 'Open the library panel.',
		category: 'library',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Read-only library data.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'snippets',
		description: 'Open the snippets panel.',
		category: 'library',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Read-only snippet data.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'snippet-save-selection',
		description: 'Save the current selection as a snippet.',
		category: 'library',
		risk: 'write',
		params: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
		result: OK_RESULT,
		agent: exposed('Creates a snippet. At Suggest the user accepts first.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'snippet-save-file',
		description: 'Save the active document as a snippet.',
		category: 'library',
		risk: 'write',
		params: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
		result: OK_RESULT,
		agent: exposed('Creates a snippet. At Suggest the user accepts first.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'backup',
		description: 'Open the backup section of the settings.',
		category: 'backup',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Read-only backup status.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'delete-welcome',
		description: 'Delete the welcome document.',
		category: 'document',
		risk: 'always-confirm',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Delete needs the in-app confirmation at every level.'),
		surfaces: ['palette']
	},
	{
		name: 'delete-file',
		description: 'Delete a document or move it to trash.',
		category: 'document',
		risk: 'always-confirm',
		params: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
		result: OK_RESULT,
		agent: exposed('Delete needs the in-app confirmation at every level.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'new-note',
		description: 'Create a new note.',
		category: 'document',
		risk: 'write',
		params: { type: 'object', properties: { name: { type: 'string' } } },
		result: OK_RESULT,
		agent: exposed('Creates a document. At Suggest the user accepts first.'),
		surfaces: ['palette']
	},
	{
		name: 'new-presentation',
		description: 'Create a new presentation.',
		category: 'document',
		risk: 'write',
		params: { type: 'object', properties: { name: { type: 'string' } } },
		result: OK_RESULT,
		agent: exposed('Creates a document. At Suggest the user accepts first.'),
		surfaces: ['palette']
	},
	{
		name: 'open-local',
		description: 'Open a local file.',
		category: 'document',
		risk: 'write',
		params: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
		result: OK_RESULT,
		agent: exposed('Opens a file the user can see.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'edit-original',
		description: 'Edit the original linked file.',
		category: 'document',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Edits the linked file. At Suggest the user accepts first.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'edit-copy',
		description: 'Edit a copy of the linked file.',
		category: 'document',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Edits a copy. At Suggest the user accepts first.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'import-dir',
		description: 'Import a folder into DeckMark.',
		category: 'document',
		risk: 'write',
		params: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
		result: OK_RESULT,
		agent: exposed('Imports files the user can see.'),
		surfaces: ['palette']
	},
	{
		name: 'save-disk',
		description: 'Save the active document to a file on disk.',
		category: 'document',
		risk: 'always-confirm',
		params: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
		result: OK_RESULT,
		agent: exposed('Overwrites a file outside DeckMark. The app asks the user at every level.'),
		surfaces: ['palette', 'menu', 'desktop-menu']
	},
	{
		name: 'rename-file',
		description: 'Rename a document.',
		category: 'document',
		risk: 'write',
		params: {
			type: 'object',
			properties: { id: { type: 'string' }, name: { type: 'string' } },
			required: ['id', 'name']
		},
		result: OK_RESULT,
		agent: exposed('Renames a document. At Suggest the user accepts first.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'move-up',
		description: 'Move a document one row up in the sidebar list.',
		category: 'document',
		risk: 'write',
		params: {
			type: 'object',
			properties: { id: { type: 'string' }, target: { type: 'string' } },
			required: ['id', 'target']
		},
		result: OK_RESULT,
		agent: exposed('Reorders the sidebar list. At Suggest the user accepts first.'),
		surfaces: ['menu', 'shortcut']
	},
	{
		name: 'move-down',
		description: 'Move a document one row down in the sidebar list.',
		category: 'document',
		risk: 'write',
		params: {
			type: 'object',
			properties: { id: { type: 'string' }, target: { type: 'string' } },
			required: ['id', 'target']
		},
		result: OK_RESULT,
		agent: exposed('Reorders the sidebar list. At Suggest the user accepts first.'),
		surfaces: ['menu', 'shortcut']
	},
	{
		name: 'export-html',
		description: 'Export the active document as HTML.',
		category: 'export',
		risk: 'write',
		params: { type: 'object', properties: { path: { type: 'string' } } },
		result: OK_RESULT,
		agent: exposed('Exports a file the user can see. At Suggest the user accepts first.'),
		surfaces: ['palette', 'menu', 'desktop-menu']
	},
	{
		name: 'export-all',
		description: 'Export all open documents.',
		category: 'export',
		risk: 'write',
		params: { type: 'object', properties: { path: { type: 'string' } } },
		result: OK_RESULT,
		agent: exposed('Exports files the user can see. At Suggest the user accepts first.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'export-open',
		description: 'Export the open documents as one archive.',
		category: 'export',
		risk: 'write',
		params: { type: 'object', properties: { path: { type: 'string' } } },
		result: OK_RESULT,
		agent: exposed('Exports a file the user can see. At Suggest the user accepts first.'),
		surfaces: ['palette']
	},
	{
		name: 'export-zip',
		description: 'Export the active project as a ZIP archive.',
		category: 'export',
		risk: 'write',
		params: { type: 'object', properties: { path: { type: 'string' } } },
		result: OK_RESULT,
		agent: exposed('Exports a file the user can see. At Suggest the user accepts first.'),
		surfaces: ['desktop-menu']
	},
	{
		name: 'copy-md',
		description: 'Copy the active document as Markdown to the clipboard.',
		category: 'export',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Writes to the clipboard. The user sees the result.'),
		surfaces: ['palette']
	},
	{
		name: 'copy-html',
		description: 'Copy the active document as HTML to the clipboard.',
		category: 'export',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Writes to the clipboard. The user sees the result.'),
		surfaces: ['palette']
	},
	{
		name: 'typewriter',
		description: 'Turn the typewriter scroll on or off.',
		category: 'view',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Changes the view state only.'),
		surfaces: ['palette']
	},
	{
		name: 'toc',
		description: 'Show or hide the table of contents.',
		category: 'view',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Changes the view state only.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'disk-links',
		description: 'Open the disk links panel.',
		category: 'navigation',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Read-only link data.'),
		surfaces: ['palette']
	},
	{
		name: 'workspaces-save',
		description: 'Save the current workspace.',
		category: 'settings',
		risk: 'write',
		params: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
		result: OK_RESULT,
		agent: exposed('Saves a workspace. At Suggest the user accepts first.'),
		surfaces: ['palette']
	},
	{
		name: 'workspaces-open',
		description: 'Open a saved workspace.',
		category: 'settings',
		risk: 'write',
		params: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
		result: OK_RESULT,
		agent: exposed('Opens a workspace. At Suggest the user accepts first.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'report-problem',
		description: 'Open the problem report flow.',
		category: 'system',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Opens the dialog only. The user sends the report.'),
		surfaces: ['palette']
	},
	{
		name: 'history',
		description: 'Open the version history of the active document.',
		category: 'library',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Read-only version history.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'open-wiki-link',
		description: 'Open the target of a wiki link.',
		category: 'navigation',
		risk: 'read',
		params: { type: 'object', properties: { target: { type: 'string' } }, required: ['target'] },
		result: OK_RESULT,
		agent: exposed('Opens a document the user can see.'),
		surfaces: ['palette']
	},
	{
		name: 'graph',
		description: 'Open the link graph.',
		category: 'library',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Read-only link graph data.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'docs-check',
		description: 'Run the link check on the open documents.',
		category: 'library',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Read-only link check.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'docs-site',
		description: 'Export a static docs site.',
		category: 'export',
		risk: 'write',
		params: { type: 'object', properties: { path: { type: 'string' } } },
		result: OK_RESULT,
		agent: exposed('Exports files the user can see. At Suggest the user accepts first.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'advanced-source',
		description: 'Open the advanced source editor.',
		category: 'editing',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Changes the editor state. At Suggest the user accepts first.'),
		surfaces: ['palette']
	},
	{
		name: 'semantic-search',
		description: 'Run a semantic search across the library.',
		category: 'navigation',
		risk: 'read',
		params: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
		result: OK_RESULT,
		agent: exposed('Read-only search.'),
		surfaces: ['palette']
	},
	{
		name: 'linked-blocks',
		description: 'Open the linked blocks panel.',
		category: 'library',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Linked blocks can change documents. At Suggest the user accepts first.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'export-profiles',
		description: 'Open the export profiles panel.',
		category: 'export',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Changes export settings. At Suggest the user accepts first.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'collection',
		description: 'Open the collection panel.',
		category: 'library',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Collections can change documents. At Suggest the user accepts first.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'comments',
		description: 'Open the comments panel.',
		category: 'library',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Comments can change documents. At Suggest the user accepts first.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'properties',
		description: 'Open the document properties (front matter).',
		category: 'document',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Edits front matter. At Suggest the user accepts first.'),
		surfaces: ['palette', 'menu']
	},
	{
		name: 'template-save',
		description: 'Save the active document as a template.',
		category: 'library',
		risk: 'write',
		params: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
		result: OK_RESULT,
		agent: exposed('Creates a template. At Suggest the user accepts first.'),
		surfaces: ['palette']
	},
	{
		name: 'theme',
		description: 'Set the color theme.',
		category: 'view',
		risk: 'write',
		params: { type: 'object', properties: { theme: { type: 'string' } } },
		result: OK_RESULT,
		agent: exposed('Changes the view state only.'),
		surfaces: ['palette']
	},
	{
		name: 'theme-toggle',
		description: 'Switch between the dark and the light theme.',
		category: 'view',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Changes the view state only.'),
		surfaces: ['menu']
	},

	// Editing capabilities in every mode (issue #976).
	{
		name: 'edit-text',
		description: 'Replace a text range in the active document.',
		category: 'editing',
		risk: 'write',
		params: {
			type: 'object',
			properties: {
				before: { type: 'string' },
				after: { type: 'string' },
				baseHash: { type: 'string' }
			},
			required: ['before', 'after']
		},
		result: OK_RESULT,
		agent: exposed('An editor transaction. At Suggest it stays a proposal.'),
		surfaces: ['mcp']
	},
	{
		name: 'edit-table',
		description: 'Edit a table in the active document.',
		category: 'editing',
		risk: 'write',
		params: { type: 'object' },
		result: OK_RESULT,
		agent: exposed('An editor transaction. At Suggest it stays a proposal.'),
		surfaces: ['mcp']
	},
	{
		name: 'edit-task-list',
		description: 'Edit a task list in the active document.',
		category: 'editing',
		risk: 'write',
		params: { type: 'object' },
		result: OK_RESULT,
		agent: exposed('An editor transaction. At Suggest it stays a proposal.'),
		surfaces: ['mcp']
	},
	{
		name: 'edit-katex',
		description: 'Edit a KaTeX formula in the active document.',
		category: 'editing',
		risk: 'write',
		params: { type: 'object' },
		result: OK_RESULT,
		agent: exposed('An editor transaction. At Suggest it stays a proposal.'),
		surfaces: ['mcp']
	},
	{
		name: 'edit-mermaid',
		description: 'Edit a Mermaid diagram in the active document.',
		category: 'editing',
		risk: 'write',
		params: { type: 'object' },
		result: OK_RESULT,
		agent: exposed('An editor transaction. At Suggest it stays a proposal.'),
		surfaces: ['mcp']
	},
	{
		name: 'edit-frontmatter',
		description: 'Edit the front matter of the active document.',
		category: 'editing',
		risk: 'write',
		params: { type: 'object' },
		result: OK_RESULT,
		agent: exposed('An editor transaction. At Suggest it stays a proposal.'),
		surfaces: ['mcp']
	},
	{
		name: 'edit-tags',
		description: 'Edit the tags of the active document.',
		category: 'editing',
		risk: 'write',
		params: { type: 'object' },
		result: OK_RESULT,
		agent: exposed('An editor transaction. At Suggest it stays a proposal.'),
		surfaces: ['mcp']
	},
	{
		name: 'edit-wiki-link',
		description: 'Edit a wiki link in the active document.',
		category: 'editing',
		risk: 'write',
		params: { type: 'object' },
		result: OK_RESULT,
		agent: exposed('An editor transaction. At Suggest it stays a proposal.'),
		surfaces: ['mcp']
	},
	{
		name: 'format-code',
		description: 'Format a code block in the active document.',
		category: 'editing',
		risk: 'write',
		params: { type: 'object' },
		result: OK_RESULT,
		agent: exposed('An editor transaction. At Suggest it stays a proposal.'),
		surfaces: ['mcp']
	},
	{
		name: 'validate-json',
		description: 'Validate a JSON block in the active document.',
		category: 'editing',
		risk: 'read',
		params: { type: 'object' },
		result: OK_RESULT,
		agent: exposed('Read-only validation.'),
		surfaces: ['mcp']
	},
	{
		name: 'annotate-image',
		description: 'Annotate an image in the active document.',
		category: 'editing',
		risk: 'write',
		params: { type: 'object' },
		result: OK_RESULT,
		agent: exposed('An editor transaction. At Suggest it stays a proposal.'),
		surfaces: ['mcp']
	},
	{
		name: 'pdf-view',
		description: 'Return the text of a PDF page in the active document.',
		category: 'observation',
		risk: 'read',
		params: { type: 'object', properties: { page: { type: 'integer' } } },
		result: OK_RESULT,
		agent: exposed('Read-only PDF text.'),
		surfaces: ['mcp']
	},

	// Slide capabilities (issue #976). Present mode owns them.
	{
		name: 'slide-text',
		description: 'Edit the text of a slide.',
		category: 'slides',
		risk: 'write',
		params: { type: 'object' },
		result: OK_RESULT,
		agent: exposed('An editor transaction. At Suggest it stays a proposal.'),
		surfaces: ['mcp']
	},
	{
		name: 'slide-shape',
		description: 'Edit a shape on a slide.',
		category: 'slides',
		risk: 'write',
		params: { type: 'object' },
		result: OK_RESULT,
		agent: exposed('An editor transaction. At Suggest it stays a proposal.'),
		surfaces: ['mcp']
	},
	{
		name: 'slide-image',
		description: 'Edit an image on a slide.',
		category: 'slides',
		risk: 'write',
		params: { type: 'object' },
		result: OK_RESULT,
		agent: exposed('An editor transaction. At Suggest it stays a proposal.'),
		surfaces: ['mcp']
	},
	{
		name: 'slide-connector',
		description: 'Edit a connector on a slide.',
		category: 'slides',
		risk: 'write',
		params: { type: 'object' },
		result: OK_RESULT,
		agent: exposed('An editor transaction. At Suggest it stays a proposal.'),
		surfaces: ['mcp']
	},
	{
		name: 'slide-notes',
		description: 'Edit the presenter notes of a slide.',
		category: 'slides',
		risk: 'write',
		params: { type: 'object' },
		result: OK_RESULT,
		agent: exposed('An editor transaction. At Suggest it stays a proposal.'),
		surfaces: ['mcp']
	},

	// Slide toolbar actions of the presentation tree. The parity scan finds
	// them through the render snippets of the slide editor and the slide
	// inspector; each carries its agent decision here. They stay user
	// actions: the agent slide actions above cover the content scope of
	// issue #976 (text, shapes, images, connectors, notes), and the toolbar
	// arrangement is not part of that scope.
	{
		name: 'slide-copy',
		description: 'Copy the selected slide elements to the slide clipboard.',
		category: 'slides',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Slide clipboard of the editor toolbar. The agent slide actions write content directly; the user clipboard stays with the user.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-paste',
		description: 'Paste the slide clipboard into the slide editor.',
		category: 'slides',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Slide clipboard of the editor toolbar. The agent slide actions write content directly; the user clipboard stays with the user.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-duplicate',
		description: 'Duplicate the selected slide elements.',
		category: 'slides',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Slide arrangement in the editor toolbar. The agent slide actions cover the content scope of issue #976; duplication stays a user action.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-delete',
		description: 'Delete the selected slide elements.',
		category: 'slides',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Slide arrangement in the editor toolbar, an undoable editor transaction and not a file deletion. The agent slide actions cover the content scope of issue #976; deletion stays a user action.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-group',
		description: 'Group the selected slide elements.',
		category: 'slides',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Slide arrangement in the editor toolbar. The agent slide actions cover the content scope of issue #976; grouping stays a user action.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-ungroup',
		description: 'Ungroup the selected slide elements.',
		category: 'slides',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Slide arrangement in the editor toolbar. The agent slide actions cover the content scope of issue #976; ungrouping stays a user action.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-layer',
		description: 'Move the selected slide elements in the stacking order.',
		category: 'slides',
		risk: 'write',
		params: {
			type: 'object',
			properties: { position: { type: 'string', enum: ['front', 'back', 'forward', 'backward'] } },
			required: ['position']
		},
		result: OK_RESULT,
		agent: excluded(
			'Slide arrangement in the editor toolbar. The agent slide actions cover the content scope of issue #976; the stacking order stays a user action.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-align',
		description: 'Align the selected slide elements.',
		category: 'slides',
		risk: 'write',
		params: {
			type: 'object',
			properties: {
				alignment: {
					type: 'string',
					enum: ['left', 'center', 'right', 'top', 'middle', 'bottom']
				}
			},
			required: ['alignment']
		},
		result: OK_RESULT,
		agent: excluded(
			'Slide arrangement in the editor toolbar. The agent slide actions cover the content scope of issue #976; alignment stays a user action.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-distribute',
		description: 'Distribute the selected slide elements evenly.',
		category: 'slides',
		risk: 'write',
		params: {
			type: 'object',
			properties: { axis: { type: 'string', enum: ['x', 'y'] } },
			required: ['axis']
		},
		result: OK_RESULT,
		agent: excluded(
			'Slide arrangement in the editor toolbar. The agent slide actions cover the content scope of issue #976; distribution stays a user action.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-text-format',
		description: 'Apply a text mark to the slide text being edited.',
		category: 'slides',
		risk: 'write',
		params: {
			type: 'object',
			properties: { mark: { type: 'string', enum: ['bold', 'italic', 'list'] } },
			required: ['mark']
		},
		result: OK_RESULT,
		agent: excluded(
			'Text marks of the slide text toolbar. The agent slide-text action covers the slide text content; the marks stay a user action.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-notes-toggle',
		description: 'Show or hide the presenter notes panel of the slide editor.',
		category: 'slides',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Toggles the notes panel visibility in the slide editor, a local view state and not a document change. The agent slide-notes action edits the notes content.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-background',
		description: 'Set the background color of the current slide.',
		category: 'slides',
		risk: 'write',
		params: {
			type: 'object',
			properties: { color: { type: 'string' } },
			required: ['color']
		},
		result: OK_RESULT,
		agent: excluded(
			'Color control of the slide inspector, a direct manipulation reachable from no menu, palette entry or shortcut. No agent tool sets slide properties; the agent slide actions propose content changes (text, shapes, images, connectors, notes) only.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-aspect',
		description: 'Set the aspect ratio of the deck.',
		category: 'slides',
		risk: 'write',
		params: {
			type: 'object',
			properties: { ratio: { type: 'string', enum: ['16:9', '4:3', '1:1'] } },
			required: ['ratio']
		},
		result: OK_RESULT,
		agent: excluded(
			'Select of the slide inspector, a direct manipulation reachable from no menu, palette entry or shortcut. No agent tool sets deck properties; the agent slide actions propose content changes only.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-theme',
		description: 'Set the color theme of the deck.',
		category: 'slides',
		risk: 'write',
		params: {
			type: 'object',
			properties: { theme: { type: 'string', enum: ['light', 'dark', 'amber'] } },
			required: ['theme']
		},
		result: OK_RESULT,
		agent: excluded(
			'Select of the slide inspector, a direct manipulation reachable from no menu, palette entry or shortcut. No agent tool sets deck properties; the agent slide actions propose content changes only.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-duration',
		description: 'Set the duration in minutes of the deck.',
		category: 'slides',
		risk: 'write',
		params: {
			type: 'object',
			properties: { minutes: { type: 'number' } },
			required: ['minutes']
		},
		result: OK_RESULT,
		agent: excluded(
			'Number field of the slide inspector, a direct manipulation reachable from no menu, palette entry or shortcut. No agent tool sets deck properties; the agent slide actions propose content changes only.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-add-slide',
		description: 'Insert a slide into the deck.',
		category: 'slides',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Slide arrangement in the editor filmstrip. The agent slide actions cover the content scope of issue #976; inserting a slide stays a user action.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-duplicate-slide',
		description: 'Duplicate a slide of the deck.',
		category: 'slides',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Slide arrangement in the editor filmstrip. The agent slide actions cover the content scope of issue #976; duplicating a slide stays a user action.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-delete-slide',
		description: 'Delete a slide from the deck.',
		category: 'slides',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Slide arrangement in the editor filmstrip, an undoable editor transaction and not a file deletion. The agent slide actions cover the content scope of issue #976; deleting a slide stays a user action.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-move',
		description: 'Move a slide in the deck order.',
		category: 'slides',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Slide arrangement in the editor filmstrip. The agent slide actions cover the content scope of issue #976; reordering slides stays a user action.'
		),
		surfaces: ['toolbar']
	},
	{
		name: 'slide-source-apply',
		description: 'Apply the hand-edited source of the whole deck.',
		category: 'slides',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Applies the hand-edited source of the whole deck at once. The agent slide actions edit slide content through their own tools; a whole-source replace stays a user action.'
		),
		surfaces: ['toolbar']
	},

	// Library capabilities (issue #976).
	{
		name: 'backlinks',
		description: 'Return the backlinks of the active document.',
		category: 'library',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Read-only backlink data.'),
		surfaces: ['mcp']
	},
	{
		name: 'templates',
		description: 'List the templates or apply one to the active document.',
		category: 'library',
		risk: 'write',
		params: { type: 'object', properties: { name: { type: 'string' } } },
		result: OK_RESULT,
		agent: exposed('Applying a template edits the document. At Suggest the user accepts first.'),
		surfaces: ['mcp']
	},
	{
		name: 'version-restore',
		description: 'Restore a named version of the active document.',
		category: 'library',
		risk: 'write',
		params: { type: 'object', properties: { version: { type: 'string' } }, required: ['version'] },
		result: OK_RESULT,
		agent: exposed('Replaces the document content. At Suggest the user accepts first.'),
		surfaces: ['mcp']
	},

	// Project and git capabilities (issue #976).
	{
		name: 'project-status',
		description: 'Return the git status of the active project.',
		category: 'git',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Read-only git status.'),
		surfaces: ['mcp']
	},
	{
		name: 'project-diff',
		description: 'Return the git diff of the active project.',
		category: 'git',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Read-only git diff.'),
		surfaces: ['mcp']
	},
	{
		name: 'project-log',
		description: 'Return the git log of the active project.',
		category: 'git',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Read-only git log.'),
		surfaces: ['mcp']
	},
	{
		name: 'git-stage',
		description: 'Stage a file of the active project.',
		category: 'git',
		risk: 'write',
		params: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
		result: OK_RESULT,
		agent: exposed('Changes the git index. At Suggest the user accepts first.'),
		surfaces: ['mcp']
	},
	{
		name: 'git-unstage',
		description: 'Unstage a file of the active project.',
		category: 'git',
		risk: 'write',
		params: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
		result: OK_RESULT,
		agent: exposed('Changes the git index. At Suggest the user accepts first.'),
		surfaces: ['mcp']
	},
	{
		name: 'git-commit',
		description: 'Create a git commit in the active project.',
		category: 'git',
		risk: 'always-confirm',
		params: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] },
		result: OK_RESULT,
		agent: exposed('A commit needs the in-app confirmation at every level.'),
		surfaces: ['mcp']
	},

	// Backup capabilities (issue #976).
	{
		name: 'backup-list',
		description: 'List the backups of the active project.',
		category: 'backup',
		risk: 'read',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Read-only backup list.'),
		surfaces: ['mcp']
	},
	{
		name: 'backup-create',
		description: 'Create a backup of the active project.',
		category: 'backup',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: exposed('Creates a backup. At Suggest the user accepts first.'),
		surfaces: ['mcp']
	},
	{
		name: 'backup-restore',
		description: 'Restore a backup of the active project.',
		category: 'backup',
		risk: 'always-confirm',
		params: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
		result: OK_RESULT,
		agent: exposed('A restore needs the in-app confirmation at every level.'),
		surfaces: ['mcp']
	},

	// Settings capabilities (issue #976). The Agents panel is excluded below.
	{
		name: 'settings-get',
		description: 'Read one settings value.',
		category: 'settings',
		risk: 'read',
		params: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
		result: OK_RESULT,
		agent: exposed('Read-only settings value. Secret values stay excluded.'),
		surfaces: ['mcp']
	},
	{
		name: 'settings-set',
		description: 'Change one settings value.',
		category: 'settings',
		risk: 'write',
		params: {
			type: 'object',
			properties: { key: { type: 'string' }, value: { type: 'string' } },
			required: ['key', 'value']
		},
		result: OK_RESULT,
		agent: exposed('Changes a setting. At Suggest the user accepts first.'),
		surfaces: ['mcp']
	},

	// Editor width presets. The palette and the More menu reach them.
	{
		name: 'width',
		description: 'Report the editor width, or set it to a preset.',
		category: 'view',
		risk: 'write',
		params: {
			type: 'object',
			properties: {
				preset: {
					type: 'string',
					enum: ['prose', 'narrow', 'pdf', 'medium', 'wide', 'full']
				}
			},
			additionalProperties: false
		},
		result: OK_RESULT,
		agent: exposed('Changes the view state only.'),
		surfaces: ['menu']
	},
	...(['prose', 'narrow', 'pdf', 'medium', 'wide', 'full', 'reset'] as const).map(
		(preset): RegistryAction => ({
			name: `width-${preset}`,
			description: `Set the editor width to the ${preset} preset.`,
			category: 'view',
			risk: 'write',
			params: NO_PARAMS,
			result: OK_RESULT,
			agent: exposed('Changes the view state only.'),
			surfaces: ['palette', 'menu']
		})
	),

	// Never available to agents, at any level.
	{
		name: 'vault-read',
		description: 'Read a secret from the secrets vault.',
		category: 'system',
		risk: 'forbidden',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded('The secrets vault is never available to agents.'),
		surfaces: ['mcp']
	},
	{
		name: 'update-install',
		description: 'Install an application update.',
		category: 'system',
		risk: 'forbidden',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded('Update installation is never available to agents.'),
		surfaces: ['mcp']
	},
	{
		name: 'agents-panel',
		description: 'Open the Agents settings panel.',
		category: 'settings',
		risk: 'forbidden',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded('An agent can never raise its own level or give consent.'),
		surfaces: ['mcp']
	},
	{
		name: 'ai',
		description: 'Open the AI chat panel.',
		category: 'system',
		risk: 'forbidden',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'The AI panel reads provider keys from the secrets vault and sends network requests. Both stay unavailable to agents.'
		),
		surfaces: ['palette', 'menu']
	},

	// Native menu window controls and edit commands (issue #975). The native
	// menu dispatches them through the single dispatcher like every other
	// item. They stay excluded for agents with a written reason: window
	// controls are never agent actions, and the agent path has its own
	// editing, clipboard and observation actions.
	{
		name: 'quit',
		description: 'Quit the application.',
		category: 'system',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded('Quits the application. A window control, never an agent action.'),
		surfaces: ['desktop-menu']
	},
	{
		name: 'close-window',
		description: 'Close the window.',
		category: 'system',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded('Closes the window. A window control, never an agent action.'),
		surfaces: ['desktop-menu']
	},
	{
		name: 'undo',
		description: 'Undo the last change of the active editor.',
		category: 'editing',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Native undo of the active editor history. An agent change is its own undo step, so no agent path drives the user undo.'
		),
		surfaces: ['desktop-menu']
	},
	{
		name: 'redo',
		description: 'Redo the last undone change of the active editor.',
		category: 'editing',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Native redo of the active editor history. An agent change is its own undo step, so no agent path drives the user redo.'
		),
		surfaces: ['desktop-menu']
	},
	{
		name: 'cut',
		description: 'Cut the selection to the clipboard.',
		category: 'editing',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Native edit menu command on the system responder. The agent editing actions are the edit-* registry entries.'
		),
		surfaces: ['desktop-menu']
	},
	{
		name: 'copy',
		description: 'Copy the selection to the clipboard.',
		category: 'editing',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Native edit menu command on the system responder. The agent clipboard actions are copy-md and copy-html.'
		),
		surfaces: ['desktop-menu']
	},
	{
		name: 'paste',
		description: 'Paste the clipboard at the selection.',
		category: 'editing',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Native edit menu command on the system responder. The agent editing actions are the edit-* registry entries.'
		),
		surfaces: ['desktop-menu']
	},
	{
		name: 'select-all',
		description: 'Select the whole document.',
		category: 'editing',
		risk: 'write',
		params: NO_PARAMS,
		result: OK_RESULT,
		agent: excluded(
			'Native edit menu command on the system responder. The agent observation action selection reads the selection.'
		),
		surfaces: ['desktop-menu']
	}
];

/** The level rule of one action of the agent bridge (issue #975).
 *
 * The dispatcher enforces the level in one place, from this map: 'read'
 * actions answer at every level, 'suggestion' actions wait for Accept at
 * Suggest and apply at Collaborate, 'refuse' actions are refused with the
 * typed level error at Read and Suggest and apply at Collaborate, 'confirm'
 * actions wait for the in-app confirmation at every level but Read, and
 * 'forbidden' actions are refused at every level. Every registry action
 * carries an explicit rule; the dispatcher test fails when one is missing.
 */
export type AgentLevelRule = 'read' | 'suggestion' | 'refuse' | 'confirm' | 'forbidden';

export const agentLevelRules: Record<string, AgentLevelRule> = {
	list_files: 'read',
	read_file: 'read',
	search: 'read',
	check: 'read',
	project_metadata: 'read',
	propose_patch: 'refuse',
	current_document: 'read',
	selection: 'read',
	open_documents: 'read',
	view_state: 'read',
	unsaved_changes: 'read',
	notifications: 'read',
	new: 'refuse',
	import: 'refuse',
	save: 'refuse',
	'save-as': 'refuse',
	'export-md': 'refuse',
	'export-pdf': 'refuse',
	sidebar: 'refuse',
	'mode-wysiwyg': 'refuse',
	'mode-read': 'refuse',
	'mode-source': 'refuse',
	palette: 'refuse',
	settings: 'refuse',
	'search-documents': 'read',
	'search-in-file': 'read',
	focus: 'refuse',
	presentation: 'refuse',
	'close-file': 'refuse',
	outline: 'read',
	library: 'read',
	snippets: 'read',
	'snippet-save-selection': 'refuse',
	'snippet-save-file': 'refuse',
	backup: 'read',
	'delete-welcome': 'confirm',
	'delete-file': 'confirm',
	'new-note': 'refuse',
	'new-presentation': 'refuse',
	'open-local': 'refuse',
	'edit-original': 'refuse',
	'edit-copy': 'refuse',
	'import-dir': 'refuse',
	'save-disk': 'confirm',
	'rename-file': 'refuse',
	'move-up': 'refuse',
	'move-down': 'refuse',
	'export-html': 'refuse',
	'export-all': 'refuse',
	'export-open': 'refuse',
	'export-zip': 'refuse',
	'copy-md': 'refuse',
	'copy-html': 'refuse',
	typewriter: 'refuse',
	toc: 'refuse',
	'disk-links': 'read',
	'workspaces-save': 'refuse',
	'workspaces-open': 'refuse',
	'report-problem': 'refuse',
	history: 'read',
	'open-wiki-link': 'read',
	graph: 'read',
	'docs-check': 'read',
	'docs-site': 'refuse',
	'advanced-source': 'refuse',
	'semantic-search': 'read',
	'linked-blocks': 'refuse',
	'export-profiles': 'refuse',
	collection: 'refuse',
	comments: 'refuse',
	properties: 'refuse',
	'template-save': 'refuse',
	theme: 'refuse',
	'theme-toggle': 'refuse',
	'edit-text': 'suggestion',
	'edit-table': 'suggestion',
	'edit-task-list': 'suggestion',
	'edit-katex': 'suggestion',
	'edit-mermaid': 'suggestion',
	'edit-frontmatter': 'suggestion',
	'edit-tags': 'suggestion',
	'edit-wiki-link': 'suggestion',
	'format-code': 'suggestion',
	'validate-json': 'read',
	'annotate-image': 'suggestion',
	'pdf-view': 'read',
	'slide-text': 'suggestion',
	'slide-shape': 'suggestion',
	'slide-image': 'suggestion',
	'slide-connector': 'suggestion',
	'slide-notes': 'suggestion',
	'slide-copy': 'refuse',
	'slide-paste': 'refuse',
	'slide-duplicate': 'refuse',
	'slide-delete': 'refuse',
	'slide-group': 'refuse',
	'slide-ungroup': 'refuse',
	'slide-layer': 'refuse',
	'slide-align': 'refuse',
	'slide-distribute': 'refuse',
	'slide-text-format': 'refuse',
	'slide-notes-toggle': 'refuse',
	'slide-background': 'refuse',
	'slide-aspect': 'refuse',
	'slide-theme': 'refuse',
	'slide-duration': 'refuse',
	'slide-add-slide': 'refuse',
	'slide-duplicate-slide': 'refuse',
	'slide-delete-slide': 'refuse',
	'slide-move': 'refuse',
	'slide-source-apply': 'refuse',
	backlinks: 'read',
	templates: 'refuse',
	'version-restore': 'refuse',
	'project-status': 'read',
	'project-diff': 'read',
	'project-log': 'read',
	'git-stage': 'refuse',
	'git-unstage': 'refuse',
	'git-commit': 'confirm',
	'backup-list': 'read',
	'backup-create': 'refuse',
	'backup-restore': 'confirm',
	'settings-get': 'read',
	'settings-set': 'refuse',
	width: 'refuse',
	'width-prose': 'refuse',
	'width-narrow': 'refuse',
	'width-pdf': 'refuse',
	'width-medium': 'refuse',
	'width-wide': 'refuse',
	'width-full': 'refuse',
	'width-reset': 'refuse',
	'vault-read': 'forbidden',
	'update-install': 'forbidden',
	'agents-panel': 'forbidden',
	ai: 'forbidden',
	quit: 'refuse',
	'close-window': 'refuse',
	undo: 'refuse',
	redo: 'refuse',
	cut: 'refuse',
	copy: 'refuse',
	paste: 'refuse',
	'select-all': 'refuse'
};

/** Every action name, in registry order. */
export const actionNames: string[] = actionRegistry.map((action) => action.name);

/** Returns the registry entry for one action name. */
export function getAction(name: string): RegistryAction | undefined {
	return actionRegistry.find((action) => action.name === name);
}

/** Returns the actions that a surface reaches. */
export function actionsForSurface(surface: ActionSurface): RegistryAction[] {
	return actionRegistry.filter((action) => action.surfaces.includes(surface));
}

/**
 * Maps a surface item id to its registry action name. Most ids match the
 * action name. The exceptions live here so the parity test can audit them.
 */
export const surfaceActionIds: Record<ActionSurface, Record<string, string>> = {
	shortcut: {
		search: 'search-documents'
	},
	palette: {
		search: 'search-documents'
	},
	menu: {
		search: 'search-documents',
		'all-commands': 'palette',
		// The row menu of the sidebar uses short ids for the document actions.
		rename: 'rename-file',
		close: 'close-file',
		delete: 'delete-file'
	},
	'desktop-menu': {
		open: 'import',
		selectAll: 'select-all'
	},
	// The slide toolbar of the presentation tree. The parity scan applies
	// this map to the presentation files only: the same id text names a
	// different action in another component (the row menu delete removes a
	// file, the slide toolbar delete removes slide elements).
	toolbar: {
		source: 'mode-source',
		'save-template': 'template-save',
		'present-notes': 'slide-notes-toggle',
		copy: 'slide-copy',
		paste: 'slide-paste',
		duplicate: 'slide-duplicate',
		delete: 'slide-delete',
		'text-bold': 'slide-text-format',
		'text-italic': 'slide-text-format',
		'text-list': 'slide-text-format',
		group: 'slide-group',
		ungroup: 'slide-ungroup',
		front: 'slide-layer',
		back: 'slide-layer',
		forward: 'slide-layer',
		backward: 'slide-layer',
		// Prefix of the dynamic align-<side> ids of the slide inspector.
		'align-': 'slide-align',
		'distribute-horizontal': 'slide-distribute',
		'distribute-vertical': 'slide-distribute',
		// Render snippet ids made explicit, so no presentation id resolves by
		// name collision: 'edit-text' names the document tool, the slide
		// button begins a slide text edit.
		'export-md': 'export-md',
		'export-html': 'export-html',
		'export-pdf': 'export-pdf',
		'edit-text': 'slide-text',
		// Literal button testids of the presentation toolbar. The presentation
		// tree dispatches these buttons directly, so each one needs an explicit
		// entry or a written exemption in the parity scan.
		'slide-add': 'slide-add-slide',
		'slide-add-text': 'slide-text',
		'slide-add-image': 'slide-image',
		'slide-add-rectangle': 'slide-shape',
		'slide-add-rounded-rectangle': 'slide-shape',
		'slide-add-ellipse': 'slide-shape',
		'slide-add-line': 'slide-connector',
		'slide-add-arrow': 'slide-connector',
		'slide-connect': 'slide-connector',
		'slide-text-done': 'slide-text',
		'slide-undo': 'undo',
		'slide-redo': 'redo',
		'slide-present': 'presentation',
		'slide-present-prev': 'presentation',
		'slide-present-next': 'presentation',
		'slide-present-exit': 'presentation',
		'slide-present-console': 'presentation',
		'slide-present-notes': 'slide-notes-toggle',
		'slide-notes-toggle': 'slide-notes-toggle',
		'slide-duplicate-slide': 'slide-duplicate-slide',
		'slide-delete-slide': 'slide-delete-slide',
		'slide-move-prev': 'slide-move',
		'slide-move-next': 'slide-move',
		'slide-source-apply': 'slide-source-apply',
		'slide-retry-save': 'save',
		'slide-save-copy': 'save-as',
		// The non-button controls of the presentation tree that change the
		// deck through editor methods: the text and
		// notes textareas and the image file input map to the content
		// actions they edit, the inspector property controls to the actions
		// that carry their agent decision.
		'slide-text-editor': 'slide-text',
		'slide-notes': 'slide-notes',
		'slide-image-input': 'slide-image',
		'slide-prop-textAlign': 'slide-text-format',
		'slide-background': 'slide-background',
		'slide-aspect': 'slide-aspect',
		'slide-theme': 'slide-theme',
		'slide-duration': 'slide-duration'
	},
	mcp: {}
};

/** Returns the registry action name for one surface item id. */
export function actionNameForSurfaceId(surface: ActionSurface, id: string): string {
	return surfaceActionIds[surface][id] ?? id;
}

/**
 * Generates the MCP tool descriptors from the registry decisions. Only
 * exposed actions on the mcp surface become tools. The MCP layer enforces
 * the risk class and the consent level at call time.
 */
export function mcpToolDescriptors(): Array<{
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
}> {
	return actionRegistry
		.filter((action) => action.surfaces.includes('mcp') && action.agent.status === 'exposed')
		.map((action) => ({
			name: action.name,
			description: action.description,
			inputSchema: action.params
		}));
}

/** The actions whose agent decision is still pending, with their issue. */
export function pendingActions(): RegistryAction[] {
	return actionRegistry.filter((action) => action.agent.status === 'pending');
}

/**
 * Checks one agent decision. Returns an error message, or null when the
 * decision is well formed. Every action needs a written reason. A pending
 * decision names the issue that owns it. A forbidden risk class is never
 * exposed.
 */
export function validateActionDecision(action: RegistryAction): string | null {
	if (!action.agent.reason || action.agent.reason.trim().length === 0) {
		return `${action.name}: the agent decision needs a written reason.`;
	}
	if (action.agent.status === 'pending' && typeof action.agent.issue !== 'number') {
		return `${action.name}: a pending decision names its issue.`;
	}
	if (action.risk === 'forbidden' && action.agent.status === 'exposed') {
		return `${action.name}: a forbidden action is never exposed.`;
	}
	return null;
}
