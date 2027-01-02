import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { resetAppState } from './helpers';
import {
	collectPageErrors,
	exportPresentation,
	importMarkdown,
	presentationFixture,
	savedContent,
	waitForPresentation
} from './presentation-helpers';

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

const TITLES = ['Opening', 'Middle', 'Closing'];
const SECRET = 'SECRET-SPEECH';

/** Three slides with private notes and a planned length of 10 minutes. */
function talk(notes = (index: number) => `${SECRET} ${index + 1}`): string {
	return presentationFixture(TITLES.map((title) => `# ${title}`)).replace(
		/\{"version":1.*\}/,
		(json) => {
			const deck = JSON.parse(json);
			deck.durationMinutes = 10;
			deck.slides.forEach((slide: { notes: string }, index: number) => {
				slide.notes = notes(index);
			});
			return JSON.stringify(deck);
		}
	);
}

async function openTalk(page: Page, content = talk()): Promise<Locator> {
	await resetAppState(page);
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
	await importMarkdown(page, content, 'Talk.md');
	const editor = await waitForPresentation(page);
	// A reload before the first save would open the empty library.
	await expect.poll(() => savedContent(page)).toBe(content);
	return editor;
}

async function openConsole(page: Page, editor: Locator): Promise<Locator> {
	await page.getByTestId('slide-present').click();
	await editor.getByTestId('slide-present-console').click();
	const console = editor.getByRole('complementary', { name: 'Presenter console' });
	await expect(console).toBeVisible();
	return console;
}

async function openAudience(page: Page, console: Locator): Promise<Page> {
	const popup = page.waitForEvent('popup');
	await console.getByRole('button', { name: 'Open audience window' }).click();
	const audience = await popup;
	await expect(audience.locator('.mdsh-slide')).toBeVisible();
	return audience;
}

/** Records each message that a window receives, before the application starts. */
async function recordMessages(page: Page): Promise<void> {
	await page.context().addInitScript(() => {
		const received: string[] = [];
		Object.assign(window, { receivedMessages: received });
		const Native = window.BroadcastChannel;
		window.BroadcastChannel = class extends Native {
			constructor(name: string) {
				super(name);
				this.addEventListener('message', (event) => received.push(JSON.stringify(event.data)));
			}
		};
	});
}

test('drives the console and the audience window from one state without notes', async ({
	page
}, info) => {
	await recordMessages(page);
	const editor = await openTalk(page);
	const console = await openConsole(page, editor);
	const audience = await openAudience(page, console);
	const notes = console.getByRole('region', { name: 'Presenter notes' });
	const progress = console.getByRole('progressbar', { name: 'Presentation progress' });
	const next = console.getByTestId('slide-console-next');

	async function expectSlide(index: number) {
		await expect(audience.locator('.mdsh-slide')).toHaveText(TITLES[index]!);
		await expect(editor.getByTestId('slide-canvas')).toContainText(TITLES[index]!);
		await expect(notes).toHaveText(`${SECRET} ${index + 1}`);
		await expect(progress).toHaveAttribute('value', String(index + 1));
		await expect(progress).toHaveAttribute('max', '3');
		await expect(editor.getByTestId('slide-present-position')).toHaveText(`${index + 1} / 3`);
		await expect(next).toContainText(TITLES[index + 1] ?? 'End of the presentation');
		// The audience document has no notes, no control and no console data.
		expect(await audience.content()).not.toContain(SECRET);
		await expect(
			audience.locator('button, input, textarea, [role="timer"], progress, aside')
		).toHaveCount(0);
	}

	await expectSlide(0);
	await page.bringToFront();
	await page.keyboard.press('ArrowRight');
	await expectSlide(1);
	await editor.getByTestId('slide-present-next').click();
	await expectSlide(2);
	// A remote control can send its keys to the audience window.
	await audience.bringToFront();
	await audience.keyboard.press('PageUp');
	await expectSlide(1);
	await audience.keyboard.press('Home');
	await expectSlide(0);

	const messages = await audience.evaluate(
		() => (window as unknown as { receivedMessages: string[] }).receivedMessages
	);
	expect(messages.length).toBeGreaterThanOrEqual(4);
	expect(messages.join('\n')).not.toContain(SECRET);
	expect(messages.join('\n')).not.toContain('"notes"');
	await info.attach('console.png', { body: await page.screenshot(), contentType: 'image/png' });
	await info.attach('audience.png', {
		body: await audience.screenshot(),
		contentType: 'image/png'
	});
	await info.attach('audience-messages.json', {
		body: JSON.stringify(messages),
		contentType: 'application/json'
	});

	// Exit closes the audience window and returns to the editor.
	const closed = audience.waitForEvent('close');
	await page.bringToFront();
	await editor.getByTestId('slide-present-exit').click();
	await closed;
	await expect(editor).toHaveAttribute('role', 'region');
	await expect(page.getByTestId('slide-present')).toBeFocused();
});

