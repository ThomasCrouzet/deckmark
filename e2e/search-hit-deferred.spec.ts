import { expect, test, type Page } from '@playwright/test';
import { resetAppState } from './helpers';
import { importMarkdown } from './presentation-helpers';

// A cross-file search hit can point at a closed note whose body is not in
// memory. The open reads the body first, so the line jump must wait for it
// and must land in the target note, not in the note that was active.

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

const lines = Array.from({ length: 2000 }, (_, index) =>
	index === 1499 ? 'needle-target in the large note' : `line ${index + 1} ${'x'.repeat(150)}`
);

async function storedOpenFlag(page: Page, name: string): Promise<boolean | null> {
	return page.evaluate(
		(target) =>
			new Promise<boolean | null>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const rows = database.transaction('drafts', 'readonly').objectStore('drafts').getAll();
					rows.onsuccess = () => {
						database.close();
						const row = (rows.result as { name: string; open?: boolean }[]).find(
							(entry) => entry.name === target
						);
						resolve(row ? row.open !== false : null);
					};
					rows.onerror = () => reject(rows.error);
				};
			}),
		name
	);
}

async function reloadApp(page: Page) {
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ timeout: 15_000 });
}

test('opens a deferred closed note at the search hit line', async ({ page }, info) => {
	await resetAppState(page);
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
	await reloadApp(page);
	// The large note is above the inline body limit, so a reload defers it.
	await importMarkdown(page, lines.join('\n') + '\n', 'Large.md');
	await importMarkdown(page, '# Small\n\nShort active note.\n', 'Small.md');
	await page
		.locator('#files-panel li')
		.filter({ hasText: 'Large' })
		.locator('button[aria-label^="Close "]')
		.click();
	await expect(page.locator('#files-panel li')).toHaveCount(1);
	// Reload only after the stored row records the close, so the large note
	// is a closed row with a deferred body after the reload.
	await expect.poll(() => storedOpenFlag(page, 'Large.md'), { timeout: 15_000 }).toBe(false);
	await reloadApp(page);
	await expect(page.locator('#files-panel li')).toHaveCount(1);
	await expect(page.locator('.cm-content')).toContainText('Short active note.');
	await page.keyboard.press('ControlOrMeta+Shift+f');
	const dialog = page.locator('[aria-labelledby="search-dialog-title"]');
	await dialog.getByRole('combobox').fill('needle-target');
	const hit = page.locator('#search-listbox [role="option"]:not([aria-disabled="true"])');
	await expect(hit).toHaveCount(1, { timeout: 10_000 });
	await hit.click();
	await expect(
		page.locator('#app-toolbar').getByRole('textbox', { name: /^File name/ })
	).toHaveValue('Large', { timeout: 15_000 });
	await expect(page.locator('.cm-activeLine')).toContainText('needle-target', { timeout: 10_000 });
	await info.attach('search-hit.png', { body: await page.screenshot() });
});
