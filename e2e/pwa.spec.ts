import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createFirstFile, openPalette, writeSourceContent } from './helpers';
import { expect, test, type TestInfo } from '@playwright/test';

// The same suite runs for the root build and the GitHub Pages project build.
// The config records the active base path, so a worker with a filtered
// environment cannot check the wrong artifact.
function activeBasePath(testInfo: TestInfo): string {
	const configured = testInfo.config.metadata.basePath;
	return typeof configured === 'string' ? configured : (process.env.BASE_PATH ?? '');
}

function activeAppPath(testInfo: TestInfo): string {
	return `${activeBasePath(testInfo)}/`;
}

/**
 * §1.2 - PWA installation regression test.
 *
 * The static manifest and its document link must remain available in the built app.
 * Without this link, the browser ignores all installation features.
 *
 * Run this test against the build, where the server emits the actual manifest.
 */
test.describe('PWA - manifest', () => {
	test('links the document to the manifest', async ({ page }, testInfo) => {
		await page.goto(activeAppPath(testInfo));

		const manifestLink = page.locator('head link[rel="manifest"]');
		await expect(manifestLink).toHaveCount(1);

		const href = await manifestLink.getAttribute('href');
		expect(href, 'href du manifest absent').toBeTruthy();
		expect(href).toContain('manifest.webmanifest');
	});

	test('does not request the deprecated translucent status bar', async ({ page }, testInfo) => {
		await page.goto(activeAppPath(testInfo));
		await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveCount(0);
	});

	test('serves a stable manifest identity for the active base path', async ({
		page,
		request
	}, testInfo) => {
		const basePath = activeBasePath(testInfo);
		const appPath = activeAppPath(testInfo);
		await page.goto(appPath);
		const href = await page.locator('head link[rel="manifest"]').getAttribute('href');
		expect(href).toBeTruthy();

		const manifestUrl = new URL(href as string, page.url()).toString();
		const response = await request.get(manifestUrl);
		expect(response.ok(), `manifest non servi (HTTP ${response.status()})`).toBeTruthy();

		const manifest = (await response.json()) as {
			name?: string;
			id?: string;
			start_url?: string;
			scope?: string;
			icons?: Array<{ src: string; sizes?: string }>;
		};
		expect(manifest.name).toBeTruthy();
		expect(Array.isArray(manifest.icons) && manifest.icons.length).toBeGreaterThan(0);

		const appRoot = new URL('.', page.url()).toString();
		expect(manifest.id, 'The identity must follow the active build base path.').toBe(appPath);
		for (const key of ['id', 'start_url', 'scope'] as const) {
			expect(manifest[key], `manifest ${key} absent`).toBeTruthy();
			expect(new URL(manifest[key] as string, manifestUrl).toString()).toBe(appRoot);
		}

		// The service worker scope is the navigation boundary, not the install
		// identity. It must still cover the same app root.
		const workerScope = await page.evaluate(async () => {
			const registration = await navigator.serviceWorker.ready;
			return registration.scope;
		});
		expect(new URL(workerScope).toString()).toBe(appRoot);

		// A second read must return the same identity. A request-dependent value
		// would give an unstable installed-app identity.
		const second = (await (await request.get(manifestUrl)).json()) as { id?: string };
		expect(second.id).toBe(manifest.id);

		if (basePath !== '') {
			expect(manifest.id, 'The project path must not use the origin root identity.').not.toBe('/');
			expect(new URL(manifest.id as string, manifestUrl).toString()).not.toBe(
				new URL('/', manifestUrl).toString()
			);
		}

		// The HTTP response is the emitted artifact. Compare it with the file that
		// the build wrote, so a stale source manifest cannot satisfy the case.
		const emitted = JSON.parse(await readFile('build/manifest.webmanifest', 'utf8')) as {
			id?: string;
		};
		expect(
			emitted.id,
			'Serve build/ directly with E2E_STATIC_PREVIEW=1 to check the emitted manifest.'
		).toBe(manifest.id);

		await testInfo.attach('manifest-identity.json', {
			body: JSON.stringify(
				{
					basePath,
					appPath,
					manifestUrl,
					manifest: {
						id: manifest.id,
						start_url: manifest.start_url,
						scope: manifest.scope
					},
					resolved: {
						id: new URL(manifest.id as string, manifestUrl).toString(),
						start_url: new URL(manifest.start_url as string, manifestUrl).toString(),
						scope: new URL(manifest.scope as string, manifestUrl).toString()
					},
					appRoot,
					workerScope
				},
				null,
				2
			),
			contentType: 'application/json'
		});
	});
});

