import { readFileSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	actionNameForSurfaceId,
	actionRegistry,
	actionsForSurface,
	agentLevelRules,
	getAction,
	mcpToolDescriptors,
	pendingActions,
	surfaceActionIds,
	validateActionDecision,
	type ActionSurface,
	type RegistryAction
} from './registry.js';
import { coreCommands } from '#lib/ui/commands.js';

const root = process.cwd();

function sourceOf(relativePath: string): string {
	return readFileSync(resolve(root, relativePath), 'utf8');
}

/** Static `id: '...'` literals of one component source. */
function staticIds(source: string): string[] {
	const ids: string[] = [];
	for (const match of source.matchAll(/\bid:\s*'([^']+)'/g)) {
		const id = match[1];
		if (id) ids.push(id);
	}
	return ids;
}

/** Ids of `item(commands, '...', ...)` calls of one component source. */
function itemIds(source: string): string[] {
	const ids: string[] = [];
	for (const match of source.matchAll(/item\(\s*commands,\s*'([^']+)'/g)) {
		const id = match[1];
		if (id) ids.push(id);
	}
	return ids;
}

/**
 * Ids of `{@render action('...', ...)}` snippet calls of one component
 * source. The slide editor and the slide inspector dispatch their toolbar
 * actions through an `action` snippet, so the id sits in the render call,
 * not in an `id:` literal.
 */
