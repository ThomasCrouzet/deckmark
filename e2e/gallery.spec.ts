import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { resetAppState } from './helpers';
import { waitForPresentation } from './presentation-helpers';
import { createPwaUpdateServer } from './pwa-update-server';

// The Vite preview server adds `Vary: Origin`, so a cached module does not match
// an offline import. The published hosts do not send it. Serve the built files
// from an origin without that header.
const offlineTest = test.extend<{ originServer: { origin: string } }>({
	// Playwright requires destructuring for a fixture without dependencies.
	// eslint-disable-next-line no-empty-pattern
	originServer: async ({}, use) => {
		const server = await createPwaUpdateServer('build');
		await use({ origin: server.origin });
		await server.close();
	},
	baseURL: async ({ originServer }, use) => use(originServer.origin)
});

// Issue #998. The gallery publishes starter projects as ZIP archives that the
// Web build makes from site/gallery/projects. Each published archive must import
// into the app offline, with every byte, asset, link and presentation intact.

interface GalleryText {
	title: string;
	description: string;
	alt: string;
}
interface GalleryExample {
	slug: string;
	requiredVersion: string;
	license: string;
	presentations: Record<string, number>;
	markdown?: string;
	en: GalleryText;
	fr: GalleryText;
}

const { examples } = JSON.parse(readFileSync('site/gallery/gallery.json', 'utf8')) as {
	examples: GalleryExample[];
};
const appVersion = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string })
	.version;
const MARKDOWN = /\.md$/;

function sourceFiles(slug: string): Map<string, Buffer> {
	const root = join('site/gallery/projects', slug);
	return new Map(
		readdirSync(root, { recursive: true, withFileTypes: true })
			.filter((item) => item.isFile())
			.map((item) => {
				const path = join(item.parentPath, item.name);
				return [relative(root, path).split(sep).join('/'), readFileSync(path)] as const;
			})
	);
}

/** Read the stored project. Assets come back as base64 text. */
async function storedProject(page: Page) {
	return page.evaluate(
		() =>
			new Promise<{
				projects: string[];
				documents: Record<string, string>;
				assets: Record<string, string>;
			}>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const tx = database.transaction(['projects', 'drafts', 'projectAssets']);
					const projects = tx.objectStore('projects').getAll();
					const drafts = tx.objectStore('drafts').getAll();
					const assets = tx.objectStore('projectAssets').getAll();
					tx.onerror = () => reject(tx.error);
					tx.oncomplete = () => {
						database.close();
						resolve({
							projects: projects.result.map((row) => row.name),
							documents: Object.fromEntries(
								drafts.result.map((row) => [row.relativePath, row.content])
							),
							assets: Object.fromEntries(
								assets.result.map((row) => [
									row.path,
									btoa(Array.from(row.data as Uint8Array, (b) => String.fromCharCode(b)).join(''))
								])
							)
						});
					};
				};
			})
	);
}

function versionParts(version: string): number[] {
	return version.split('.').map(Number);
}

test('the gallery publishes at least four examples', () => {
	expect(examples.length).toBeGreaterThanOrEqual(4);
	expect(examples.filter((item) => Object.keys(item.presentations).length).length).toBeGreaterThan(
		1
	);
});

for (const locale of ['en', 'fr'] as const) {
	const path = locale === 'en' ? './gallery.html' : './gallery-fr.html';

	test(`gallery page in ${locale} describes each example and starts no download`, async ({
		page,
		baseURL
	}, info) => {
		const requests: string[] = [];
		let downloads = 0;
		page.on('request', (request) => requests.push(request.url()));
		page.on('download', () => (downloads += 1));
		await page.goto(path);
		await expect(page.locator('html')).toHaveAttribute('lang', locale);
		await expect(page.locator('script')).toHaveCount(0);

		for (const example of examples) {
			const text = example[locale];
			const card = page.locator(`#${example.slug}`);
			await expect(card.getByRole('heading', { name: text.title, exact: true })).toBeVisible();
			await expect(card).toContainText(text.description);
			await expect(card).toContainText(example.requiredVersion);
			await expect(card).toContainText(example.license);
			const image = card.getByRole('img', { name: text.alt, exact: true });
			await image.scrollIntoViewIfNeeded();
			await expect
				.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth))
				.toBeGreaterThan(1000);
			for (const link of await card.locator('a[download]').all()) {
				const href = await link.evaluate((node: HTMLAnchorElement) => node.href);
				expect(href.startsWith(baseURL!), href).toBe(true);
				expect((await page.request.head(href)).status(), href).toBe(200);
			}
			// The named version must exist: a gallery cannot require a future app.
			const [required, current] = [example.requiredVersion, appVersion].map(versionParts);
			const difference = required!.map((part, index) => current![index]! - part).find(Boolean);
			expect(difference ?? 0, example.requiredVersion).toBeGreaterThanOrEqual(0);
		}
		expect(downloads).toBe(0);
		expect(requests.filter((url) => !url.startsWith(baseURL!))).toEqual([]);
		expect(requests.filter((url) => url.endsWith('.zip'))).toEqual([]);

		for (const colorScheme of ['dark', 'light'] as const) {
			await page.emulateMedia({ colorScheme });
			const results = await new AxeBuilder({ page }).analyze();
			expect(results.violations, colorScheme).toEqual([]);
		}
		await info.attach('gallery.png', {
			body: await page.screenshot({ fullPage: true }),
			contentType: 'image/png'
		});
		await page.setViewportSize({ width: 320, height: 640 });
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth
			)
		).toBeLessThanOrEqual(0);
	});
}

