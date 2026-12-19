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

	// Decision O1 replaced the feature cards with one start column and a facts
	// list. The column must not name browser storage or an install step.
	const start = page.locator('.welcome-console');
	await expect(start.locator('.welcome-facts')).toBeVisible();
	await expect(start).not.toContainText('Drafts stay in this browser');
	await expect(start).not.toContainText('Install the app');
	await expect(page.getByTestId('welcome-desktop-link')).toHaveCount(0);
});
