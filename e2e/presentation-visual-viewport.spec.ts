import { expect, test, type Page } from '@playwright/test';
import { resetAppState } from './helpers';

/**
 * The browser cannot change `visualViewport.offsetTop` or dispatch a native
 * visual-viewport scroll without an installed mobile browser. This spec installs
 * a test-only VisualViewport target before the application starts. It changes the
 * offset without changing the height, dispatches only `scroll`, and reads the
 * application result. This proves the event path and the geometry calculation,
 * not the behavior of a physical software keyboard.
 */

type FakeVisualViewport = {
	scale: number;
	width: number;
	height: number;
	offsetTop: number;
	offsetLeft: number;
	pageTop: number;
	pageLeft: number;
	dispatchEvent: (event: Event) => boolean;
	listenerCount: (type: string) => number;
};

async function installVisualViewport(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
		const target = new EventTarget();
		const viewport = {
			scale: 1,
			width: window.innerWidth,
			height: window.innerHeight,
			offsetTop: 0,
			offsetLeft: 0,
			pageTop: 0,
			pageLeft: 0,
			addEventListener(
				type: string,
				callback: EventListenerOrEventListenerObject | null,
				options?: boolean | AddEventListenerOptions
			) {
				if (!callback) return;
				const set = listeners.get(type) ?? new Set<EventListenerOrEventListenerObject>();
				set.add(callback);
				listeners.set(type, set);
				target.addEventListener(type, callback, options);
			},
			removeEventListener(
				type: string,
				callback: EventListenerOrEventListenerObject | null,
				options?: boolean | EventListenerOptions
			) {
				if (!callback) return;
				listeners.get(type)?.delete(callback);
				target.removeEventListener(type, callback, options);
			},
			dispatchEvent(event: Event) {
				return target.dispatchEvent(event);
			},
			listenerCount(type: string) {
				return listeners.get(type)?.size ?? 0;
			}
		};
		Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
		(window as unknown as { __mdshVisualViewport: typeof viewport }).__mdshVisualViewport =
			viewport;
	});
}

async function setVisualViewport(
	page: Page,
	values: { height: number; offsetTop: number },
	event: 'resize' | 'scroll'
): Promise<void> {
	await page.evaluate(
		({ height, offsetTop, eventName }) => {
			const viewport = (window as unknown as { __mdshVisualViewport: FakeVisualViewport })
				.__mdshVisualViewport;
			viewport.height = height;
			viewport.offsetTop = offsetTop;
			viewport.dispatchEvent(new Event(eventName));
		},
		{ ...values, eventName: event }
	);
}

/**
 * The app shell keeps its own visual-viewport listeners for the keyboard inset.
 * Read them on the welcome screen, so each check counts only the listeners that
 * the slide editor adds.
 */
async function shellListeners(page: Page) {
	await expect(page.getByTestId('welcome-new')).toBeVisible();
	return page.evaluate(() => {
		const viewport = (window as unknown as { __mdshVisualViewport: FakeVisualViewport })
			.__mdshVisualViewport;
		return { scroll: viewport.listenerCount('scroll'), resize: viewport.listenerCount('resize') };
	});
}

async function editorState(page: Page) {
	return page.evaluate(() => {
		const root = document.querySelector('.presentation-editor');
		const viewport = (window as unknown as { __mdshVisualViewport: FakeVisualViewport })
			.__mdshVisualViewport;
		const field = document.activeElement;
		const bounds = field?.getBoundingClientRect();
		const rootBounds = root?.getBoundingClientRect();
		return {
			maxHeight: root instanceof HTMLElement ? Number.parseFloat(root.style.maxHeight) : NaN,
			scrollTop: root instanceof HTMLElement ? root.scrollTop : NaN,
			rootTop: rootBounds?.top ?? NaN,
			rootBottom: rootBounds?.bottom ?? NaN,
			fieldTag: field?.tagName ?? '',
			fieldTop: bounds?.top ?? NaN,
			fieldBottom: bounds?.bottom ?? NaN,
			offsetTop: viewport.offsetTop,
			height: viewport.height,
			scrollListeners: viewport.listenerCount('scroll'),
			resizeListeners: viewport.listenerCount('resize')
		};
	});
}

async function waitForStableEditorScroll(page: Page): Promise<number> {
	return page.evaluate(
		() =>
			new Promise<number>((resolve) => {
				const root = document.querySelector<HTMLElement>('.presentation-editor');
				if (!root) {
					resolve(Number.NaN);
					return;
				}
				let previous = root.scrollTop;
				let stableSamples = 0;
				const deadline = performance.now() + 5_000;
				const sample = () => {
					const current = root.scrollTop;
					if (current === previous) stableSamples += 1;
					else {
						previous = current;
						stableSamples = 0;
					}
					if (stableSamples >= 6 || performance.now() > deadline) {
						resolve(previous);
						return;
					}
					setTimeout(sample, 50);
				};
				setTimeout(sample, 50);
			})
	);
}

