import { expect, test } from '@playwright/test';
import { resetAppState } from './helpers';

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

// A backup stores project images as base64 text in the same 64 MiB file as
// the notes. The early warning must count them, or the first sign of the
// limit is a failed backup.
test('warns before project images fill the backup limit', async ({ page }) => {
	test.setTimeout(60_000);
	await resetAppState(page);
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
	// 10 images of 4 MiB are 40 MiB of bytes and about 53 MiB of base64 text,
	// above the 80 % warning share of 64 MiB. The notes stay empty.
	await page.evaluate(
		() =>
			new Promise<void>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const transaction = database.transaction(['projects', 'projectAssets'], 'readwrite');
					transaction.objectStore('projects').put({
						id: 'capacity-project',
						name: 'Capacity project',
						createdAt: 1,
						updatedAt: 1
					});
					const size = 4 * 1024 * 1024;
					for (let index = 0; index < 10; index += 1)
						transaction.objectStore('projectAssets').put({
							id: `capacity-asset-${index}`,
							projectId: 'capacity-project',
							path: `assets/photo-${index}.png`,
							mime: 'image/png',
							data: new Uint8Array(size).fill(index),
							bytes: size
						});
					transaction.oncomplete = () => {
						database.close();
						resolve();
					};
					transaction.onerror = () => {
						database.close();
						reject(transaction.error);
					};
				};
			})
	);
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ timeout: 30_000 });
	await expect(page.getByText(/of the 64 MiB that a backup allows/)).toBeVisible({
		timeout: 15_000
	});
});
