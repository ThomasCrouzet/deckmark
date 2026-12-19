import { expect, test, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { resetAppState } from './helpers';

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

async function resetEnglishApp(page: Page): Promise<void> {
	await resetAppState(page);
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
}

async function touchDrag(page: Page, locator: Locator, dx: number, dy: number): Promise<void> {
	const box = await locator.boundingBox();
	if (!box) throw new Error('The touch target is not visible.');
	await locator.evaluate(
		(target, movement) => {
			const startX = movement.x + movement.width / 2;
			const startY = movement.y + movement.height / 2;
			const event = (type: string, clientX: number, clientY: number) =>
				new PointerEvent(type, {
					bubbles: true,
					cancelable: true,
					pointerId: 19,
					pointerType: 'touch',
					isPrimary: true,
					buttons: type === 'pointerup' ? 0 : 1,
					clientX,
					clientY
				});
			target.dispatchEvent(event('pointerdown', startX, startY));
			for (let step = 1; step <= 8; step++) {
				const clientX = startX + (movement.dx * step) / 8;
				const clientY = startY + (movement.dy * step) / 8;
				window.dispatchEvent(event('pointermove', clientX, clientY));
			}
			window.dispatchEvent(event('pointerup', startX + movement.dx, startY + movement.dy));
		},
		{ x: box.x, y: box.y, width: box.width, height: box.height, dx, dy }
	);
}

async function settleLayout(page: Page): Promise<void> {
	await page.evaluate(
		() =>
			new Promise<void>((resolve) =>
				requestAnimationFrame(() =>
					requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
				)
			)
	);
}

test.beforeEach(async ({ page }, testInfo) => {
	test.skip(!testInfo.project.name.startsWith('mobile-'), 'mobile-only');
	await resetEnglishApp(page);
});

test('edits and presents a deck with touch input on a mobile viewport', async ({
	page
}, testInfo) => {
	test.setTimeout(60_000);
	await page.getByTestId('welcome-new').tap();
	await page.getByTestId('create-presentation').tap();
	const editor = page.getByTestId('presentation-editor');
	await expect(editor).toBeVisible({ timeout: 15_000 });
	await expect(editor.getByTestId('slide-canvas')).toBeInViewport();

	await editor.getByTestId('slide-add-rectangle').tap();
	const rectangle = editor.locator('[data-testid="slide-object"][data-object-type="rectangle"]');
	const beforeDrag = await rectangle.boundingBox();
	await touchDrag(page, rectangle, 42, 31);
	const afterDrag = await rectangle.boundingBox();
	expect(afterDrag!.x - beforeDrag!.x).toBeGreaterThan(15);
	expect(afterDrag!.y - beforeDrag!.y).toBeGreaterThan(10);

	await rectangle.tap();
	const beforeResize = await rectangle.boundingBox();
	await touchDrag(page, editor.getByTestId('slide-resize-se'), 38, 28);
	const afterResize = await rectangle.boundingBox();
	expect(afterResize!.width - beforeResize!.width).toBeGreaterThan(12);
	expect(afterResize!.height - beforeResize!.height).toBeGreaterThan(8);

	await editor.getByTestId('slide-add-ellipse').scrollIntoViewIfNeeded();
	await editor.getByTestId('slide-add-ellipse').tap();
	const ellipse = editor.locator('[data-testid="slide-object"][data-object-type="ellipse"]');
	await editor.getByTestId('slide-properties').scrollIntoViewIfNeeded();
	await editor.getByTestId('slide-properties').tap();
	const objectItems = editor.getByTestId('slide-object-list-item');
	await objectItems.nth(0).tap();
	// The resize check can reach the slide edge in a small inline canvas.
	// Leave room for the independent grouped movement check.
	for (const [key, value] of [
		['x', '100'],
		['y', '100'],
		['width', '300'],
		['height', '180']
	]) {
		const input = editor.getByTestId(`slide-prop-${key}`);
		await input.fill(value!);
		await input.press('Tab');
	}
	await editor.getByTestId('slide-multiselect').scrollIntoViewIfNeeded();
	await editor.getByTestId('slide-multiselect').tap();
	await expect(editor.getByTestId('slide-multiselect')).toHaveAttribute('aria-pressed', 'true');
	await objectItems.nth(1).tap();
	await editor.getByTestId('slide-align-left').scrollIntoViewIfNeeded();
	await editor.getByTestId('slide-align-left').tap();
	const aligned = await Promise.all([rectangle.boundingBox(), ellipse.boundingBox()]);
	expect(Math.abs(aligned[0]!.x - aligned[1]!.x)).toBeLessThanOrEqual(1);
	await editor.getByTestId('slide-group').tap();
	// The inspector overlays the toolbar on a phone. Close it through its own control.
	await editor
		.getByTestId('slide-inspector')
		.getByRole('button', { name: 'Close', exact: true })
		.tap();
	await settleLayout(page);
	const groupedBefore = await Promise.all([rectangle.boundingBox(), ellipse.boundingBox()]);
	await touchDrag(page, rectangle, 34, 24);
	await settleLayout(page);
	const groupedAfter = await Promise.all([rectangle.boundingBox(), ellipse.boundingBox()]);
	for (let index = 0; index < 2; index++) {
		expect(groupedAfter[index]!.x - groupedBefore[index]!.x).toBeGreaterThan(10);
		expect(groupedAfter[index]!.y - groupedBefore[index]!.y).toBeGreaterThan(6);
	}

	await editor.getByTestId('slide-add-text').tap();
	await editor.getByTestId('slide-edit-text').tap();
	await editor.getByTestId('slide-text-editor').fill('## Mobile editing');
	await editor.getByTestId('slide-text-done').tap();
	await expect(
		editor.getByTestId('slide-canvas').getByText('Mobile editing', { exact: true })
	).toBeVisible();

	await editor.getByTestId('slide-add').tap();
	await expect(editor.getByTestId('slide-thumbnail')).toHaveCount(2);
	await editor.getByTestId('slide-add-text').tap();
	await editor.getByTestId('slide-edit-text').tap();
	await editor.getByTestId('slide-text-editor').fill('## Touch slide two');
	await editor.getByTestId('slide-text-done').tap();

	const overflow = await page.evaluate(() => ({
		documentWidth: document.documentElement.scrollWidth,
		viewportWidth: document.documentElement.clientWidth
	}));
	expect(overflow.documentWidth).toBeLessThanOrEqual(overflow.viewportWidth + 1);

	const axe = await new AxeBuilder({ page })
		.include('[data-testid="presentation-editor"]')
		.analyze();
	const blocking = axe.violations.filter(
		(violation) => violation.impact === 'critical' || violation.impact === 'serious'
	);
	expect(
		blocking,
		blocking.map((violation) => `${violation.impact}: ${violation.id}`).join('\n')
	).toEqual([]);

	await editor.getByTestId('slide-thumbnail').first().tap();
	await editor.page().getByTestId('slide-present').tap();
	await expect(page.getByText('Mobile editing', { exact: true }).last()).toBeVisible();
	await page.getByTestId('slide-present-next').tap();
	await expect(page.getByText('Touch slide two', { exact: true }).last()).toBeVisible();
	await page.getByTestId('slide-present-exit').tap();
	await expect(editor.getByTestId('slide-canvas')).toBeVisible();

	await testInfo.attach('presentation-mobile.png', {
		body: await page.screenshot({ fullPage: true }),
		contentType: 'image/png'
	});
	await testInfo.attach('presentation-mobile.json', {
		body: JSON.stringify(
			{
				command:
					'npm run test:e2e -- presentation-mobile.spec.ts --project=mobile-chromium --project=mobile-webkit --workers=1',
				project: testInfo.project.name,
				fixture: { slides: 2, objectTypes: ['rectangle', 'ellipse', 'text'] },
				touchMovement: {
					x: afterDrag!.x - beforeDrag!.x,
					y: afterDrag!.y - beforeDrag!.y,
					width: afterResize!.width - beforeResize!.width,
					height: afterResize!.height - beforeResize!.height
				},
				blockingAxeViolations: 0,
				overflow
			},
			null,
			2
		),
		contentType: 'application/json'
	});
});

test('present mode holds a screen wake lock while visible', async ({ page }, testInfo) => {
	test.skip(!testInfo.project.name.startsWith('mobile-'), 'mobile-only');
	await page.evaluate(() => {
		const log = { requested: [] as string[], released: 0 };
		(window as unknown as { __wakeLog: typeof log }).__wakeLog = log;
		const lock = {
			released: false,
			addEventListener() {},
			release() {
				lock.released = true;
				log.released += 1;
				return Promise.resolve();
			}
		};
		Object.defineProperty(navigator, 'wakeLock', {
			configurable: true,
			value: {
				request(type: string) {
					log.requested.push(type);
					return Promise.resolve(lock);
				}
			}
		});
	});
	await page.getByTestId('welcome-new').tap();
	await page.getByTestId('create-presentation').tap();
	const editor = page.getByTestId('presentation-editor');
	await expect(editor).toBeVisible({ timeout: 15_000 });
	await editor.getByTestId('slide-add-text').tap();
	await editor.getByTestId('slide-edit-text').tap();
	await editor.getByTestId('slide-text-editor').fill('## Awake slide');
	await editor.getByTestId('slide-text-done').tap();
	await editor.page().getByTestId('slide-present').tap();
	await expect(page.getByTestId('slide-present-exit')).toBeVisible();

	const read = () =>
		page.evaluate(
			() =>
				(window as unknown as { __wakeLog: { requested: string[]; released: number } }).__wakeLog
		);
	await expect.poll(async () => (await read()).requested).toEqual(['screen']);

	await page.evaluate(() => {
		Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
		document.dispatchEvent(new Event('visibilitychange'));
	});
	await page.evaluate(() => {
		Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
		document.dispatchEvent(new Event('visibilitychange'));
	});
	await expect.poll(async () => (await read()).requested.length).toBe(2);

	await page.getByTestId('slide-present-exit').tap();
	await expect(editor.getByTestId('slide-canvas')).toBeVisible();
	await expect.poll(async () => (await read()).released).toBeGreaterThanOrEqual(2);
});

test('present mode navigates with swipe and edge tap', async ({ page }, testInfo) => {
	test.skip(!testInfo.project.name.startsWith('mobile-'), 'mobile-only');
	await page.getByTestId('welcome-new').tap();
	await page.getByTestId('create-presentation').tap();
	const editor = page.getByTestId('presentation-editor');
	await expect(editor).toBeVisible({ timeout: 15_000 });
	const addSlideWithText = async (text: string) => {
		await editor.getByTestId('slide-add-text').tap();
		await editor.getByTestId('slide-edit-text').tap();
		await editor.getByTestId('slide-text-editor').fill(`## ${text}`);
		await editor.getByTestId('slide-text-done').tap();
	};
	await addSlideWithText('Slide one');
	for (const text of ['Slide two', 'Slide three']) {
		await editor.getByTestId('slide-add').tap();
		await addSlideWithText(text);
	}
	await editor.getByTestId('slide-thumbnail').first().tap();
	await editor.page().getByTestId('slide-present').tap();
	await expect(page.getByTestId('slide-present-exit')).toBeVisible();
	const viewport = editor.locator('.slide-viewport');
	const gesture = async (type: 'swipe' | 'tap', direction: 1 | -1) => {
		await viewport.evaluate(
			(element, options) => {
				const rect = element.getBoundingClientRect();
				const y = rect.top + rect.height / 2;
				const startX =
					options.type === 'swipe'
						? rect.left + rect.width / 2
						: options.direction > 0
							? rect.right - 20
							: rect.left + 20;
				const endX = options.type === 'swipe' ? startX + options.direction * 120 : startX;
				const event = (kind: string, x: number) =>
					new PointerEvent(kind, {
						bubbles: true,
						cancelable: true,
						pointerId: 31,
						pointerType: 'touch',
						isPrimary: true,
						buttons: kind === 'pointerup' ? 0 : 1,
						clientX: x,
						clientY: y
					});
				element.dispatchEvent(event('pointerdown', startX));
				element.dispatchEvent(event('pointerup', endX));
			},
			{ type, direction }
		);
		await settleLayout(page);
	};
	await expect(page.getByText('Slide one', { exact: true }).last()).toBeVisible();

	await gesture('swipe', -1);
	await expect(page.getByText('Slide two', { exact: true }).last()).toBeVisible();
	await gesture('swipe', -1);
	await expect(page.getByText('Slide three', { exact: true }).last()).toBeVisible();
	await gesture('swipe', 1);
	await expect(page.getByText('Slide two', { exact: true }).last()).toBeVisible();
	await gesture('tap', 1);
	await expect(page.getByText('Slide three', { exact: true }).last()).toBeVisible();
	await gesture('tap', -1);
	await expect(page.getByText('Slide two', { exact: true }).last()).toBeVisible();
	await page.getByTestId('slide-present-exit').tap();
});

test('an edge tap on a slide link activates the link without changing slide', async ({
	page
}, testInfo) => {
	test.skip(!testInfo.project.name.startsWith('mobile-'), 'mobile-only');
	await page.getByTestId('welcome-new').tap();
	await page.getByTestId('create-presentation').tap();
	const editor = page.getByTestId('presentation-editor');
	await expect(editor).toBeVisible({ timeout: 15_000 });
	const addSlideWithText = async (content: string) => {
		await editor.getByTestId('slide-add-text').tap();
		await editor.getByTestId('slide-edit-text').tap();
		await editor.getByTestId('slide-text-editor').fill(content);
		await editor.getByTestId('slide-text-done').tap();
	};
	await addSlideWithText('## Slide one');
	await editor.getByTestId('slide-add').tap();
	await addSlideWithText('## Slide two\n\n[Left link](https://example.com/)');
	await editor.getByTestId('slide-add').tap();
	await addSlideWithText('## Slide three');
	await editor.getByTestId('slide-thumbnail').nth(1).tap();
	await editor.page().getByTestId('slide-present').tap();
	await expect(page.getByTestId('slide-present-exit')).toBeVisible();
	await expect(page.getByText('Slide two', { exact: true }).last()).toBeVisible();
	await page.evaluate(() => {
		const state = { clicks: 0 };
		(window as unknown as { __linkClicks: typeof state }).__linkClicks = state;
		window.addEventListener('click', (event) => {
			const target = event.target as Element | null;
			if (target?.closest('a')) {
				event.preventDefault();
				state.clicks += 1;
			}
		});
	});
	const link = page.getByRole('link', { name: 'Left link', exact: true });
	await expect(link).toBeVisible();
	const inLeftZone = await link.evaluate((element) => {
		const viewport = element.closest('.slide-viewport')!.getBoundingClientRect();
		const rect = element.getBoundingClientRect();
		return rect.left + rect.width / 2 <= viewport.left + viewport.width / 3;
	});
	expect(inLeftZone).toBe(true);
	await link.tap();
	await settleLayout(page);
	const clicks = await page.evaluate(
		() => (window as unknown as { __linkClicks: { clicks: number } }).__linkClicks.clicks
	);
	expect(clicks).toBe(1);
	await expect(page.getByText('Slide two', { exact: true }).last()).toBeVisible();
	await testInfo.attach('present-edge-link-tap.json', {
		body: JSON.stringify({ clicks, slide: 'Slide two' }),
		contentType: 'application/json'
	});
	await page.getByTestId('slide-present-exit').tap();
});

test('present mode fills a landscape phone screen', async ({ page }, testInfo) => {
	test.skip(!testInfo.project.name.startsWith('mobile-'), 'mobile-only');
	await page.setViewportSize({ width: 814, height: 380 });
	await page.getByTestId('welcome-new').tap();
	await page.getByTestId('create-presentation').tap();
	const editor = page.getByTestId('presentation-editor');
	await expect(editor).toBeVisible({ timeout: 15_000 });
	await editor.getByTestId('slide-add-text').tap();
	await editor.getByTestId('slide-edit-text').tap();
	await editor.getByTestId('slide-text-editor').fill('## Landscape');
	await editor.getByTestId('slide-text-done').tap();
	await editor.page().getByTestId('slide-present').tap();
	await expect(page.getByTestId('slide-present-exit')).toBeVisible();
	const slideCanvas = page.getByTestId('slide-canvas');
	const measure = () =>
		slideCanvas.evaluate((element) => {
			const rect = element.getBoundingClientRect();
			return { width: rect.width, height: rect.height, top: rect.top };
		});
	// The exit button renders before the viewport ResizeObserver applies the
	// present scale in the next frame. Wait for the scaled canvas, then check
	// the full geometry of that single layout.
	await expect.poll(async () => (await measure()).height).toBeGreaterThan(280);
	const canvas = await measure();
	expect(canvas.height).toBeGreaterThan(280);
	expect(canvas.width).toBeGreaterThan(500);
	expect(canvas.top).toBeLessThan(60);
	// DeckMark 4 phone landscape frame: one floating bar over the slide keeps
	// the position, so the canvas keeps its height and the count stays visible.
	await expect(page.locator('.presentation-footer .present-position')).toBeVisible();
	await expect(page.locator('.presentation-footer')).toBeInViewport({ ratio: 1 });
});

test('phone slide editor fits object actions and uses readable chrome', async ({ page }, info) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'fr'));
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
	await page.getByTestId('welcome-new').tap();
	await page.getByTestId('create-presentation').tap();
	const editor = page.getByTestId('presentation-editor');
	await expect(editor).toBeVisible({ timeout: 15_000 });
	const canvas = await page.getByTestId('slide-canvas').evaluate((element) => {
		const rect = element.getBoundingClientRect();
		return { width: rect.width, height: rect.height };
	});
	expect(canvas.width).toBeGreaterThanOrEqual(320 * 0.8);
	expect((canvas.width * canvas.height) / (320 * 568)).toBeGreaterThan(0.15);
	await info.attach('phone-editor-after.png', {
		body: await page.screenshot(),
		contentType: 'image/png'
	});
	await editor.getByTestId('slide-add-arrow').tap();
	await expect(editor.locator('[data-object-type="arrow"]')).toHaveCount(1);
	const selection = await editor.locator('.selection-tools').evaluate((row) => {
		const box = (element: Element) => element.getBoundingClientRect();
		const buttons = [...row.querySelectorAll('button')].map((button) => ({
			right: box(button).right,
			font: getComputedStyle(button).fontSize
		}));
		const snap = row.querySelector('.snap-control')!;
		const footer = row.ownerDocument.querySelector('.presentation-footer')!;
		return {
			clientWidth: row.clientWidth,
			scrollWidth: row.scrollWidth,
			buttons,
			snapRight: box(snap).right,
			snapWidth: box(snap).width,
			snapHeight: box(snap).height,
			snapFont: getComputedStyle(snap).fontSize,
			footerFont: getComputedStyle(footer).fontSize
		};
	});
	expect(selection.scrollWidth).toBeLessThanOrEqual(selection.clientWidth);
	expect(selection.snapRight).toBeLessThanOrEqual(320);
	expect(selection.snapWidth).toBeGreaterThanOrEqual(44);
	expect(selection.snapHeight).toBeGreaterThanOrEqual(44);
	expect(
		Math.min(
			selection.snapFont ? parseFloat(selection.snapFont) : 0,
			parseFloat(selection.footerFont)
		)
	).toBeGreaterThanOrEqual(12);
	for (const button of selection.buttons) {
		expect(button.right).toBeLessThanOrEqual(320);
		expect(parseFloat(button.font)).toBeGreaterThanOrEqual(12);
	}
	await info.attach('phone-selection-after.png', {
		body: await page.screenshot(),
		contentType: 'image/png'
	});
	await editor.page().getByTestId('slide-present').tap();
	await expect(editor).toHaveClass(/presenting/);
	const presentFont = await editor
		.locator('.presentation-footer')
		.evaluate((footer) => getComputedStyle(footer).fontSize);
	expect(parseFloat(presentFont)).toBeGreaterThanOrEqual(12);
	await info.attach('phone-present-after.png', {
		body: await page.screenshot(),
		contentType: 'image/png'
	});
});