test('recomputes focused-control visibility on visual-viewport scroll without resize', async ({
	page
}) => {
	await installVisualViewport(page);
	await resetAppState(page);
	const shell = await shellListeners(page);
	await page.getByTestId('welcome-new').click();
	await page.getByTestId('create-presentation').click();
	const editor = page.getByTestId('presentation-editor');
	await expect(editor).toBeVisible({ timeout: 15_000 });

	const notes = editor.getByTestId('slide-notes');
	await expect(notes).toBeVisible();
	await setVisualViewport(page, { height: 300, offsetTop: 0 }, 'resize');
	await notes.focus();
	await expect.poll(async () => (await editorState(page)).maxHeight).toBeGreaterThan(0);
	await waitForStableEditorScroll(page);

	const before = await editorState(page);
	expect(before.fieldTag).toBe('TEXTAREA');
	expect(before.scrollListeners).toBe(shell.scroll + 1);
	expect(before.resizeListeners).toBe(shell.resize + 1);
	expect(before.maxHeight).toBeGreaterThan(0);
	expect(before.fieldBottom).toBeLessThanOrEqual(before.offsetTop + before.height + 0.5);

	// Offset change only: the height and the focus identity stay the same.
	await setVisualViewport(page, { height: 300, offsetTop: 120 }, 'scroll');
	await expect
		.poll(async () => (await editorState(page)).maxHeight)
		.toBeCloseTo(before.maxHeight + 120, 0);
	const stableScrollTop = await waitForStableEditorScroll(page);
	const after = await editorState(page);

	expect(after.fieldTag).toBe('TEXTAREA');
	expect(after.maxHeight).toBeCloseTo(before.maxHeight + 120, 0);
	expect(after.scrollTop).toBe(stableScrollTop);
	expect(after.offsetTop).toBe(120);
	expect(after.height).toBe(300);
	expect(after.fieldTop).toBeGreaterThanOrEqual(after.offsetTop - 0.5);
	expect(after.fieldBottom).toBeLessThanOrEqual(after.offsetTop + after.height + 0.5);

	// A second scroll event at the same offset must not move the editor again.
	// The exact scroll offset is not a contract: Chromium can adjust it while
	// the changed editor height settles. Compare the settled offsets.
	await setVisualViewport(page, { height: 300, offsetTop: 120 }, 'scroll');
	const secondScrollTop = await waitForStableEditorScroll(page);
	const second = await editorState(page);
	expect(second.scrollTop).toBe(secondScrollTop);
	expect(secondScrollTop).toBe(stableScrollTop);
	expect(second.fieldTop).toBeGreaterThanOrEqual(second.offsetTop - 0.5);
	expect(second.fieldBottom).toBeLessThanOrEqual(second.offsetTop + second.height + 0.5);
});

test('removes the visual-viewport listeners when the presentation closes', async ({ page }) => {
	await installVisualViewport(page);
	await resetAppState(page);
	const shell = await shellListeners(page);
	await page.getByTestId('welcome-new').click();
	await page.getByTestId('create-presentation').click();
	const editor = page.getByTestId('presentation-editor');
	await expect(editor).toBeVisible({ timeout: 15_000 });
	await expect.poll(async () => (await editorState(page)).scrollListeners).toBe(shell.scroll + 1);
	await expect.poll(async () => (await editorState(page)).resizeListeners).toBe(shell.resize + 1);

	await page.keyboard.press('ControlOrMeta+n');
	await page.getByTestId('create-note').click();
	await expect(page.getByTestId('document-kind')).toHaveText('Note', { timeout: 15_000 });
	await expect.poll(async () => (await editorState(page)).scrollListeners).toBe(shell.scroll);
	await expect.poll(async () => (await editorState(page)).resizeListeners).toBe(shell.resize);

	// A note holds no visual-viewport listener of its own. Without this check
	// the counts above also pass while the note editor has not mounted yet, so
	// a note editor listener would only fail them under load.
	await expect(page.locator('.milkdown .ProseMirror')).toBeVisible({ timeout: 20_000 });
	const noteState = await editorState(page);
	expect(noteState.scrollListeners).toBe(shell.scroll);
	expect(noteState.resizeListeners).toBe(shell.resize);
});
