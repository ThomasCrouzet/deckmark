import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { resetAppState, createFirstFile, runAction } from './helpers';
import { mockAgentBridge, type AgentMock } from './agent-helpers';

// The folders and the scopes of the Agents panel (issue #1030). Serve a
// Desktop build and set AGENT_DESKTOP=1, as for the other agent specs. The
// Rust tests in src-tauri/src/agent.rs prove that a refusal changes no file.
test.skip(process.env.AGENT_DESKTOP !== '1', 'Requires a Desktop build and AGENT_DESKTOP=1.');
test.use({ reducedMotion: 'reduce' });

const TEXT = {
	en: {
		relative: 'Enter the full path of the folder. “notes” is not a full path.',
		missing: 'The folder “/tmp/missing” does not exist.',
		file: '“/tmp/note.md” is a file, not a folder.',
		notApproved: '“/tmp/other” is not in the folders available to agents. Add the folder first.'
	},
	fr: {
		relative: 'Saisissez le chemin complet du dossier. « notes » n’est pas un chemin complet.',
		missing: 'Le dossier « /tmp/missing » n’existe pas.',
		file: '« /tmp/note.md » est un fichier, pas un dossier.',
		notApproved:
			'« /tmp/other » ne fait pas partie des dossiers accessibles aux agents. Ajoutez d’abord le dossier.'
	}
} as const;

async function openPanel(
	page: Page,
	lang: 'en' | 'fr',
	pickedFolder: string | null = null
): Promise<AgentMock> {
	const mock = await mockAgentBridge(page, { pickedFolder });
	await resetAppState(page, { mode: 'source' });
	// createFirstFile reads the French labels, so the locale changes after it.
	await createFirstFile(page);
	await page.evaluate((locale) => localStorage.setItem('mdsh:locale', locale), lang);
	await page.goto('/');
	await runAction(page, 'settings');
	await page.locator('[data-settings-section="agents"]').click();
	await expect(page.getByTestId('agents-settings')).toBeVisible({ timeout: 10_000 });
	await expect(page.getByTestId('agent-client')).toBeVisible();
	return mock;
}

test.describe('agent folders (issue #1030)', () => {
	test('Add folder opens the system dialog and saves the full path', async ({ page }) => {
		const mock = await openPanel(page, 'en', '/home/user/notes');
		await page.getByTestId('agent-add-folder').click();
		await expect(page.getByTestId('agents-settings')).toContainText('/home/user/notes');
		expect(await mock.calls()).toContain('agent_pick_folder');
		expect((await mock.state()).consent.folders).toEqual([
			'/tmp/agent-fixture',
			'/home/user/notes'
		]);
	});

	test('a cancelled dialog changes nothing', async ({ page }) => {
		const mock = await openPanel(page, 'en', null);
		await page.getByTestId('agent-add-folder').click();
		await expect.poll(() => mock.calls()).toContain('agent_pick_folder');
		expect(await mock.calls()).not.toContain('agent_set_folders');
		await expect(page.getByTestId('agent-folder-error')).toBeHidden();
	});

	for (const lang of ['en', 'fr'] as const) {
		test(`a refused folder shows its cause (${lang})`, async ({ page }) => {
			const mock = await openPanel(page, lang, '/tmp/missing');
			await page.getByTestId('agent-add-folder').click();
			await expect(page.getByTestId('agent-folder-error')).toHaveText(TEXT[lang].missing);
			expect((await mock.state()).consent.folders).toEqual(['/tmp/agent-fixture']);
		});

		test(`a refused scope shows its cause and keeps the text (${lang})`, async ({ page }) => {
			const mock = await openPanel(page, lang);
			const draft = page.getByTestId('agent-scope-draft-hermes');
			const error = page.getByTestId('agent-scope-error-hermes');
			for (const [scope, message] of [
				['notes', TEXT[lang].relative],
				['/tmp/missing', TEXT[lang].missing],
				['/tmp/note.md', TEXT[lang].file],
				['/tmp/other', TEXT[lang].notApproved]
			] as const) {
				await draft.fill(scope);
				await page.getByTestId('agent-scope-add-hermes').click();
				await expect(error).toHaveText(message);
				await expect(draft).toHaveValue(scope);
				await expect(draft).toHaveAttribute('aria-invalid', 'true');
				await expect(draft).toHaveAccessibleDescription(message);
			}
			expect((await mock.state()).consent.clients[0]!.scopes).toEqual([]);
			const axe = await new AxeBuilder({ page })
				.include('[data-testid="agents-settings"]')
				.analyze();
			expect(axe.violations.map((violation) => violation.id)).toEqual([]);
			// The approved folder is a valid scope: the error goes away.
			await draft.fill('/tmp/agent-fixture');
			await page.getByTestId('agent-scope-add-hermes').click();
			await expect(error).toBeHidden();
			await expect(draft).toHaveValue('');
			expect((await mock.state()).consent.clients[0]!.scopes).toEqual(['/tmp/agent-fixture']);
		});
	}
});
