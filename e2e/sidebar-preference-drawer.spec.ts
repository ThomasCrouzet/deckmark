import { expect, test, type Page } from '@playwright/test';
import { resetAppState } from './helpers';

// The drawer layout closes the sidebar for its own reasons. That state must
// not replace the sidebar preference of the wide layout.

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

async function reloadApp(page: Page) {
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ timeout: 15_000 });
}

test('keeps the wide sidebar preference after a visit in the drawer layout', async ({
	page
}, info) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await resetAppState(page);
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
	await reloadApp(page);
	await page.getByTestId('welcome-new').click();
	await page.getByTestId('create-note').click();
	await expect(
		page.locator('#app-toolbar').getByRole('textbox', { name: /^File name/ })
	).toBeVisible();
	const toggle = page.locator('#app-toolbar button[aria-expanded]').first();
	await expect(toggle).toHaveAttribute('aria-expanded', 'true');
	const samples: Array<{ width: number; stored: string | null }> = [];
	const stored = () => page.evaluate(() => localStorage.getItem('mdsh:sidebar'));

	await page.setViewportSize({ width: 390, height: 800 });
	await reloadApp(page);
	await expect(toggle).toHaveAttribute('aria-expanded', 'false');
	samples.push({ width: 390, stored: await stored() });

	await page.setViewportSize({ width: 1280, height: 800 });
	await reloadApp(page);
	samples.push({ width: 1280, stored: await stored() });
	await info.attach('sidebar-preference.json', {
		body: JSON.stringify(samples, null, 2),
		contentType: 'application/json'
	});
	await expect(toggle).toHaveAttribute('aria-expanded', 'true');

	// An explicit close in the wide layout is still remembered.
	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-expanded', 'false');
	await reloadApp(page);
	await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});
