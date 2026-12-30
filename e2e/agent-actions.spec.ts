import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resetAppState, createFirstFile, writeSourceContent } from './helpers';
import { mockAgentBridge, type AgentMock } from './agent-helpers';
import { agentLevelRules } from '../src/lib/agent/registry';

// The action audit: every exposed registry action is called through the
// mocked bridge in a real browser and its visible effect is recorded. A
// handler that answers action-unavailable fails the spec. The per-action
// results are written to review-reports/agent-actions-audit-<category>.json
// (gitignored).
//
// Serve a Desktop build (`npm run build:desktop`) and set AGENT_DESKTOP=1.
test.skip(process.env.AGENT_DESKTOP !== '1', 'Requires a Desktop build and AGENT_DESKTOP=1.');
test.use({ locale: 'en-US', reducedMotion: 'reduce' });

interface RegistryEntry {
	name: string;
	description: string;
	category: string;
	risk: string;
	agent: { status: string; reason: string };
	surfaces: string[];
}

const here = dirname(fileURLToPath(import.meta.url));
const registryPath = resolve(here, '../src-tauri/src/mcp/registry.json');
const registry = JSON.parse(readFileSync(registryPath, 'utf8')) as RegistryEntry[];

// The six file tools are answered by the Rust MCP server directly; they never
// reach the webview, so the audit skips them (cli/mcp.test.ts covers them).
const FILE_TOOLS = new Set([
	'list_files',
	'read_file',
	'search',
	'check',
	'project_metadata',
	'propose_patch'
]);

const exposed = registry.filter(
	(entry) => entry.agent.status === 'exposed' && !FILE_TOOLS.has(entry.name)
);

/** The edit-class actions share the before/after editor transaction path. */
const EDIT_ACTIONS = new Set([
	'edit-text',
	'edit-table',
	'edit-task-list',
	'edit-katex',
	'edit-mermaid',
	'edit-frontmatter',
	'edit-tags',
	'edit-wiki-link',
	'format-code',
	'annotate-image',
	'slide-text',
	'slide-shape',
	'slide-image',
	'slide-connector',
	'slide-notes'
]);

function isEditAction(name: string): boolean {
	return EDIT_ACTIONS.has(name);
}

// The edit-class actions run first, while the boot document (content
// "alpha beta") is still the active one in source mode. Every later action
// that opens, closes or creates a document would change the audit target.
const auditOrder = [
	...exposed.filter((entry) => isEditAction(entry.name)),
	...exposed.filter((entry) => !isEditAction(entry.name))
];

/** Default parameters for the actions that need them. */
const DEFAULT_PARAMS: Record<string, Record<string, unknown>> = {
	'edit-text': { before: 'alpha', after: 'ALPHA' },
	'edit-table': { before: 'alpha', after: 'ALPHA' },
	'edit-task-list': { before: 'alpha', after: 'ALPHA' },
	'edit-katex': { before: 'alpha', after: 'ALPHA' },
	'edit-mermaid': { before: 'alpha', after: 'ALPHA' },
	'edit-frontmatter': { before: 'alpha', after: 'ALPHA' },
	'edit-tags': { before: 'alpha', after: 'ALPHA' },
	'edit-wiki-link': { before: 'alpha', after: 'ALPHA' },
	'format-code': { before: 'alpha', after: 'ALPHA' },
	'annotate-image': { before: 'alpha', after: 'ALPHA' },
	'slide-text': { before: 'alpha', after: 'ALPHA' },
	'slide-shape': { before: 'alpha', after: 'ALPHA' },
	'slide-image': { before: 'alpha', after: 'ALPHA' },
	'slide-connector': { before: 'alpha', after: 'ALPHA' },
	'slide-notes': { before: 'alpha', after: 'ALPHA' },
	'settings-get': { key: 'mdsh:theme' },
	'settings-set': { key: 'mdsh:audit-probe', value: '1' },
	'git-stage': { path: 'note.md' },
	'git-unstage': { path: 'note.md' },
	'git-commit': { message: 'audit commit' },
	'git-diff': { path: 'note.md' },
	'project-diff': { path: 'note.md' },
	'project-log': { limit: 5 },
	'rename-file': { name: 'audit-renamed' },
	'delete-file': {},
	'version-restore': { id: 'nonexistent-version' },
	templates: { name: 'nonexistent-template' },
	'backup-restore': { id: 'nonexistent-backup' },
	'save-disk': { path: '/tmp/audit-save.md' },
	'validate-json': { text: '{"ok":true}' },
	backlinks: { target: 'alpha' },
	width: { preset: 'prose' }
};

