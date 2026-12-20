import { expect, test } from '@playwright/test';
import { createFirstFile, resetAppState, writeSourceContent } from './helpers';

// A new query or option while a request is in flight restarts the search
// worker. The new worker starts with an empty corpus, so the next request must
// send the full corpus again. Each request is held for 600 ms, below the 1 s
// search timeout, so the option change always lands while a request is open.

test('keeps results after an option change restarts the search worker', async ({ page }, info) => {
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, '# Note\n\nneedle one\n\nneedle two');
	await page.addInitScript(() => {
		const NativeWorker = Worker;
		window.Worker = new Proxy(NativeWorker, {
			construct(target, args) {
				const worker = Reflect.construct(target, args) as Worker;
				if (String(args[0]).includes('search.worker')) {
					const post = worker.postMessage.bind(worker);
					worker.postMessage = ((message: unknown) =>
						setTimeout(() => post(message), 600)) as Worker['postMessage'];
				}
				return worker;
			}
		});
	});
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ timeout: 15_000 });
	await page.keyboard.press('ControlOrMeta+Shift+f');
	const dialog = page.locator('[aria-labelledby="search-dialog-title"]');
	const options = page.locator('#search-listbox [role="option"]:not([aria-disabled="true"])');
	await dialog.getByRole('combobox').fill('needle');
	// The 120 ms debounce has passed and the first request is still held.
	await page.waitForTimeout(250);
	await dialog.locator('.search-opt').nth(1).click();
	await expect(options).toHaveCount(2, { timeout: 5_000 });
	await dialog.locator('.search-opt').nth(1).click();
	await expect(options).toHaveCount(2, { timeout: 5_000 });
	await dialog.getByRole('combobox').fill('needle two');
	await expect(options).toHaveCount(1, { timeout: 5_000 });
	await info.attach('search-results.txt', {
		body: (await options.allTextContents()).join('\n'),
		contentType: 'text/plain'
	});
});
