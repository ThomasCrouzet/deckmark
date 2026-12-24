import { test, expect } from '@playwright/test';
import { resetAppState, createFirstFile, openPalette } from './helpers';

async function waitForSaved(page: import('@playwright/test').Page): Promise<void> {
	await expect(page.getByTestId('save-state')).toContainText(/enregistr|saved/);
}

// Mirror the shared focus trap: native summaries are tab stops.
const FOCUSABLE =
	'a[href], button:not([disabled]), summary, input:not([disabled]), [tabindex]:not([tabindex="-1"])';

test.describe('Accessibility - skip link and focus trap', () => {
	test.beforeEach(async ({ page }) => {
		await resetAppState(page);
	});

	test('shows the skip link on keyboard focus and moves focus to #main', async ({ page }) => {
		const link = page.locator('a.skip-link');
		await expect(link).toHaveAttribute('href', '#main');
		await expect(link).not.toBeInViewport();
		await page.keyboard.press('Tab');
		await expect(link).toBeFocused();
		await expect(link).toBeInViewport();
		await page.keyboard.press('Enter');
		await expect(page.locator('#main')).toBeFocused();
		await expect(link).not.toBeInViewport();
	});

	test('CommandPalette - wraps Tab from the last focusable element', async ({ page }) => {
		await createFirstFile(page);
		await openPalette(page);
		const dialog = page.getByRole('dialog', { name: 'Palette de commandes' });

		const focusables = dialog.locator(FOCUSABLE);
		// The palette loads its commands after the dialog opens.
		await expect.poll(() => focusables.count()).toBeGreaterThan(1);
		const count = await focusables.count();

		// Focus the last element. Tab must move focus to the first input.
		await focusables.nth(count - 1).focus();
		await page.keyboard.press('Tab');
		await expect(dialog.locator('input[type="text"]')).toBeFocused();
	});

	test('CommandPalette - wraps Shift+Tab from the first focusable element', async ({ page }) => {
		await createFirstFile(page);
		await openPalette(page);
		const dialog = page.getByRole('dialog', { name: 'Palette de commandes' });

		const focusables = dialog.locator(FOCUSABLE);
		const count = await focusables.count();

		// Focus the first input. Shift+Tab must move focus to the last element.
		await dialog.locator('input[type="text"]').focus();
		await page.keyboard.press('Shift+Tab');
		await expect(focusables.nth(count - 1)).toBeFocused();
	});

	test('GraphPanel - includes native details summaries in the Tab loop', async ({ page }) => {
		// D13: below 1200 px the text view is a disclosure. At 1200 px and wider
		// it is an always visible column (checked at the end).
		await page.setViewportSize({ width: 1100, height: 720 });
		await createFirstFile(page);
		await openPalette(page);
		await page.getByRole('combobox').fill('Graphe des liens');
		await page.keyboard.press('Enter');
		const dialog = page.getByRole('dialog', { name: 'Graphe des liens' });
		const summary = dialog.locator('summary', { hasText: 'Documents et liens' });
		const close = dialog.getByRole('button', { name: 'Fermer' });
		const nodes = dialog.locator('g[role="button"]');
		await expect(summary).toBeVisible();
		await expect(nodes.first()).toBeVisible();

		// Reverse traversal from the first control reaches the final summary.
		await close.focus();
		await page.keyboard.press('Shift+Tab');
		await expect(summary).toBeFocused();

		// Forward traversal from the last graph node reaches the summary.
		await nodes.last().focus();
		await page.keyboard.press('Tab');
		await expect(summary).toBeFocused();

		// The summary is the last stop, so Tab wraps to the first control.
		await page.keyboard.press('Tab');
		await expect(close).toBeFocused();

		// Expanding the disclosure exposes its action between summary and wrap.
		await summary.focus();
		await page.keyboard.press('Enter');
		await expect(dialog.locator('details')).toHaveAttribute('open', '');
		await page.keyboard.press('Tab');
		const firstAction = dialog.locator('details li button').first();
		await expect(firstAction).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(close).toBeFocused();

		await page.setViewportSize({ width: 1280, height: 720 });
		await expect(dialog.getByRole('heading', { name: 'Documents et liens' })).toBeVisible();
		await expect(dialog.locator('details')).toHaveCount(0);
		await expect(dialog.locator('li button').first()).toBeVisible();
	});
});

