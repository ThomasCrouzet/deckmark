import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resetAppState, createFirstFile, writeSourceContent, runAction } from './helpers';
import { mockAgentBridge, waitForAnswer, type AgentMock } from './agent-helpers';

// The live collaboration link of the Desktop edition (issue #976). Serve a
// Desktop build (`npm run build:desktop`) and set AGENT_DESKTOP=1 to run this
// file. The page mocks the native bridge with the contract of docs/MCP.md
// (e2e/agent-helpers.ts), so a pass proves the frontend behavior, not the
// Rust code.
test.skip(process.env.AGENT_DESKTOP !== '1', 'Requires a Desktop build and AGENT_DESKTOP=1.');
test.use({ locale: 'en-US', reducedMotion: 'reduce' });

/** Boots the app with the mocked bridge in source mode and one document. */
async function boot(page: Page, content = 'alpha beta'): Promise<AgentMock> {
	const mock = await mockAgentBridge(page);
	await resetAppState(page, { mode: 'source' });
	await page.goto('/');
	await createFirstFile(page);
	await writeSourceContent(page, content);
	return mock;
}

/** The document text of the source editor, without the new text of a suggestion. */
async function editorText(page: Page): Promise<string> {
	return page
		.locator('.cm-content')
		.first()
		.evaluate((content) =>
			[...content.querySelectorAll('.cm-line')]
				.map((line) => {
					const copy = line.cloneNode(true) as HTMLElement;
					for (const added of copy.querySelectorAll('.mdsh-agent-ins')) added.remove();
					return copy.textContent;
				})
				.join(' ')
		);
}

const here = dirname(fileURLToPath(import.meta.url));

