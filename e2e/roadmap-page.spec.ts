import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Issue #954. The public roadmap is a static page that the Web build generates
// from site/roadmap.json. A reader must get the page without JavaScript,
// without a request to another origin, and without the app in its place.

interface RoadmapData {
	checkedOn: string;
	items: Array<{ issue: number; priority: 'P1' | 'P2' | null; en: string; fr: string }>;
}

const data = JSON.parse(readFileSync('site/roadmap.json', 'utf8')) as RoadmapData;
const COLUMN = { P1: 'now', P2: 'next', none: 'later' } as const;
const priorityOf = (key: 'now' | 'next' | 'later') =>
	key === 'now' ? 'P1' : key === 'next' ? 'P2' : null;

const pages = [
	{ path: './roadmap.html', lang: 'en', columns: ['Now', 'Next', 'Later'], other: 'Français' },
	{
		path: './roadmap-fr.html',
		lang: 'fr',
		columns: ['Maintenant', 'Ensuite', 'Plus tard'],
		other: 'English'
	}
] as const;

for (const entry of pages) {
	test.describe(`roadmap page in ${entry.lang}`, () => {
		test('shows each selected issue in its column without a script or a request', async ({
			browser,
			baseURL
		}, info) => {
			const context = await browser.newContext({ javaScriptEnabled: false, baseURL: baseURL! });
			const page = await context.newPage();
			const requests: string[] = [];
			// Firefox reports the icon of the page as a request. Chromium and WebKit do not.
			const icon = new URL('favicon.svg', baseURL!).href;
			page.on('request', (request) => {
				if (request.url() !== icon) requests.push(request.url());
			});
			await page.goto(entry.path);

			await expect(page.locator('html')).toHaveAttribute('lang', entry.lang);
			await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
			for (const [index, name] of entry.columns.entries()) {
				const key = (['now', 'next', 'later'] as const)[index]!;
				const count = data.items.filter((item) => item.priority === priorityOf(key)).length;
				if (count > 0) {
					await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
					await expect(page.locator(`[data-column="${key}"] li`)).toHaveCount(count);
				} else {
					await expect(page.getByRole('heading', { level: 2, name, exact: true })).toHaveCount(0);
					await expect(page.locator(`[data-column="${key}"]`)).toHaveCount(0);
				}
			}

			for (const item of data.items) {
				const column = page.locator(`[data-column="${COLUMN[item.priority ?? 'none']}"]`);
				const link = column.locator(
					`a[href="https://github.com/ThomasCrouzet/deckmark/issues/${item.issue}"]`
				);
				await expect(link, `#${item.issue}`).toHaveCount(1);
				await expect(column).toContainText(item[entry.lang]);
			}
			await expect(page.locator('[data-column] li')).toHaveCount(data.items.length);
			await expect(page.locator('main time')).toHaveAttribute('datetime', data.checkedOn);
			expect(requests).toEqual([page.url()]);

			await info.attach('roadmap.png', {
				body: await page.screenshot({ fullPage: true }),
				contentType: 'image/png'
			});
			await page.getByRole('link', { name: entry.other, exact: true }).click();
			await expect(page.locator('html')).toHaveAttribute('lang', entry.lang === 'en' ? 'fr' : 'en');
			await context.close();
		});

		test('passes the accessibility scan in both themes and fits a narrow screen', async ({
			page
		}) => {
			for (const colorScheme of ['dark', 'light'] as const) {
				await page.emulateMedia({ colorScheme });
				await page.goto(entry.path);
				const results = await new AxeBuilder({ page }).analyze();
				expect(results.violations, colorScheme).toEqual([]);
			}
			await page.setViewportSize({ width: 320, height: 640 });
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth - document.documentElement.clientWidth
				)
			).toBeLessThanOrEqual(0);
		});
	});
}

test('an installed service worker does not replace the page with the app', async ({ page }) => {
	await page.goto('./');
	await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
	await page.reload();
	await expect
		.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
		.toBe(true);
	await page.goto('./roadmap.html');
	await expect(page.locator('[data-column="now"]')).toBeVisible();
	await expect(page.locator('.mdsh-shell')).toHaveCount(0);
});
