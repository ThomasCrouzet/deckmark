import { expect, test, type Page } from '@playwright/test';
import { actionsMenu, createFirstFile, openActions, openPalette, resetAppState } from './helpers';

// Issue #1057: the Actions menu fits in a 700 px high window, repeats no Export
// menu action, and each item that left it stays in the command palette.

const menuIds = (page: Page) =>
	actionsMenu(page)
		.locator('[data-menu-item]')
		.evaluateAll((items) => items.map((item) => item.getAttribute('data-menu-item') ?? ''));

const EXPORT_IDS = [
	'save',
	'save-as',
	'save-disk',
	'export-md',
	'export-pdf',
	'export-html',
	'export-all',
	'backup'
];

// The French and English palette names of the items that left the menu.
const REMOVED = {
	fr: {
		save: 'Enregistrer',
		'save-as': 'Enregistrer sous',
		'save-disk': 'Enregistrer sur le disque',
		'export-md': 'Exporter en Markdown',
		'export-pdf': 'Exporter en PDF',
		'export-html': 'Exporter en HTML',
		'export-all': 'Exporter tous les fichiers (ZIP)',
		backup: 'Sauvegardes et restauration',
		'open-local': 'Importer .md',
		'edit-original': 'Modifier l’original',
		'edit-copy': 'Modifier une copie',
		'snippet-save-selection': 'Enregistrer la sélection comme extrait...',
		'snippet-save-file': 'Enregistrer le fichier comme extrait...'
	},
	en: {
		save: 'Save',
		'save-as': 'Save As',
		'save-disk': 'Save to disk',
		'export-md': 'Export as Markdown',
		'export-pdf': 'Export as PDF',
		'export-html': 'Export as HTML',
		'export-all': 'Export all files (ZIP)',
		backup: 'Backups and recovery',
		'open-local': 'Import .md',
		'edit-original': 'Edit the original',
		'edit-copy': 'Edit a copy',
		'snippet-save-selection': 'Save selection as snippet...',
		'snippet-save-file': 'Save file as snippet...'
	}
} as const;

for (const locale of ['fr', 'en'] as const) {
	test(`the Actions menu fits in a 700 px window and repeats no export (${locale})`, async ({
		page
	}, info) => {
		await page.setViewportSize({ width: 1280, height: 700 });
		await resetAppState(page);
		await page.evaluate((value) => localStorage.setItem('mdsh:locale', value), locale);
		await page.reload();
		await page.locator('[data-testid="welcome-new"]').click();
		await page.getByTestId('create-note').click();
		const report: Record<string, unknown> = {};
		// Read mode adds the Focus item, so it is the longest menu.
		for (const mode of ['source', 'read']) {
			await page.locator(`button[data-mode="${mode}"]`).click();
			await openActions(page);
			const menu = actionsMenu(page);
			const size = await menu.evaluate((node) => ({
				scroll: node.scrollHeight,
				client: node.clientHeight,
				bottom: node.getBoundingClientRect().bottom
			}));
			expect(size.scroll).toBeLessThanOrEqual(size.client);
			expect(size.bottom).toBeLessThanOrEqual(700);
			const ids = await menuIds(page);
			const removed = Object.keys(REMOVED[locale]);
			expect(ids.filter((id) => EXPORT_IDS.includes(id) || removed.includes(id))).toEqual([]);
			report[mode] = { ids, ...size };
			await info.attach(`actions-${locale}-${mode}.png`, {
				body: await page.screenshot(),
				contentType: 'image/png'
			});
			await page.keyboard.press('Escape');
		}
		await info.attach(`actions-${locale}.json`, {
			body: JSON.stringify(report, null, 2),
			contentType: 'application/json'
		});
	});
}