test('recovers when the audience window reloads, closes or ends the talk', async ({ page }) => {
	const editor = await openTalk(page);
	const console = await openConsole(page, editor);
	const first = await openAudience(page, console);
	await page.keyboard.press('ArrowRight');
	await expect(first.locator('.mdsh-slide')).toHaveText('Middle');
	await first.reload();
	await expect(first.locator('.mdsh-slide')).toHaveText('Middle');
	await expect(console.getByRole('button', { name: 'Close audience window' })).toBeVisible();

	await first.close();
	await expect(console.getByRole('button', { name: 'Open audience window' })).toBeVisible();
	await expect(console).toContainText(`${SECRET} 2`);
	const second = await openAudience(page, console);
	await expect(second.locator('.mdsh-slide')).toHaveText('Middle');

	const closed = second.waitForEvent('close');
	// The key closes the window, so the browser can end before the key call does.
	await second.keyboard.press('Escape').catch(() => {});
	await closed;
	await expect(editor).toHaveAttribute('role', 'region');
});

test('closes the audience window when the editor window reloads', async ({ page }) => {
	const editor = await openTalk(page);
	const console = await openConsole(page, editor);
	const audience = await openAudience(page, console);
	const closed = audience.waitForEvent('close');
	await page.reload();
	await closed;
});

for (const missing of ['window', 'channel'] as const) {
	test(`stays usable on one display without a ${missing}`, async ({ page }) => {
		await page.addInitScript((kind) => {
			if (kind === 'window') window.open = () => null;
			else Reflect.deleteProperty(window, 'BroadcastChannel');
		}, missing);
		await page.clock.install();
		const editor = await openTalk(page);
		const console = await openConsole(page, editor);
		await console.getByRole('button', { name: 'Open audience window' }).click();
		await expect(console.getByRole('status')).toContainText(
			missing === 'window' ? 'blocked the audience window' : 'cannot show an audience window'
		);
		await page.keyboard.press('ArrowRight');
		await expect(console).toContainText(`${SECRET} 2`);
		await expect(console.getByTestId('slide-console-next')).toContainText('Closing');

		const elapsed = console.getByRole('timer', { name: 'Elapsed time' });
		const remaining = console.getByRole('timer', { name: 'Remaining time' });
		await page.clock.fastForward(60_000);
		await expect(elapsed).toHaveText(/^01:[0-3]\d$/);
		await expect(remaining).toHaveText(/^08:[2-5]\d$/);
		await console.getByRole('button', { name: 'Pause timer' }).click();
		const paused = await elapsed.textContent();
		await page.clock.fastForward(120_000);
		await expect(elapsed).toHaveText(paused!);
		await console.getByRole('button', { name: 'Resume timer' }).click();
		await page.clock.fastForward(60_000);
		await expect(elapsed).toHaveText(/^02:[0-5]\d$/);
		await console.getByRole('button', { name: 'Reset timer' }).click();
		await expect(elapsed).toHaveText(/^00:0\d$/);

		// The slide view and the console share the slide and the clock.
		await editor.getByTestId('slide-present-console').click();
		await expect(console).toHaveCount(0);
		await expect(editor.getByTestId('slide-present-position')).toHaveText('2 / 3');
		expect(await editor.innerText()).not.toContain(SECRET);
		await page.keyboard.press('Escape');
		await expect(editor).toHaveAttribute('role', 'region');
	});
}

test('places the audience window on the second display', async ({ page }) => {
	await page.context().addInitScript(() => {
		const current = { availLeft: 0, availTop: 0, availWidth: 1280, availHeight: 720 };
		const second = { availLeft: 1280, availTop: 40, availWidth: 1920, availHeight: 1040 };
		Object.defineProperty(window.screen, 'isExtended', { value: true });
		const calls: number[][] = [];
		Object.assign(window, {
			placement: calls,
			moveTo: (...values: number[]) => calls.push(values),
			resizeTo: (...values: number[]) => calls.push(values),
			getScreenDetails: () =>
				Promise.resolve({ currentScreen: current, screens: [current, second] })
		});
	});
	const editor = await openTalk(page);
	await page.getByTestId('slide-present').click();
	// With a second display, the console opens the audience window directly.
	const popup = page.waitForEvent('popup');
	await editor.getByTestId('slide-present-console').click();
	const audience = await popup;
	await expect(audience.locator('.mdsh-slide')).toHaveText('Opening');
	await expect
		.poll(() => audience.evaluate(() => (window as unknown as { placement: number[][] }).placement))
		.toEqual([
			[1280, 40],
			[1920, 1040]
		]);
	// The placement fills the display but does not give full screen.
	await expect(editor.getByRole('status').filter({ hasText: 'second display' })).toHaveText(
		'The audience window is on the second display. Double-click it or press Enter for full screen.'
	);
	await expect(editor).toHaveAttribute('role', 'dialog');
});

