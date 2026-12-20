import { resolve } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createPwaUpdateServer } from './pwa-update-server';

// Real service worker releases from the build. The browser runs the install,
// wait and activation steps. The tests cover a failed first install, a second
// release while the update notice is open, and an activation that times out.

function activeBasePath(testInfo: TestInfo): string {
	const configured = testInfo.config.metadata.basePath;
	return typeof configured === 'string' ? configured : (process.env.BASE_PATH ?? '');
}

async function startServer(testInfo: TestInfo) {
	const basePath = activeBasePath(testInfo);
	const server = await createPwaUpdateServer(resolve('build'), basePath);
	return { server, url: `${server.origin}${basePath}/` };
}

async function controlled(page: Page, url: string) {
	await page.goto(url);
	await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
	await page.reload();
	await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ timeout: 15_000 });
}

async function update(page: Page) {
	await page.evaluate(async () => {
		const registration = await navigator.serviceWorker.ready;
		await registration.update();
	});
}

const release = (page: Page) => page.locator('meta[name="pwa-test-release"]');

test.describe('service worker update lifecycle', () => {
	test.use({ locale: 'fr-FR' });
	test.beforeEach(async ({ context }) => {
		await context.addInitScript(() => {
			localStorage.setItem('mdsh:locale', 'fr');
			localStorage.setItem('mdsh:mode', 'source');
		});
	});

	test('reports a failed first install and recovers with Retry', async ({ page }, testInfo) => {
		const { server, url } = await startServer(testInfo);
		try {
			// A precached font that the first page does not load fails the install.
			server.failAsset('/katex/fonts/KaTeX_Typewriter-Regular.woff2');
			await page.goto(url);
			await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
			await page.keyboard.press('ControlOrMeta+,');
			await page.locator('[data-settings-section="about"]').click();
			const about = page.locator('section[aria-labelledby="set-title-about"]');
			// The install fails after the registration resolves. The browser then
			// removes the registration.
			await expect(about.getByRole('status').first()).toHaveText('Cache hors ligne indisponible', {
				timeout: 20_000
			});
			server.restoreAssets();
			await about.getByTestId('retry-offline').click();
			await expect(about.getByRole('status').first()).toHaveText('Prêt hors ligne', {
				timeout: 20_000
			});
			await testInfo.attach('offline-retry.png', { body: await page.screenshot() });
		} finally {
			await server.close();
		}
	});

	test('reloads into the newest release after a second release replaces the offer', async ({
		page
	}, testInfo) => {
		const { server, url } = await startServer(testInfo);
		try {
			await controlled(page, url);
			await expect(release(page)).toHaveAttribute('content', '1');
			const reload = page.getByRole('button', { name: 'Recharger', exact: true });
			server.publishNextVersion();
			await update(page);
			await expect(reload).toBeVisible({ timeout: 15_000 });
			// The third release installs while the notice for the second is open.
			// The browser makes the second waiting worker redundant.
			server.publishNextVersion();
			await update(page);
			await expect
				.poll(
					() =>
						page.evaluate(async () => {
							const registration = await navigator.serviceWorker.ready;
							return registration.waiting && !registration.installing ? 'waiting' : 'pending';
						}),
					{ timeout: 15_000 }
				)
				.toBe('waiting');
			await reload.click();
			await expect(release(page)).toHaveAttribute('content', '3', { timeout: 10_000 });
		} finally {
			await server.close();
		}
	});

	test('reports a timed out activation as an update failure, not a save failure', async ({
		page
	}, testInfo) => {
		test.setTimeout(60_000);
		const { server, url } = await startServer(testInfo);
		try {
			await controlled(page, url);
			// The waiting worker never receives the skip message, so it never activates.
			await page.evaluate(() => {
				const post = ServiceWorker.prototype.postMessage;
				ServiceWorker.prototype.postMessage = function (
					this: ServiceWorker,
					...args: Parameters<ServiceWorker['postMessage']>
				) {
					const [message] = args as [unknown];
					if ((message as { type?: string } | null)?.type === 'SKIP_WAITING') return;
					return post.apply(this, args);
				} as ServiceWorker['postMessage'];
			});
			server.publishNextVersion();
			await update(page);
			const reload = page.getByRole('button', { name: 'Recharger', exact: true });
			await expect(reload).toBeVisible({ timeout: 15_000 });
			await reload.click();
			const alert = page.getByRole('alert').filter({ hasText: /mise à jour/i });
			await expect(alert).toBeVisible({ timeout: 25_000 });
			await expect(
				page.getByRole('alert').filter({ hasText: 'Échec de l’enregistrement local' })
			).toHaveCount(0);
			await expect(release(page)).toHaveAttribute('content', '1');
		} finally {
			await server.close();
		}
	});
});
