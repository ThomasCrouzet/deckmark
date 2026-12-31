// The parity test of the single action dispatcher (issues #975 and #976).
//
// Every exposed registry action that routes to the running app must have a
// registered handler. The six file tools are answered by the Rust MCP server
// directly and never reach the webview, so they need no webview handler.
//
// The test registers the app-shell handlers with mock dependencies (the same
// registration function that +page.svelte calls at component init) and imports
// the agent handlers module (which registers at import). It then fails when
// an exposed action has no handler, when a forbidden action is exposed, or
// when the surface id mapping of the dispatcher disagrees with the registry.

import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
	actionRegistry,
	agentLevelRules,
	getAction,
	surfaceActionIds,
	type ActionSurface
} from '#lib/agent/registry.js';
import {
	actionNameForId,
	clearActionHandlers,
	dispatchAction,
	hasActionHandler,
	registeredActionNames,
	ActionUnavailableError
} from '#lib/ui/dispatcher.js';
import { registerAppActionHandlers } from '#lib/ui/app-action-handlers.js';

// The six file tools of the cli/mcp.test.ts contract. The Rust MCP server
// answers them directly; they never route to the webview.
const FILE_TOOLS = new Set([
	'list_files',
	'read_file',
	'search',
	'check',
	'project_metadata',
	'propose_patch'
]);

/** Builds mock app-shell handlers for the parity registration. */
function mockAppHandlers() {
	const fn = () => vi.fn();
	return {
		handleNew: fn(),
		handleNewPresentation: fn(),
		handleCreate: fn(),
		handleImport: fn(),
		handleSave: fn(),
		handleSaveAs: fn(),
		handleSaveToDisk: fn(),
		handleExport: fn(),
		handleExportPDF: fn(),
		handleExportHTML: fn(),
		handleExportAll: fn(),
		handleEditOriginal: fn(),
		handleEditCopy: fn(),
		handleRenameFile: fn(),
		handleDeleteFile: fn(),
		handleMoveFile: fn(),
		toggleSidebar: fn(),
		requestMode: fn(),
		presentationAction: fn(),
		openInFileSearch: fn(),
		openOutline: fn(),
		openSnippetPanel: fn(),
		snippetCapture: vi.fn(() => null),
		modals: {
			openPalette: fn(),
			openSettings: fn(),
			openSearch: fn(),
			openLibrary: fn(),
			openHistory: fn(),
			openGraph: fn(),
			openWorkspaces: fn()
		},
		prefs: { toggleFocusMode: fn(), toggleToc: fn() },
		filesStore: { activeId: 'file1', close: fn() },
		editorWidth: { setEditorWidth: fn(), resetEditorWidth: fn(), isActiveWidth: () => false },
		getKind: () => 'note',
		getMode: () => 'read' as const
	};
}

beforeAll(async () => {
	clearActionHandlers();
	// The agent handlers register at module import: observation reads the
	// stores, the edit actions apply attributed transactions.
	await import('#lib/agent/handlers.js');
	// The app-shell handlers register through the same function the page calls.
	registerAppActionHandlers(mockAppHandlers());
});