// The French dictionary loads lazily, so pin the locale to keep the check stable.
test.describe('document title after hydration', () => {
	test.use({ locale: 'en-US' });

	test('keeps the descriptive document title after hydration', async ({ page }, testInfo) => {
		await page.goto(activeAppPath(testInfo));
		await expect(page).toHaveTitle(
			'DeckMark: local-first Markdown notes and slides, offline, no account'
		);
		// A late dictionary load must not replace the title.
		await page.waitForTimeout(500);
		await expect(page).toHaveTitle(
			'DeckMark: local-first Markdown notes and slides, offline, no account'
		);
	});
});

/**
 * §A1.5 - Offline startup regression test from the 2026-06-16 audit.
 * The precache must contain the complete app shell: the SPA fallback document,
 * blocking Tailwind CSS, and startup JavaScript chunks.
 *
 * After the first online load, the test goes offline and reloads. Missing startup
 * assets or an incorrect `navigateFallback` value leave the page blank and cause
 * the final assertion to time out.
 *
 * Run only in Chromium. The WebKit golden-path project does not support this flow.
 */
test.describe('PWA - offline startup from the precache', () => {
	test('starts and stays interactive offline with only the precache', async ({
		page,
		context,
		browser
	}, testInfo) => {
		// 1. Load online to register the service worker and fill the precache.
		await page.goto(activeAppPath(testInfo));

		// Wait for an active service worker. Its install step fills the precache before
		// `ready` resolves.
		await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));

		// 2. `registerType: 'prompt'` does not call clientsClaim. Reload after activation
		// until the service worker controls the page.
		await expect(async () => {
			await page.reload();
			expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
		}).toPass({ timeout: 30_000 });

		// 3. Go offline and reload. Only the precache can serve the app shell.
		await context.setOffline(true);
		await page.reload();

		// 4. Verify that the app shell starts and runs its entry JavaScript.
		await expect(page.locator('main').getByRole('button', { name: /Nouveau fichier/ })).toBeVisible(
			{ timeout: 15_000 }
		);

		await createFirstFile(page);
		await page.locator('button[data-mode="wysiwyg"]').click();
		await expect(page.locator('.ProseMirror')).toBeVisible({ timeout: 20_000 });
		const png = (await readFile('static/pwa-192x192.png')).toString('base64');
		await writeSourceContent(
			page,
			`# Hors ligne\n\n$e^{i\\pi}+1=0$\n\n![Image locale](data:image/png;base64,${png})`
		);
		await page.locator('button[data-mode="read"]').click();
		await expect(page.locator('.mdsh-preview math')).toBeAttached();
		await expect
			.poll(() =>
				page
					.locator('.mdsh-preview img')
					.evaluate((element) => (element as HTMLImageElement).naturalWidth)
			)
			.toBe(192);
		await openPalette(page);
		await page.getByRole('combobox').fill('Exporter en HTML');
		const downloading = page.waitForEvent('download');
		await page.keyboard.press('Enter');
		const download = await downloading;
		const output = testInfo.outputPath('first-visit-offline.html');
		await download.saveAs(output);
		const html = await readFile(output, 'utf8');
		expect(html).toContain('data:image/png;base64,');
		expect(html).toContain('data:font/woff2;base64,');
		const exportedContext = await browser.newContext({ offline: true });
		try {
			const exportedPage = await exportedContext.newPage();
			await exportedPage.goto(pathToFileURL(output).href);
			await expect(exportedPage.locator('math')).toBeAttached();
			await expect
				.poll(() =>
					exportedPage
						.locator('img')
						.evaluate((element) => (element as HTMLImageElement).naturalWidth)
				)
				.toBe(192);
		} finally {
			await exportedContext.close();
		}
		await context.setOffline(false);
	});
});

