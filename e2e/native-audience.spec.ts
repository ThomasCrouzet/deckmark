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
// mocks the native commands with a browser window, so a pass proves the
// frontend behavior for each placement, not the Rust window code.
// `scripts/native-audience.mjs` checks the real window.
test.skip(
	process.env.NATIVE_AUDIENCE_DESKTOP !== '1',
	'Requires a DeckMark Desktop build and NATIVE_AUDIENCE_DESKTOP=1.'
);
test.use({ locale: 'en-US', reducedMotion: 'reduce' });

type Placement = 'second-display' | 'window' | 'none';
type AudienceTest = {
	emit: (event: string, payload: unknown) => void;
	session: () => string;
	events: () => string[];
	calls: () => string[];
	listenerCount: (event: string) => number;
};

async function mockAudience(
	page: Page,
	placement: Placement,
	options: { hideDelay?: number; showError?: string } = {}
): Promise<void> {
	await page.context().addInitScript(
		({ placement, hideDelay, showError }) => {
			let audience: Window | null = null;
			let lastAudienceSession = '';
			let nextCallback = 1;
			let nextEventId = 1;
			const callbacks = new Map<number, (value: unknown) => void>();
			const eventListeners = new Map<string, Map<number, number>>();
			const events: string[] = [];
			const calls: string[] = [];
			const invoke = async (command: string, args: Record<string, unknown> = {}) => {
				calls.push(command);
				if (command === 'desktop_audience_second_display') {
					return placement === 'second-display';
				}
				if (command === 'desktop_audience_show') {
					lastAudienceSession = String(args.session);
					// A rejected show must not open a window: the console reports
					// the failure instead of a shown window.
					if (showError) throw new Error(showError);
					if (placement === 'none') return 'none';
					// On one display, the automatic request opens nothing.
					if (placement === 'window' && args.secondDisplayOnly) return 'none';
					// Record the full-screen state at the show request, so a test can
					// prove that the editor started the full-screen exit before the
					// request. The mock applies the exit synchronously; the real exit
					// is asynchronous and can complete after the window exists.
					events.push(
						`show:${lastAudienceSession}:${document.fullscreenElement ? 'fullscreen' : 'windowed'}`
					);
					audience = window.open(`/?audience=${lastAudienceSession}`, '_blank', 'popup');
					return placement;
				}
				if (command === 'desktop_audience_hide') {
					events.push('hide-start');
					const closing = audience;
					audience = null;
					if (hideDelay > 0) await new Promise((resolve) => setTimeout(resolve, hideDelay));
					closing?.close();
					events.push('hide-end');
					return null;
				}
				if (command === 'plugin:event|listen') {
					const event = String(args.event);
					const handler = Number(args.handler);
					const listeners = eventListeners.get(event) ?? new Map<number, number>();
					const eventId = nextEventId++;
					listeners.set(eventId, handler);
					eventListeners.set(event, listeners);
					return eventId;
				}
				if (command === 'plugin:event|unlisten') {
					eventListeners.get(String(args.event))?.delete(Number(args.eventId));
					return null;
				}
				return null;
			};
			const transformCallback = (callback: (value: unknown) => void) => {
				const id = nextCallback++;
				callbacks.set(id, callback);
				return id;
			};
			Object.defineProperty(window, '__TAURI_INTERNALS__', {
				value: { transformCallback, invoke },
				configurable: true
			});
			Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
				value: {
					unregisterListener: (event: string, eventId: number) => {
						const handlers = eventListeners.get(event);
						const handler = handlers?.get(eventId);
						if (handler !== undefined) callbacks.delete(handler);
						handlers?.delete(eventId);
					}
				},
				configurable: true
			});
			Object.defineProperty(window, '__nativeAudienceTest', {
				value: {
					emit: (event: string, payload: unknown) => {
						for (const handler of eventListeners.get(event)?.values() ?? []) {
							callbacks.get(handler)?.({ event, id: handler, payload });
						}
					},
					session: () => lastAudienceSession,
					events: () => [...events],
					calls: () => [...calls],
					listenerCount: (event: string) => eventListeners.get(event)?.size ?? 0
				},
				configurable: true
			});
		},
		{ placement, hideDelay: options.hideDelay ?? 0, showError: options.showError ?? '' }
	);
}

function audienceTest(page: Page) {
	return {
		session: () =>
			page.evaluate(() =>
				(window as unknown as { __nativeAudienceTest: AudienceTest }).__nativeAudienceTest.session()
			),
		emit: (event: string, payload: unknown) =>
			page.evaluate(
				([name, value]) =>
					(window as unknown as { __nativeAudienceTest: AudienceTest }).__nativeAudienceTest.emit(
						name,
						value
					),
				[event, payload] as const
			),
		events: () =>
			page.evaluate(() =>
				(window as unknown as { __nativeAudienceTest: AudienceTest }).__nativeAudienceTest.events()
			),
		calls: () =>
			page.evaluate(() =>
				(window as unknown as { __nativeAudienceTest: AudienceTest }).__nativeAudienceTest.calls()
			),
		listenerCount: (event: string) =>
			page.evaluate(
				(name) =>
					(
						window as unknown as { __nativeAudienceTest: AudienceTest }
					).__nativeAudienceTest.listenerCount(name),
				event
			)
	};
}

