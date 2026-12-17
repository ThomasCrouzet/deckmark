import { expect, test } from '@playwright/test';

test.describe('optional offline extras', () => {
	test.use({ serviceWorkers: 'allow' });

	test('normal first visit caches Mermaid chunks after idle', async ({ page }) => {
		await page.goto('/');
		await expect
			.poll(
				async () =>
					page.evaluate(async () => {
						const manifest: unknown = await (await fetch('/offline-extras.json')).json();
						const cacheName =
							manifest && typeof manifest === 'object' && 'cacheName' in manifest
								? (manifest as { cacheName?: unknown }).cacheName
								: null;
						if (typeof cacheName !== 'string') return 0;
						if (!(await caches.has(cacheName))) return 0;
						return (await (await caches.open(cacheName)).keys()).length;
					}),
				{ timeout: 15_000 }
			)
			.toBeGreaterThan(80);
	});

	test('Save-Data leaves Mermaid chunks out of the first visit cache', async ({ page }) => {
		await page.addInitScript(() => {
			Object.defineProperty(navigator, 'connection', {
				configurable: true,
				get: () => ({ saveData: true, effectiveType: '4g', type: 'cellular' })
			});
		});
		await page.goto('/');
		await page.waitForTimeout(4000);
		const count = await page.evaluate(async () => {
			const manifest: unknown = await (await fetch('/offline-extras.json')).json();
			const cacheName =
				manifest && typeof manifest === 'object' && 'cacheName' in manifest
					? (manifest as { cacheName?: unknown }).cacheName
					: null;
			if (typeof cacheName !== 'string') return 0;
			if (!(await caches.has(cacheName))) return 0;
			return (await (await caches.open(cacheName)).keys()).length;
		});
		expect(count).toBe(0);
	});

	test('service worker activation deletes older extras caches', async ({ page }) => {
		await page.goto('/manifest.webmanifest');
		await page.evaluate(async () => {
			await caches.open('mdsh-offline-extras-v1');
			await caches.open('mdsh-offline-extras-stale123');
		});
		await page.goto('/');
		await expect
			.poll(
				async () =>
					page.evaluate(async () => {
						const manifest: unknown = await (await fetch('/offline-extras.json')).json();
						const cacheName =
							manifest && typeof manifest === 'object' && 'cacheName' in manifest
								? (manifest as { cacheName?: unknown }).cacheName
								: null;
						const names = await caches.keys();
						return {
							versioned:
								typeof cacheName === 'string' &&
								/^mdsh-offline-extras-[0-9a-f]{12}$/.test(cacheName) &&
								cacheName !== 'mdsh-offline-extras-v1',
							stale: names.filter(
								(name) =>
									name.startsWith('mdsh-offline-extras-') &&
									(typeof cacheName !== 'string' || name !== cacheName)
							),
							current: typeof cacheName === 'string' && names.includes(cacheName)
						};
					}),
				{ timeout: 15_000 }
			)
			.toEqual({ versioned: true, stale: [], current: true });
	});
});
