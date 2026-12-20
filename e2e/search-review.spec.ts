import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { openPalette, resetAppState } from './helpers';

// Risks (bug wave 3 findings SEARCH-3 to SEARCH-6):
// - A YAML flow tag list that wraps onto a second line gives one broken tag.
// - A character whose lower case is longer, such as U+0130, moves the
//   highlight of a case-insensitive search hit away from the match.
// - AI setup errors show English text in the French interface.
// - The collection board shows the English word "None" for a missing value.
//
// The cases import notes as files and read the visible interface. The
// default locale of resetAppState is French.

async function importNote(page: Page, name: string, content: string): Promise<void> {
	await page.locator('input[type=file][accept*="text/markdown"]').setInputFiles({
		name,
		mimeType: 'text/markdown',
		buffer: Buffer.from(content)
	});
	await page
		.getByRole('button', { name: /^(Close import report|Fermer le bilan d’import)$/ })
		.click();
}

async function evidence(info: TestInfo, name: string, value: unknown): Promise<void> {
	await info.attach(name, {
		body: JSON.stringify(
			{
				command: 'npx playwright test e2e/search-review.spec.ts --project=chromium --retries=0',
				...info.config.metadata,
				project: info.project.name,
				value
			},
			null,
			2
		),
		contentType: 'application/json'
	});
}

test.beforeEach(async ({ page }) => {
	await resetAppState(page);
});

test('a flow tag list on two lines gives each tag', async ({ page }, info) => {
	await importNote(page, 'Wrapped tags.md', '---\ntags: [alpha,\n  beta]\n---\n# Wrapped tags\n');
	const aside = page.locator('aside');
	const tags = await aside
		.getByRole('button', { name: /^Filtrer par tag / })
		.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
	await evidence(info, 'wrapped-tags.json', { tags });
	await expect(
		aside.getByRole('button', { name: 'Filtrer par tag alpha', exact: true })
	).toBeVisible();
	await expect(
		aside.getByRole('button', { name: 'Filtrer par tag beta', exact: true })
	).toBeVisible();
	await expect(
		aside.getByRole('button', { name: 'Filtrer par tag [alpha', exact: true })
	).toHaveCount(0);
});

test('a case-insensitive hit after dotted capitals highlights the match', async ({
	page
}, info) => {
	const prefix = 'İ'.repeat(40);
	await importNote(page, 'Dotted.md', `# Dotted\n\n${prefix} hello world\n`);
	await page.keyboard.press('ControlOrMeta+Shift+f');
	const dialog = page.locator('[aria-labelledby="search-dialog-title"]');
	await dialog.getByRole('combobox').fill('HELLO');
	const hit = page.locator('#search-listbox [role="option"]:not([aria-disabled="true"])');
	await expect(hit).toHaveCount(1, { timeout: 10_000 });
	const mark = hit.locator('mark');
	await evidence(info, 'dotted-hit.json', {
		snippet: await hit.innerText(),
		mark: await mark.innerText()
	});
	await expect(mark).toHaveText('hello');
});

test('AI setup errors are in French', async ({ page }, info) => {
	await page.keyboard.press('ControlOrMeta+,');
	const settings = page.getByRole('dialog', { name: 'Réglages', exact: true });
	await settings.locator('[data-settings-section="ai"]').click();
	const ai = settings.getByTestId('ai-settings');
	const status = ai.getByTestId('ai-status');
	const messages: string[] = [];

	// The default provider URL is set, so the browser key consent comes first.
	await ai.getByTestId('ai-load-models').click();
	await expect(status).toBeVisible();
	messages.push(await status.innerText());
	await expect(status).toContainText('Confirmez que la clé d’API');

	await ai.getByTestId('ai-base-url').fill('');
	await ai.getByTestId('ai-base-url').blur();
	await ai.getByTestId('ai-load-models').click();
	await expect(status).not.toContainText('Confirmez que');
	messages.push(await status.innerText());
	await expect(status).toContainText('Indiquez l’URL de base du fournisseur.');
	await page.keyboard.press('Escape');

	// Without a model, a request from the assistant panel names the model.
	await page.evaluate(() =>
		localStorage.setItem(
			'mdsh:ai',
			JSON.stringify({
				enabled: true,
				privacyMode: 'direct',
				allowBrowserKey: true,
				baseUrl: 'https://mock.local/v1',
				model: ''
			})
		)
	);
	await page.evaluate(() => sessionStorage.setItem('mdsh:ai-key', 'sk-session'));
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
	await importNote(page, 'Context.md', '# Context\n\nSome text.\n');
	await openPalette(page);
	await page
		.getByRole('dialog', { name: 'Palette de commandes' })
		.getByRole('option', { name: /assistant IA/i })
		.click();
	await page.getByTestId('ai-prompt').fill('Explain this document.');
	await page.getByTestId('ai-send').click();
	const panelError = page.getByTestId('ai-error');
	await expect(panelError).toBeVisible();
	messages.push(await panelError.innerText());
	await expect(panelError).toContainText('Choisissez un modèle avant d’envoyer une requête.');
	await evidence(info, 'ai-errors.json', { messages });
	for (const message of messages)
		expect(message).not.toMatch(/Set a provider|Select a model|Confirm that/);
});

test('the collection board names the column of notes without a value', async ({ page }, info) => {
	await importNote(page, 'Active.md', '---\ntitle: Active\nstatus: active\n---\n# Active\n');
	await importNote(page, 'Unset.md', '---\ntitle: Unset\npriority: 1\n---\n# Unset\n');
	await importNote(page, 'Literal.md', '---\ntitle: Literal\nstatus: None\n---\n# Literal\n');
	await openPalette(page);
	await page
		.getByRole('dialog', { name: 'Palette de commandes' })
		.getByRole('option', { name: /vues tableau/i })
		.click();
	await expect(page.getByTestId('collection-panel')).toBeVisible();
	await page.getByTestId('collection-group').selectOption('status');
	await page.getByTestId('collection-panel').getByRole('button', { name: 'Tableau blanc' }).click();
	const board = page.getByTestId('collection-board');
	const headings = board.locator('.board-column h3');
	await expect(headings).toHaveCount(3);
	const names = await headings.allInnerTexts();
	await evidence(info, 'board-columns.json', { names });
	expect(names).toContain('Sans valeur');
	expect(names).toContain('None');
	await expect(
		board
			.locator('.board-column')
			.filter({ has: page.getByRole('heading', { name: 'Sans valeur' }) })
	).toContainText('Unset');
});
