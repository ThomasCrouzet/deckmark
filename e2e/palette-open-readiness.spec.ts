import { expect, test } from '@playwright/test';
import { createFirstFile, resetAppState, switchToSource } from './helpers';

// §A1.1 - The palette module loads on demand. A click must show the named
// dialog at once: a module that arrives late, or an offline preparation that
// holds the network, must not leave the click without an answer.
//
// The budget below is the open budget of `helpers.openPalette` and stays
// unchanged. Only the dialog must meet it; the commands load under their own
// budget.
const heldAssetDelayMs = 6_000;
const openBudgetMs = 5_000;

test('a late palette module keeps the dialog and its commands usable', async ({ page }, info) => {
	// The click holds every application asset that is still missing. In the
	// recorded failure the palette module needed 6000 ms or more on a loaded
	// runner, and the dialog appeared only after it.
	let holdAssets = false;
	let heldRequests = 0;
	await page.route('**/_app/immutable/**', async (route) => {
		if (holdAssets) {
			heldRequests += 1;
			await new Promise((resolve) => setTimeout(resolve, heldAssetDelayMs));
		}
		await route.continue();
	});

	await resetAppState(page);
	const dialog = page.getByRole('dialog', { name: 'Palette de commandes' });
	const combobox = page.getByRole('combobox');
	const pendingShell = page.locator('[data-palette-pending]');

	holdAssets = true;
	const clickedAt = Date.now();
	await page.getByRole('button', { name: 'Palette de commandes' }).click();
	await expect(dialog).toBeVisible({ timeout: openBudgetMs });
	const dialogShownInMs = Date.now() - clickedAt;
	await expect(pendingShell).toHaveCount(1);

	// The held module is the premise of this case: prove the palette asked for
	// a missing asset, and that the dialog answered before the asset arrived.
	await expect.poll(() => heldRequests, { timeout: 30_000 }).toBeGreaterThan(0);
	expect(dialogShownInMs, 'the dialog must appear before the palette module').toBeLessThan(
		heldAssetDelayMs
	);
	await expect(combobox).toHaveCount(0);

	// The commands replace the shell, stay single and take the keyboard.
	await expect(combobox).toBeVisible({ timeout: 30_000 });
	await expect(page.getByRole('dialog')).toHaveCount(1);
	await expect(pendingShell).toHaveCount(0);
	await expect(combobox).toBeFocused();
	const zipExport = page.getByRole('option', { name: 'Exporter tous les fichiers (ZIP)' });
	await combobox.fill('Exporter tous les fichiers (ZIP)');
	await expect(zipExport).toBeVisible();

	await info.attach('palette-open-timings.json', {
		body: JSON.stringify(
			{ heldAssetDelayMs, openBudgetMs, dialogShownInMs, heldRequests },
			null,
			2
		),
		contentType: 'application/json'
	});
});

test('keys typed while the palette module loads reach the palette, not the editor', async ({
	page
}) => {
	let holdAssets = false;
	let heldRequests = 0;
	await page.route('**/_app/immutable/**', async (route) => {
		if (holdAssets) {
			heldRequests += 1;
			await new Promise((resolve) => setTimeout(resolve, heldAssetDelayMs));
		}
		await route.continue();
	});

	await resetAppState(page);
	await createFirstFile(page);
	await switchToSource(page);
	const editor = page.locator('.cm-content').first();
	await editor.focus();
	await page.keyboard.insertText('Unsaved token A11Y-629');
	const before = await editor.innerText();

	holdAssets = true;
	await page.keyboard.press('ControlOrMeta+Shift+p');
	const pendingShell = page.locator('[data-palette-pending]');
	await expect(pendingShell).toBeVisible({ timeout: openBudgetMs });
	await page.keyboard.type('profils');
	await expect.poll(() => heldRequests, { timeout: 30_000 }).toBeGreaterThan(0);
	await expect(page.getByRole('combobox')).toHaveCount(0);

	// The editor keeps its text, and the palette starts from the typed query.
	expect(await editor.innerText()).toBe(before);
	const combobox = page.getByRole('combobox');
	await expect(combobox).toBeVisible({ timeout: 30_000 });
	await expect(combobox).toHaveValue('profils');
	await expect(combobox).toBeFocused();
	await page.keyboard.type(' d’export');
	await expect(page.getByRole('option').first()).toContainText(/profils d’export/i);
});

test('Enter pressed while the palette module loads runs the command once it arrives', async ({
	page
}) => {
	// Recorded in CI (#927): a second window typed a query and pressed Enter
	// in the pending field. The palette kept the text but dropped the Enter.
	let holdAssets = false;
	let heldRequests = 0;
	await page.route('**/_app/immutable/**', async (route) => {
		if (holdAssets) {
			heldRequests += 1;
			await new Promise((resolve) => setTimeout(resolve, heldAssetDelayMs));
		}
		await route.continue();
	});

	await resetAppState(page);
	holdAssets = true;
	await page.keyboard.press('ControlOrMeta+Shift+p');
	const pendingShell = page.locator('[data-palette-pending]');
	await expect(pendingShell).toBeVisible({ timeout: openBudgetMs });
	await page.keyboard.type('extraits');
	await page.keyboard.press('Enter');
	await expect.poll(() => heldRequests, { timeout: 30_000 }).toBeGreaterThan(0);
	await expect(page.getByRole('combobox')).toHaveCount(0);

	await expect(page.getByTestId('snippets-dialog')).toBeVisible({ timeout: 30_000 });
	await expect(page.getByRole('dialog', { name: 'Palette de commandes' })).toHaveCount(0);
});
