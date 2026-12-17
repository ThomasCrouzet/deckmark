import { expect, test } from '@playwright/test';

test.describe('optional offline extras', () => {
	test.use({ serviceWorkers: 'allow' });

	test('normal first visit caches Mermaid chunks after idle', async ({ page }) => {
		await page.goto('/');
		await expect
			.poll(
				async () =>
					page.evaluate(async () => {
						if (!(await caches.has('mdsh-offline-extras-v1'))) return 0;
						return (await (await caches.open('mdsh-offline-extras-v1')).keys()).length;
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
			if (!(await caches.has('mdsh-offline-extras-v1'))) return 0;
			return (await (await caches.open('mdsh-offline-extras-v1')).keys()).length;
		});
		expect(count).toBe(0);
	});
});
