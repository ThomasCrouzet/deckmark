import { expect, test, type Page } from '@playwright/test';
import { createFirstFile, renameActiveFile, resetAppState, writeSourceContent } from './helpers';

// Issue #1044: each row button names its file or folder, and one name exists
// for each mode in the toolbar, the command palette and the announcements.

test('each row button contains the name of its row', async ({ page }, info) => {
	await resetAppState(page);
	await createFirstFile(page);
	await renameActiveFile(page, 'alpha');
	await writeSourceContent(page, '# Alpha');
	await expect(
		page.locator('#files-panel').getByRole('button', { name: 'Actions du document : alpha' })
	).toBeVisible();

	await page.getByTestId('projects-open').click();
	const dialog = page.getByRole('dialog', { name: 'Projets Markdown' });
	await dialog.getByRole('button', { name: 'Nouveau projet', exact: true }).click();
	await page.getByRole('dialog', { name: 'Nom du projet' }).getByRole('textbox').fill('Projet');
	await page.keyboard.press('Enter');
	await dialog.getByRole('button', { name: 'Nouveau document du projet' }).click();
	await page.getByRole('textbox', { name: /Chemin du document/ }).fill('notes/guide.md');
	await page.keyboard.press('Enter');
	await expect(dialog).toHaveCount(0);

	const tree = page.locator('[data-project-explorer]').first();
	for (const summary of await tree.locator('summary').all())
		if (
			(await summary.evaluate((node) => (node.parentElement as HTMLDetailsElement).open)) === false
		)
			await summary.click();
	const row = tree.locator('[data-project-document="notes/guide.md"]');
	await expect(row).toBeVisible();
	const names = await tree
		.locator(
			'[data-project-document="notes/guide.md"] button, [data-project-folder="notes"] [data-project-action]'
		)
		.evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label') ?? ''));
	expect(names.length).toBeGreaterThanOrEqual(6);
	for (const name of names) expect(name).toMatch(/guide\.md|notes/);
	await info.attach('row-button-names.json', {
		body: JSON.stringify(names),
		contentType: 'application/json'
	});
});

const MODES = {
	fr: {
		palette: 'Palette de commandes',
		modes: [
			['source', 'Source', 'Mode : Source'],
			['wysiwyg', 'Éditer', 'Mode : Éditer'],
			['read', 'Lire', 'Mode : Lire']
		]
	},
	en: {
		palette: 'Command palette',
		modes: [
			['source', 'Source', 'Source mode'],
			['wysiwyg', 'Edit', 'Edit mode'],
			['read', 'Read', 'Read mode']
		]
	}
} as const;

async function paletteShows(page: Page, dialogName: string, name: string) {
	await page.getByRole('button', { name: dialogName }).click();
	const palette = page.getByRole('dialog', { name: dialogName });
	await palette.getByRole('combobox').fill(name);
	await expect(palette.getByRole('option', { name }).first()).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(palette).toHaveCount(0);
}

for (const locale of ['fr', 'en'] as const) {
	test(`mode names match in the toolbar, palette and announcements (${locale})`, async ({
		page
	}, info) => {
		await resetAppState(page);
		await page.evaluate((value) => localStorage.setItem('mdsh:locale', value), locale);
		await page.reload();
		await page.locator('[data-testid="welcome-new"]').click();
		await page.getByTestId('create-note').click();
		const { palette, modes } = MODES[locale];
		for (const [mode, visible, name] of [...modes.slice(1), modes[0]]) {
			const radio = page.locator(`#app-toolbar button[data-mode="${mode}"]`);
			await expect(radio).toHaveText(visible);
			await expect(radio).toHaveAccessibleName(name);
			expect(name).toContain(visible);
			await radio.click();
			await expect(page.getByRole('status').filter({ hasText: name })).toHaveCount(1);
			await paletteShows(page, palette, name);
		}
		await openPaletteAndExpectNoJargon(page, palette);
		await info.attach(`modes-${locale}.png`, {
			body: await page.screenshot(),
			contentType: 'image/png'
		});
	});
}

async function openPaletteAndExpectNoJargon(page: Page, dialogName: string) {
	await page.getByRole('button', { name: dialogName }).click();
	const palette = page.getByRole('dialog', { name: dialogName });
	await expect(palette).toBeVisible();
	await expect(palette).not.toContainText('WYSIWYG');
	await page.keyboard.press('Escape');
}
