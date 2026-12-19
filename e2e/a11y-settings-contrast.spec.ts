import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { resetAppState } from './helpers';

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

type Measured = {
	group: string;
	border: number;
	borderWidth: number;
	fill: number;
	text: number;
	selectedWeight: string;
	unselectedWeight: string;
};

const GROUPS = ['Choix du thème', 'Langue', "Largeur de l'éditeur", 'Mode de confidentialité IA'];

async function measureSegments(page: Page): Promise<Measured[]> {
	return page.evaluate((groupNames) => {
		const canvas = document.createElement('canvas');
		canvas.width = 1;
		canvas.height = 1;
		const context = canvas.getContext('2d');
		if (!context) throw new Error('No 2D context');
		const rgba = (color: string): [number, number, number, number] => {
			context.clearRect(0, 0, 1, 1);
			context.fillStyle = color;
			context.fillRect(0, 0, 1, 1);
			const data = context.getImageData(0, 0, 1, 1).data;
			return [data[0], data[1], data[2], data[3] / 255];
		};
		const luminance = (color: string): number => {
			const [r, g, b] = rgba(color);
			const channel = (value: number) => {
				const v = value / 255;
				return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
			};
			return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
		};
		const contrast = (first: string, second: string): number => {
			const a = luminance(first);
			const b = luminance(second);
			return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
		};
		const effectiveBackground = (element: Element): string => {
			let node: Element | null = element;
			while (node) {
				const value = getComputedStyle(node).backgroundColor;
				if (rgba(value)[3] > 0) return value;
				node = node.parentElement;
			}
			return 'rgb(255, 255, 255)';
		};
		return groupNames.map((name) => {
			const group = document.querySelector<HTMLElement>(`[role="group"][aria-label="${name}"]`);
			if (!group) throw new Error(`Missing group: ${name}`);
			const selected = group.querySelector<HTMLElement>('button[aria-pressed="true"]');
			const unselected = group.querySelector<HTMLElement>('button[aria-pressed="false"]');
			if (!selected || !unselected) throw new Error(`Missing options in: ${name}`);
			const selectedStyle = getComputedStyle(selected);
			const background = effectiveBackground(selected.parentElement ?? selected);
			const borderWidth = parseFloat(selectedStyle.borderTopWidth);
			return {
				group: name,
				border: borderWidth > 0 ? contrast(selectedStyle.borderTopColor, background) : 0,
				borderWidth,
				fill: contrast(selectedStyle.backgroundColor, background),
				text: contrast(selectedStyle.color, selectedStyle.backgroundColor),
				selectedWeight: selectedStyle.fontWeight,
				unselectedWeight: getComputedStyle(unselected).fontWeight
			};
		});
	}, GROUPS);
}

test('Settings segmented controls show a 3:1 pressed indicator in both themes', async ({
	page
}, info: TestInfo) => {
	await resetAppState(page);
	const results: Record<string, Measured[]> = {};
	for (const theme of ['dark', 'light'] as const) {
		await page.evaluate((value) => localStorage.setItem('mdsh:theme', value), theme);
		await page.reload();
		await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ state: 'visible' });
		await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
		await page.keyboard.press('Control+,');
		const settings = page.getByRole('dialog', { name: 'Réglages', exact: true });
		await expect(settings).toBeVisible();
		// Each section is a page. Hidden sections keep their computed style, but
		// open the AI section as a user does before the measure.
		await settings.locator('[data-settings-section="ai"]').click();
		results[theme] = await measureSegments(page);
		await page.keyboard.press('Escape');
		await expect(settings).toBeHidden();
	}
	await info.attach('settings-segments-contrast.json', {
		body: JSON.stringify(results, null, 2),
		contentType: 'application/json'
	});
	await info.attach('settings-segments.png', { body: await page.screenshot() });
	for (const theme of ['dark', 'light'] as const) {
		for (const measured of results[theme]) {
			const label = `${theme} ${measured.group}`;
			expect(
				Math.max(measured.border, measured.fill),
				`${label}: ${JSON.stringify(measured)}`
			).toBeGreaterThanOrEqual(3);
			expect(measured.borderWidth, `${label}: border width`).toBeGreaterThanOrEqual(1);
			expect(measured.selectedWeight, `${label}: selected weight`).not.toBe(
				measured.unselectedWeight
			);
		}
	}
});
