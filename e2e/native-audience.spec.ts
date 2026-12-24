import { expect, test, type Page } from '@playwright/test';
import { resetAppState } from './helpers';
import {
	importMarkdown,
	presentationFixture,
	savedContent,
	waitForPresentation
} from './presentation-helpers';

// The native audience window belongs to the DeckMark Desktop edition. Serve a
// Desktop build and set NATIVE_AUDIENCE_DESKTOP=1 to run this file. The page
// mocks the two native commands with a browser window, so a pass proves the
// frontend behavior for each placement, not the Rust window code.
// `scripts/native-audience.mjs` checks the real window.
test.skip(
	process.env.NATIVE_AUDIENCE_DESKTOP !== '1',
	'Requires a DeckMark Desktop build and NATIVE_AUDIENCE_DESKTOP=1.'
);
test.use({ locale: 'en-US', reducedMotion: 'reduce' });

type Placement = 'second-display' | 'window';

async function mockAudience(page: Page, placement: Placement): Promise<void> {
	await page.context().addInitScript((placement) => {
		let audience: Window | null = null;
		const invoke = async (command: string, args: Record<string, unknown> = {}) => {
			if (command === 'desktop_audience_show') {
				// On one display, the automatic request opens nothing.
				if (placement === 'window' && args.secondDisplayOnly) return 'none';
				audience = window.open(`/?audience=${String(args.session)}`, '_blank', 'popup');
				return placement;
			}
			if (command === 'desktop_audience_hide') audience?.close();
			return command === 'plugin:event|listen' ? 1 : null;
		};
		Object.defineProperty(window, '__TAURI_INTERNALS__', {
			value: { transformCallback: () => 1, invoke },
			configurable: true
		});
		Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
			value: { unregisterListener: () => {} },
			configurable: true
		});
	}, placement);
}

async function present(page: Page, locale: 'en' | 'fr') {
	await resetAppState(page);
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
	const content = presentationFixture(['# Opening', '# Closing']);
	await importMarkdown(page, content, 'Talk.md');
	const editor = await waitForPresentation(page);
	await expect.poll(() => savedContent(page)).toBe(content);
	if (locale === 'fr') {
		await page.evaluate(() => localStorage.setItem('mdsh:locale', 'fr'));
		await page.reload();
		await waitForPresentation(page);
	}
	await page.getByTestId('slide-present').click();
	return editor;
}

/** Counts the requests. A headless popup window does not complete the transition. */
async function recordFullscreenRequests(audience: Page): Promise<() => Promise<number>> {
	await audience.evaluate(() => {
		const state = { fullscreenRequests: 0 };
		Object.assign(window, state);
		Element.prototype.requestFullscreen = () => {
			(window as unknown as typeof state).fullscreenRequests += 1;
			return Promise.resolve();
		};
	});
	return () =>
		audience.evaluate(
			() => (window as unknown as { fullscreenRequests: number }).fullscreenRequests
		);
}

for (const { locale, text } of [
	{ locale: 'en' as const, text: 'The audience window is full screen on the second display.' },
	{ locale: 'fr' as const, text: 'La fenêtre du public est en plein écran sur le deuxième écran.' }
]) {
	test(`reports the full-screen audience window (${locale})`, async ({ page }) => {
		await mockAudience(page, 'second-display');
		const editor = await present(page, locale);
		const popup = page.waitForEvent('popup');
		await editor.getByTestId('slide-present-console').click();
		await expect((await popup).locator('.mdsh-slide')).toHaveText('Opening');
		await expect(editor.getByTestId('slide-console').getByRole('status')).toHaveText(text);
	});
}

test('keeps one full-screen state in the native window', async ({ page }) => {
	await mockAudience(page, 'second-display');
	const editor = await present(page, 'en');
	const popup = page.waitForEvent('popup');
	await editor.getByTestId('slide-present-console').click();
	const audience = await popup;
	await expect(audience.locator('.mdsh-slide')).toHaveText('Opening');
	const requests = await recordFullscreenRequests(audience);
	await audience.keyboard.press('Enter');
	await audience.locator('.mdsh-slide').dblclick();
	// A key that navigates proves that the window handled the previous input.
	await audience.keyboard.press('PageDown');
	await expect(audience.locator('.mdsh-slide')).toHaveText('Closing');
	expect(await requests()).toBe(0);
	// One Escape ends the talk.
	const closed = audience.waitForEvent('close');
	await audience.keyboard.press('Escape').catch(() => {});
	await closed;
	await expect(editor).toHaveAttribute('role', 'region');
});

test('keeps the full-screen controls of a native window on one display', async ({ page }) => {
	await mockAudience(page, 'window');
	const editor = await present(page, 'en');
	await editor.getByTestId('slide-present-console').click();
	const popup = page.waitForEvent('popup');
	await editor.getByTestId('slide-console-audience').click();
	const audience = await popup;
	await expect(audience.locator('.mdsh-slide')).toHaveText('Opening');
	await expect(editor.getByTestId('slide-console').getByRole('status')).toContainText(
		'press Enter for full screen'
	);
	const requests = await recordFullscreenRequests(audience);
	await audience.keyboard.press('Enter');
	await expect.poll(requests).toBe(1);
	await audience.locator('.mdsh-slide').dblclick();
	await expect.poll(requests).toBe(2);
});
