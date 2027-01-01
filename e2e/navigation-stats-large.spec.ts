import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { resetAppState } from './helpers';
import { baselineStats, statsFixture } from './fixtures/stats';

// The 5 MB fixture renders about 85 000 outline entries. A Playwright trace
// snapshots the whole DOM at each action and assertion retry. That took
// about 10 s of main thread per sample and delayed the counts this file
// measures, so these cases run without a trace.
test.use({ locale: 'en-US', reducedMotion: 'reduce', trace: 'off' });

for (const bytes of [1_000_000, 5_000_000]) {
	for (const shape of ['multiline', 'single-line'] as const) {
		test(`stats stay fresh without focus loss for ${bytes} byte ${shape} notes`, async ({
			page,
			browserName
		}, info) => {
			test.skip(
				browserName !== 'chromium',
				'CDP HeapProfiler sampling is available only in Chromium.'
			);
			test.setTimeout(120_000);
			await resetAppState(page);
			const content = statsFixture(bytes, shape);
			await page.evaluate(async (text) => {
				await new Promise<void>((resolve, reject) => {
					const request = indexedDB.open('mdsh');
					request.onerror = () => reject(request.error);
					request.onsuccess = () => {
						const db = request.result;
						const tx = db.transaction('drafts', 'readwrite');
						tx.objectStore('drafts').put({
							id: 'stats-large',
							name: 'Stats large.md',
							content: text,
							createdAt: 1_700_000_000_000,
							updatedAt: 1_700_000_000_000,
							order: 0,
							open: true
						});
						tx.oncomplete = () => {
							db.close();
							resolve();
						};
						tx.onerror = () => {
							db.close();
							reject(tx.error);
						};
					};
				});
				localStorage.setItem('mdsh:activeId', 'stats-large');
			}, content);
			await page.reload();
			await page.locator('button[data-mode="source"]').click();
			const source = page.locator('.cm-content').first();
			await expect(source).toBeVisible();
			await source.click();
			await page.keyboard.press('ControlOrMeta+End');
			const status = page.getByTestId('document-stats');
			const cdp = await page.context().newCDPSession(page);
			const samples = [];
			let expected = baselineStats(content);
			for (let sample = 0; sample < 5; sample += 1) {
				await cdp.send('HeapProfiler.collectGarbage');
				const before = await cdp.send('Runtime.getHeapUsage');
				const start = Date.now();
				const input = await page.evaluate(async () => {
					const start = performance.now();
					const inserted = document.execCommand('insertText', false, ' extra');
					const synchronousMs = performance.now() - start;
					await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
					return { inserted, synchronousMs, inputToFrameMs: performance.now() - start };
				});
				expect(input.inserted).toBe(true);
				expected = baselineStats(content + ' extra'.repeat(sample + 1));
				await expect(status).toContainText(`${expected.chars} car.`);
				await expect(status).toContainText(`${expected.words} mots`);
				await expect(status).toContainText(
					`${expected.lines} ligne${expected.lines > 1 ? 's' : ''}`
				);
				await expect(source).toBeFocused();
				const publicationWallMs = Date.now() - start;
				const temporary = await cdp.send('Runtime.getHeapUsage');
				await cdp.send('HeapProfiler.collectGarbage');
				samples.push({
					sample,
					...input,
					publicationWallMs,
					before,
					temporary,
					retained: await cdp.send('Runtime.getHeapUsage')
				});
			}
			await cdp.detach();
			await info.attach('stats-large.json', {
				body: JSON.stringify(
					{
						bytes,
						shape,
						sha256: createHash('sha256').update(content).digest('hex'),
						expected,
						status: await status.innerText(),
						samples,
						method:
							'Five in-page execCommand inserts to the next animation frame; no warmup. Publication includes assertion polling. CDP main-page heap is not Worker heap or process RSS.',
						focusRetained: true,
						browser: info.project.name,
						source: info.config.metadata
					},
					null,
					2
				),
				contentType: 'application/json'
			});
		});
	}
}
