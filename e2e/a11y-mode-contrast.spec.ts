import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createFirstFile, resetAppState } from './helpers';

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

type Contrast = {
	border: number;
	fill: number;
	text: number;
	selectedWeight: string;
	unselectedWeight: string;
	selectedShadow: string;
};

async function measureModeSwitch(page: Page): Promise<Contrast> {
	return page.evaluate(() => {
		const canvas = document.createElement('canvas');
		canvas.width = 1;
		canvas.height = 1;
		const context = canvas.getContext('2d');
		if (!context) throw new Error('No 2D context');
		const rgb = (color: string): [number, number, number] => {
			context.clearRect(0, 0, 1, 1);
			context.fillStyle = color;
			context.fillRect(0, 0, 1, 1);
			const data = context.getImageData(0, 0, 1, 1).data;
			return [data[0], data[1], data[2]];
		};
		const luminance = ([r, g, b]: [number, number, number]): number => {
			const channel = (value: number) => {
				const v = value / 255;
				return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
			};
			return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
		};
		const contrast = (first: string, second: string): number => {
			const a = luminance(rgb(first));
			const b = luminance(rgb(second));
			return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
		};
		const selected = document.querySelector<HTMLElement>(
			'.mdsh-mode-switch button[aria-checked="true"]'
		);
		const unselected = document.querySelector<HTMLElement>(
			'.mdsh-mode-switch button[aria-checked="false"]'
		);
		const group = selected?.closest<HTMLElement>('.mdsh-mode-switch');
		if (!selected || !unselected || !group) throw new Error('Mode switch is not visible');
		const selectedStyle = getComputedStyle(selected);
		const groupStyle = getComputedStyle(group);
		return {
			border: contrast(selectedStyle.borderTopColor, groupStyle.backgroundColor),
			fill: contrast(selectedStyle.backgroundColor, groupStyle.backgroundColor),
			text: contrast(selectedStyle.color, selectedStyle.backgroundColor),
			selectedWeight: selectedStyle.fontWeight,
			unselectedWeight: getComputedStyle(unselected).fontWeight,
			selectedShadow: selectedStyle.boxShadow
		};
	});
}

test('mode switch selected segment reaches 3:1 in both themes and is not color only', async ({
	page
}, info: TestInfo) => {
	await resetAppState(page);
	await createFirstFile(page);
	const results: Record<string, Contrast> = {};
	for (const theme of ['dark', 'light'] as const) {
		await page.evaluate((value) => localStorage.setItem('mdsh:theme', value), theme);
		await page.reload();
		await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
		await expect(page.locator('.mdsh-mode-switch button[aria-checked="true"]')).toBeVisible();
		results[theme] = await measureModeSwitch(page);
	}
	await info.attach('mode-switch-contrast.json', {
		body: JSON.stringify(results, null, 2),
		contentType: 'application/json'
	});
	await info.attach('mode-switch.png', { body: await page.screenshot() });
	for (const theme of ['dark', 'light'] as const) {
		const measured = results[theme];
		expect(measured.border, `${theme}: ${JSON.stringify(measured)}`).toBeGreaterThanOrEqual(3);
		expect(measured.text, `${theme}: selected text contrast`).toBeGreaterThanOrEqual(4.5);
		expect(measured.selectedWeight, `${theme}: selected weight`).not.toBe(
			measured.unselectedWeight
		);
	}
});
