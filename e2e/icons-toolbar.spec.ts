import { expect, test, type Locator, type Page } from '@playwright/test';
import { createFirstFile, resetAppState, writeSourceContent } from './helpers';

test.use({ locale: 'fr-FR', reducedMotion: 'reduce' });

// Decision D4 and O2: Save left the top bar. Export opens the "Save and
// export" menu, and Actions is an anchored menu without these commands.
const actionsDialog = (page: Page) => page.getByRole('menu', { name: 'Actions', exact: true });
const exportMenu = (page: Page) =>
	page.getByRole('menu', { name: 'Enregistrer et exporter', exact: true });

async function openActions(page: Page) {
	await page.locator('[data-actions-trigger]').click();
	await expect(actionsDialog(page)).toBeVisible();
}

async function clickExport(page: Page, name: string) {
	await page.locator('#app-toolbar').getByRole('button', { name: 'Exporter', exact: true }).click();
	await exportMenu(page).locator(`[role="menuitem"][data-label="${name}"]`).click();
}

async function mockSavePicker(page: Page, name: string) {
	await page.evaluate(async (target) => {
		const root = await navigator.storage.getDirectory();
		const handle = await root.getFileHandle(target, { create: true });
		Object.defineProperty(window, 'showSaveFilePicker', {
			configurable: true,
			value: async () => handle
		});
	}, name);
}

const storageStatus = (page: Page) => page.locator('#app-toolbar [data-testid^="storage-status-"]');

/**
 * Chromium refuses a read (NotReadableError) while a writable stream replaces
 * the same file. Read only after the app reports that its write finished.
 */
function readOpfs(page: Page, name: string): Promise<string> {
	return page.evaluate(async (target) => {
		const root = await navigator.storage.getDirectory();
		const handle = await root.getFileHandle(target);
		return (await handle.getFile()).text();
	}, name);
}

/** Visible buttons that render exactly one glyph, with normalized SVG markup. */
async function glyphs(buttons: Locator) {
	return buttons.evaluateAll((elements) =>
		elements
			.filter((element) => element.getClientRects().length > 0 && element.querySelector('svg'))
			.map((element) => ({
				name:
					element.getAttribute('data-label') ??
					element.getAttribute('aria-label') ??
					element.textContent?.trim() ??
					'',
				glyph: element.querySelector('svg')!.innerHTML.replace(/\s+/g, ' ')
			}))
	);
}

test('the toolbar keeps Export, and only Export labels the disk writes', async ({ page }, info) => {
	await resetAppState(page);
	await createFirstFile(page);
	const toolbar = page.locator('#app-toolbar');

	await expect(toolbar.getByTestId('save-document')).toHaveCount(0);
	await expect(toolbar.getByRole('button', { name: 'Exporter', exact: true })).toBeVisible();
	// Issue #721: these actions moved to the labeled Actions menu.
	await expect(toolbar.getByTestId('save-as')).toHaveCount(0);
	await expect(toolbar.getByTestId('save-to-disk')).toHaveCount(0);
	await expect(toolbar.getByRole('button', { name: 'Exporter en PDF', exact: true })).toHaveCount(
		0
	);

	const labels = [
		'Enregistrer',
		'Enregistrer sous',
		'Enregistrer sur le disque',
		'Exporter en Markdown',
		'Exporter en PDF'
	];
	// Issue #1057: the Actions menu does not repeat the Export menu.
	await openActions(page);
	for (const label of labels)
		await expect(
			actionsDialog(page).locator(`[role="menuitem"][data-label="${label}"]`)
		).toHaveCount(0);
	await page.keyboard.press('Escape');

	await toolbar.getByRole('button', { name: 'Exporter', exact: true }).click();
	for (const label of labels)
		await expect(
			exportMenu(page).locator(`[role="menuitem"][data-label="${label}"]`)
		).toBeVisible();

	await info.attach('actions-menu.json', {
		body: JSON.stringify({ toolbar: ['Exporter'], actions: labels, export: labels }, null, 2),
		contentType: 'application/json'
	});
	await info.attach('actions-menu.png', { body: await page.screenshot() });
});

