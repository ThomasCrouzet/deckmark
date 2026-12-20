import { expect, test, type Page } from '@playwright/test';
import { createFirstFile, renameActiveFile, resetAppState } from './helpers';

// A rename must keep the Markdown extension when the new name only ends with a
// dot and a number or a word. Only a known document extension replaces it.
// The interface hides `.md`, so the test reads the stored draft names.

function storedNames(page: Page): Promise<string[]> {
	return page.evaluate(
		() =>
			new Promise<string[]>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const rows = database.transaction('drafts').objectStore('drafts').getAll();
					rows.onerror = () => reject(rows.error);
					rows.onsuccess = () => {
						database.close();
						resolve(rows.result.map((row: { name: string }) => row.name));
					};
				};
			})
	);
}

test.describe('note rename extension', () => {
	test('a dotted name keeps the Markdown extension', async ({ page }, info) => {
		await resetAppState(page);
		await createFirstFile(page);
		const results: Array<{ requested: string; stored: string[] }> = [];
		for (const [requested, expected] of [
			['v1.5', 'v1.5.md'],
			['plan.v2', 'plan.v2.md'],
			['2024.10', '2024.10.md'],
			['notes.markdown', 'notes.markdown']
		] as const) {
			await renameActiveFile(page, requested);
			await expect.poll(() => storedNames(page)).toEqual([expected]);
			results.push({ requested, stored: await storedNames(page) });
		}
		await info.attach('rename-extension.json', {
			body: JSON.stringify(results, null, 2),
			contentType: 'application/json'
		});
	});
});