test('uses the default window when the display permission is refused', async ({ page }) => {
	await page.context().addInitScript(() => {
		Object.defineProperty(window.screen, 'isExtended', { value: true });
		Object.assign(window, {
			getScreenDetails: () => Promise.reject(new DOMException('refused', 'NotAllowedError'))
		});
	});
	const errors = collectPageErrors(page);
	const editor = await openTalk(page);
	await page.getByTestId('slide-present').click();
	const popup = page.waitForEvent('popup');
	await editor.getByTestId('slide-present-console').click();
	await expect((await popup).locator('.mdsh-slide')).toHaveText('Opening');
	await expect(editor.getByRole('status').filter({ hasText: 'second display' })).toBeVisible();
	expect(errors).toEqual([]);
});

test('works with the keyboard and has no serious accessibility violation', async ({ page }) => {
	const long = Array.from({ length: 80 }, (_, line) => `Line ${line + 1}`).join('\n');
	const editor = await openTalk(
		page,
		talk((index) => `${SECRET} ${index + 1}\n${long}`)
	);
	await page.getByTestId('slide-present').focus();
	await page.keyboard.press('Enter');
	await editor.getByTestId('slide-present-console').focus();
	await page.keyboard.press('Enter');
	const console = editor.getByRole('complementary', { name: 'Presenter console' });
	await expect(console).toBeVisible();
	const results = await new AxeBuilder({ page })
		.include('[data-testid="presentation-editor"]')
		.analyze();
	expect(
		results.violations.filter(({ impact }) => impact === 'serious' || impact === 'critical')
	).toEqual([]);

	// The vertical arrows scroll long notes. The remote control keys still navigate.
	const notes = console.getByRole('region', { name: 'Presenter notes' });
	await notes.focus();
	await page.keyboard.press('ArrowDown');
	await expect.poll(() => notes.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
	await expect(editor.getByTestId('slide-present-position')).toHaveText('1 / 3');
	await page.keyboard.press('PageDown');
	await expect(editor.getByTestId('slide-present-position')).toHaveText('2 / 3');
	// New notes start at their first line.
	await expect.poll(() => notes.evaluate((node) => node.scrollTop)).toBe(0);
	await expect(editor.getByTestId('slide-selection-status')).toContainText('Slide 2');

	const pause = console.getByRole('button', { name: 'Pause timer' });
	await pause.focus();
	await page.keyboard.press('Space');
	await expect(console.getByRole('button', { name: 'Resume timer' })).toBeFocused();
	await expect(editor.getByTestId('slide-present-position')).toHaveText('2 / 3');
	await page.keyboard.press('Escape');
	await expect(page.getByTestId('slide-present')).toBeFocused();
});

for (const viewport of [
	{ width: 320, height: 568 },
	{ width: 390, height: 844 },
	{ width: 844, height: 390 }
]) {
	test.describe(`touch at ${viewport.width} x ${viewport.height}`, () => {
		test.use({ viewport, hasTouch: true });
		test('starts, navigates, controls the timer and exits', async ({ page }, info) => {
			// Firefox takes the size of the test display in full screen.
			await page.addInitScript(() => {
				Element.prototype.requestFullscreen = () => Promise.reject(new Error('refused'));
			});
			const editor = await openTalk(page);
			await page.getByTestId('slide-present').tap();
			await editor.getByTestId('slide-present-console').tap();
			const console = editor.getByRole('complementary', { name: 'Presenter console' });
			await expect(editor.getByTestId('slide-canvas')).toBeInViewport({ ratio: 0.9 });
			// The bar must not cover the slide or the console.
			const bar = (await editor.locator('.presentation-footer').boundingBox())!;
			for (const part of [console, editor.locator('.slide-positioner')]) {
				const box = (await part.boundingBox())!;
				expect(box.y + box.height).toBeLessThanOrEqual(bar.y + 0.5);
			}
			await editor.getByTestId('slide-present-next').tap();
			await expect(console).toContainText(`${SECRET} 2`);
			for (const name of ['Pause timer', 'Reset timer', 'Open audience window']) {
				const button = console.getByRole('button', { name });
				await button.scrollIntoViewIfNeeded();
				await expect(button).toBeInViewport({ ratio: 1 });
				const box = (await button.boundingBox())!;
				expect(Math.round(box.width)).toBeGreaterThanOrEqual(44);
				expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
			}
			await console.getByRole('button', { name: 'Pause timer' }).tap();
			await expect(console.getByRole('button', { name: 'Resume timer' })).toBeVisible();
			await info.attach(`console-${viewport.width}.png`, {
				body: await page.screenshot(),
				contentType: 'image/png'
			});
			await editor.getByTestId('slide-present-exit').tap();
			await expect(editor).toHaveAttribute('role', 'region');
		});
	});
}

test('keeps notes and presenter data out of the HTML export', async ({ page }) => {
	const editor = await openTalk(page);
	const download = page.waitForEvent('download');
	await exportPresentation(editor, 'html');
	const html = await readFile((await (await download).path())!, 'utf8');
	expect(html).toContain('Opening');
	expect(html).not.toContain(SECRET);
	expect(html).not.toContain('durationMinutes');
});

// Issue #1028: WKWebView can lose its window when a request comes too early.
test('the audience window waits for the end of a full-screen exit', async ({ page }) => {
	const editor = await openTalk(page);
	const audience = await openAudience(page, await openConsole(page, editor));
	await audience.evaluate(() => {
		const log: { type: string; at: number }[] = [];
		Object.assign(window, { __fullscreenLog: log });
		const original = Element.prototype.requestFullscreen;
		Element.prototype.requestFullscreen = function (this: Element, options?: FullscreenOptions) {
			log.push({ type: 'request', at: performance.now() });
			return original.call(this, options);
		};
		const press = () =>
			document
				.querySelector('main')
				?.dispatchEvent(
					new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
				);
		document.addEventListener('fullscreenchange', () => {
			if (document.fullscreenElement) return;
			log.push({ type: 'exit', at: performance.now() });
			press();
		});
	});
	const log = () =>
		audience.evaluate(
			() =>
				(window as unknown as { __fullscreenLog: { type: string; at: number }[] }).__fullscreenLog
		);
	await audience.bringToFront();
	await audience.locator('main').focus();
	await audience.keyboard.press('Enter');
	await expect.poll(() => audience.evaluate(() => !!document.fullscreenElement)).toBe(true);
	await audience.keyboard.press('Enter');
	await expect.poll(async () => (await log()).length).toBe(3);
	const [, exit, second] = await log();
	expect([exit!.type, second!.type]).toEqual(['exit', 'request']);
	expect(second!.at - exit!.at).toBeGreaterThanOrEqual(490);
});

test('opens the audience window offline', async ({ page, context, browserName }) => {
	test.skip(
		browserName === 'webkit',
		'Playwright WebKit offline emulation rejects service worker responses'
	);
	const editor = await openTalk(page);
	await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
	await expect(async () => {
		await page.reload();
		expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
	}).toPass({ timeout: 30_000 });
	await waitForPresentation(page);
	await context.setOffline(true);
	try {
		await page.reload();
		await waitForPresentation(page);
		const audience = await openAudience(page, await openConsole(page, editor));
		await expect(audience.locator('.mdsh-slide')).toHaveText('Opening');
	} finally {
		await context.setOffline(false);
	}
});

test('uses French labels', async ({ page }) => {
	// The longest labels at the smallest width that keeps the header.
	await page.setViewportSize({ width: 600, height: 800 });
	await page.addInitScript(() => {
		Element.prototype.requestFullscreen = () => Promise.reject(new Error('refused'));
	});
	const editor = await openTalk(page);
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'fr'));
	await page.reload();
	await waitForPresentation(page);
	await page.getByTestId('slide-present').click();
	for (const button of await editor.locator('.present-header button').all())
		await expect(button).toBeInViewport({ ratio: 1 });
	await editor.getByRole('button', { name: 'Console du présentateur' }).click();
	const console = editor.getByRole('complementary', { name: 'Console du présentateur' });
	await expect(console.getByRole('button', { name: 'Ouvrir la fenêtre du public' })).toBeVisible();
	await expect(console.getByRole('button', { name: 'Suspendre le minuteur' })).toBeVisible();
	await expect(console.getByRole('progressbar', { name: 'Progression' })).toBeVisible();
});