// The server exposes two actual HTML and service worker releases for one app bundle.
// The browser performs the install, wait, and activation steps.
test('recovers two dirty clients after a real update and persistence failure', async ({
	browser
}, testInfo) => {
	const basePath = activeBasePath(testInfo);
	const { resolve } = await import('node:path');
	const { createPwaUpdateServer } = await import('./pwa-update-server');
	const server = await createPwaUpdateServer(resolve('build'), basePath);
	const context = await browser.newContext({ locale: 'fr-FR' });
	await context.addInitScript(() => {
		localStorage.setItem('mdsh:locale', 'fr');
		localStorage.setItem('mdsh:mode', 'source');
	});
	try {
		const first = await context.newPage();
		await first.goto(`${server.origin}${basePath}/`);
		await first.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
		await first.reload();
		await expect.poll(() => first.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
		await createFirstFile(first);
		await writeSourceContent(first, '# Premier, état durable');
		const second = await context.newPage();
		await second.goto(`${server.origin}${basePath}/`);
		await second.locator('aside button[aria-label^="Nouveau fichier"]').click();
		await second.getByTestId('create-note').click();
		await writeSourceContent(second, '# Second, état durable');

		async function contents() {
			return first.evaluate(
				() =>
					new Promise<string[]>((resolve, reject) => {
						const request = indexedDB.open('mdsh');
						request.onerror = () => reject(request.error);
						request.onsuccess = () => {
							const database = request.result;
							const rows = database.transaction('drafts').objectStore('drafts').getAll();
							rows.onsuccess = () => {
								database.close();
								resolve(rows.result.map((row: { content: string }) => row.content).sort());
							};
							rows.onerror = () => {
								database.close();
								reject(rows.error);
							};
						};
					})
			);
		}
		await expect.poll(contents).toEqual(['# Premier, état durable', '# Second, état durable']);
		await first.evaluate(() => {
			const original = IDBObjectStore.prototype.put;
			IDBObjectStore.prototype.put = function (...args: Parameters<typeof original>) {
				if (this.name === 'drafts')
					throw new DOMException('Stockage indisponible pour le test', 'QuotaExceededError');
				return original.apply(this, args);
			};
			(window as Window & { restoreDraftWrites?: () => void }).restoreDraftWrites = () => {
				IDBObjectStore.prototype.put = original;
			};
		});
		await first.locator('.cm-content').fill('# Premier, dernière frappe non enregistrée');
		await expect(first.getByRole('alert').first()).toBeVisible();
		server.publishNextVersion();
		await first.evaluate(async () => (await navigator.serviceWorker.ready).update());
		const reloadFirst = first.getByRole('button', { name: 'Recharger', exact: true });
		const reloadSecond = second.getByRole('button', { name: 'Recharger', exact: true });
		await expect(reloadFirst).toBeVisible({ timeout: 15000 });
		await expect(reloadSecond).toBeVisible({ timeout: 15000 });
		// A persistent update notice must not cover desktop or mobile mode controls.
		for (const width of [1280, 390]) {
			await second.setViewportSize({ width, height: 844 });
			await second.locator('button[data-mode="read"]').click();
			await expect(second.locator('.mdsh-preview')).toContainText('Second, état durable');
			await second.locator('button[data-mode="source"]').click();
			await expect(second.locator('.cm-content')).toHaveText('# Second, état durable');
			await expect(reloadSecond).toBeVisible();
			await testInfo.attach(`update-notice-${width}`, {
				body: await second.screenshot(),
				contentType: 'image/png'
			});
		}
		await expect(first.locator('meta[name="pwa-test-release"]')).toHaveAttribute('content', '1');
		await expect(second.locator('meta[name="pwa-test-release"]')).toHaveAttribute('content', '1');
		await reloadFirst.click();
		await expect(
			first
				.getByRole('alert')
				.filter({ hasText: /enregistr|sauvegarde|stockage/i })
				.first()
		).toBeVisible();
		await expect
			.poll(() => first.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting))
			.toBe(true);
		await expect(first.locator('.cm-content')).toHaveText(
			'# Premier, dernière frappe non enregistrée'
		);
		await expect.poll(contents).toEqual(['# Premier, état durable', '# Second, état durable']);

		// The second client activates the next version. The first client delays its reload
		// while its durability barrier fails.
		await second.locator('.cm-content').fill('# Second, dernière frappe avant activation');
		await reloadSecond.click();
		await expect(second.locator('meta[name="pwa-test-release"]')).toHaveAttribute('content', '2', {
			timeout: 15000
		});
		await expect(second.locator('.cm-content')).toHaveText(
			'# Second, dernière frappe avant activation'
		);
		await expect(first.locator('meta[name="pwa-test-release"]')).toHaveAttribute('content', '1');
		await expect(first.locator('.cm-content')).toHaveText(
			'# Premier, dernière frappe non enregistrée'
		);
		await expect
			.poll(() =>
				first.evaluate(async () => {
					const worker = navigator.serviceWorker.controller;
					if (!worker) return 0;
					return new Promise<number>((resolve) => {
						const channel = new MessageChannel();
						channel.port1.onmessage = (event) => resolve(event.data as number);
						worker.postMessage({ type: 'PWA_TEST_VERSION' }, [channel.port2]);
					});
				})
			)
			.toBe(2);
		await expect
			.poll(contents)
			.toEqual(['# Premier, état durable', '# Second, dernière frappe avant activation']);
		await first.evaluate(() =>
			(window as Window & { restoreDraftWrites?: () => void }).restoreDraftWrites?.()
		);
		// The next edit retries the save. A manual reload is then safe.
		await first.locator('.cm-content').fill('# Premier, reprise enregistrée');
		await expect
			.poll(contents)
			.toEqual(['# Premier, reprise enregistrée', '# Second, dernière frappe avant activation']);
		await first.reload();
		await expect(first.locator('meta[name="pwa-test-release"]')).toHaveAttribute('content', '2');
		await expect
			.poll(contents)
			.toEqual(['# Premier, reprise enregistrée', '# Second, dernière frappe avant activation']);
	} finally {
		await context.close();
		await server.close();
	}
});

