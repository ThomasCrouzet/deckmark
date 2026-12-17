import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createFirstFile, resetAppState } from './helpers';

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

async function openSlashMenu(page: Page) {
	await resetAppState(page, { mode: 'wysiwyg' });
	await createFirstFile(page);
	await page.locator('button[data-mode="wysiwyg"]').click();
	await expect(page.locator('.ProseMirror')).toBeVisible({ timeout: 20_000 });
	const editor = page.locator('.ProseMirror');
	await editor.click();
	await page.keyboard.type('/');
	await expect(page.locator('.milkdown-slash-menu')).toBeVisible();
	return { editor, menu: page.locator('.milkdown-slash-menu') };
}

test('the slash menu exposes the combobox and listbox ARIA pattern', async ({
	page
}, info: TestInfo) => {
	const { editor, menu } = await openSlashMenu(page);
	await info.attach('slash-menu.html', {
		body: await menu.evaluate((element) => element.outerHTML),
		contentType: 'text/html'
	});
	const listbox = menu.getByRole('listbox');
	await expect(listbox).toBeVisible();
	await expect(listbox).toHaveAttribute('aria-label', 'Commandes slash');
	const options = listbox.getByRole('option');
	const count = await options.count();
	expect(count).toBeGreaterThan(1);
	const ids = await options.evaluateAll((elements) => elements.map((element) => element.id));
	expect(ids.every(Boolean), JSON.stringify(ids)).toBe(true);
	expect(new Set(ids).size, JSON.stringify(ids)).toBe(count);
	await expect(editor).toHaveAttribute('role', 'combobox');
	await expect(editor).toHaveAttribute('aria-expanded', 'true');
	await expect(editor).toHaveAttribute('aria-controls', (await listbox.getAttribute('id')) ?? '');
	await expect(editor).toHaveAttribute('aria-activedescendant', ids[0]);
	await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true');
	await expect(options.nth(1)).toHaveAttribute('aria-selected', 'false');
	await page.keyboard.press('ArrowDown');
	await expect(editor).toHaveAttribute('aria-activedescendant', ids[1]);
	await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
	await expect(options.nth(0)).toHaveAttribute('aria-selected', 'false');
	await info.attach('slash-menu.png', { body: await page.screenshot() });
	await page.keyboard.press('Escape');
	await expect(menu).not.toBeVisible();
	await expect(editor).toHaveAttribute('role', 'textbox');
	await expect(editor).not.toHaveAttribute('aria-expanded', /.+/);
	await expect(editor).not.toHaveAttribute('aria-activedescendant', /.+/);
});
