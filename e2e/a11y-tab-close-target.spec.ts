import { expect, test, type TestInfo } from '@playwright/test';
import { createFirstFile, resetAppState } from './helpers';

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

test('document tab close button is at least 24 by 24 CSS pixels', async ({
	page
}, info: TestInfo) => {
	await resetAppState(page);
	await createFirstFile(page);
	const close = page.locator('aside li button[aria-label^="Fermer "]').first();
	await expect(close).toBeAttached();
	const box = await close.boundingBox();
	expect(box, 'close button bounding box').not.toBeNull();
	if (!box) return;
	await info.attach('tab-close-target.json', {
		body: JSON.stringify(box, null, 2),
		contentType: 'application/json'
	});
	await info.attach('tab-close-target.png', { body: await page.screenshot() });
	expect(box.width, 'close button width').toBeGreaterThanOrEqual(24);
	expect(box.height, 'close button height').toBeGreaterThanOrEqual(24);
});