// A browser activates the next service worker only when the active worker has no
// open event. The optional diagram files load through the active worker, so one
// slow file must not stop an update that the user accepts (#968).
test('activates an update while an optional offline file still loads', async ({
	browser
}, testInfo) => {
	const basePath = activeBasePath(testInfo);
	const { resolve } = await import('node:path');
	const { createPwaUpdateServer } = await import('./pwa-update-server');
	const extras = JSON.parse(await readFile('build/offline-extras.json', 'utf8')) as {
		urls: string[];
	};
	const slowFile = extras.urls[0]!.slice(basePath.length);
	const server = await createPwaUpdateServer(resolve('build'), basePath);
	const context = await browser.newContext({ locale: 'fr-FR' });
	await context.addInitScript(() => {
		localStorage.setItem('mdsh:locale', 'fr');
		localStorage.setItem('mdsh:mode', 'source');
	});
	try {
		const page = await context.newPage();
		server.holdAsset(slowFile);
		await page.goto(`${server.origin}${basePath}/`);
		await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
		await page.reload();
		await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
		await createFirstFile(page);
		await writeSourceContent(page, '# Mise à jour');
		// Another tab has its own optional download through the same worker.
		// The browser joins two equal downloads, so the server sees only the first.
		const other = await context.newPage();
		const otherDownload = other.waitForRequest(
			(request) => new URL(request.url()).pathname === extras.urls[0]
		);
		await other.goto(`${server.origin}${basePath}/`);
		const release = page.locator('meta[name="pwa-test-release"]');
		await expect(release).toHaveAttribute('content', '1');
		await expect.poll(() => server.heldRequests().length, { timeout: 15000 }).toBeGreaterThan(0);
		await otherDownload;

		server.publishNextVersion();
		await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
		await page.getByRole('button', { name: 'Recharger', exact: true }).click();
		await expect(release).toHaveAttribute('content', '2', { timeout: 15000 });
		await expect(page.locator('.cm-content')).toHaveText('# Mise à jour');
		await testInfo.attach('update-with-open-request.json', {
			body: JSON.stringify({ slowFile, held: server.heldRequests() }, null, 2),
			contentType: 'application/json'
		});
	} finally {
		await context.close();
		server.releaseAssets();
		await server.close();
	}
});