test('tablet French object selection keeps all toolbar actions visible without overflow', async ({
	page
}, info) => {
	await page.setViewportSize({ width: 834, height: 1194 });
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'fr'));
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
	await page.getByTestId('welcome-new').tap();
	await page.getByTestId('create-presentation').tap();
	const editor = page.getByTestId('presentation-editor');
	await expect(editor).toBeVisible({ timeout: 15_000 });
	await editor.getByTestId('slide-add-arrow').tap();
	await expect(editor.locator('[data-object-type="arrow"]')).toHaveCount(1);
	const selection = await editor.locator('.selection-tools').evaluate((row) => {
		const box = (element: Element) => element.getBoundingClientRect();
		const controls = [...row.querySelectorAll('button, .snap-control')].map((control) => {
			const rect = box(control);
			return {
				label: control.getAttribute('aria-label') ?? control.textContent,
				left: rect.left,
				right: rect.right,
				width: rect.width,
				height: rect.height,
				font: getComputedStyle(control).fontSize
			};
		});
		const rect = box(row);
		return {
			viewportWidth: innerWidth,
			clientWidth: row.clientWidth,
			scrollWidth: row.scrollWidth,
			left: rect.left,
			right: rect.right,
			controls
		};
	});
	expect(selection.scrollWidth).toBeLessThanOrEqual(selection.clientWidth);
	expect(selection.left).toBeGreaterThanOrEqual(0);
	expect(selection.right).toBeLessThanOrEqual(selection.viewportWidth);
	for (const control of selection.controls) {
		expect(control.left, control.label ?? '').toBeGreaterThanOrEqual(0);
		expect(control.right, control.label ?? '').toBeLessThanOrEqual(selection.viewportWidth);
		expect(control.width, control.label ?? '').toBeGreaterThanOrEqual(44);
		expect(control.height, control.label ?? '').toBeGreaterThanOrEqual(44);
		expect(parseFloat(control.font), control.label ?? '').toBeGreaterThanOrEqual(12);
	}
	await info.attach('tablet-french-selection-after.png', {
		body: await page.screenshot(),
		contentType: 'image/png'
	});
});

