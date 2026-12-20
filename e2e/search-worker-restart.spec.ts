import { expect, test } from '@playwright/test';
import { createFirstFile, resetAppState, writeSourceContent } from './helpers';

// A new query or option while a request is in flight restarts the search
// worker. The new worker starts with an empty corpus, so the next request must
// send the full corpus again. The first worker never receives its request, so
// that request is open when the option changes. Later workers work normally.

test('keeps results after an option change restarts the search worker', async ({ page }, info) => {
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, '# Note\n\nneedle one\n\nneedle two');
	await page.addInitScript(() => {
		const NativeWorker = Worker;
		const state = { workers: 0, held: 0 };
		(window as unknown as { __searchWorkers: typeof state }).__searchWorkers = state;
		window.Worker = new Proxy(NativeWorker, {
			construct(target, args) {
				const worker = Reflect.construct(target, args) as Worker;
				if (String(args[0]).includes('search.worker')) {
					state.workers += 1;
					if (state.workers === 1)
						worker.postMessage = (() => {
							state.held += 1;
						}) as Worker['postMessage'];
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
	const workers = () =>
		page.evaluate(
			() =>
				(window as unknown as { __searchWorkers: { workers: number; held: number } })
					.__searchWorkers
		);
	await dialog.getByRole('combobox').fill('needle');
	// The debounce has passed: the first worker holds the request.
	await expect.poll(async () => (await workers()).held).toBeGreaterThan(0);
	expect((await workers()).workers).toBe(1);
	await dialog.locator('.search-opt').nth(1).click();
	// The option change replaced the worker that holds the open request.
	await expect.poll(async () => (await workers()).workers).toBe(2);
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
