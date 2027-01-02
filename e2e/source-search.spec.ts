import { expect, test, type Locator, type Page } from '@playwright/test';
import { createFirstFile, resetAppState, switchToSource, writeSourceContent } from './helpers';

// Issue #1055: the Source mode search shows the current match and the total,
// and has the place, labels and order of the Edit mode search.

const LABELS = {
	fr: [
		'Rechercher dans ce document',
		'Résultat précédent',
		'Résultat suivant',
		'Fermer la navigation du document'
	],
	en: ['Find in this document', 'Previous match', 'Next match', 'Close document navigation']
} as const;

// The names of the first row, in reading and tab order.
const firstRow = (bar: Locator) =>
	bar
		.locator('input:not([type="checkbox"]), button, [role="status"]')
		.evaluateAll((nodes) =>
			nodes.map((node) =>
				node.getAttribute('role') === 'status' ? 'count' : node.getAttribute('aria-label')
			)
		);

async function openSearch(page: Page) {
	await page.keyboard.press('ControlOrMeta+f');
	const panel = page.locator('.cm-search');
	await expect(panel).toBeVisible();
	return panel;
}

for (const locale of ['fr', 'en'] as const) {
	test(`Source search matches the Edit search and counts matches (${locale})`, async ({
		page
	}, info) => {
		await resetAppState(page);
		await createFirstFile(page);
		await page.evaluate((value) => localStorage.setItem('mdsh:locale', value), locale);
		await writeSourceContent(page, 'alpha un\n\nALPHA deux\n\nalpha trois');
		await page.reload();
		const [find, previous, next, close] = LABELS[locale];
		const expected = [find, 'count', previous, next, close];

		await page.locator('button[data-mode="wysiwyg"]').click();
		await expect(page.locator('.ProseMirror p')).toHaveCount(3);
		await page.keyboard.press('ControlOrMeta+f');
		const editBar = page.locator('[data-document-navigation]');
		await editBar.getByRole('searchbox').fill('alpha');
		await expect(editBar.getByRole('status')).toHaveText('1/3');
		await page.keyboard.press('Enter');
		await expect(editBar.getByRole('status')).toHaveText('2/3');
		expect(await firstRow(editBar)).toEqual(expected);
		const editTop = (await editBar.boundingBox())!.y;
		await page.keyboard.press('Escape');

		await switchToSource(page);
		await page.locator('.cm-content').click();
		await page.keyboard.press('ControlOrMeta+Home');
		const panel = await openSearch(page);
		expect(await firstRow(panel.locator('[data-search-row="find"]'))).toEqual(expected);
		const panelBox = (await panel.boundingBox())!;
		expect(Math.abs(panelBox.y - editTop)).toBeLessThan(8);
		const count = panel.getByRole('status');
		await expect(count).toHaveText('0/0');
		// As in Edit mode, the first match shows while the user types.
		await page.keyboard.type('alpha');
		await expect(count).toHaveText('1/3');
		await page.keyboard.press('Enter');
		await expect(count).toHaveText('2/3');
		await page.keyboard.press('Shift+Enter');
		await expect(count).toHaveText('1/3');
		await panel.getByRole('button', { name: next }).click();
		await expect(count).toHaveText('2/3');
		await panel.getByRole('button', { name: previous }).click();
		await expect(count).toHaveText('1/3');
		await panel.locator('input[name="case"]').check();
		await expect(count).toHaveText(/\/2$/);
		await panel.locator('input[name="case"]').uncheck();
		await panel.locator('input[name="re"]').check();
		await panel.locator('input[name="search"]').fill('al(');
		await expect(count).toHaveText('0/0');
		await panel.locator('input[name="search"]').fill('al.ha');
		await expect(count).toHaveText(/\/3$/);
		await panel.locator('input[name="re"]').uncheck();
		await panel.locator('input[name="search"]').fill('alpha');
		await info.attach(`search-${locale}.png`, {
			body: await page.screenshot(),
			contentType: 'image/png'
		});

		// Replace one match, then all the others.
		await panel.locator('input[name="replace"]').fill('beta');
		await panel.locator('input[name="search"]').press('Enter');
		await panel.locator('button[name="replace"]').click();
		await expect(count).toHaveText(/\/2$/);
		await panel.locator('button[name="replaceAll"]').click();
		await expect(count).toHaveText('0/0');
		await expect(page.locator('.cm-content')).toContainText('beta trois');
		await panel.locator('input[name="search"]').press('Escape');
		await expect(panel).toHaveCount(0);
		await expect(page.locator('.cm-content')).toBeFocused();
	});
}

