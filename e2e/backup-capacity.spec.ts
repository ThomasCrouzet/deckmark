import { expect, test } from '@playwright/test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

// WR1-F1: "Edit a copy" of a project image gives a standalone draft that
// keeps its data URI. A backup writes that data, so the warning must count it.
test('warns before standalone image copies fill the backup limit', async ({ page }) => {
	test.setTimeout(120_000);
	await resetAppState(page);
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ timeout: 30_000 });
	// 10 images of 4 MiB are about 53 MiB of base64 text in the backup.
	const data = `data:image/png;base64,${Buffer.alloc(4 * 1024 * 1024, 7).toString('base64')}`;
	const backup = {
		format: 'mdsh-backup',
		schemaVersion: 2,
		exportedAt: 1_725_000_000_000,
		drafts: Array.from({ length: 10 }, (_, index) => ({
			id: `copy-${index}`,
			name: `photo-${index} (copy).png`,
			content: '',
			kind: 'image',
			mime: 'image/png',
			data,
			origin: 'imported',
			createdAt: 1_725_000_000_000,
			updatedAt: 1_725_000_000_000,
			order: index,
			open: index === 0
		})),
		workspaces: [],
		templates: [],
		projects: [],
		projectAssets: []
	};
	const directory = await mkdtemp(join(tmpdir(), 'mdsh-capacity-'));
	const path = join(directory, 'copies.json');
	await writeFile(path, JSON.stringify(backup));
	await page.keyboard.press('ControlOrMeta+,');
	await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
	await page.locator('input[type=file][accept*="json"]').setInputFiles(path);
	const dialog = page.getByRole('dialog', { name: 'Restore the backup' });
	await dialog.getByRole('button', { name: 'Replace', exact: true }).click();
	await expect(dialog).toBeHidden({ timeout: 60_000 });
	await expect(page.getByRole('status').filter({ hasText: 'Backup restored' }).last()).toBeVisible({
		timeout: 60_000
	});
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ timeout: 30_000 });
	await expect(page.getByText(/of the 64 MiB that a backup allows/)).toBeVisible({
		timeout: 15_000
	});
});