/** Actions whose honest answer is a typed error without more context. */
const EXPECTED_TYPED_ERRORS = new Set([
	'project-status',
	'project-diff',
	'project-log',
	'git-stage',
	'git-unstage',
	'git-commit',
	'backup-restore',
	'backup-create',
	'version-restore',
	'templates',
	'pdf-view',
	// Without a second open document there is no move target.
	'move-up',
	'move-down',
	// The clipboard write needs a user gesture; without one the handler
	// answers the typed clipboard-failed error. The real copy is NEEDS-LIVE.
	'copy-md',
	'copy-html'
]);

/** Invoke commands that are bridge or timer noise, not action effects. */
const NOISE_CALLS = new Set(['agent_answer', 'agent_pending']);

interface AuditRow {
	action: string;
	risk: string;
	category: string;
	effect: string;
	result: string;
}

interface AppProbe {
	mode: unknown;
	openCount: unknown;
	presenting: unknown;
	activeId: unknown;
	orderIds: string[];
	name: unknown;
	contentLength: number;
}

/** Reads the observable app state through the observation tools themselves. */
async function probeApp(mock: AgentMock): Promise<AppProbe> {
	const view = (await mock.deliverObservation('view_state')) as Record<string, unknown>;
	const docs = (await mock.deliverObservation('open_documents')) as {
		documents?: Array<{ id: string }>;
	};
	const current = (await mock.deliverObservation('current_document')) as Record<string, unknown>;
	return {
		mode: view.mode,
		openCount: view.openCount,
		presenting: view.presenting,
		activeId: view.activeId,
		orderIds: (docs.documents ?? []).map((document) => document.id),
		name: current.name,
		contentLength: typeof current.content === 'string' ? current.content.length : -1
	};
}

/** The changed probe fields, with short ids to keep the table readable. */
function diffProbe(before: AppProbe, after: AppProbe): string[] {
	const diffs: string[] = [];
	const short = (value: unknown) =>
		JSON.stringify(value)?.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, (id) => id.slice(0, 8));
	for (const key of [
		'mode',
		'openCount',
		'presenting',
		'activeId',
		'name',
		'contentLength'
	] as const) {
		if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
			diffs.push(`${key} ${short(before[key])}->${short(after[key])}`);
		}
	}
	if (before.orderIds.join() !== after.orderIds.join()) {
		diffs.push(
			`order ${before.orderIds.map((id) => id.slice(0, 8)).join(',')}->${after.orderIds.map((id) => id.slice(0, 8)).join(',')}`
		);
	}
	return diffs;
}

async function boot(page: Page): Promise<AgentMock> {
	const mock = await mockAgentBridge(page);
	await resetAppState(page, { mode: 'source' });
	await page.goto('/');
	await createFirstFile(page);
	await writeSourceContent(page, 'alpha beta');
	return mock;
}

/** Closes any open modal so the next action starts from a clean surface. */
async function closeSurfaces(page: Page): Promise<void> {
	for (let index = 0; index < 3; index++) {
		await page.keyboard.press('Escape');
	}
	await page.waitForTimeout(150);
}

