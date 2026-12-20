import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { resetAppState } from './helpers';
import { importMarkdown } from './presentation-helpers';

// An inline data URI image of about 150 KB must render in Read mode on every
// engine. JavaScriptCore stops a regular expression after a backtracking
// limit and reports no match, so a regex scan of the long destination showed
// the Markdown text instead of the image.

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

async function englishApp(page: Page) {
	await resetAppState(page);
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
}

for (const kib of [40, 150]) {
	test(`renders a ${kib} KiB data URI image in Read mode`, async ({ page }, info) => {
		await englishApp(page);
		const png = await readFile('static/pwa-192x192.png');
		// PNG decoders ignore bytes after IEND. The padding sets the image size.
		const bytes = Buffer.concat([png, Buffer.alloc(kib * 1024 - png.length, 0x41)]);
		const note = `# Photo\n\n![padded photo](data:image/png;base64,${bytes.toString('base64')})\n\nAfter the image.\n`;
		await importMarkdown(page, note, 'photo.md');
		await page.locator('button[data-mode="read"]').click();
		const preview = page.locator('.mdsh-preview');
		await expect(preview).toContainText('After the image.', { timeout: 15_000 });
		const image = preview.locator('img[alt="padded photo"]');
		await expect(image).toHaveCount(1);
		await expect
			.poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth))
			.toBe(192);
		await expect(preview).not.toContainText('data:image/png;base64');
		await info.attach(`read-data-uri-${kib}k.png`, { body: await page.screenshot() });
	});
}