test('Export menu Save, Save As, Save to disk and Markdown export still work', async ({
	page
}, info) => {
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, '# Actions\n\nFirst body');

	// Save to disk works from the Export menu and links the draft. The link
	// reports a saved state when the write closed the file.
	await mockSavePicker(page, 'disk-copy.md');
	await clickExport(page, 'Enregistrer sur le disque');
	await expect(storageStatus(page)).toHaveAttribute('data-origin', 'disk');
	await expect(storageStatus(page)).toHaveAttribute('data-sync', 'saved');
	expect(await readOpfs(page, 'disk-copy.md')).toContain('First body');

	// Save in the Export menu writes the linked file in place.
	// The edit marks the link pending until a write. An automatic disk write
	// can end before the check, so saved is also a valid state here.
	await writeSourceContent(page, '# Actions\n\nSecond body');
	await expect(storageStatus(page)).toHaveAttribute('data-sync', /^(pending|saved)$/);
	await clickExport(page, 'Enregistrer');
	await expect(storageStatus(page)).toHaveAttribute('data-sync', 'saved');
	expect(await readOpfs(page, 'disk-copy.md')).toContain('Second body');

	// Save As writes a second file and keeps the link unchanged. Its notice
	// follows the write.
	await mockSavePicker(page, 'actions-copy.md');
	await clickExport(page, 'Enregistrer sous');
	await expect(
		page.getByText('Copie enregistrée sous « actions-copy.md ». La source liée reste inchangée.')
	).toBeVisible();
	expect(await readOpfs(page, 'actions-copy.md')).toContain('Second body');
	expect(await readOpfs(page, 'disk-copy.md')).toContain('Second body');
	await expect(storageStatus(page)).toHaveAttribute('data-sync', 'saved');

	// Export stays on the toolbar. It opens the menu; the Markdown export writes the file.
	const pending = page.waitForEvent('download');
	await clickExport(page, 'Exporter en Markdown');
	const download = await pending;
	expect(download.suggestedFilename()).toMatch(/\.md$/);

	await info.attach('actions-workflow.json', {
		body: JSON.stringify(
			{
				savedToDisk: await readOpfs(page, 'disk-copy.md'),
				savedAs: await readOpfs(page, 'actions-copy.md'),
				exported: download.suggestedFilename()
			},
			null,
			2
		),
		contentType: 'application/json'
	});
	await info.attach('actions-workflow.png', { body: await page.screenshot() });
});

test('Save and Export use distinct glyphs in the toolbar and the Export menu', async ({
	page
}, info) => {
	await resetAppState(page);
	await createFirstFile(page);

	const toolbarGlyphs = await glyphs(page.locator('#app-toolbar button'));
	const toolbarDuplicates = toolbarGlyphs.filter(
		(entry, index) => toolbarGlyphs.findIndex((other) => other.glyph === entry.glyph) !== index
	);
	expect(toolbarGlyphs.length).toBeGreaterThan(4);
	expect(toolbarDuplicates).toEqual([]);
	const toolbarExport = toolbarGlyphs.find((entry) => entry.name === 'Exporter');
	expect(toolbarExport).toBeDefined();

	await page.locator('#app-toolbar').getByRole('button', { name: 'Exporter', exact: true }).click();
	const actionGlyphs = await glyphs(exportMenu(page).locator('[role="menuitem"]'));
	const names = [
		'Enregistrer',
		'Enregistrer sous',
		'Enregistrer sur le disque',
		'Exporter en Markdown'
	];
	const cluster = actionGlyphs.filter((entry) => names.includes(entry.name));
	expect(cluster).toHaveLength(names.length);
	expect(new Set(cluster.map((entry) => entry.glyph)).size).toBe(cluster.length);

	await info.attach('glyph-map.json', {
		body: JSON.stringify({ toolbar: toolbarGlyphs, actions: cluster }, null, 2),
		contentType: 'application/json'
	});
	await info.attach('glyph-map.png', { body: await page.screenshot() });
});
