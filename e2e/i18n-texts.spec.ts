import { expect, test, type Page } from '@playwright/test';
import { createFirstFile, openPalette, resetAppState, writeSourceContent } from './helpers';

// Issue #1049. The French interface shows no English word and no raw plural.

async function importNote(page: Page, markdown: string) {
	await page.locator('input[type="file"][accept*="text/markdown"]').setInputFiles({
		name: 'blocs.md',
		mimeType: 'text/markdown',
		buffer: Buffer.from(markdown)
	});
}

test('the counters use the singular form for one', async ({ page }) => {
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, 'un');
	await expect(page.getByText('1 mot', { exact: true })).toBeVisible();
	await expect(page.getByText('1 ligne', { exact: true })).toBeVisible();
	await writeSourceContent(page, 'un deux');
	await expect(page.getByText('2 mots', { exact: true })).toBeVisible();
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
	await page.reload();
	await expect(page.getByText('2 words', { exact: true })).toBeVisible();
	await writeSourceContent(page, 'one');
	await expect(page.getByText('1 word', { exact: true })).toBeVisible();
	await expect(page.getByText('1 line', { exact: true })).toBeVisible();
});

test('the editor block buttons are French', async ({ page }) => {
	await resetAppState(page, { mode: 'wysiwyg' });
	await importNote(page, '```js\nconst a = 1;\n```\n\n```mermaid\ngraph LR\n  A --> B\n```\n');
	const blocks = page.locator('.milkdown-code-block');
	await expect(blocks).toHaveCount(2);
	await expect(blocks.first().locator('.copy-button')).toContainText('Copier');
	const diagram = blocks.nth(1);
	await expect(diagram.locator('.preview-toggle-button')).toContainText('Modifier');
	await diagram.locator('.preview-toggle-button').click();
	await expect(diagram.locator('.preview-toggle-button')).toContainText('Masquer');
});

test('the shortcut list uses French key names', async ({ page }) => {
	await resetAppState(page);
	await page.keyboard.press('ControlOrMeta+,');
	const dialog = page.getByRole('dialog', { name: 'Réglages', exact: true });
	await dialog.locator('[data-settings-section="shortcuts"]').click();
	const keys = dialog.locator('kbd.set-key');
	await expect(keys.filter({ hasText: 'Échap' }).first()).toBeAttached();
	await expect(keys.filter({ hasText: 'Entrée' }).first()).toBeAttached();
	await expect(keys.filter({ hasText: /Escape|Enter|Shift/ })).toHaveCount(0);
});

test('untouched default export profiles are translated, renamed ones stay', async ({ page }) => {
	await resetAppState(page);
	const base = {
		pageSize: 'A4',
		marginMm: 18,
		fontFamily: 'serif',
		fontSizePt: 11,
		includeCover: false,
		header: '',
		footer: '',
		createdAt: 0,
		updatedAt: 0
	};
	const stored = [
		{ ...base, id: 'builtin:a4-document', name: 'A4 document', format: 'pdf' },
		{ ...base, id: 'builtin:letter-report', name: 'My report', format: 'html' }
	];
	await page.evaluate(
		(value) => localStorage.setItem('mdsh:export-profiles', value),
		JSON.stringify(stored)
	);
	await page.reload();
	await openPalette(page);
	await page.getByRole('option', { name: /profils d’export/i }).click();
	const panel = page.getByTestId('export-profiles');
	await expect(panel.getByRole('option', { name: /Document A4/ })).toBeVisible();
	await expect(panel.getByRole('option', { name: /My report/ })).toBeVisible();
	await panel.getByRole('option', { name: /Document A4/ }).click();
	await expect(panel.getByRole('textbox', { name: 'Nom' })).toHaveValue('Document A4');
	expect(await page.evaluate(() => localStorage.getItem('mdsh:export-profiles'))).toBe(
		JSON.stringify(stored)
	);
});