test('the count follows edits and stays fast in a large document', async ({ page }, info) => {
	await resetAppState(page);
	await createFirstFile(page);
	const lines = Array.from({ length: 12_000 }, (_, index) => `line ${index} needle`);
	// Import the file. Typed input of this size takes longer than the test.
	await page.locator('input[type="file"][accept*="text/markdown"]').setInputFiles({
		name: 'large.md',
		mimeType: 'text/markdown',
		buffer: Buffer.from(lines.join('\n'))
	});
	await expect(page.locator('input[aria-label^="Nom du fichier"]')).toHaveValue('large');
	await switchToSource(page);
	await page.locator('.cm-content').click();
	await page.keyboard.press('ControlOrMeta+Home');
	const panel = await openSearch(page);
	const count = panel.getByRole('status');
	const start = Date.now();
	await page.keyboard.type('needle');
	await expect(count).toHaveText('1/10000+');
	const counted = Date.now() - start;
	await page.keyboard.press('Enter');
	await expect(count).toHaveText('2/10000+');
	await panel.locator('input[name="search"]').fill('line 11999 ');
	await expect(count).toHaveText('1/1');
	// The match is at the end of the document and comes into view.
	await expect(page.locator('.cm-searchMatch-selected')).toBeInViewport();
	await page.locator('.cm-content').click();
	await page.keyboard.press('ControlOrMeta+Home');
	await page.keyboard.insertText('line 11999 \n');
	await expect(count).toHaveText(/\/2$/);
	await info.attach('large-count.json', {
		body: JSON.stringify({ lines: lines.length, countedMs: counted }),
		contentType: 'application/json'
	});
});

test('typing a query shows the first match and keeps the selection, the focus and undo', async ({
	page
}) => {
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, 'alpha un\n\nalpha deux\n\nfin');
	await page.locator('.cm-content').click();
	await page.keyboard.press('ControlOrMeta+End');
	await page.keyboard.insertText('X');
	const panel = await openSearch(page);
	const field = panel.locator('input[name="search"]');
	const count = panel.getByRole('status');
	const shown = page.locator('.cm-searchMatch-selected');
	await field.fill('');
	for (const letter of 'alp') {
		await page.keyboard.type(letter);
		await expect(count).toHaveText(letter === 'a' ? '1/4' : '1/2');
		await expect(field).toBeFocused();
	}
	await expect(shown).toHaveText('alp');
	await field.fill('absent');
	await expect(count).toHaveText('0/0');
	await expect(shown).toHaveCount(0);
	await field.fill('alpha');
	await expect(shown).toHaveText('alpha');

	// The cursor did not move: Escape goes back to the end of the document.
	await page.keyboard.press('Escape');
	await expect(panel).toHaveCount(0);
	await expect(shown).toHaveCount(0);
	await page.keyboard.insertText('Y');
	await expect(page.locator('.cm-content')).toContainText('finXY');
	await page.keyboard.press('ControlOrMeta+z');
	await page.keyboard.press('ControlOrMeta+z');
	await expect(page.locator('.cm-line').last()).toHaveText('fin');

	// Replace acts on the match that shows.
	await openSearch(page);
	await field.fill('alpha');
	await expect(count).toHaveText('1/2');
	await panel.locator('input[name="replace"]').fill('beta');
	await panel.locator('button[name="replace"]').click();
	await expect(page.locator('.cm-line').first()).toHaveText('beta un');
	await expect(count).toHaveText('1/1');
});

test('Replace at once after the replacement text changes the match that shows', async ({
	page
}) => {
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, 'alpha un\n\nalpha deux\n\nfin');
	await page.locator('.cm-content').click();
	await page.keyboard.press('ControlOrMeta+End');
	const panel = await openSearch(page);
	await panel.locator('input[name="search"]').fill('alpha');
	await expect(page.locator('.cm-searchMatch-selected')).toHaveText('alpha');
	// One task types and clicks, so no delayed count can run between them.
	await panel.evaluate((element) => {
		const replace = element.querySelector<HTMLInputElement>('input[name="replace"]')!;
		replace.value = 'beta';
		replace.dispatchEvent(new Event('input', { bubbles: true }));
		element.querySelector<HTMLButtonElement>('button[name="replace"]')!.click();
	});
	await expect(page.locator('.cm-line').first()).toHaveText('beta un');
	await expect(panel.getByRole('status')).toHaveText('1/1');
});