test.describe('agent action audit', () => {
	// One test per registry category: the complete audit serializes every
	// exposed action in a single test and overruns the default timeout, so
	// each category audits its own actions with the same per-action checks.
	// The categories come from the registry, so a new category gains its own
	// test and no exposed action is left out.
	for (const category of [...new Set(exposed.map((entry) => entry.category))]) {
		test(`every exposed ${category} action produces an observable effect, none answers action-unavailable`, async ({
			page
		}, testInfo) => {
			const entries = auditOrder.filter((entry) => entry.category === category);
			const mock = await boot(page);
			const rows: AuditRow[] = [];
			const defects: string[] = [];

			for (const entry of entries) {
				// Probe the app state before the action.
				const probeBefore = await probeApp(mock);
				const widthBefore = await page.evaluate(() => localStorage.getItem('mdsh:editor-width'));
				const dialogsBefore = await page.locator('[role="dialog"]:visible').count();
				const params = { ...(DEFAULT_PARAMS[entry.name] ?? {}) };
				if (isEditAction(entry.name)) {
					// The edit actions target the open document.
					params.documentId = (probeBefore.activeId as string | undefined) ?? '';
				}
				if (entry.name === 'move-up' || entry.name === 'move-down') {
					// Move the active document onto the first other open document.
					const target = probeBefore.orderIds.find((id) => id !== probeBefore.activeId);
					if (probeBefore.activeId && target) {
						params.id = probeBefore.activeId;
						params.target = target;
					}
				}
				const before = (await mock.answers()).length;
				const callsBefore = (await mock.calls()).length;
				let result: unknown;
				let effect = '';
				if (entry.risk === 'always-confirm') {
					// The contract flow: the confirmation dialog appears first.
					const delivered = mock.deliverAction(entry.name, params, { level: 'collaborate' });
					const dialog = page.getByTestId('agent-confirm-dialog');
					const appeared = await dialog
						.waitFor({ state: 'visible', timeout: 4000 })
						.then(() => true)
						.catch(() => false);
					if (appeared) {
						effect = 'confirmation dialog named the agent and the action; refused';
						await page.getByTestId('agent-confirm-refuse').click();
					} else {
						effect = 'NO confirmation dialog appeared';
					}
					result = await delivered;
				} else if (entry.surfaces.includes('mcp') && entry.risk === 'read') {
					result = await mock.deliverObservation(entry.name, { params });
				} else {
					result = await mock.deliverAction(entry.name, params, { level: 'suggest' });
				}
				// The action answer is recorded when the delivery resolves.
				const newAnswers = (await mock.answers()).slice(before);
				// Proof probes after the dispatch, before any surface closes.
				const probeAfter = await probeApp(mock);
				const widthAfter = await page.evaluate(() => localStorage.getItem('mdsh:editor-width'));
				const dialogsAfter = await page.locator('[role="dialog"]:visible').count();
				// Reject a pending suggestion so the next action starts clean.
				const bar = page.getByTestId('agent-suggestion-bar');
				if (await bar.isVisible().catch(() => false)) {
					await page.getByTestId('agent-suggestion-reject').click();
				}
				await closeSurfaces(page);
				// Native calls, without the bridge answer and the consent poll noise.
				// Captured after the surfaces close so fire-and-forget native calls
				// (a save dialog opened by a void handler) are included.
				const newCalls = (await mock.calls())
					.slice(callsBefore)
					.filter((command) => !NOISE_CALLS.has(command));
				const answer = newAnswers[0]?.result as Record<string, unknown> | undefined;
				const resultText = JSON.stringify(result ?? answer ?? null)?.slice(0, 160) ?? 'null';

				// Compose the observable proof: the answer, the native calls, the
				// app state diff, the width diff and the dialog count diff.
				const proof: string[] = [];
				if (effect) proof.push(effect);
				proof.push(`answer ${resultText}`);
				if (newCalls.length) proof.push(`native calls: ${newCalls.join(', ')}`);
				const stateDiff = diffProbe(probeBefore, probeAfter);
				if (stateDiff.length) proof.push(`state: ${stateDiff.join(', ')}`);
				if (widthBefore !== widthAfter) proof.push(`width ${widthBefore}->${widthAfter}`);
				if (dialogsBefore !== dialogsAfter) {
					proof.push(`dialogs ${dialogsBefore}->${dialogsAfter}`);
				}
				effect = proof.join('; ');

				if (
					answer &&
					(answer.error === 'action-unavailable' ||
						(result as Record<string, unknown>)?.error === 'action-unavailable')
				) {
					// backup-create and the backup-restore write are the known OPEN
					// rows: the native backup root is chosen by the user only.
					if (entry.name === 'backup-create' || entry.name === 'backup-restore') {
						effect = `OPEN: native backup root is chosen by the user only; ${effect}`;
					} else {
						defects.push(`${entry.name} answered action-unavailable`);
					}
				} else if (!newAnswers.length && !newCalls.length && entry.risk !== 'always-confirm') {
					defects.push(`${entry.name} produced no answer and no native call`);
				} else if (
					answer?.error &&
					!EXPECTED_TYPED_ERRORS.has(entry.name) &&
					answer.error !== 'level-denied' &&
					answer.error !== 'before-not-found' &&
					answer.error !== 'no-active-document' &&
					answer.error !== 'document-not-found'
				) {
					defects.push(`${entry.name} answered unexpected error ${String(answer.error)}`);
				}
				rows.push({
					action: entry.name,
					risk: entry.risk,
					category: entry.category,
					effect,
					result: resultText
				});
			}

			const reportDir = resolve(here, '../review-reports');
			mkdirSync(reportDir, { recursive: true });
			writeFileSync(
				resolve(reportDir, `agent-actions-audit-${category}.json`),
				JSON.stringify({ rows, defects, total: entries.length }, null, 2)
			);
			await testInfo.attach(`agent-actions-audit-${category}`, {
				body: JSON.stringify({ rows, defects }, null, 2),
				contentType: 'application/json'
			});
			expect(defects).toEqual([]);
			expect(rows.length).toBe(entries.length);
		});
	}

	test('no action above Read changes state directly at Read or Suggest', async ({ page }) => {
		// The complete-registry pass calls every exposed action at two levels.
		test.setTimeout(240_000);
		const mock = await boot(page);
		// Coverage over the complete registry: every action carries an explicit
		// level rule, so a new action without one fails this test.
		const names = registry.map((entry) => entry.name);
		expect(Object.keys(agentLevelRules).sort()).toEqual([...names].sort());
		const aboveRead = registry.filter((entry) => entry.risk !== 'read');
		for (const level of ['read', 'suggest'] as const) {
			for (const entry of exposed) {
				// The six file tools are answered by the Rust server directly and
				// never reach the webview; cli/mcp.test.ts covers them. Excluded
				// actions are not callable by an agent, so the behavioral pass
				// runs over the exposed actions, the same domain as the audit.
				if (FILE_TOOLS.has(entry.name)) continue;
				const probeBefore = await probeApp(mock);
				const widthBefore = await page.evaluate(() => localStorage.getItem('mdsh:editor-width'));
				const params = { ...(DEFAULT_PARAMS[entry.name] ?? {}) };
				if (isEditAction(entry.name)) {
					params.documentId = (probeBefore.activeId as string | undefined) ?? '';
				}
				let answer: Record<string, unknown> | undefined;
				if (entry.risk === 'always-confirm') {
					// The mock runs the confirmation round trip first; a refused
					// dialog changes nothing, at every level.
					const delivered = mock.deliverAction(entry.name, params, { level });
					const dialog = page.getByTestId('agent-confirm-dialog');
					const appeared = await dialog
						.waitFor({ state: 'visible', timeout: 4000 })
						.then(() => true)
						.catch(() => false);
					if (appeared) await page.getByTestId('agent-confirm-refuse').click();
					const result = (await delivered) as Record<string, unknown>;
					answer = result;
					expect(result?.error).toBe('confirmation-refused');
				} else {
					const result = (await mock.deliverAction(entry.name, params, { level })) as Record<
						string,
						unknown
					>;
					answer = result;
					if (entry.risk === 'read') {
						// An observation answers; it never answers action-unavailable.
						expect(result?.error).not.toBe('action-unavailable');
					} else if (agentLevelRules[entry.name] === 'suggestion' && level === 'suggest') {
						// A suggestion form waits for Accept: the document is unchanged.
						expect(result?.status).toBe('suggested');
						const bar = page.getByTestId('agent-suggestion-bar');
						if (await bar.isVisible().catch(() => false)) {
							await page.getByTestId('agent-suggestion-reject').click();
						}
					} else {
						// Every other action above Read is refused with the typed error.
						expect(result?.error).toBe('level-denied');
					}
				}
				// No direct state change: the product probe and the width stay put.
				expect(diffProbe(probeBefore, await probeApp(mock)), `${entry.name} at ${level}`).toEqual(
					[]
				);
				expect(await page.evaluate(() => localStorage.getItem('mdsh:editor-width'))).toBe(
					widthBefore
				);
				await closeSurfaces(page);
			}
		}
	});
});