test('each item that left the Actions menu stays in the command palette', async ({
	page
}, info) => {
	await resetAppState(page);
	await createFirstFile(page);
	await openPalette(page);
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	const found: string[] = [];
	for (const [id, label] of Object.entries(REMOVED.fr)) {
		await palette.getByRole('combobox').fill(label);
		await expect(
			palette
				.getByRole('option')
				.filter({ has: page.getByText(label, { exact: true }) })
				.first(),
			id
		).toBeVisible();
		found.push(id);
	}
	// "Open a local file" has one name now. Its words still find the command.
	await palette.getByRole('combobox').fill('ouvrir un fichier local');
	await expect(palette.getByRole('option').first()).toContainText('Importer .md');
	await info.attach('palette-removed-items.json', {
		body: JSON.stringify(found),
		contentType: 'application/json'
	});
});

// A tablet portrait top bar has no Export button. The Actions menu then keeps
// the export commands in one submenu, and it still fits.
test('a top bar without Export keeps the export commands in one submenu', async ({
	page
}, info) => {
	await page.setViewportSize({ width: 700, height: 700 });
	await resetAppState(page);
	await page.locator('[data-testid="welcome-new"]').click();
	await page.getByTestId('create-note').click();
	await expect(page.locator('#app-toolbar .export-action')).toHaveCount(0);
	await openActions(page);
	const menu = actionsMenu(page);
	const size = await menu.evaluate((node) => [node.scrollHeight, node.clientHeight]);
	expect(size[0]).toBeLessThanOrEqual(size[1]!);
	await menu.getByRole('menuitem', { name: 'Enregistrer et exporter' }).click();
	const sub = page.getByRole('menu', { name: 'Enregistrer et exporter' });
	await expect(sub.getByRole('menuitem', { name: 'Exporter en PDF' })).toBeVisible();
	await info.attach('actions-compact.png', {
		body: await page.screenshot(),
		contentType: 'image/png'
	});
});

// The native menu exists in DeckMark Desktop only. Serve a Desktop build and
// set DESKTOP_MENU_REVIEW=1. The mock records each native menu item.
test('the native menu and the palette use the same names', async ({ page }, info) => {
	test.skip(
		process.env.DESKTOP_MENU_REVIEW !== '1',
		'Requires a DeckMark Desktop build and DESKTOP_MENU_REVIEW=1.'
	);
	await page.addInitScript(() => {
		const items: Record<string, string> = {};
		let rid = 0;
		Object.assign(window, { __nativeMenu: items });
		const invoke = async (command: string, args: { options?: { id?: string; text?: string } }) => {
			if (command !== 'plugin:menu|new') return command === 'plugin:event|listen' ? 1 : null;
			const { id, text } = args.options ?? {};
			if (id && text) items[id] = text;
			return [++rid, id ?? String(rid)];
		};
		Object.defineProperty(window, '__TAURI_INTERNALS__', {
			value: { transformCallback: () => 1, invoke },
			configurable: true
		});
		Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
			value: { unregisterListener: () => {} },
			configurable: true
		});
	});
	await resetAppState(page);
	await page.locator('[data-testid="welcome-new"]').click();
	await page.getByTestId('create-note').click();
	const read = () =>
		page.evaluate(
			() => (window as unknown as { __nativeMenu: Record<string, string> }).__nativeMenu
		);
	const ids = [
		'new',
		'open',
		'save',
		'save-as',
		'export-md',
		'export-pdf',
		'export-html',
		'export-zip',
		'settings'
	];
	await expect
		.poll(async () => {
			const items = await read();
			return ids.filter((id) => !items[id]);
		})
		.toEqual([]);
	const native = await read();
	await openPalette(page);
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	for (const id of ids) {
		await palette.getByRole('combobox').fill(native[id]!);
		await expect(
			palette
				.getByRole('option')
				.filter({ has: page.getByText(native[id]!, { exact: true }) })
				.first(),
			`${id}: ${native[id]}`
		).toBeVisible();
	}
	await info.attach('native-menu-names.json', {
		body: JSON.stringify(native),
		contentType: 'application/json'
	});
});
