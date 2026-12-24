import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { resetAppState } from './helpers';

// Risks: a large library makes startup read bodies that it drops at once, a
// startup module loads one round trip late, or the link graph blocks input.
// The cases use a stored library and read observable results only.

const SHELL = '.mdsh-shell[aria-busy="false"]:not([inert])';
/** Closed bodies that memory reclaim keeps: 2 MiB of UTF-16 text. */
const CLOSED_BODY_CHARS = 1024 * 1024;

test.use({ serviceWorkers: 'block' });

/** Stores linked notes through the application hooks. The first one is a tab. */
async function seedLibrary(page: Page, count: number, chars: number): Promise<void> {
	await page.evaluate(
		async ({ total, size }) => {
			const probe = (
				window as unknown as {
					__MDSH_PROJECTION_PROBE__: { seed(row: object): Promise<void> };
				}
			).__MDSH_PROJECTION_PROBE__;
			const name = (index: number) => `scale-${String(index % total).padStart(4, '0')}`;
			for (let index = 0; index < total; index += 1) {
				const links = [1, 7, 31, 101].map((step) => `[[${name(index + step)}]]`).join(' ');
				const head = `---\ntags: [scale]\n---\n\n# Scale ${index}\n\n${links}\n\n`;
				await probe.seed({
					id: name(index),
					name: `${name(index)}.md`,
					content: head + 'Library body line.\n'.repeat(Math.ceil(size / 19)),
					updatedAt: 1_700_000_000_000 + index,
					open: index === 0
				});
			}
		},
		{ total: count, size: chars }
	);
}

async function attachEvidence(info: TestInfo, page: Page, evidence: object): Promise<void> {
	await info.attach('startup-library-scale.json', {
		body: JSON.stringify(
			{
				command: 'npx playwright test e2e/startup-library-scale.spec.ts --workers=1 --retries=0',
				project: info.project.name,
				source: info.config.metadata,
				userAgent: await page.evaluate(() => navigator.userAgent),
				...evidence
			},
			null,
			2
		),
		contentType: 'application/json'
	});
}

test('startup reads only the closed bodies that it keeps', async ({ page }, info) => {
	await resetAppState(page);
	const chars = 8_000;
	await seedLibrary(page, 400, chars);
	await page.addInitScript(() => {
		const read = { rows: 0, chars: 0 };
		Object.assign(window, { __bodyReads: read });
		for (const type of [IDBObjectStore, IDBIndex])
			for (const method of ['get', 'getAll'] as const) {
				const original = type.prototype[method] as (...args: unknown[]) => IDBRequest;
				(type.prototype as unknown as Record<string, unknown>)[method] = function (
					this: IDBObjectStore | IDBIndex,
					...args: unknown[]
				) {
					const request = original.apply(this, args);
					const store = this instanceof IDBIndex ? this.objectStore : this;
					if (store.name === 'drafts')
						request.addEventListener('success', () => {
							for (const row of [request.result as unknown].flat()) {
								const content = (row as { content?: string } | undefined)?.content;
								if (content === undefined) continue;
								read.rows += 1;
								read.chars += content.length;
							}
						});
					return request;
				};
			}
	});
	await page.reload();
	await page.locator(SHELL).waitFor();
	await expect(page.locator('.cm-content')).toContainText('Scale 0');
	const result = await page.evaluate(() => ({
		read: (window as unknown as { __bodyReads: { rows: number; chars: number } }).__bodyReads,
		memory: (
			window as unknown as {
				__MDSH_DOCUMENT_MEMORY__: { stats(): { counters: { evictions: number } } };
			}
		).__MDSH_DOCUMENT_MEMORY__.stats()
	}));
	await attachEvidence(info, page, {
		documents: 400,
		read: result.read,
		counters: result.memory.counters
	});
	expect(result.read.rows).toBeGreaterThan(1);
	expect(result.read.chars).toBeLessThanOrEqual(CLOSED_BODY_CHARS);
	expect(result.memory.counters.evictions).toBe(0);

	// A note above the budget still has its metadata and opens with its body.
	await page.locator('aside summary', { hasText: 'Documents conservés' }).click();
	await page.locator('#files-panel').getByRole('button', { name: 'Afficher 299 de plus' }).click();
	const deferred = page.locator('#files-panel').getByRole('button', { name: 'scale-0200.md' });
	await deferred.click();
	await expect(page.locator('.cm-content')).toContainText('Scale 200');
});
