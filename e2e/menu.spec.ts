import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { resetAppState } from './helpers';

// The anchored menu (src/lib/components/Menu.svelte) has no product consumer
// yet. The instrumented E2E build mounts a fixture through the test seam
// `window.__mdshTest.mountMenu`. The production build does not contain it.

test.use({ locale: 'en-US' });

async function mountMenu(page: Page, position: { x?: number; y?: number } = {}) {
	await resetAppState(page);
	const mounted = await page.evaluate(
		(value) =>
			(
				window as unknown as {
					__mdshTest: { mountMenu(position: { x?: number; y?: number }): Promise<boolean> };
				}
			).__mdshTest.mountMenu(value),
		position
	);
	expect(mounted).toBe(true);
	const trigger = page.getByTestId('menu-harness-trigger');
	await expect(trigger).toBeVisible();
	return trigger;
}

const focusedLabel = (page: Page) =>
	page.evaluate(() => document.activeElement?.getAttribute('data-label') ?? null);

test('the menu opens from its trigger and supports the keyboard', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const trigger = await mountMenu(page);
	const menu = page.getByRole('menu', { name: 'Actions' });

	await trigger.click();
	await expect(menu).toBeVisible();
	await expect(trigger).toHaveAttribute('aria-expanded', 'true');
	await expect(menu.getByRole('menuitem')).toHaveCount(5);
	await expect(menu.getByRole('separator')).toHaveCount(1);
	await expect.poll(() => focusedLabel(page)).toBe('Rename document');

	await page.keyboard.press('ArrowDown');
	expect(await focusedLabel(page)).toBe('Move document up');
	await page.keyboard.press('End');
	expect(await focusedLabel(page)).toBe('Move document to trash');
	await page.keyboard.press('ArrowDown');
	expect(await focusedLabel(page)).toBe('Rename document');
	await page.keyboard.press('ArrowUp');
	expect(await focusedLabel(page)).toBe('Move document to trash');
	await page.keyboard.press('Home');
	expect(await focusedLabel(page)).toBe('Rename document');

	// Typeahead: one letter moves to the next match, more letters refine it.
	await page.keyboard.press('m');
	expect(await focusedLabel(page)).toBe('Move document up');
	await page.keyboard.press('m');
	expect(await focusedLabel(page)).toBe('Move document to trash');
	await page.waitForTimeout(600);
	await page.keyboard.type('cl');
	expect(await focusedLabel(page)).toBe('Close document tab');

	// Escape closes the menu and returns focus to the trigger.
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();
	await expect(trigger).toBeFocused();
	await expect(trigger).toHaveAttribute('aria-expanded', 'false');

	// ArrowUp on the trigger opens the menu on the last item.
	await page.keyboard.press('ArrowUp');
	await expect(menu).toBeVisible();
	await expect.poll(() => focusedLabel(page)).toBe('Move document to trash');

	// Enter runs the item, closes the menu and returns focus to the trigger.
	await page.keyboard.press('ArrowUp');
	await page.keyboard.press('ArrowUp');
	await page.keyboard.press('ArrowUp');
	expect(await focusedLabel(page)).toBe('Move document up');
	await page.keyboard.press('Enter');
	await expect(menu).toBeHidden();
	await expect(page.getByTestId('menu-harness-selected')).toHaveText('up');
	await expect(trigger).toBeFocused();

	// A disabled item does not run.
	await trigger.click();
	await menu.getByRole('menuitem', { name: 'Copy link' }).click({ force: true });
	await expect(menu).toBeVisible();
	await expect(page.getByTestId('menu-harness-selected')).toHaveText('up');

	// A press outside closes the menu.
	await page.mouse.click(900, 600);
	await expect(menu).toBeHidden();

	// A pointer click runs the item.
	await trigger.click();
	await menu.getByRole('menuitem', { name: 'Move document to trash' }).click();
	await expect(menu).toBeHidden();
	await expect(page.getByTestId('menu-harness-selected')).toHaveText('trash');
});

test('the menu uses the surface tokens and the 32 px row', async ({ page }, info: TestInfo) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const trigger = await mountMenu(page);
	await trigger.click();
	const menu = page.getByRole('menu', { name: 'Actions' });
	await expect(menu).toBeVisible();
	const measured = await menu.evaluate((element) => {
		const style = getComputedStyle(element);
		const item = element.querySelector<HTMLElement>('[role="menuitem"]')!;
		const root = getComputedStyle(document.documentElement);
		return {
			radius: style.borderTopLeftRadius,
			border: style.borderTopWidth,
			borderColor: style.borderTopColor,
			line: root.getPropertyValue('--color-line').trim(),
			shadow: style.boxShadow,
			padding: style.paddingTop,
			itemHeight: item.getBoundingClientRect().height,
			itemRadius: getComputedStyle(item).borderTopLeftRadius
		};
	});
	await info.attach('menu-surface.json', {
		body: JSON.stringify(measured, null, 2),
		contentType: 'application/json'
	});
	expect(measured.radius).toBe('8px');
	expect(measured.border).toBe('1px');
	expect(measured.shadow).not.toBe('none');
	expect(measured.padding).toBe('4px');
	expect(measured.itemHeight).toBe(32);
	expect(measured.itemRadius).toBe('4px');
});

test('the menu flips to stay in the viewport', async ({ page }) => {
	await page.setViewportSize({ width: 1024, height: 700 });
	const trigger = await mountMenu(page, { x: 960, y: 650 });
	await trigger.click();
	const menu = page.getByRole('menu', { name: 'Actions' });
	await expect(menu).toBeVisible();
	await expect(menu).toHaveAttribute('data-side', 'above');
	const triggerBox = (await trigger.boundingBox())!;
	const menuBox = (await menu.boundingBox())!;
	expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(triggerBox.y);
	expect(menuBox.x).toBeGreaterThanOrEqual(8);
	expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(1024 - 8);
	expect(menuBox.y).toBeGreaterThanOrEqual(8);
});

test.describe('on a phone with a coarse pointer', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('the menu is a bottom sheet with 48 px rows', async ({ page }) => {
		const trigger = await mountMenu(page);
		expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
		await trigger.tap();
		const menu = page.getByRole('menu', { name: 'Actions' });
		await expect(menu).toBeVisible();
		await expect(menu).toHaveAttribute('data-side', 'sheet');
		await expect
			.poll(async () => {
				const box = await menu.boundingBox();
				return box ? Math.round(box.y + box.height) : 0;
			})
			.toBe(844);
		const box = (await menu.boundingBox())!;
		expect(box.x).toBe(0);
		expect(box.width).toBe(390);
		const rowHeight = await menu
			.getByRole('menuitem')
			.first()
			.evaluate((element) => element.getBoundingClientRect().height);
		expect(rowHeight).toBe(48);
		// The key hints stay hidden on a coarse pointer (D15).
		await expect(menu.locator('kbd:visible')).toHaveCount(0);
		// The scrim closes the sheet.
		await page.locator('.ui-menu-scrim').click({ position: { x: 195, y: 100 } });
		await expect(menu).toBeHidden();
	});
});
