import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { resetAppState } from './helpers';

// "Copy as rich HTML" on a project note must resolve the relative image
// to the stored project asset, as the HTML export does.

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

async function seedProjectNote(page: Page, png: string) {
	await page.evaluate(async (red) => {
		const bytes = Uint8Array.from(atob(red), (character) => character.charCodeAt(0));
		await new Promise<void>((resolve, reject) => {
			const request = indexedDB.open('mdsh');
			request.onerror = () => reject(request.error);
			request.onsuccess = () => {
				const database = request.result;
				const transaction = database.transaction(
					['projects', 'drafts', 'projectAssets'],
					'readwrite'
				);
				transaction.objectStore('projects').put({
					id: 'copy-project',
					name: 'Copy project',
					createdAt: 1,
					updatedAt: 1
				});
				transaction.objectStore('projectAssets').put({
					id: 'asset-logo',
					projectId: 'copy-project',
					path: 'assets/logo.png',
					mime: 'image/png',
					data: bytes
				});
				transaction.objectStore('drafts').put({
					id: 'note-copy',
					name: 'note.md',
					content: '# Copy\n\n![Logo](../assets/logo.png)\n\nAfter the image.\n',
					projectId: 'copy-project',
					relativePath: 'notes/note.md',
					createdAt: 1,
					updatedAt: 1,
					order: 0
				});
				transaction.oncomplete = () => {
					database.close();
					resolve();
				};
				transaction.onerror = () => reject(transaction.error);
			};
		});
		localStorage.setItem('mdsh:activeId', 'note-copy');
		localStorage.setItem('mdsh:locale', 'en');
	}, png);
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
}

test('copies a project note image as rich HTML', async ({ page, context }, info) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await resetAppState(page);
	const png = (await readFile('static/pwa-192x192.png')).toString('base64');
	await seedProjectNote(page, png);
	await expect(page.locator('.cm-content')).toContainText('After the image.', { timeout: 15_000 });
	await page.keyboard.press('ControlOrMeta+Shift+p');
	const palette = page.getByRole('dialog');
	await palette.getByRole('combobox').fill('Copy as rich HTML');
	await palette
		.getByRole('option', { name: /Copy as rich HTML/ })
		.first()
		.click();
	await expect(page.getByRole('status').filter({ hasText: 'HTML copied.' })).toBeVisible();
	const html = await page.evaluate(async () => {
		const [item] = await navigator.clipboard.read();
		return item ? await (await item.getType('text/html')).text() : '';
	});
	await info.attach('copied.html', { body: html, contentType: 'text/html' });
	expect(html).toContain('alt="Logo"');
	expect(html).toMatch(/<img[^>]+src="data:image\/png;base64,/);
	expect(html).toContain('After the image.');
});