test('tablet slide editor keeps the canvas usable without a docked inspector', async ({
	page
}, info) => {
	await page.setViewportSize({ width: 1194, height: 834 });
	await page.getByTestId('welcome-new').tap();
	await page.getByTestId('create-presentation').tap();
	const editor = page.getByTestId('presentation-editor');
	await expect(editor).toBeVisible({ timeout: 15_000 });
	const inspector = editor.getByTestId('slide-inspector');
	const layout = async () =>
		page.evaluate(() => {
			const sidebar = document.querySelector('.mdsh-sidebar')!.getBoundingClientRect();
			const panel = document.querySelector('[data-testid="slide-inspector"]');
			const rect = panel?.getBoundingClientRect();
			return {
				sidebarDocked: sidebar.right > 0,
				inspectorVisible: !!rect && rect.width > 0 && rect.right > 0,
				inspectorAbsolute: !!panel && getComputedStyle(panel).position === 'absolute'
			};
		});
	const initial = await layout();
	expect(initial.sidebarDocked && initial.inspectorVisible && !initial.inspectorAbsolute).toBe(
		false
	);
	const canvas = await page.getByTestId('slide-canvas').evaluate((element) => {
		const rect = element.getBoundingClientRect();
		return { width: rect.width, height: rect.height };
	});
	expect(canvas.width).toBeGreaterThanOrEqual(1194 * 0.55);
	expect((canvas.width * canvas.height) / (1194 * 834)).toBeGreaterThan(0.22);
	await info.attach('tablet-editor-after.png', {
		body: await page.screenshot(),
		contentType: 'image/png'
	});
	if (!initial.inspectorVisible) {
		await editor.getByTestId('slide-properties').tap();
		await expect(inspector).toBeVisible();
		await expect.poll(async () => (await layout()).inspectorAbsolute).toBe(true);
		await inspector.getByRole('button', { name: 'Close', exact: true }).tap();
		await expect(inspector).toHaveCount(0);
	}
});
