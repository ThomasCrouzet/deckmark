import { expect, type Page } from '@playwright/test';

/**
 * Measures the text and the controls of the shell bars (issues #1045, #1046).
 *
 * An item that is fully hidden is correct: a narrow bar hides the less
 * important items. An item that is hidden in part, a text that is wider than
 * its box, two items on the same place and a small button are defects.
 */
export async function barDefects(page: Page, selectors: string[]): Promise<string[]> {
	return page.evaluate((regions) => {
		interface Item {
			name: string;
			box: { left: number; top: number; right: number; bottom: number };
			node: Element;
		}
		const defects: string[] = [];
		const size = (box: Item['box']) => [box.right - box.left, box.bottom - box.top] as const;
		// The part of a box that the clipping ancestors leave in view.
		const seen = (box: Item['box'], from: Element | null): Item['box'] => {
			const result = { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
			for (let node = from; node; node = node.parentElement) {
				const style = getComputedStyle(node);
				if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
				const clip = node.getBoundingClientRect();
				result.left = Math.max(result.left, clip.left);
				result.top = Math.max(result.top, clip.top);
				result.right = Math.min(result.right, clip.right);
				result.bottom = Math.min(result.bottom, clip.bottom);
			}
			result.left = Math.max(result.left, 0);
			result.right = Math.min(result.right, innerWidth);
			return result;
		};
		const add = (items: Item[], name: string, box: DOMRect, node: Element, from: Element) => {
			if (box.width < 2 || box.height < 2) return;
			const part = seen(box, from);
			const [width, height] = size(part);
			if (width <= 1 || height <= 1) return;
			if (box.width - width > 1 || box.height - height > 1)
				defects.push(`cut: ${name} (${Math.round(width)} of ${Math.round(box.width)} px)`);
			items.push({ name, box: part, node });
		};
		for (const selector of regions) {
			const region = document.querySelector(selector);
			if (!region) {
				defects.push(`absent: ${selector}`);
				continue;
			}
			const items: Item[] = [];
			for (const node of region.querySelectorAll('*')) {
				if (!node.checkVisibility() || node.closest('svg') !== (node.matches('svg') ? node : null))
					continue;
				// A visually hidden element is for a screen reader only.
				const hidden = (element: Element | null): boolean =>
					!!element &&
					element !== region &&
					(getComputedStyle(element).clipPath.startsWith('inset(50%') ||
						hidden(element.parentElement));
				if (hidden(node)) continue;
				if (node instanceof HTMLInputElement) {
					// The target of the title is taller than its text, and the save
					// state uses the free part. Compare the line of text.
					const box = node.getBoundingClientRect();
					const line = Math.min(box.height, parseFloat(getComputedStyle(node).lineHeight));
					const top = box.top + (box.height - line) / 2;
					add(
						items,
						`field ${node.value}`,
						new DOMRect(box.left, top, box.width, line),
						node,
						region
					);
					if (node.scrollWidth > node.clientWidth) defects.push(`cut field: ${node.value}`);
					continue;
				}
				if (node instanceof HTMLButtonElement) {
					const box = node.getBoundingClientRect();
					const name = node.getAttribute('aria-label') ?? node.textContent!.trim();
					if (box.width < 24 || box.height < 24)
						defects.push(`small button: ${name} (${box.width} x ${box.height})`);
					add(items, `button ${name}`, box, node, node.parentElement!);
				}
				if (node.matches('svg'))
					add(items, 'icon', node.getBoundingClientRect(), node, node.parentElement!);
				for (const child of node.childNodes) {
					if (child.nodeType !== Node.TEXT_NODE || !child.textContent!.trim()) continue;
					const range = document.createRange();
					range.selectNodeContents(child);
					const text = child.textContent!.trim();
					const control = node.closest('button')?.getBoundingClientRect();
					const line = range.getBoundingClientRect();
					if (control && (line.left < control.left || line.right > control.right))
						defects.push(`wider than its button: ${text}`);
					const before = items.length;
					add(items, text, line, node, node);
					if (items.length > before && node.scrollWidth > node.clientWidth + 1 && node.clientWidth)
						defects.push(`cut text: ${text} (${node.clientWidth} of ${node.scrollWidth} px)`);
				}
			}
			for (const [index, a] of items.entries())
				for (const b of items.slice(index + 1)) {
					if (a.node.contains(b.node) || b.node.contains(a.node)) continue;
					const width = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
					const height = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
					if (width > 1 && height > 1)
						defects.push(`overlap: ${a.name} / ${b.name} (${Math.round(width)} px)`);
				}
		}
		return [...new Set(defects)];
	}, selectors);
}

export const WIDTHS = [360, 600, 768, 900, 1280, 1470];

export interface BarCase {
	width: number;
	sidebar: boolean;
	outline: boolean;
}

/** Each width with and without the sidebar and the outline. */
export function barCases(): BarCase[] {
	return WIDTHS.flatMap((width) =>
		[true, false].flatMap((sidebar) =>
			[true, false].map((outline) => ({ width, sidebar, outline }))
		)
	);
}

/**
 * Sets one window case. Below 768 px the sidebar is a drawer over the page, so
 * the bars have the same size with and without it. The outline column exists
 * from 1024 px. Returns false for a case that the window cannot show.
 */
export async function setBarCase(page: Page, { width, sidebar, outline }: BarCase) {
	if ((width < 768 && sidebar) || (width < 1024 && !outline)) return false;
	await page.setViewportSize({ width, height: 800 });
	const panel = page.locator('#app-toolbar button[aria-controls="files-panel"]');
	await expect(panel).toBeVisible();
	// The application opens or closes the panel itself after a new width. A click
	// before that has the opposite effect, so wait for a stable state first.
	let state = '';
	await expect(async () => {
		const before = state;
		await page.waitForTimeout(100);
		state = `${await panel.getAttribute('aria-label')} ${await panel.getAttribute('aria-expanded')}`;
		expect(state).toBe(before);
	}).toPass({ timeout: 5_000, intervals: [0] });
	if (((await panel.getAttribute('aria-expanded')) === 'true') !== sidebar) await panel.click();
	await expect(panel).toHaveAttribute('aria-expanded', String(sidebar));
	if (width >= 1024) {
		const toggle = page.locator('#app-toolbar .inspector-toggle');
		if (((await toggle.getAttribute('aria-pressed')) === 'true') !== outline) await toggle.click();
		await expect(toggle).toHaveAttribute('aria-pressed', String(outline));
		await expect(page.locator('.mdsh-toc-col')).toBeVisible({ visible: outline });
	}
	// The drawer and the columns can move for a short time.
	await page.evaluate(() =>
		Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => {})))
	);
	return true;
}