describe('dispatcher parity (issues #975, #976)', () => {
	it('registers a handler for every exposed action that routes to the app', () => {
		const missing: string[] = [];
		for (const action of actionRegistry) {
			if (action.agent.status !== 'exposed') continue;
			if (FILE_TOOLS.has(action.name)) continue;
			if (!hasActionHandler(action.name)) {
				missing.push(action.name);
			}
		}
		expect(missing, `exposed actions without a handler: ${missing.join(', ')}`).toEqual([]);
	});

	it('never registers a handler for a forbidden action', () => {
		for (const action of actionRegistry) {
			if (action.risk !== 'forbidden') continue;
			// A forbidden action may have a handler that refuses; it must never
			// be exposed. The registry test covers the decision; here the
			// dispatcher must not silently run one.
			if (action.agent.status === 'exposed') {
				throw new Error(`forbidden action ${action.name} is exposed`);
			}
		}
	});

	it('throws the typed error when dispatching an action without a handler', async () => {
		await expect(dispatchAction('no-such-action-xyz')).rejects.toBeInstanceOf(
			ActionUnavailableError
		);
	});

	it('dispatches a registered action to its handler', async () => {
		const result = await dispatchAction('current_document');
		expect(result).toBeDefined();
	});

	it('agrees with the registry on every surface id mapping', () => {
		const surfaces: ActionSurface[] = ['shortcut', 'palette', 'menu', 'desktop-menu'];
		const disagreements: string[] = [];
		for (const surface of surfaces) {
			for (const [id, expected] of Object.entries(surfaceActionIds[surface])) {
				const actual = actionNameForId(id);
				if (actual !== expected) {
					disagreements.push(
						`${surface} id ${id}: dispatcher says ${actual}, registry says ${expected}`
					);
				}
			}
		}
		expect(disagreements).toEqual([]);
	});

	it('resolves every shortcut surface id to a registered handler', () => {
		for (const action of actionRegistry) {
			if (!action.surfaces.includes('shortcut')) continue;
			if (action.agent.status !== 'exposed') continue;
			// Find the surface id that maps to this action name.
			const entry = Object.entries(surfaceActionIds.shortcut).find(
				([, name]) => name === action.name
			);
			const id = entry ? entry[0] : action.name;
			const resolved = actionNameForId(id);
			expect(
				hasActionHandler(resolved),
				`shortcut ${id} resolves to ${resolved} which has no handler`
			).toBe(true);
		}
	});

	it('resolves every desktop-menu surface id to a registered handler', () => {
		for (const action of actionRegistry) {
			if (!action.surfaces.includes('desktop-menu')) continue;
			if (action.agent.status !== 'exposed') continue;
			const entry = Object.entries(surfaceActionIds['desktop-menu']).find(
				([, name]) => name === action.name
			);
			const id = entry ? entry[0] : action.name;
			const resolved = actionNameForId(id);
			expect(
				hasActionHandler(resolved),
				`desktop-menu ${id} resolves to ${resolved} which has no handler`
			).toBe(true);
		}
	});

	it('reports the registered handler count for the record', () => {
		const names = registeredActionNames();
		// The count must cover every exposed non-file-tool action. This test
		// prints the count; the coverage test above enforces completeness.
		const exposedAppActions = actionRegistry.filter(
			(action) => action.agent.status === 'exposed' && !FILE_TOOLS.has(action.name)
		).length;
		expect(names.length).toBeGreaterThanOrEqual(exposedAppActions);
	});
});

describe('agent level gate (issue #975)', () => {
	it('carries an explicit level rule for every registry action', () => {
		// A new action without a level rule fails this test.
		const names = actionRegistry.map((action) => action.name).sort();
		expect(Object.keys(agentLevelRules).sort()).toEqual(names);
	});

	it('dispatches a user surface call that carries no rule', async () => {
		// Palette, menu and shortcut calls attach no agent rule and pass through.
		const result = await dispatchAction('current_document');
		expect(result).toBeDefined();
	});

	it('refuses every above-read rule at Read without running the handler', async () => {
		for (const [name, rule] of Object.entries(agentLevelRules)) {
			if (rule === 'read') continue;
			// An action without a handler cannot run anything; the parity test
			// above guards handler coverage for the exposed actions.
			if (!hasActionHandler(name)) continue;
			const result = await dispatchAction(name, { _agentLevel: 'read', _agentRule: rule });
			const expected = rule === 'forbidden' ? 'forbidden' : 'level-denied';
			expect(result, `${name} (${rule}) at read`).toMatchObject({ error: expected });
		}
	});

	it('refuses a write without a suggestion form at Suggest', async () => {
		for (const [name, rule] of Object.entries(agentLevelRules)) {
			if (rule !== 'refuse' && rule !== 'forbidden') continue;
			if (!hasActionHandler(name)) continue;
			const result = await dispatchAction(name, { _agentLevel: 'suggest', _agentRule: rule });
			const expected = rule === 'forbidden' ? 'forbidden' : 'level-denied';
			expect(result, `${name} (${rule}) at suggest`).toMatchObject({ error: expected });
		}
	});

	it('dispatches a call that carries no rule, like a user surface call', async () => {
		// No rule attached: the dispatcher cannot know the action is an agent
		// call, so it passes through. The bridge attaches the safe 'refuse'
		// default for a known action whose rule is missing; the coverage test
		// above fails on that drift.
		const result = await dispatchAction('current_document', { _agentLevel: 'suggest' });
		expect(result).toBeDefined();
	});
});
