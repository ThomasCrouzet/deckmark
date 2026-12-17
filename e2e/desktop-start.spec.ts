import { expect, test } from '@playwright/test';

// DESK-05: the desktop edition has no install action and stores drafts on the
// device. Its start page must not describe the web storage or an install step.
test.skip(
	(globalThis as { process?: { env?: Record<string, string> } }).process?.env?.E2E_EDITION !==
		'desktop',
	'requires a desktop edition build'
);
test.use({ locale: 'en-US' });

test('the desktop edition start page describes device storage only', async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem('mdsh:locale', 'en'));
	await page.goto('/');
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();

	const features = page.locator('.welcome-features');
	await expect(features).toContainText(
		'No server and no tracking. Drafts are stored on this device. The desktop app works without a connection.'
	);
	await expect(features).not.toContainText('Install the app');
	await expect(page.getByTestId('welcome-desktop-link')).toHaveCount(0);
});