for (const example of examples) {
	offlineTest(
		`the ${example.slug} archive imports offline without a loss`,
		async ({ page }, info) => {
			const response = await page.request.get(`./gallery-files/${example.slug}.zip`);
			expect(response.status()).toBe(200);
			const archive = await response.body();
			await info.attach(`${example.slug}.zip`, { body: archive, contentType: 'application/zip' });
			const source = sourceFiles(example.slug);

			await resetAppState(page);
			await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
			await page.reload();
			await expect
				.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
				.toBe(true);
			await expect(page.locator('.mdsh-shell[aria-busy="false"]:not([inert])')).toBeVisible();
			// The diagram engine caches after idle time. Wait for it before the cut.
			await expect
				.poll(
					() =>
						page.evaluate(async () => {
							const extras = await (await fetch('offline-extras.json')).json();
							const cache = await caches.open(extras.cacheName);
							return (await cache.keys()).length >= extras.urls.length;
						}),
					{ timeout: 60_000 }
				)
				.toBe(true);
			await page.context().setOffline(true);

			await page.getByTestId('projects-open').click();
			const panel = page.getByRole('dialog', { name: 'Projets Markdown' });
			await panel.locator('input[type=file][accept=".zip"]').setInputFiles({
				name: `${example.slug}.zip`,
				mimeType: 'application/zip',
				buffer: archive
			});
			await expect(
				panel.getByRole('button', { name: 'Ouvrir README.md', exact: true })
			).toBeVisible({
				timeout: 15_000
			});

			const stored = await storedProject(page);
			expect(stored.projects).toEqual([example.en.title]);
			const expected = [...source];
			expect(stored.documents).toEqual(
				Object.fromEntries(
					expected
						.filter(([path]) => MARKDOWN.test(path))
						.map(([path, bytes]) => [path, bytes.toString()])
				)
			);
			expect(stored.assets).toEqual(
				Object.fromEntries(
					expected
						.filter(([path]) => !MARKDOWN.test(path))
						.map(([path, bytes]) => [path, bytes.toString('base64')])
				)
			);

			await panel.getByRole('button', { name: 'Vérifier les liens', exact: true }).click();
			await expect(panel).toContainText('Tous les liens locaux sont résolus.');

			// Export again and compare: the round trip must keep every file.
			const pending = page.waitForEvent('download');
			await panel.getByRole('button', { name: 'Exporter le projet', exact: true }).click();
			const JSZip = (await import('jszip')).default;
			const exported = await JSZip.loadAsync(readFileSync(await (await pending).path()));
			for (const [path, bytes] of source)
				expect(await exported.file(path)?.async('nodebuffer'), path).toEqual(bytes);
			expect(JSON.parse(await exported.file('.mdsh/link-report.json')!.async('string'))).toEqual({
				issues: []
			});

			await panel.getByRole('button', { name: 'Fermer les projets' }).click();
			const root = page.locator('[data-sidebar-projects] summary').first();
			await expect(root).toBeVisible();
			for (const [path, bytes] of source) {
				if (!MARKDOWN.test(path)) continue;
				await page.getByTestId('projects-open').click();
				const open = panel.getByRole('button', { name: `Ouvrir ${path}`, exact: true });
				for (const folder of await panel.locator('details:not([open]) > summary').all())
					if (!(await open.isVisible())) await folder.click();
				await open.click();
				await expect(panel).toHaveCount(0);

				const slides = example.presentations[path];
				if (slides !== undefined) {
					const editor = await waitForPresentation(page);
					await expect(editor.getByTestId('slide-canvas')).toBeVisible();
					await expect(editor.getByTestId('slide-thumbnail')).toHaveCount(slides);
					await expect(editor.getByTestId('slide-source-error')).toHaveCount(0);
					continue;
				}
				await page.locator('[data-mode=read]').click();
				const text = bytes.toString();
				const title = /^# (.+)$/m.exec(text)![1]!;
				const preview = page.locator('.mdsh-preview');
				await expect(preview.locator('h1').first()).toHaveText(title);
				await expect(preview.locator('.katex-error')).toHaveCount(0);
				if (text.includes('$$')) await expect(preview.locator('.katex').first()).toBeVisible();
				if (text.includes('```mermaid'))
					await expect(preview.locator('svg[aria-roledescription]').first()).toBeVisible({
						timeout: 20_000
					});
				if (text.includes('![')) {
					const image = preview.locator('img').first();
					await expect
						.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth))
						.toBeGreaterThan(0);
				}
			}
			await info.attach('last-document.png', {
				body: await page.screenshot(),
				contentType: 'image/png'
			});
		}
	);

	if (example.markdown) {
		test(`the ${example.slug} Markdown file opens as one document`, async ({ page }) => {
			const response = await page.request.get(`./gallery-files/${example.slug}.md`);
			expect(response.status()).toBe(200);
			expect(await response.body()).toEqual(sourceFiles(example.slug).get(example.markdown!));
			await resetAppState(page);
			await page.locator('input[type=file][accept*="text/markdown"]').setInputFiles({
				name: `${example.slug}.md`,
				mimeType: 'text/markdown',
				buffer: await response.body()
			});
			const editor = await waitForPresentation(page);
			await expect(editor.getByTestId('slide-thumbnail')).toHaveCount(
				example.presentations[example.markdown!]!
			);
		});
	}
}
