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

	// Decision O1 replaced the feature cards with one start column: a title
	// about the device, a lead about owned Markdown files, and a facts list.
	// None of them names browser storage or an install step.
	const start = page.locator('.welcome-console');
	await expect(start.locator('.welcome-title-text')).toHaveText(
		'Markdown notes and slides, on your device'
	);
	await expect(start.locator('.welcome-lead')).toHaveText(
		'Write notes and build slide decks in one library. Each document is a plain Markdown file that you own.'
	);
	await expect(start.locator('.welcome-facts li')).toHaveText([
		'No account',
		'Works offline',
		'Free and open source'
	]);
	await expect(page.getByTestId('welcome-desktop-link')).toHaveCount(0);
});
