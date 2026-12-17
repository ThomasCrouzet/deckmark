import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { openPalette, resetAppState } from './helpers';

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

async function openLinkedBlocks(page: Page) {
	await openPalette(page);
	await page
		.getByRole('dialog', { name: 'Palette de commandes' })
		.getByRole('option', { name: /blocs de contenu liés/i })
		.click();
	await expect(page.getByTestId('linked-blocks-panel')).toBeVisible();
}

test('a toast renders above an open modal panel', async ({ page }, info: TestInfo) => {
	await resetAppState(page);
	await openLinkedBlocks(page);
	await page.evaluate(() => {
		(
			window as unknown as {
				__MDSH_NOTIFY__: { error: (message: string, options: { ttl: number }) => number };
			}
		).__MDSH_NOTIFY__.error('Save failed while the panel is open', { ttl: 0 });
	});
	const alert = page.getByRole('alert').filter({ hasText: 'Save failed while the panel is open' });
	await expect(alert).toBeVisible();
	const layout = await page.evaluate(() => {
		const toast = document.querySelector('[role="alert"]');
		const panel = document.querySelector('[data-testid="linked-blocks-panel"]');
		if (!toast || !panel) throw new Error('Toast or panel missing');
		const box = toast.getBoundingClientRect();
		const toastContainer = toast.parentElement;
		// The toast stack is pointer-transparent by design. Enable hit testing on
		// this copy to ask the browser which layer paints on top at its center.
		const toastElement = toast as HTMLElement;
		if (toastContainer) (toastContainer as HTMLElement).style.pointerEvents = 'auto';
		toastElement.style.pointerEvents = 'auto';
		const center = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
		const backdrop = panel.parentElement;
		return {
			box: { x: box.x, y: box.y, width: box.width, height: box.height },
			centerTag: center?.tagName ?? null,
			centerInsideToast: Boolean(center && toast.contains(center)),
			toastZ: toastContainer ? getComputedStyle(toastContainer).zIndex : null,
			backdropZ: backdrop ? getComputedStyle(backdrop).zIndex : null
		};
	});
	await info.attach('toast-above-panel.json', {
		body: JSON.stringify(layout, null, 2),
		contentType: 'application/json'
	});
	await info.attach('toast-above-panel.png', { body: await page.screenshot() });
	expect(layout.centerInsideToast, JSON.stringify(layout)).toBe(true);
	expect(Number(layout.toastZ), JSON.stringify(layout)).toBeGreaterThan(Number(layout.backdropZ));
});
