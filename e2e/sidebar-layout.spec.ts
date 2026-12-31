import { expect, test } from '@playwright/test';
import { resetAppState } from './helpers';

for (const touch of [false, true]) {
	test.describe(touch ? 'Touch library' : 'Project library', () => {
		test.use({ hasTouch: touch, viewport: { width: 820, height: 900 }, reducedMotion: 'reduce' });

		test('keeps every row reachable in a large sidebar', async ({ page }, testInfo) => {
			await resetAppState(page);
			await page.evaluate(async (touch) => {
				await new Promise<void>((resolve, reject) => {
					const request = indexedDB.open('mdsh');
					request.onerror = () => reject(request.error);
					request.onsuccess = () => {
						const database = request.result;
						const transaction = database.transaction('drafts', 'readwrite');
						for (let index = 0; index < 120; index++) {
							transaction.objectStore('drafts').put({
								id: `sidebar-${index}`,
								name: `Document ${String(index).padStart(3, '0')}.md`,
								content: 'A local draft.',
								createdAt: 1,
								updatedAt: 1,
								order: index,
								open: true,
								...(!touch
									? { projectId: 'sidebar-project', relativePath: `notes/${index}.md` }
									: {})
							});
						}
						transaction.oncomplete = () => {
							database.close();
							resolve();
						};
						transaction.onabort = () => {
							database.close();
							reject(transaction.error);
						};
					};
				});
				localStorage.setItem('mdsh:activeId', 'sidebar-0');
			}, touch);
			await page.reload();
			const sidebar = page.locator('#files-panel');
			// A touch tablet in portrait shows the sidebar as a drawer
			// (op/screens/tablet/workspace-portrait.jsx). Open it first.
			if (touch) {
				await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
				await page.locator('#app-toolbar button[aria-controls="files-panel"]').click();
				await expect(sidebar).not.toHaveAttribute('aria-hidden', 'true');
			}
			const rows = sidebar.locator('.mdsh-file-row');
			await expect(rows.first()).toBeVisible();
			const scroll = sidebar.locator('div.overflow-y-auto').first();
			const firstHeight = await rows.first().evaluate((row) => row.getBoundingClientRect().height);
			// Rows follow op/common.jsx Row: 48 on touch, 32 on a fine pointer.
			// Project documents are tree rows without a path line.
			expect(firstHeight).toBeGreaterThanOrEqual(touch ? 48 : 32);
			await expect
				.poll(() => scroll.evaluate((element) => element.scrollHeight))
				.toBeGreaterThanOrEqual(firstHeight * 120);
			const observed = new Set<string>();
			const geometry: unknown[] = [];
			for (let step = 0; step < 40; step++) {
				const frame = await scroll.evaluate((element) => {
					const bounds = element.getBoundingClientRect();
					return {
						scrollTop: element.scrollTop,
						scrollHeight: element.scrollHeight,
						clientHeight: element.clientHeight,
						visible: Array.from(element.querySelectorAll<HTMLButtonElement>('[data-file-id]'))
							.filter((button) => {
								const r = button.getBoundingClientRect();
								return r.bottom > bounds.top && r.top < bounds.bottom;
							})
							.map((button) => button.dataset.fileId!)
					};
				});
				geometry.push(frame);
				frame.visible.forEach((id) => observed.add(id));
				if (frame.scrollTop + frame.clientHeight >= frame.scrollHeight - 1) break;
				await scroll.evaluate((element) => {
					element.scrollTop += element.clientHeight / 2;
				});
				await page.waitForTimeout(30);
			}
			expect(observed.size).toBe(120);
			await expect(sidebar.locator('[data-file-id="sidebar-119"]')).toBeInViewport();
			await testInfo.attach('sidebar-layout.json', {
				body: JSON.stringify(
					{
						touch,
						fixture: '120 open drafts with project paths or touch controls',
						firstHeight,
						observed: [...observed],
						geometry
					},
					null,
					2
				),
				contentType: 'application/json'
			});
			await testInfo.attach('sidebar-layout.png', {
				body: await page.screenshot(),
				contentType: 'image/png'
			});
		});
	});
}

test.describe('Tag filter', () => {
	test.use({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' });

	test('keeps the documents reachable below 100 tags', async ({ page }) => {
		await resetAppState(page);
		await page.evaluate(async () => {
			await new Promise<void>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const transaction = database.transaction('drafts', 'readwrite');
					for (let index = 0; index < 100; index++) {
						const tag = index === 0 ? 'long-'.repeat(30) + 'tag' : `topic-${index}`;
						transaction.objectStore('drafts').put({
							id: `tagged-${index}`,
							name: `Tagged ${String(index).padStart(3, '0')}.md`,
							content: `---\ntags: [${tag}]\n---\n\nA local draft.`,
							createdAt: 1,
							updatedAt: 1,
							order: index,
							open: true
						});
					}
					transaction.oncomplete = () => {
						database.close();
						resolve();
					};
					transaction.onabort = () => {
						database.close();
						reject(transaction.error);
					};
				};
			});
			localStorage.setItem('mdsh:activeId', 'tagged-0');
		});
		await page.reload();
		const sidebar = page.locator('#files-panel');
		const tags = sidebar.locator('.mdsh-sidebar-tags');
		await expect(tags.getByRole('button')).toHaveCount(101);

		// The library keeps most of the panel, and its last row can be used.
		const library = sidebar.locator('.mdsh-sidebar-library');
		expect(await library.evaluate((element) => element.clientHeight)).toBeGreaterThan(240);
		await library.evaluate((element) => {
			element.scrollTop = element.scrollHeight;
		});
		const last = sidebar.locator('[data-file-id="tagged-99"]');
		await expect(last).toBeInViewport({ ratio: 1 });
		await last.click();

		// Each tag stays reachable, and the scroll box does not cut the focus ring.
		const first = tags.getByRole('button').first();
		await first.focus();
		const [box, chip] = [await tags.boundingBox(), await first.boundingBox()];
		expect(chip!.y - box!.y).toBeGreaterThan(3.5);
		const lastTag = tags.getByRole('button', { name: 'topic-99' });
		await lastTag.click();
		await expect(lastTag).toHaveAttribute('aria-pressed', 'true');
		// A long tag is cut, not wider than the block.
		expect(await tags.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);

		// A short window still shows documents.
		await page.setViewportSize({ width: 1280, height: 400 });
		await expect
			.poll(() => library.evaluate((element) => element.clientHeight))
			.toBeGreaterThan(64);
	});
});
