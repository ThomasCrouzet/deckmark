import { readFile } from 'node:fs/promises';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { openPalette, resetAppState } from './helpers';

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

test('the page announces each module that the library load needs', async ({ page }, info) => {
	await resetAppState(page);
	await seedLibrary(page, 2, 200);
	// Serve the emitted page: the preview server renders another one.
	const html = await readFile('build/index.html', 'utf8');
	await page.route(page.url(), (route) =>
		route.fulfill({ contentType: 'text/html; charset=utf-8', body: html })
	);
	const held: string[] = [];
	const styles: string[] = [];
	page.on('request', (request) => {
		const { pathname } = new URL(request.url());
		if (pathname.endsWith('.css')) styles.push(pathname);
	});
	// A request without an answer stands for a slow network round trip. The
	// shell must not wait for a file that the page did not announce.
	await page.route('**/_app/immutable/**', async (route) => {
		const { pathname } = new URL(route.request().url());
		if (html.includes(pathname)) await route.fallback();
		else held.push(pathname);
	});
	await page.reload({ waitUntil: 'commit' });
	try {
		await expect(page.locator(SHELL)).toBeVisible({ timeout: 15_000 });
		await expect(page.locator('#files-panel')).toContainText('Scale 0');
	} finally {
		await attachEvidence(info, page, { held, styles });
	}
	// The editor is not part of the shell, so the filter must hold some file.
	expect(held.length).toBeGreaterThan(0);
	// A hint that the loader cannot use makes the browser get the file again.
	expect(styles.length).toBeGreaterThan(0);
	expect(styles.filter((file, index) => styles.indexOf(file) !== index)).toEqual([]);
});

test('the link graph of a large library does not block the page', async ({ page }, info) => {
	test.setTimeout(120_000);
	const documents = 1_200;
	await resetAppState(page);
	await seedLibrary(page, documents, 200);
	await page.reload();
	await page.locator(SHELL).waitFor();
	await openPalette(page);
	await page.getByRole('combobox').fill('Graphe des liens');
	await page.evaluate(() => {
		let previous = performance.now();
		const gap = { max: 0 };
		Object.assign(window, { __gap: gap });
		setInterval(() => {
			const now = performance.now();
			gap.max = Math.max(gap.max, now - previous);
			previous = now;
		}, 16);
	});
	await page.keyboard.press('Enter');
	const dialog = page.getByRole('dialog', { name: 'Graphe des liens' });
	await expect(dialog.locator('g[role="button"]')).toHaveCount(documents, { timeout: 60_000 });
	await expect(dialog.locator('.graph-links > li')).toHaveCount(documents);
	const maxGapMs = await page.evaluate(
		() =>
			new Promise<number>((done) =>
				setTimeout(() => done((window as unknown as { __gap: { max: number } }).__gap.max), 100)
			)
	);
	await attachEvidence(info, page, { documents, maxGapMs });
	// The text view names each target of the source note, in link order.
	const first = dialog.locator('.graph-links > li').first();
	await expect(first.locator('.graph-link-source')).toHaveText('Scale 0');
	await expect(first.locator('.graph-link-target button')).toHaveText([
		'Scale 1',
		'Scale 7',
		'Scale 31',
		'Scale 101'
	]);
	expect(maxGapMs).toBeLessThan(2_000);
});
