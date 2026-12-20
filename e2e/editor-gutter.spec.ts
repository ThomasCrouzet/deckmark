import { expect, test, type Page } from '@playwright/test';
import { createFirstFile, resetAppState, writeSourceContent } from './helpers';

// A long line scrolls sideways under the line-number gutter. The gutter must
// paint the page color, or the text shows through the numbers.

async function pageColor(page: Page): Promise<string> {
	return page.evaluate(() => {
		const probe = document.createElement('div');
		probe.style.background = 'var(--color-page)';
		document.body.append(probe);
		const color = getComputedStyle(probe).backgroundColor;
		probe.remove();
		return color;
	});
}

async function gutterColor(page: Page): Promise<string> {
	return page
		.locator('.cm-gutters')
		.first()
		.evaluate((element) => getComputedStyle(element).backgroundColor);
}

for (const scheme of ['light', 'dark'] as const) {
	test(`paints the editor gutters with the page color in the ${scheme} theme`, async ({
		page
	}, info) => {
		await page.emulateMedia({ colorScheme: scheme });
		await resetAppState(page);
		await page.keyboard.press('ControlOrMeta+,');
		await page.getByRole('button', { name: 'Système', exact: true }).click();
		await page.keyboard.press('Escape');
		await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
		const expected = await pageColor(page);
		expect(expected).not.toBe('rgba(0, 0, 0, 0)');

		await createFirstFile(page);
		await writeSourceContent(page, `${'long words '.repeat(200)}\nshort`);
		await expect(page.locator('.cm-gutters').first()).toBeVisible();
		const source = await gutterColor(page);

		await page.locator('input[type="file"][accept*="text/markdown"]').setInputFiles({
			name: 'wide.py',
			mimeType: 'text/plain',
			buffer: Buffer.from(`x = "${'a'.repeat(2000)}"\nprint(x)\n`)
		});
		await expect(page.getByTestId('code-editor')).toBeVisible({ timeout: 20_000 });
		const scroller = page.getByTestId('code-editor').locator('.cm-scroller');
		await scroller.evaluate((element) => (element.scrollLeft = 400));
		const code = await page
			.getByTestId('code-editor')
			.locator('.cm-gutters')
			.evaluate((element) => getComputedStyle(element).backgroundColor);

		await info.attach(`gutter-${scheme}.json`, {
			body: JSON.stringify({ scheme, page: expected, source, code }, null, 2),
			contentType: 'application/json'
		});
		expect(source).toBe(expected);
		expect(code).toBe(expected);
	});
}
