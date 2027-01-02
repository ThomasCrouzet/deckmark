import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createFirstFile, resetAppState, writeSourceContent } from './helpers';
import { mockAgentBridge, type AgentMock } from './agent-helpers';
import { savedContent } from './presentation-helpers';

// Keyboard and contrast of each agent control (issue #976): Accept, Reject, Stop
// and the two dialogs. `agent-live.spec.ts` covers Accept only. Failure risks: a
// control that only a pointer reaches, a focus that leaves a modal dialog, an
// Escape that approves, and a color that only one theme can carry.
test.skip(process.env.AGENT_DESKTOP !== '1', 'Requires a Desktop build and AGENT_DESKTOP=1.');
test.use({ reducedMotion: 'reduce' });

type Theme = 'light' | 'dark';

async function boot(page: Page, locale: 'en' | 'fr', theme: Theme): Promise<AgentMock> {
	const mock = await mockAgentBridge(page);
	await resetAppState(page, { mode: 'source' });
	await page.goto('/');
	// The file helper reads French labels, so set the locale after the file.
	await createFirstFile(page);
	await writeSourceContent(page, 'alpha beta');
	await expect.poll(() => savedContent(page)).toBe('alpha beta');
	await page.evaluate(
		([locale, theme]) => {
			localStorage.setItem('mdsh:locale', locale!);
			localStorage.setItem('mdsh:theme', theme!);
		},
		[locale, theme]
	);
	await page.reload();
	await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
	await expect(page.locator('html')).toHaveAttribute('lang', locale);
	await expect(page.locator('.cm-content').first()).toContainText('alpha beta');
	return mock;
}

const suggest = (mock: AgentMock) =>
	mock.deliverAction('edit-text', { before: 'alpha', after: 'ALPHA' }, { level: 'suggest' });

/** Checks one surface for each violation that WCAG 2.2 AA names. */
async function expectAccessible(page: Page, testId: string): Promise<void> {
	const results = await new AxeBuilder({ page })
		.include(`[data-testid="${testId}"]`)
		.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
		.analyze();
	expect(
		results.violations.map(
			({ id, nodes }) => `${testId} ${id}: ${nodes.map((node) => node.failureSummary).join(' ')}`
		)
	).toEqual([]);
}

for (const [locale, theme] of [
	['en', 'light'],
	['fr', 'dark']
] as const) {
	test(`the agent controls work with the keyboard and pass axe (${locale}, ${theme})`, async ({
		page
	}, testInfo) => {
		// Safari on macOS gives the focus to a button with Option+Tab.
		const tab =
			process.platform === 'darwin' && testInfo.project.name === 'webkit' ? 'Alt+Tab' : 'Tab';
		const mock = await boot(page, locale, theme);
		const capture = async (name: string) => {
			const path = testInfo.outputPath(`${name}-${locale}-${theme}.png`);
			await page.screenshot({ path });
			await testInfo.attach(name, { path, contentType: 'image/png' });
		};

		await suggest(mock);
		const bar = page.getByTestId('agent-suggestion-bar');
		await expect(bar).toBeVisible();
		await expectAccessible(page, 'agent-suggestion-bar');
		await expectAccessible(page, 'agent-stop-button');
		await capture('suggestion');
		// The bar shows Reject before Accept, and the focus follows that order.
		await page.getByTestId('agent-suggestion-reject').focus();
		await page.keyboard.press(tab);
		await expect(page.getByTestId('agent-suggestion-accept')).toBeFocused();
		await page.keyboard.press(`Shift+${tab}`);
		await expect(page.getByTestId('agent-suggestion-reject')).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(bar).toBeHidden();
		await expect(page.locator('.cm-content').first()).toContainText('alpha beta');

		const confirm = page.getByTestId('agent-confirm-dialog');
		const refuse = page.getByTestId('agent-confirm-refuse');
		const allow = page.getByTestId('agent-confirm-allow');
		const refused = mock.deliverAction('git-commit', { message: 'test commit' });
		await expect(refuse).toBeFocused();
		await expect(confirm).toHaveAccessibleName(/hermes/);
		await expectAccessible(page, 'agent-confirm-dialog');
		await capture('confirmation');
		await page.keyboard.press(tab);
		await expect(allow).toBeFocused();
		await page.keyboard.press(tab);
		await expect(refuse).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(confirm).toBeHidden();
		expect(await refused).toMatchObject({ error: 'confirmation-refused' });

		const approved = mock.deliverAction('git-commit', { message: 'test commit' });
		await expect(refuse).toBeFocused();
		await page.keyboard.press(tab);
		await page.keyboard.press('Enter');
		await expect(confirm).toBeHidden();
		await approved;
		expect((await mock.confirmationAnswers()).map(({ answer }) => answer)).toEqual([
			'refused',
			'approved'
		]);

		await suggest(mock);
		const stop = page.getByTestId('agent-stop-button');
		await stop.focus();
		await page.keyboard.press('Enter');
		await expect(stop).toHaveAttribute('aria-pressed', 'true');
		await expect(stop).toBeFocused();
		await expect(bar).toBeHidden();
		await expectAccessible(page, 'agent-stop-button');
		await capture('stopped');
		await page.keyboard.press('Enter');
		await expect.poll(async () => (await mock.calls()).includes('agent_resume')).toBe(true);
	});
}
