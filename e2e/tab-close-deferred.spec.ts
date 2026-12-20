import { expect, test, type Page } from '@playwright/test';
import { resetAppState, seedFiles } from './helpers';

// After a reload, only the active tab body is read. The other open tabs stay
// deferred. A close of such a tab must record the closed state and keep the
// exact body in the closed row.

async function openFlags(page: Page): Promise<Record<string, string>> {
	return page.evaluate(
		() =>
			new Promise<Record<string, string>>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const rows = database.transaction('drafts', 'readonly').objectStore('drafts').getAll();
					rows.onsuccess = () => {
						database.close();
						const flags: Record<string, string> = {};
						for (const row of rows.result as { name: string; open?: boolean; content: string }[])
							flags[row.name] = `${row.open === false ? 'closed' : 'open'}: ${row.content}`;
						resolve(flags);
					};
					rows.onerror = () => reject(rows.error);
				};
			})
	);
}

async function reloadApp(page: Page): Promise<void> {
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ timeout: 15_000 });
}

const tabs = (page: Page) => page.locator('#files-panel li');

test('closes a deferred tab after a reload and keeps it closed', async ({ page }, info) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await resetAppState(page);
	await seedFiles(page, [
		{ name: 'Alpha.md', content: '# Alpha body' },
		{ name: 'Beta.md', content: '# Beta body' },
		{ name: 'Gamma.md', content: '# Gamma body' }
	]);
	await expect
		.poll(() => openFlags(page))
		.toEqual({
			'Alpha.md': 'open: # Alpha body',
			'Beta.md': 'open: # Beta body',
			'Gamma.md': 'open: # Gamma body'
		});
	await reloadApp(page);
	await expect(tabs(page)).toHaveCount(3);
	await tabs(page).filter({ hasText: 'Alpha' }).locator('button[aria-label^="Fermer "]').click();
	await expect(tabs(page)).toHaveCount(2);
	await expect
		.poll(() => openFlags(page))
		.toEqual({
			'Alpha.md': 'closed: # Alpha body',
			'Beta.md': 'open: # Beta body',
			'Gamma.md': 'open: # Gamma body'
		});
	await reloadApp(page);
	await expect(tabs(page)).toHaveCount(2);
	await expect(tabs(page).filter({ hasText: 'Alpha' })).toHaveCount(0);
	await info.attach('page-errors.json', {
		body: JSON.stringify(errors, null, 2),
		contentType: 'application/json'
	});
	expect(errors).toEqual([]);
});
