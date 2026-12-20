import { expect, test, type Page } from '@playwright/test';
import { resetAppState } from './helpers';
import { importMarkdown } from './presentation-helpers';

// With a tag filter, the sidebar shows a subset of the open documents. Move
// up, Move down and Alt+Arrow must use the visible neighbours, and the row
// menu must disable a move that has no visible neighbour.

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

const rows = (page: Page) => page.locator('#files-panel li');
const names = (page: Page) =>
	rows(page).evaluateAll((items) =>
		items.map((item) => item.querySelector('[data-file-id]')?.textContent?.trim().split(/\s/)[0])
	);

test('moves a filtered row against its visible neighbour', async ({ page }, info) => {
	await resetAppState(page);
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
	for (const index of [1, 2, 3, 4]) {
		const tagged = index % 2 === 0;
		await importMarkdown(
			page,
			`${tagged ? '---\ntags: [keep]\n---\n' : ''}# N${index}\n\nBody ${index}.\n`,
			`N${index}.md`
		);
	}
	await expect(rows(page)).toHaveCount(4);
	await expect.poll(() => names(page)).toEqual(['N1', 'N2', 'N3', 'N4']);
	await page.getByRole('button', { name: /keep/ }).click();
	await expect.poll(() => names(page)).toEqual(['N2', 'N4']);

	// The first visible row has no visible row above it.
	const n2 = rows(page).filter({ hasText: 'N2' });
	await n2.locator('[data-row-menu]').click();
	const menu = page.locator('[role="menu"][id^="row-menu-"]');
	await expect(menu.getByRole('menuitem', { name: /Move document up/ })).toBeDisabled();
	await page.keyboard.press('Escape');

	await n2.locator('button[data-file-id]').focus();
	await page.keyboard.press('Alt+ArrowUp');
	await page.keyboard.press('Alt+ArrowDown');
	await expect.poll(() => names(page)).toEqual(['N4', 'N2']);
	await page.getByRole('button', { name: 'All', exact: true }).click();
	const order = await names(page);
	await info.attach('order.json', { body: JSON.stringify(order), contentType: 'application/json' });
	expect(order).toEqual(['N1', 'N3', 'N4', 'N2']);
});
