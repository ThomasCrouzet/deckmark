import { expect, test, type Page } from '@playwright/test';
import {
	createFirstFile,
	openPalette,
	resetAppState,
	seedFiles,
	writeSourceContent
} from './helpers';
import { databaseState } from './storage-evidence';
import { createPresentation } from './presentation-helpers';

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

async function waitReady(page: Page) {
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ timeout: 15_000 });
}

async function openSettings(page: Page) {
	await openPalette(page);
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	await palette.getByRole('option', { name: /réglages/i }).click();
	await expect(page.getByRole('dialog', { name: 'Réglages' })).toBeVisible();
}

async function openProperties(page: Page) {
	await openPalette(page);
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	await palette.getByRole('option', { name: /propriétés du document/i }).click();
	await expect(page.getByTestId('frontmatter-panel')).toBeVisible();
}

test('settings changed in one tab reach another open tab', async ({ page, context }) => {
	await resetAppState(page);
	await createFirstFile(page);
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

	const other = await context.newPage();
	await other.goto('/');
	await waitReady(other);
	await expect(other.locator('html')).toHaveAttribute('data-theme', 'dark');

	await page.getByTestId('theme-toggle').click();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
	await expect(other.locator('html')).toHaveAttribute('data-theme', 'light');

	await openPalette(page);
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	await palette.getByRole('combobox').fill('typewriter');
	await palette
		.getByRole('option', { name: /typewriter/i })
		.first()
		.click();
	await expect(page.locator('body')).toHaveClass(/typewriter-mode/);
	await expect(other.locator('body')).toHaveClass(/typewriter-mode/);
	await other.close();
});

test('announces a Markdown export in a polite status message', async ({ page }) => {
	await resetAppState(page);
	await seedFiles(page, [{ name: 'demo', content: '# Demo\n\nContent.\n' }]);
	const downloadPromise = page.waitForEvent('download');
	await page.keyboard.press('Control+Shift+E');
	const download = await downloadPromise;
	const filename = download.suggestedFilename();
	const status = page.getByRole('status').filter({ hasText: filename });
	await expect(status).toBeVisible({ timeout: 5_000 });
	await expect(status).toContainText(filename);
});