// Chromium can keep an accepted update in the waiting state for 30 s when a request
// starts in the few milliseconds before the new worker takes control (#968).
test('finishes an update when a background download starts during the activation', async ({
	browser
}, testInfo) => {
	const basePath = activeBasePath(testInfo);
	const { resolve } = await import('node:path');
	const { createPwaUpdateServer } = await import('./pwa-update-server');
	const server = await createPwaUpdateServer(resolve('build'), basePath);
	const context = await browser.newContext({ locale: 'fr-FR' });
	await context.addInitScript(() => {
		localStorage.setItem('mdsh:locale', 'fr');
		localStorage.setItem('mdsh:mode', 'source');
		// Keep the background download of the optional files until the activation. One
		// start can miss the short interval, so cover it with a series.
		const downloads: Array<() => void> = [];
		const timer = window.setTimeout.bind(window);
		window.setTimeout = ((run: () => void, delay?: number, ...args: unknown[]) => {
			if (delay !== 2500) return timer(run, delay, ...args);
			downloads.push(run);
			document.documentElement.dataset.heldDownloads = String(downloads.length);
			return 0;
		}) as typeof window.setTimeout;
		const send = ServiceWorker.prototype.postMessage;
		ServiceWorker.prototype.postMessage = function (this: ServiceWorker, ...args: unknown[]) {
			Reflect.apply(send, this, args);
			if ((args[0] as { type?: string } | undefined)?.type !== 'SKIP_WAITING') return;
			window.requestIdleCallback = (run) => {
				run({ didTimeout: false, timeRemaining: () => 50 });
				return 0;
			};
			for (let delay = 0; delay < 15; delay += 1)
				timer(() => downloads.forEach((run) => run()), delay);
		};
	});
	try {
		const page = await context.newPage();
		await page.goto(`${server.origin}${basePath}/`);
		await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
		await page.reload();
		await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
		await createFirstFile(page);
		await writeSourceContent(page, '# Mise à jour');
		const other = await context.newPage();
		await other.goto(`${server.origin}${basePath}/`);
		const release = page.locator('meta[name="pwa-test-release"]');
		await expect(release).toHaveAttribute('content', '1');

		server.publishNextVersion();
		await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
		const reload = page.getByRole('button', { name: 'Recharger', exact: true });
		await expect(reload).toBeVisible({ timeout: 15000 });
		await page.locator('.cm-content').fill('# Dernière frappe avant la mise à jour');
		await expect(page.locator('html')).toHaveAttribute('data-held-downloads', /[1-9]/);
		await reload.click();
		await expect(release).toHaveAttribute('content', '2', { timeout: 10000 });
		await expect(page.locator('.cm-content')).toHaveText('# Dernière frappe avant la mise à jour');
		// The other tab keeps its page until its user accepts a reload.
		await expect(other.locator('meta[name="pwa-test-release"]')).toHaveAttribute('content', '1');
	} finally {
		await context.close();
		await server.close();
	}
});