function actionSnippetIds(source: string): string[] {
	const ids: string[] = [];
	for (const match of source.matchAll(/\{@render action\(\s*'([^']+)'/g)) {
		const id = match[1];
		if (id) ids.push(id);
	}
	return ids;
}

/**
 * Literal `data-testid` of the `<button>` elements of one presentation
 * source. The presentation tree dispatches its toolbar buttons directly
 * (editor methods, never the dispatcher), so the button testid is the only
 * id of those actions; without this collector a new toolbar button stays
 * invisible to the scan. The attribute run reads quoted and brace-enclosed
 * values whole, so a `>` inside an earlier attribute value (an arrow
 * function) cannot end the match.
 */
function buttonTestIds(source: string): string[] {
	const ids: string[] = [];
	for (const match of source.matchAll(
		/<button\b(?:[^>"']|"[^"]*"|'[^']*'|\{(?:[^{}]|\{[^{}]*\})*\})*?data-testid="([^"]+)"/g
	)) {
		const id = match[1];
		if (id) ids.push(id);
	}
	return ids;
}

/**
 * Literal `data-testid` of every non-button element of one presentation
 * source that carries an event handler. The inspector selects, inputs and
 * textareas change the deck through editor methods, exactly like the
 * toolbar buttons, so their ids need the same explicit registry mapping or
 * written exemption. The first collector read
 * `<button>` only, and a new control of another element type stayed
 * invisible.
 */
function controlTestIds(source: string): string[] {
	const ids: string[] = [];
	for (const match of source.matchAll(
		/<(?!button\b)([a-zA-Z][a-zA-Z0-9]*)\b((?:[^>"']|"[^"]*"|'[^']*'|\{(?:[^{}]|\{[^{}]*\})*\})*)>/g
	)) {
		const attributes = match[2];
		if (!attributes || !/\son[a-zA-Z]+=/.test(attributes)) continue;
		const id = /data-testid="([^"]+)"/.exec(attributes)?.[1];
		if (id) ids.push(id);
	}
	return ids;
}

/** Members of the DesktopMenuAction union of desktop-shell.ts. */
function desktopMenuIds(source: string): string[] {
	const union = source.match(/export type DesktopMenuAction =([\s\S]*?);/);
	const body = union?.[1];
	if (!body) return [];
	const ids: string[] = [];
	for (const match of body.matchAll(/\|\s*'([^']+)'/g)) {
		const id = match[1];
		if (id) ids.push(id);
	}
	return ids;
}

/** Ids that structure a menu and reach no action. */
function isStructural(id: string): boolean {
	return id.startsWith('sep-') || id.startsWith('group-') || id === 'sep';
}

/**
 * Recursive list of the UI source files the parity scan reads. Every
 * component, route, UI module and presentation component is scanned, not a
 * fixed list of files. The first parity test scanned three files only and
 * stayed green while RowMenu.svelte bypassed the registry; the scan later
 * missed the whole presentation tree, where the slide toolbar dispatches
 * its actions through render snippets.
 */
function uiSources(): string[] {
	const files: string[] = [];
	const walk = (dir: string) => {
		for (const entry of readdirSync(resolve(root, dir), { withFileTypes: true })) {
			const relative = join(dir, entry.name);
			if (entry.isDirectory()) {
				walk(relative);
				continue;
			}
			if (!/\.(svelte|ts)$/.test(entry.name)) continue;
			// Test files and harnesses are not product surfaces.
			if (/\.(test|spec)\.(ts|svelte)$/.test(entry.name)) continue;
			if (/TestHarness\.(svelte|ts)$/.test(entry.name)) continue;
			files.push(relative);
		}
	};
	for (const dir of ['src/lib/components', 'src/routes', 'src/lib/ui', 'src/lib/presentation']) {
		walk(dir);
	}
	files.push('src/lib/desktop-shell.ts');
	return files.sort();
}

/**
 * Ids that are not app actions, each with its own written reason. The scan
 * fails on any other id, so a new action without a registry entry cannot
 * hide in these files: the list names single ids, never whole files.
 */
const NON_ACTION_IDS: Record<string, Record<string, string>> = {
	'src/lib/components/SettingsPanel.svelte': {
		bold: 'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		italic:
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		link: 'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'inline-code':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		strikethrough:
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		paragraph:
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		blockquote:
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'code-block':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'hard-break':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'bullet-list':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'ordered-list':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'insert-indentation':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'release-focus':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'formatting-toolbar':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'new-list-item':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'indent-list-item':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'outdent-list-item':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'next-table-cell':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'previous-table-cell':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'exit-table':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'indent-selection':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'outdent-selection':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'move-line-up':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'move-line-down':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'copy-line-up':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'copy-line-down':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'go-to-line':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.',
		'select-next-occurrence':
			'Row of the shortcut reference table in Settings. The editor keymap owns the key; no menu, palette entry or shortcut dispatches this id as an app action.'
	},
	'src/lib/components/VersionHistoryPanel.svelte': {
		named: 'Tab id of the history panel. It switches the panel section and reaches no action.',
		regular: 'Tab id of the history panel. It switches the panel section and reaches no action.'
	},
	'src/lib/components/AiPanel.svelte': {
		explain:
			'Prompt command inside the AI panel. The registry action ai covers the whole panel and is forbidden for agents; the panel sends provider keys from the vault, so no agent path reaches these buttons.',
		fix: 'Prompt command inside the AI panel. The registry action ai covers the whole panel and is forbidden for agents; the panel sends provider keys from the vault, so no agent path reaches these buttons.',
		rewrite:
			'Prompt command inside the AI panel. The registry action ai covers the whole panel and is forbidden for agents; the panel sends provider keys from the vault, so no agent path reaches these buttons.',
		translate:
			'Prompt command inside the AI panel. The registry action ai covers the whole panel and is forbidden for agents; the panel sends provider keys from the vault, so no agent path reaches these buttons.',
		expand:
			'Prompt command inside the AI panel. The registry action ai covers the whole panel and is forbidden for agents; the panel sends provider keys from the vault, so no agent path reaches these buttons.',
		summarize:
			'Prompt command inside the AI panel. The registry action ai covers the whole panel and is forbidden for agents; the panel sends provider keys from the vault, so no agent path reaches these buttons.',
		patch:
			'Prompt command inside the AI panel. The registry action ai covers the whole panel and is forbidden for agents; the panel sends provider keys from the vault, so no agent path reaches these buttons.'
	},
	'src/lib/presentation/SlideEditor.svelte': {
		'presentation-editor':
			'Root event surface of the slide editor. It carries the keyboard, clipboard and focus handlers of the whole editor, not one action; the actions it dispatches are the registry slide actions.',
		'slide-present-timer-toggle':
			'Toggles the presenter timer visibility, a local view state of Present mode and not a document change.',
		'slide-present-fullscreen':
			'Toggles fullscreen of the present view, a local view state and not a document change.',
		'slide-source-cancel':
			'Discards the hand-edited source and returns to the visual editor, a local view state; no document change is applied.',
		'slide-thumbnail':
			'Selects the active slide in the filmstrip, a navigation state and not an action that changes the deck.',
		'slide-properties':
			'Toggles the inspector panel visibility, a local view state and not a document change.',
		'slide-object':
			'Selects an element on the canvas, a selection state and not an action that changes the deck.',
		'slide-rotate':
			'Pointer handle of the canvas rotate gesture; the drag edits the element geometry directly and dispatches no action id.',
		'slide-fit': 'Resets the canvas zoom and pan, a local view state and not a document change.'
	},
	'src/lib/presentation/SlideInspector.svelte': {
		'slide-multiselect': 'Toggles the multiselect mode of the inspector, a local view state.',
		'slide-object-list-item': 'Selects an element in the inspector list, a selection state.'
	},
	'src/lib/presentation/PresenterConsole.svelte': {
		'slide-console-audience':
			'Toggles the audience window of the presenter console, a local view state of Present mode.'
	}
};

interface FoundId {
	file: string;
	id: string;
}

/** Every action-position id of the whole UI tree, with its file. */
function scanUiActionIds(): FoundId[] {
	const found: FoundId[] = [];
	for (const file of uiSources()) {
		const source = sourceOf(file);
		const presentation = file.startsWith('src/lib/presentation/');
		const ids = new Set([
			...staticIds(source),
			...itemIds(source),
			...actionSnippetIds(source),
			...(presentation ? [...buttonTestIds(source), ...controlTestIds(source)] : [])
		]);
		if (file === 'src/lib/desktop-shell.ts') {
			for (const id of desktopMenuIds(source)) ids.add(id);
		}
		for (const id of ids) {
			if (isStructural(id)) continue;
			found.push({ file, id });
		}
	}
	return found;
}

/**
 * Resolves one scanned id to its registry action name, or null when the id
 * has no explicit mapping. The slide toolbar ids resolve through the toolbar
 * map first, and only inside the presentation tree: the same id text can name
 * a different action in another component (the row menu delete removes a
 * file, the slide toolbar delete removes slide elements). The presentation
 * tree dispatches its buttons directly, so an id without a map entry is a
 * finding (null), never a silent resolution by name collision: a toolbar id
 * that happens to equal an unrelated registry action name must not borrow
 * that action's decision. Any other id resolves on the surface that owns it:
 * the row menu and the More menu are menu surfaces, the palette is its own,
 * the native menu union is the desktop-menu surface. An id that no surface
 * maps must still name a registry action directly.
 */
function resolveActionName(file: string, id: string): string | null {
	if (file.startsWith('src/lib/presentation/')) {
		const toolbar = surfaceActionIds.toolbar;
		const direct = toolbar[id];
		if (direct) return direct;
		for (const key of Object.keys(toolbar)) {
			if (key.endsWith('-') && id.startsWith(key)) {
				const prefixed = toolbar[key];
				if (prefixed) return prefixed;
			}
		}
		return null;
	}
	for (const surface of ['menu', 'palette', 'desktop-menu'] as const) {
		const mapped = actionNameForSurfaceId(surface, id);
		if (mapped !== id) return mapped;
	}
	return id;
}

function expectRegistered(surface: ActionSurface, ids: string[]): void {
	const missing: string[] = [];
	for (const id of ids) {
		if (isStructural(id)) continue;
		const name = actionNameForSurfaceId(surface, id);
		const action = getAction(name);
		if (!action) {
			missing.push(`${surface} id ${id} has no registry action (resolved to ${name}).`);
			continue;
		}
		const problem = validateActionDecision(action);
		if (problem) missing.push(problem);
	}
	expect(missing).toEqual([]);
}

describe('agent action registry', () => {
	it('has unique action names', () => {
		const names = actionRegistry.map((action) => action.name);
		expect(new Set(names).size).toBe(names.length);
	});

	it('gives every action a well-formed agent decision', () => {
		const problems = actionRegistry
			.map((action) => validateActionDecision(action))
			.filter((problem): problem is string => problem !== null);
		expect(problems).toEqual([]);
	});

	it('never exposes a forbidden action', () => {
		const exposed = actionRegistry.filter(
			(action) => action.risk === 'forbidden' && action.agent.status === 'exposed'
		);
		expect(exposed).toEqual([]);
	});

	it('rejects a malformed decision fixture', () => {
		const base: RegistryAction = {
			name: 'fixture',
			description: 'Fixture.',
			category: 'system',
			risk: 'read',
			params: {},
			result: {},
			agent: { status: 'exposed', reason: 'Fixture reason.' },
			surfaces: ['mcp']
		};
		expect(validateActionDecision(base)).toBeNull();
		expect(
			validateActionDecision({ ...base, agent: { status: 'excluded', reason: '' } })
		).toContain('reason');
		expect(
			validateActionDecision({ ...base, agent: { status: 'pending', reason: 'Later.' } })
		).toContain('issue');
		expect(
			validateActionDecision({
				...base,
				risk: 'forbidden',
				agent: { status: 'exposed', reason: 'Fixture reason.' }
			})
		).toContain('forbidden');
	});

	it('resolves every shortcut command to a registry action with shortcut metadata', () => {
		for (const command of coreCommands) {
			const name = actionNameForSurfaceId('shortcut', command.id);
			const action = getAction(name);
			expect(action, `shortcut ${command.id}`).toBeDefined();
			expect(action?.shortcut, `shortcut metadata of ${command.id}`).toBeDefined();
			expect(action?.shortcut?.key).toBe(command.key);
			expect(action?.shortcut?.shift).toBe(command.shift);
		}
	});

	it('registers every command palette action', () => {
		const ids = staticIds(sourceOf('src/lib/components/CommandPalette.svelte'));
		expect(ids.length).toBeGreaterThan(20);
		expectRegistered('palette', ids);
	});

	it('registers every More menu action', () => {
		const source = sourceOf('src/lib/components/MoreMenu.svelte');
		const ids = [...itemIds(source), ...staticIds(source)];
		expect(ids.length).toBeGreaterThan(10);
		expectRegistered('menu', ids);
	});

	it('registers every native desktop menu action', () => {
		const ids = desktopMenuIds(sourceOf('src/lib/desktop-shell.ts'));
		expect(ids.length).toBeGreaterThan(5);
		expectRegistered('desktop-menu', ids);
	});

	it('scans the whole component tree and registers every action id it finds', () => {
		const found = scanUiActionIds();
		// The scan must cover the tree, not three files: every UI source file
		// with action-position ids appears here, the presentation tree
		// included.
		const files = new Set(found.map((entry) => entry.file));
		expect(files.size).toBeGreaterThan(3);
		expect(files).toContain('src/lib/components/RowMenu.svelte');
		expect(uiSources().some((file) => file.startsWith('src/lib/presentation/'))).toBe(true);
		expect(files).toContain('src/lib/presentation/SlideEditor.svelte');
		const missing: string[] = [];
		for (const { file, id } of found) {
			// A per-id exemption names one id with its written reason; any
			// other id in the same file still goes through the registry.
			if (NON_ACTION_IDS[file]?.[id]) continue;
			const name = resolveActionName(file, id);
			if (name === null) {
				missing.push(`${file}: id ${id} has no explicit registry mapping.`);
				continue;
			}
			const action = getAction(name);
			if (!action) {
				missing.push(`${file}: id ${id} has no registry action (resolved to ${name}).`);
				continue;
			}
			const problem = validateActionDecision(action);
			if (problem) missing.push(`${file}: ${problem}`);
		}
		expect(missing).toEqual([]);
	});

	it('fails on a stale exemption', () => {
		// An exemption is a skip, so a removed control would keep its reason
		// forever and a real control later added with an exempted id would be
		// skipped silently. Every exemption must name an id the scan still
		// finds in that file, and an id that resolves to no registry action:
		// a stale exemption fails the scan instead of hiding.
		const found = scanUiActionIds();
		const stale: string[] = [];
		for (const [file, ids] of Object.entries(NON_ACTION_IDS)) {
			for (const id of Object.keys(ids)) {
				const stillThere = found.some((entry) => entry.file === file && entry.id === id);
				if (!stillThere) {
					stale.push(`${file}: id ${id} no longer exists. Remove the exemption.`);
					continue;
				}
				const name = resolveActionName(file, id);
				if (name !== null && getAction(name)) {
					stale.push(
						`${file}: id ${id} now resolves to the registry action ${name}. Remove the exemption.`
					);
				}
			}
		}
		expect(stale).toEqual([]);
	});


	it('classifies the notes panel toggle like its local view siblings', () => {
		// A review finding: the toggle shows or hides a panel, a local view
		// state and not a document change, so it carries the risk class of
		// the actions that open a local view and return its data (library,
		// history, snippets), not the write class of a document edit. The
		// level rule follows the class, like every other action.
		const toggle = getAction('slide-notes-toggle');
		expect(toggle?.risk).toBe('read');
		expect(agentLevelRules['slide-notes-toggle']).toBe('read');
		for (const sibling of ['library', 'history', 'snippets', 'backup', 'graph']) {
			expect(getAction(sibling)?.risk, sibling).toBe(toggle?.risk);
			expect(agentLevelRules[sibling], sibling).toBe(agentLevelRules['slide-notes-toggle']);
		}
	});
	it('never resolves a presentation id by name collision', () => {
		// A toolbar id that equals an unrelated registry action name must not
		// borrow that action's decision: without a map entry it is a finding.
		// 'edit-text' names the exposed document tool, not the slide text button.
		expect(getAction('edit-text')?.agent.status).toBe('exposed');
		expect(resolveActionName('src/lib/presentation/SlideEditor.svelte', 'edit-text')).toBe(
			'slide-text'
		);
		// An unmapped id that collides with a registry name stays a finding.
		const collision = 'undo';
		expect(getAction(collision)).toBeDefined();
		const toolbar = surfaceActionIds.toolbar;
		if (!toolbar[collision]) {
			expect(resolveActionName('src/lib/presentation/SlideEditor.svelte', collision)).toBeNull();
		}
	});

	it('collects a non-button control that carries a handler in the presentation tree', () => {
		// The first collector read <button> only, so a
		// select, textarea or input that changes the deck through an editor
		// method stayed invisible to the scan.
		const fixture =
			'<select class="ui-select" data-testid="slide-prop-new" onchange={(event) => editor.setProperty(\'x\', event.currentTarget.value)}></select>';
		expect(controlTestIds(fixture)).toEqual(['slide-prop-new']);
	});

	it('collects a button whose earlier attribute value contains a closing bracket', () => {
		// The attribute scan cannot stop at the first `>`: an arrow function
		// in an earlier attribute value carries one, and the first collector
		// missed the id of such a button.
		const fixture =
			'<button class="deck-btn" onclick={() => add(\'text\')} data-testid="slide-add-text"></button>';
		expect(buttonTestIds(fixture)).toEqual(['slide-add-text']);
	});

	it('fails the tree scan when a component holds an unregistered action id', () => {
		// The scanner is a pure function of the sources. A fixture source with
		// an unregistered action id must produce a finding, exactly like a real
		// component edit would.
		const fixture = `
				const items = [
					{ id: 'group-document', label: 'Actions' },
					{ id: 'rename', label: 'Rename', onSelect: () => run('rename') },
					{ id: 'launch-missiles', label: 'Launch', onSelect: () => run('launch-missiles') }
				];
		`;
		const ids = [...staticIds(fixture), ...itemIds(fixture)].filter((id) => !isStructural(id));
		const unregistered = ids.filter((id) => !getAction(actionNameForSurfaceId('menu', id)));
		expect(unregistered).toEqual(['launch-missiles']);
		// And the same fixture without the bad id produces no finding.
		const clean = fixture.replace(
			"{ id: 'launch-missiles', label: 'Launch', onSelect: () => run('launch-missiles') }",
			''
		);
		const cleanIds = [...staticIds(clean), ...itemIds(clean)].filter((id) => !isStructural(id));
		expect(cleanIds.filter((id) => !getAction(actionNameForSurfaceId('menu', id)))).toEqual([]);
	});

	it('generates MCP tools only from exposed actions on the mcp surface', () => {
		const tools = mcpToolDescriptors();
		const exposed = actionsForSurface('mcp').filter((action) => action.agent.status === 'exposed');
		expect(tools.map((tool) => tool.name).sort()).toEqual(
			exposed.map((action) => action.name).sort()
		);
		for (const tool of tools) {
			const action = getAction(tool.name);
			expect(action?.risk).not.toBe('forbidden');
		}
	});

	it('keeps the six file tools of the cli/mcp.test.ts contract exposed', () => {
		const tools = mcpToolDescriptors().map((tool) => tool.name);
		for (const name of [
			'list_files',
			'read_file',
			'search',
			'check',
			'project_metadata',
			'propose_patch'
		]) {
			expect(tools).toContain(name);
		}
	});

	it('has an empty pending list (issue #976)', () => {
		expect(pendingActions()).toEqual([]);
	});

	it('restricts always-confirm to the four classes of issue #975', () => {
		const alwaysConfirm = actionRegistry
			.filter((action) => action.risk === 'always-confirm')
			.map((action) => action.name)
			.sort();
		// Delete or move to trash, git commit, overwrite a file outside
		// DeckMark, restore a backup. Exports and ordinary saves are write
		// actions: issue #976 puts them in the parity scope.
		expect(alwaysConfirm).toEqual([
			'backup-restore',
			'delete-file',
			'delete-welcome',
			'git-commit',
			'save-disk'
		]);
	});
});
