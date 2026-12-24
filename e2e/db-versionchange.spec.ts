import { expect, test, type Page } from '@playwright/test';
import { createFirstFile, resetAppState } from './helpers';

async function readDraftContent(page: Page): Promise<string> {
	return page.evaluate(async () => {
		// Read the installed version. A fixed number stops the upgrade when the
		// application schema reaches it.
		const installed = (await indexedDB.databases()).find(({ name }) => name === 'mdsh')?.version;
		if (!installed) throw new Error('The application database is not open.');
		return new Promise<string>((resolve) => {
			const request = indexedDB.open('mdsh', installed + 10);
			request.onerror = () => resolve('');
			request.onsuccess = () => {
				const database = request.result;
				const cursor = database.transaction('drafts').objectStore('drafts').openCursor();
				cursor.onerror = () => {
					database.close();
					resolve('');
				};
				cursor.onsuccess = () => {
					const content = (cursor.result?.value as { content?: string } | undefined)?.content ?? '';
					database.close();
					resolve(content);
				};
			};
		});
	});
}

test('a schema upgrade flushes the stale tab, closes it, and asks to reload', async ({ page }) => {
	await resetAppState(page);
	await createFirstFile(page);
	await page.locator('button[data-mode="source"]').click();
	const editor = page.locator('.cm-content').first();
	await editor.click();
	await page.keyboard.press('ControlOrMeta+a');
	const pending = 'typed before the schema upgrade';
	await page.keyboard.insertText(pending);

	// Opening the same database at a newer version sends versionchange to the
	// running app. The upgrade waits until the old tab closes its connection.
	const opened = await readDraftContent(page);
	expect(opened).toContain(pending);
	await expect(
		page.getByText(
			'Une version plus récente de DeckMark est ouverte dans un autre onglet. Rechargez cet onglet pour continuer à enregistrer.'
		)
	).toBeVisible();
	await expect(page.getByRole('button', { name: 'Recharger' })).toBeVisible();
});