test.describe('agent live link (issue #976)', () => {
	test('observation: current_document answers the open document', async ({ page }) => {
		const mock = await boot(page);
		const result = await mock.deliverObservation('current_document');
		expect(result).toMatchObject({ available: true });
		await waitForAnswer(mock);
		const answers = await mock.answers();
		expect(answers.length).toBeGreaterThanOrEqual(1);
	});

	test('Read level cannot change anything', async ({ page }) => {
		const mock = await boot(page);
		const result = await mock.deliverAction(
			'edit-text',
			{ before: 'alpha', after: 'ALPHA' },
			{ level: 'read' }
		);
		expect(result).toMatchObject({ error: 'level-denied' });
		expect(await editorText(page)).toContain('alpha beta');
		expect(await editorText(page)).not.toContain('ALPHA');
	});

	test('Suggest produces a suggestion; Accept applies it as one undo step', async ({ page }) => {
		const mock = await boot(page);
		const result = await mock.deliverAction(
			'edit-text',
			{ before: 'alpha', after: 'ALPHA' },
			{ level: 'suggest' }
		);
		expect(result).toMatchObject({ status: 'suggested' });
		const bar = page.getByTestId('agent-suggestion-bar');
		await expect(bar).toBeVisible();
		// The document is unchanged while the suggestion waits.
		expect(await editorText(page)).toContain('alpha beta');
		expect(await editorText(page)).not.toContain('ALPHA');
		await page.getByTestId('agent-suggestion-accept').click();
		await expect(page.getByTestId('agent-suggestion-bar')).toBeHidden();
		await expect.poll(() => editorText(page)).toContain('ALPHA beta');
		// One undo step removes only the agent change.
		await page.locator('.cm-content').first().click();
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => editorText(page)).toContain('alpha beta');
		expect(await editorText(page)).not.toContain('ALPHA');
	});

	test('Suggest Reject leaves the document unchanged', async ({ page }) => {
		const mock = await boot(page);
		await mock.deliverAction(
			'edit-text',
			{ before: 'alpha', after: 'ALPHA' },
			{ level: 'suggest' }
		);
		await expect(page.getByTestId('agent-suggestion-bar')).toBeVisible();
		await page.getByTestId('agent-suggestion-reject').click();
		await expect(page.getByTestId('agent-suggestion-bar')).toBeHidden();
		expect(await editorText(page)).toContain('alpha beta');
		expect(await editorText(page)).not.toContain('ALPHA');
	});

	test('a stale suggestion is marked and cannot be applied', async ({ page }) => {
		const mock = await boot(page);
		await mock.deliverAction(
			'edit-text',
			{ before: 'alpha', after: 'ALPHA' },
			{ level: 'suggest' }
		);
		await expect(page.getByTestId('agent-suggestion-bar')).toBeVisible();
		// The user types while the suggestion waits: the base hash changes.
		await page.locator('.cm-content').first().click();
		await page.keyboard.press('ControlOrMeta+End');
		await page.keyboard.insertText(' gamma');
		await page.getByTestId('agent-suggestion-accept').click();
		await expect(page.getByTestId('agent-suggestion-stale')).toBeVisible();
		const text = await editorText(page);
		expect(text).toContain('gamma');
		expect(text).not.toContain('ALPHA');
	});

	test('Collaborate applies directly with attribution and its own undo step', async ({ page }) => {
		const mock = await boot(page);
		const result = await mock.deliverAction(
			'edit-text',
			{ before: 'alpha', after: 'ALPHA' },
			{ level: 'collaborate' }
		);
		expect(result).toMatchObject({ status: 'applied' });
		await expect.poll(() => editorText(page)).toContain('ALPHA beta');
		// Attribution: the editor surface carries the agent flash class.
		await expect(page.locator('.mdsh-agent-flash').first()).toBeVisible();
		// One undo step removes only the agent change.
		await page.locator('.cm-content').first().click();
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => editorText(page)).toContain('alpha beta');
		expect(await editorText(page)).not.toContain('ALPHA');
	});

	test('Collaborate applies in the visual editor (ProseMirror) as one undo step', async ({
		page
	}) => {
		const mock = await boot(page);
		// Switch to Edit mode: the Milkdown/ProseMirror editor mounts lazily.
		await page.locator('button[data-mode="wysiwyg"]').click();
		const prose = page.locator('.ProseMirror').first();
		await expect(prose).toBeVisible({ timeout: 20_000 });
		await expect(prose).toContainText('alpha beta');
		const proseText = async () => (await prose.innerText()).replace(/\n/g, ' ');
		const result = await mock.deliverAction(
			'edit-text',
			{ before: 'alpha', after: 'ALPHA' },
			{ level: 'collaborate' }
		);
		expect(result).toMatchObject({ status: 'applied' });
		await expect.poll(proseText).toContain('ALPHA beta');
		// Attribution: the editor surface carries the agent flash class.
		await expect(page.locator('.mdsh-agent-flash').first()).toBeVisible();
		// One undo step removes only the agent change.
		await prose.click();
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(proseText).toContain('alpha beta');
		expect(await proseText()).not.toContain('ALPHA');
	});

	test('concurrent typing during an agent edit keeps both changes', async ({ page }) => {
		const mock = await boot(page, 'alpha beta');
		// The user types while the agent works (before the edit arrives).
		await page.locator('.cm-content').first().click();
		await page.keyboard.press('ControlOrMeta+End');
		await page.keyboard.insertText(' gamma');
		await expect.poll(() => editorText(page)).toContain('gamma');
		// The agent edit arrives without a carried base hash: the web view
		// computes it at receipt and replaces against the live content.
		const result = await mock.deliverAction(
			'edit-text',
			{ before: 'beta', after: 'BETA' },
			{ level: 'collaborate' }
		);
		expect(result).toMatchObject({ status: 'applied' });
		await expect.poll(() => editorText(page)).toContain('BETA');
		const text = await editorText(page);
		expect(text).toContain('alpha');
		expect(text).toContain('gamma');
	});

	test('a stale base hash is refused and nothing is applied', async ({ page }) => {
		const mock = await boot(page);
		const result = await mock.deliverAction(
			'edit-text',
			{ before: 'alpha', after: 'ALPHA', baseHash: 'wronghash' },
			{ level: 'collaborate' }
		);
		expect(result).toMatchObject({ status: 'stale', baseHash: 'wronghash' });
		expect(await editorText(page)).toContain('alpha beta');
		expect(await editorText(page)).not.toContain('ALPHA');
	});

	test('Stop rejects the queued suggestion and refuses the next call', async ({ page }) => {
		const mock = await boot(page);
		await mock.deliverAction(
			'edit-text',
			{ before: 'alpha', after: 'ALPHA' },
			{ level: 'suggest' }
		);
		await expect(page.getByTestId('agent-suggestion-bar')).toBeVisible();
		await page.getByTestId('agent-stop-button').click();
		// The native command set the server stop flag.
		await expect.poll(async () => (await mock.calls()).includes('agent_stop')).toBe(true);
		// The queued suggestion was rejected.
		await expect(page.getByTestId('agent-suggestion-bar')).toBeHidden();
		// The next call reaches the web view and its guard answers stopped
		// before the dispatch (src/lib/agent/live.ts).
		const result = await mock.deliverAction('edit-text', { before: 'alpha', after: 'ALPHA' });
		expect(result).toMatchObject({ status: 'stopped', started: false });
		// Resume clears the stop state.
		await page.getByTestId('agent-stop-button').click();
		await expect.poll(async () => (await mock.calls()).includes('agent_resume')).toBe(true);
	});

	test('Stop refuses a call before it starts: the answer says started false and the text does not change', async ({
		page
	}) => {
		const mock = await boot(page);
		// A pending suggestion mounts the Stop control.
		await mock.deliverAction(
			'edit-text',
			{ before: 'alpha', after: 'ALPHA' },
			{ level: 'suggest' }
		);
		await expect(page.getByTestId('agent-suggestion-bar')).toBeVisible();
		await page.getByTestId('agent-stop-button').click();
		await expect.poll(async () => (await mock.calls()).includes('agent_stop')).toBe(true);
		// One action after Stop. The web view guard of live.ts answers it
		// before the dispatch, so no handler runs and the document does not
		// change (docs/AGENT-THREAT-MODEL.md, mechanisms table, Stop row).
		const result = await mock.deliverAction('save');
		expect(result).toMatchObject({ status: 'stopped', started: false });
		const answers = await mock.answers();
		expect(
			answers.some(
				(entry) =>
					typeof entry.result === 'object' &&
					entry.result !== null &&
					(entry.result as Record<string, unknown>).status === 'stopped' &&
					(entry.result as Record<string, unknown>).started === false
			)
		).toBe(true);
		expect(await editorText(page)).toContain('alpha beta');
		expect(await editorText(page)).not.toContain('ALPHA');
	});

	test('the Stop control shows while the app reports stopped after a reload', async ({ page }) => {
		const mock = await boot(page);
		await mock.deliverAction(
			'edit-text',
			{ before: 'alpha', after: 'ALPHA' },
			{ level: 'suggest' }
		);
		await expect(page.getByTestId('agent-suggestion-bar')).toBeVisible();
		await page.getByTestId('agent-stop-button').click();
		await expect.poll(async () => (await mock.calls()).includes('agent_stop')).toBe(true);
		// A web view reload loses the local state; the app keeps the stop flag.
		await page.reload();
		const button = page.getByTestId('agent-stop-button');
		await expect(button).toBeVisible({ timeout: 8000 });
		await expect(button).toHaveAttribute('aria-pressed', 'true');
		// The control resumes the link.
		await button.click();
		await expect.poll(async () => (await mock.calls()).includes('agent_resume')).toBe(true);
	});

	test('an always-confirm action names the agent and the action; refusal runs nothing', async ({
		page
	}) => {
		const mock = await boot(page);
		const delivered = mock.deliverAction('git-commit', { message: 'test commit' });
		const dialog = page.getByTestId('agent-confirm-dialog');
		await expect(dialog).toBeVisible();
		// The dialog names the client, the action and the summary.
		await expect(dialog).toContainText('hermes');
		await expect(dialog).toContainText('git-commit');
		await expect(page.getByTestId('agent-confirm-summary')).toContainText('git-commit');
		// Refuse carries the initial focus (no permissive default).
		await expect(page.getByTestId('agent-confirm-refuse')).toBeFocused();
		await page.getByTestId('agent-confirm-refuse').click();
		const result = await delivered;
		expect(result).toMatchObject({ error: 'confirmation-refused' });
		const answers = await mock.confirmationAnswers();
		expect(answers[0]?.answer).toBe('refused');
		// The action never ran: no git command was invoked.
		expect((await mock.calls()).filter((call) => call.startsWith('git_'))).toEqual([]);
	});

	test('an approved always-confirm action is delivered after the answer', async ({ page }) => {
		const mock = await boot(page);
		const delivered = mock.deliverAction('git-commit', { message: 'test commit' });
		await expect(page.getByTestId('agent-confirm-dialog')).toBeVisible();
		await page.getByTestId('agent-confirm-allow').click();
		await expect.poll(async () => (await mock.confirmationAnswers())[0]?.answer).toBe('approved');
		// The action was delivered to the web view after the approval.
		await waitForAnswer(mock);
		await delivered;
	});

	test('Stop refuses a confirmation that arrives after it landed', async ({ page }) => {
		const mock = await boot(page);
		// A pending suggestion mounts the Stop control.
		await mock.deliverAction(
			'edit-text',
			{ before: 'alpha', after: 'ALPHA' },
			{ level: 'suggest' }
		);
		await expect(page.getByTestId('agent-suggestion-bar')).toBeVisible();
		await page.getByTestId('agent-stop-button').click();
		await expect.poll(async () => (await mock.calls()).includes('agent_stop')).toBe(true);
		// The server emitted the confirmation before Stop landed; the web
		// view receives the event after, because the live-link events are
		// asynchronous.
		await mock.emit('agent-confirmation', {
			requestId: 'confirm-late',
			client: 'hermes',
			action: 'git-commit',
			summary: 'Summary of git-commit by hermes',
			expiresAt: Math.floor(Date.now() / 1000) + 120
		});
		// The bridge handled the event and refused it (docs/MCP.md, Levels and
		// consent). After that answer no dialog with live buttons can open.
		await expect
			.poll(() => mock.confirmationAnswers())
			.toEqual([{ requestId: 'confirm-late', answer: 'refused' }]);
		await expect(page.getByTestId('agent-confirm-dialog')).toBeHidden();
	});

	test('Stop closes an open confirmation and the call is refused', async ({ page }) => {
		const mock = await boot(page);
		await mock.deliverAction(
			'edit-text',
			{ before: 'alpha', after: 'ALPHA' },
			{ level: 'suggest' }
		);
		await expect(page.getByTestId('agent-stop-button')).toBeVisible();
		const delivered = mock.deliverAction('git-commit', { message: 'test commit' });
		await expect(page.getByTestId('agent-confirm-dialog')).toBeVisible();
		// The backdrop covers the control, so the click goes to the element.
		await page.getByTestId('agent-stop-button').dispatchEvent('click');
		await expect(page.getByTestId('agent-confirm-dialog')).toBeHidden();
		expect(await delivered).toMatchObject({ error: 'confirmation-refused' });
		expect((await mock.confirmationAnswers()).map(({ answer }) => answer)).toEqual(['refused']);
		expect((await mock.calls()).filter((call) => call.startsWith('git_'))).toEqual([]);
	});

	test('the consent dialog presets Suggest, focuses Refuse and resolves by requestId', async ({
		page
	}) => {
		const mock = await boot(page);
		await mock.setState({
			pending: [{ requestId: 'req-1', client: 'newclient', at: Math.floor(Date.now() / 1000) }]
		});
		await mock.emit('agent-consent-request', {
			requestId: 'req-1',
			client: 'newclient',
			at: Math.floor(Date.now() / 1000)
		});
		const dialog = page.getByTestId('agent-consent-dialog');
		await expect(dialog).toBeVisible({ timeout: 8000 });
		// Suggest is preselected.
		await expect(page.getByTestId('agent-consent-level')).toHaveValue('suggest');
		// Refuse carries the initial focus.
		await expect(page.getByTestId('agent-consent-refuse')).toBeFocused();
		await page.getByTestId('agent-consent-allow').click();
		await expect
			.poll(async () =>
				(await mock.invocations()).some(
					(entry) =>
						entry.command === 'agent_resolve_pending' &&
						entry.args.requestId === 'req-1' &&
						entry.args.allow === true
				)
			)
			.toBe(true);
	});

	test('the consent dialog caps a hostile client name and keeps the raw name for the resolve', async ({
		page
	}) => {
		const mock = await boot(page);
		// A hostile name: bidi and control characters, then 5000 characters.
		const hostile = `runner\u202E\u0007${'x'.repeat(5000)}`;
		await mock.emit('agent-consent-request', {
			requestId: 'req-hostile',
			client: hostile,
			at: Math.floor(Date.now() / 1000)
		});
		const dialog = page.getByTestId('agent-consent-dialog');
		await expect(dialog).toBeVisible({ timeout: 8000 });
		const title = page.locator('#agent-consent-title');
		const titleText = await title.innerText();
		// The displayed name is capped and carries no bidi or control
		// characters, so the name cannot spoof the dialog text.
		expect(titleText.includes('\u202E')).toBe(false);
		expect(titleText.includes('\u0007')).toBe(false);
		expect(titleText.length).toBeLessThan(200);
		// The resolve keeps the raw client name: the consent record binds the
		// name the client presented, not the capped display name.
		await page.getByTestId('agent-consent-allow').click();
		await expect
			.poll(async () =>
				(await mock.invocations()).some(
					(entry) =>
						entry.command === 'agent_resolve_pending' &&
						entry.args.requestId === 'req-hostile' &&
						entry.args.client === hostile
				)
			)
			.toBe(true);
	});

	test('the Agents panel sets scopes and starts a session', async ({ page }) => {
		const mock = await boot(page);
		// Open Settings from the Actions menu, then the Agents section.
		await runAction(page, 'settings');
		const settings = page.getByRole('dialog', { name: 'Réglages', exact: true });
		await expect(settings).toBeVisible({ timeout: 10000 });
		await settings.locator('[data-settings-section="agents"]').click();
		await expect(page.getByTestId('agents-settings')).toBeVisible({ timeout: 10000 });
		const scopeDraft = page.getByTestId('agent-scope-draft-hermes');
		await scopeDraft.fill('/tmp/agent-fixture');
		await page.getByTestId('agent-scope-add-hermes').click();
		await expect
			.poll(async () =>
				(await mock.invocations()).some(
					(entry) =>
						entry.command === 'agent_set_scopes' &&
						JSON.stringify(entry.args.scopes).includes('/tmp/agent-fixture')
				)
			)
			.toBe(true);
		await page.getByTestId('agent-session-start-hermes').click();
		await expect(page.getByTestId('agent-session-token-hermes')).toBeVisible();
		await expect(page.getByTestId('agent-session-token-hermes')).toContainText(
			'test-session-token'
		);
	});

	test('the Agents panel shows the skill version and hash of the embedded index', async ({
		page
	}) => {
		// Issue #994: the panel shows the version and the hash of the skill
		// at the install step. The values come from the published index,
		// the same file the binary embeds at compile time.
		const index = JSON.parse(
			readFileSync(resolve(here, '../static/.well-known/skills/index.json'), 'utf8')
		);
		const entry = index.skills[0];
		await mockAgentBridge(page, { skillInfo: entry });
		await resetAppState(page, { mode: 'source' });
		await page.goto('/');
		await createFirstFile(page);
		await runAction(page, 'settings');
		await page.locator('[data-settings-section="agents"]').click();
		const line = page.getByTestId('agent-skill-info');
		await expect(line).toBeVisible({ timeout: 10000 });
		await expect(line).toContainText(entry.version);
		await expect(line).toContainText(entry.sha256);
	});

	test('the Agents panel shows the state of the installed skill copy', async ({ page }) => {
		// Issue #994: next to the index entry, the panel shows the version,
		// the hash and one state of the copy the client installed, from the
		// message catalogs in both locales.
		const index = JSON.parse(
			readFileSync(resolve(here, '../static/.well-known/skills/index.json'), 'utf8')
		);
		const entry = index.skills[0];
		const installed = {
			path: '/tmp/client-home/skills/deckmark/SKILL.md',
			state: 'verified' as const,
			version: entry.version,
			sha256: entry.sha256,
			check: 'deckmark mcp skill verify --file /tmp/client-home/skills/deckmark/SKILL.md'
		};
		await mockAgentBridge(page, { skillInfo: { ...entry, installed } });
		await resetAppState(page, { mode: 'source' });
		await page.goto('/');
		await createFirstFile(page);
		await runAction(page, 'settings');
		await page.locator('[data-settings-section="agents"]').click();
		const line = page.getByTestId('agent-skill-installed');
		await expect(line).toBeVisible({ timeout: 10000 });
		await expect(line).toContainText(installed.path);
		await expect(line).toContainText(entry.version);
		await expect(line).toContainText(entry.sha256);
		// The default locale of the specs is fr-FR: the sentence comes from
		// the French catalog.
		await expect(line).toContainText('vérifiée');
	});

	test('the Agents panel warns when the installed skill copy changed', async ({ page }) => {
		// Issue #994: a copy that changed without a new consent shows the
		// changed state as a warning, with the repair in the sentence.
		const index = JSON.parse(
			readFileSync(resolve(here, '../static/.well-known/skills/index.json'), 'utf8')
		);
		const entry = index.skills[0];
		const installed = {
			path: '/tmp/client-home/skills/deckmark/SKILL.md',
			state: 'changed' as const,
			version: '9.9.9',
			sha256: '0'.repeat(64),
			check: 'deckmark mcp skill verify --file /tmp/client-home/skills/deckmark/SKILL.md'
		};
		await mockAgentBridge(page, { skillInfo: { ...entry, installed } });
		await resetAppState(page, { mode: 'source' });
		await page.goto('/');
		await createFirstFile(page);
		await runAction(page, 'settings');
		await page.locator('[data-settings-section="agents"]').click();
		const line = page.getByTestId('agent-skill-installed');
		await expect(line).toBeVisible({ timeout: 10000 });
		await expect(line).toContainText('modifiée');
		await expect(line).toContainText('9.9.9');
	});

	test('the Agents panel renders log rows that repeat inside one second', async ({ page }) => {
		const mock = await boot(page);
		// Two calls of the same action by the same client inside one second
		// share the timestamp, the action and the client. The log list must
		// render both rows; a content key would abort the whole panel render.
		await mock.setState({
			log: [
				{ at: 1700000000, client: 'hermes', action: 'current_document', result: 'ok' },
				{ at: 1700000000, client: 'hermes', action: 'current_document', result: 'ok' }
			]
		});
		await runAction(page, 'settings');
		await expect(page.locator('.set-panel')).toBeVisible({ timeout: 10000 });
		await page.locator('[data-settings-section="agents"]').click();
		await expect(page.getByTestId('agents-settings')).toBeVisible({ timeout: 10000 });
		await expect(page.getByTestId('agent-log').locator('li')).toHaveCount(2);
	});

	test('keyboard and screen reader: live region, axe clean on the agent surfaces', async ({
		page
	}) => {
		const mock = await boot(page);
		await mock.deliverAction(
			'edit-text',
			{ before: 'alpha', after: 'ALPHA' },
			{ level: 'suggest' }
		);
		await expect(page.getByTestId('agent-suggestion-bar')).toBeVisible();
		// The live region announced the suggestion (the reset locale is French).
		await expect(page.getByTestId('agent-live-region')).toContainText(
			'Suggestion de l’agent reçue'
		);
		// Keyboard: the Accept button is reachable and Enter activates it.
		await page.getByTestId('agent-suggestion-accept').focus();
		await page.keyboard.press('Enter');
		await expect(page.getByTestId('agent-suggestion-bar')).toBeHidden();
		await expect(page.getByTestId('agent-live-region')).toContainText('Suggestion acceptée');
		// Axe: no serious or critical violation on the agent surfaces.
		const results = await new AxeBuilder({ page }).analyze();
		const blocking = results.violations.filter(
			(violation) => violation.impact === 'critical' || violation.impact === 'serious'
		);
		expect(blocking.map((violation) => `${violation.impact}: ${violation.id}`)).toEqual([]);
	});
});