/** Replaces the browser full-screen state, so the editor keeps its state. */
async function trackFullscreen(
	page: Page
): Promise<() => Promise<{ exits: number; active: boolean }>> {
	await page.evaluate(() => {
		const state = { exits: 0, target: null as Element | null };
		Object.assign(window, { __fullscreenTest: state });
		Element.prototype.requestFullscreen = function () {
			state.target = this;
			return Promise.resolve();
		};
		Object.defineProperty(document, 'fullscreenElement', {
			configurable: true,
			get: () => state.target
		});
		document.exitFullscreen = () => {
			state.exits += 1;
			state.target = null;
			document.dispatchEvent(new Event('fullscreenchange'));
			return Promise.resolve();
		};
	});
	return () =>
		page.evaluate(() => {
			const state = (window as unknown as { __fullscreenTest: { exits: number; target: unknown } })
				.__fullscreenTest;
			return { exits: state.exits, active: state.target !== null };
		});
}

async function present(page: Page, locale: 'en' | 'fr', prepare?: () => Promise<void>) {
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
	// A headless browser leaves full screen when a page opens a popup. The
	// native bridge opens a separate window, so keep the state deterministic.
	await trackFullscreen(page);
	if (prepare) await prepare();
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

test('reports that the audience window did not open when the native show fails', async ({
	page
}) => {
	await mockAudience(page, 'second-display', {
		showError: 'The window did not answer in time.'
	});
	const editor = await present(page, 'en');
	const helper = audienceTest(page);
	const status = editor.getByTestId('slide-console').getByRole('status');
	await editor.getByTestId('slide-present-console').click();
	await editor.getByTestId('slide-console-audience').click();
	// A rejected show must not report a window as shown. The console shows the
	// failed state and cleans the half-open window up with a hide.
	await expect(status).toHaveText(
		'The audience window did not open. Present on one display, then try again.'
	);
	await expect.poll(() => helper.calls()).toContain('desktop_audience_hide');
	const calls = await helper.calls();
	expect(calls.indexOf('desktop_audience_show')).toBeLessThan(
		calls.indexOf('desktop_audience_hide')
	);
	await expect(editor.getByTestId('slide-console-audience')).toHaveText('Open audience window');
});

test('starts no native command in the audience page', async ({ page }) => {
	await mockAudience(page, 'none');
	await page.goto('/?audience=probe-session');
	await page.locator('#main.audience').waitFor();
	expect(await audienceTest(page).calls()).toEqual([]);
});

test('closes the console state when the native audience window is destroyed', async ({ page }) => {
	await mockAudience(page, 'second-display');
	const editor = await present(page, 'en');
	const helper = audienceTest(page);
	const status = editor.getByTestId('slide-console').getByRole('status');
	const toggle = editor.getByTestId('slide-console-audience');
	const popup = page.waitForEvent('popup');
	await editor.getByTestId('slide-present-console').click();
	const first = await popup;
	await expect(first.locator('.mdsh-slide')).toHaveText('Opening');
	await expect(status).toHaveText('The audience window is full screen on the second display.');
	const firstSession = await helper.session();
	await expect.poll(() => helper.listenerCount('mdsh://audience-closed')).toBe(1);
	// An event from another session does not close the current one.
	await helper.emit('mdsh://audience-closed', 'old-session');
	await expect(status).toHaveText('The audience window is full screen on the second display.');
	await helper.emit('mdsh://audience-closed', firstSession);
	await expect(status).toHaveText(
		'The audience window is closed. You can also present on one display.'
	);
	await expect(toggle).toHaveText('Open audience window');
	await expect.poll(() => helper.listenerCount('mdsh://audience-closed')).toBe(0);
	await first.close();

	// A late event from the old window does not close the new session.
	const secondPopup = page.waitForEvent('popup');
	await toggle.click();
	await expect((await secondPopup).locator('.mdsh-slide')).toHaveText('Opening');
	const secondSession = await helper.session();
	expect(secondSession).not.toBe(firstSession);
	await helper.emit('mdsh://audience-closed', firstSession);
	await expect(status).toHaveText('The audience window is full screen on the second display.');
	await helper.emit('mdsh://audience-closed', secondSession);
	await expect(status).toHaveText(
		'The audience window is closed. You can also present on one display.'
	);
	await expect.poll(() => helper.listenerCount('mdsh://audience-closed')).toBe(0);
});

test('waits for the native hide before the next native show', async ({ page }) => {
	await mockAudience(page, 'second-display', { hideDelay: 150 });
	const editor = await present(page, 'en');
	const helper = audienceTest(page);
	const toggle = editor.getByTestId('slide-console-audience');
	const firstPopup = page.waitForEvent('popup');
	await editor.getByTestId('slide-present-console').click();
	const first = await firstPopup;
	await expect(first.locator('.mdsh-slide')).toHaveText('Opening');
	await expect(toggle).toHaveText('Close audience window');
	await toggle.click();
	await expect(toggle).toHaveText('Open audience window');
	const secondPopup = page.waitForEvent('popup');
	await toggle.click();
	await expect((await secondPopup).locator('.mdsh-slide')).toHaveText('Opening');
	const events = await helper.events();
	const firstShow = events.findIndex((event) => event.startsWith('show:'));
	const hideStart = events.indexOf('hide-start');
	const hideEnd = events.indexOf('hide-end');
	const secondShow = events.findIndex(
		(event, index) => index > hideStart && event.startsWith('show:')
	);
	expect(firstShow).toBeGreaterThanOrEqual(0);
	expect(hideStart).toBeGreaterThan(firstShow);
	expect(hideEnd).toBeGreaterThan(hideStart);
	expect(secondShow).toBeGreaterThan(hideEnd);
});

test('keeps full screen when the native audience opens on the second display', async ({ page }) => {
	await mockAudience(page, 'second-display');
	let fullscreen!: () => Promise<{ exits: number; active: boolean }>;
	const editor = await present(page, 'en', async () => {
		fullscreen = await trackFullscreen(page);
	});
	const popup = page.waitForEvent('popup');
	await editor.getByTestId('slide-present-console').click();
	await expect((await popup).locator('.mdsh-slide')).toHaveText('Opening');
	expect(await fullscreen()).toEqual({ exits: 0, active: true });
	await expect(editor.getByTestId('slide-present-exit')).toBeVisible();
});

test('keeps full screen when the automatic native request opens nothing', async ({ page }) => {
	await mockAudience(page, 'none');
	let fullscreen!: () => Promise<{ exits: number; active: boolean }>;
	const editor = await present(page, 'en', async () => {
		fullscreen = await trackFullscreen(page);
	});
	await editor.getByTestId('slide-present-console').click();
	await expect(editor.getByTestId('slide-console').getByRole('status')).toHaveText(
		'The audience window is closed. You can also present on one display.'
	);
	expect(await fullscreen()).toEqual({ exits: 0, active: true });
	await expect(editor.getByTestId('slide-present-exit')).toBeVisible();
});

test('leaves full screen when the native audience opens as a window', async ({ page }) => {
	await mockAudience(page, 'window');
	let fullscreen!: () => Promise<{ exits: number; active: boolean }>;
	const editor = await present(page, 'en', async () => {
		fullscreen = await trackFullscreen(page);
	});
	await editor.getByTestId('slide-present-console').click();
	await expect(editor.getByTestId('slide-console').getByRole('status')).toHaveText(
		'The audience window is closed. You can also present on one display.'
	);
	expect(await fullscreen()).toEqual({ exits: 0, active: true });
	const popup = page.waitForEvent('popup');
	await editor.getByTestId('slide-console-audience').click();
	await expect((await popup).locator('.mdsh-slide')).toHaveText('Opening');
	await expect.poll(async () => (await fullscreen()).exits).toBe(1);
	expect(await fullscreen()).toEqual({ exits: 1, active: false });
	// The editor requested the exit, so the presentation continues.
	await expect(editor.getByTestId('slide-present-exit')).toBeVisible();
});

test('starts the full-screen exit before the native audience show on one display', async ({
	page
}) => {
	await mockAudience(page, 'window');
	let fullscreen!: () => Promise<{ exits: number; active: boolean }>;
	const editor = await present(page, 'en', async () => {
		fullscreen = await trackFullscreen(page);
	});
	await editor.getByTestId('slide-present-console').click();
	const helper = audienceTest(page);
	const popup = page.waitForEvent('popup');
	await editor.getByTestId('slide-console-audience').click();
	await expect((await popup).locator('.mdsh-slide')).toHaveText('Opening');
	const show = (await helper.events()).find((event) => event.startsWith('show:'));
	// The editor started the full-screen exit before the show request. The mock
	// applies the exit synchronously, so the state at the request reads windowed.
	expect(show).toMatch(/:windowed$/);
	expect(await fullscreen()).toEqual({ exits: 1, active: false });
	// The editor requested the exit, so the presentation continues.
	await expect(editor.getByTestId('slide-present-exit')).toBeVisible();
});