test.describe('Touch and small text targets', () => {
	test.beforeEach(async ({ page }) => {
		await resetAppState(page);
	});

	test('browser print shows the document without the app chrome', async ({ page }) => {
		await createFirstFile(page);
		await page.locator('button[data-mode="source"]').click();
		await page
			.locator('.cm-content')
			.fill('# Printable note\n\nVisible print paragraph with enough words.\n');
		await waitForSaved(page);
		await page.locator('[data-mode="read"]').click();
		await expect(page.locator('.mdsh-preview')).toBeVisible();
		await page.emulateMedia({ media: 'print' });
		await expect(page.locator('#app-toolbar')).toBeHidden();
		await expect(page.locator('#files-panel')).toBeHidden();
		await expect(page.locator('#app-statusbar')).toBeHidden();
		await expect(page.locator('.mdsh-preview')).toBeVisible();
		await expect(page.locator('.mdsh-preview')).toContainText('Visible print paragraph');
		const readStyle = await page.locator('.mdsh-read').evaluate((element) => {
			const style = getComputedStyle(element);
			return {
				overflowY: style.overflowY,
				height: Number.parseFloat(style.height),
				clientHeight: element.clientHeight,
				scrollHeight: element.scrollHeight
			};
		});
		const viewportHeight = await page.evaluate(() => window.innerHeight);
		expect(readStyle.overflowY).toBe('visible');
		expect(readStyle.height).toBeLessThan(viewportHeight);
		expect(readStyle.scrollHeight).toBeLessThanOrEqual(readStyle.clientHeight + 1);
	});

	test('dialog labels, buttons and notes use at least 12 px text', async ({ page }) => {
		await createFirstFile(page);
		await page.locator('button[data-mode="source"]').click();
		await page
			.locator('.cm-content')
			.fill('---\ntitle: Alpha\nstatus: actif\n---\n\n# Alpha\n\nUn paragraphe avec un mot.\n');
		await waitForSaved(page);

		async function openCommand(query: string): Promise<void> {
			await openPalette(page);
			const palette = page.getByRole('dialog');
			await palette.locator('input[type="text"]').fill(query);
			await palette.getByRole('option').first().click();
		}

		async function smallText(selector: string): Promise<unknown[]> {
			const scope = page.locator(selector);
			await expect(scope).toBeVisible();
			return scope.evaluate((root) => {
				const small: Array<Record<string, unknown>> = [];
				const seen = new Set<Element>();
				const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
				while (walker.nextNode()) {
					const text = walker.currentNode.textContent?.trim() ?? '';
					const element = walker.currentNode.parentElement;
					if (!text || !element || seen.has(element)) continue;
					seen.add(element);
					const style = getComputedStyle(element);
					const box = element.getBoundingClientRect();
					if (box.width <= 0 || box.height <= 0 || style.visibility === 'hidden') continue;
					const size = Number.parseFloat(style.fontSize);
					if (Number.isFinite(size) && size < 12 - 0.05) {
						small.push({
							tag: element.tagName,
							text: text.slice(0, 40),
							size
						});
					}
				}
				return small;
			});
		}

		const cases: Array<{ query: string; selector: string; title: RegExp }> = [
			{ query: 'profils', selector: '[data-testid="export-profiles"]', title: /profils/i },
			{ query: 'vues tableau', selector: '[data-testid="collection-panel"]', title: /vues/i },
			{ query: 'commentaires', selector: '[data-testid="comments-panel"]', title: /commentaires/i },
			{
				query: 'blocs de contenu',
				selector: '[data-testid="linked-blocks-panel"]',
				title: /blocs/i
			},
			{
				query: 'historique',
				selector: '[role="dialog"]:has-text("Historique des versions")',
				title: /historique/i
			},
			{ query: 'Graphe des liens', selector: '[aria-labelledby="graph-title"]', title: /graphe/i },
			{
				query: 'liens disque',
				selector: '[role="dialog"]:has-text("liens disque")',
				title: /disque/i
			}
		];
		for (const item of cases) {
			await openCommand(item.query);
			const dialog = page.locator(item.selector).first();
			await expect(dialog).toBeVisible();
			expect(await smallText(item.selector), item.query).toEqual([]);
			await page.keyboard.press('Escape');
			await expect(page.locator('[role="dialog"]')).toHaveCount(0);
		}
	});

	test('dialog close buttons and search option toggles are at least 24 px', async ({ page }) => {
		await createFirstFile(page);
		await page.keyboard.press('Control+,');
		const settings = page.locator('[role="dialog"][aria-labelledby="settings-title"]');
		await expect(settings).toBeVisible();
		const closeBox = await settings.locator('header button').first().boundingBox();
		expect(closeBox?.width ?? 0).toBeGreaterThanOrEqual(24);
		expect(closeBox?.height ?? 0).toBeGreaterThanOrEqual(24);
		await page.keyboard.press('Escape');
		await expect(settings).toBeHidden();

		await page.keyboard.press('Control+Shift+F');
		const search = page
			.locator('[role="dialog"]')
			.filter({ has: page.locator('.search-input-row') });
		await expect(search).toBeVisible();
		const toggles = search.locator(
			'.search-input-row button, .search-options button, .search-scope .ui-chip'
		);
		const count = await toggles.count();
		expect(count).toBeGreaterThanOrEqual(4);
		for (let index = 0; index < count; index += 1) {
			const box = await toggles.nth(index).boundingBox();
			expect(box?.width ?? 0, `toggle ${index} width`).toBeGreaterThanOrEqual(24);
			expect(box?.height ?? 0, `toggle ${index} height`).toBeGreaterThanOrEqual(24);
		}
	});

	// Decision O1 removed the shortcut legend. The start choices keep their
	// shortcut hints and must not clip their labels.
	test('the welcome start choices keep labels unclipped with a fine pointer', async ({ page }) => {
		await page.setViewportSize({ width: 810, height: 1080 });
		await page.getByTestId('welcome-new').click();
		await page.getByTestId('create-note').click();
		await page.locator('button[data-mode="source"]').click();
		await page.locator('.cm-content').fill('# Note\n\nUn paragraphe.\n');
		await waitForSaved(page);
		await page.getByTestId('home-logo').click();
		await expect(page.getByTestId('welcome-new')).toBeVisible();
		const legend = page.locator('.welcome-actions');
		await expect(legend).toBeVisible();
		await expect(legend.locator('kbd').first()).toBeVisible();
		const spans = await legend.locator('.welcome-action-label').evaluateAll((elements) =>
			elements.map((element) => ({
				text: element.textContent?.trim(),
				clientWidth: element.clientWidth,
				scrollWidth: element.scrollWidth
			}))
		);
		expect(spans.length).toBeGreaterThan(0);
		for (const span of spans) {
			expect(span.scrollWidth, `${span.text} clips`).toBeLessThanOrEqual(span.clientWidth + 1);
		}
	});
});
