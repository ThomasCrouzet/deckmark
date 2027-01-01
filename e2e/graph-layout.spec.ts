import { expect, test, type Page } from '@playwright/test';
import { openPalette, resetAppState } from './helpers';

// Issue #1051. The graph of a few linked notes must not draw a link through an
// unrelated node, and its labels must not overlap.

const NOTES: Record<string, string> = {
	guide: '# guide\n\n[[README]] [[Document complet]]\n',
	README: '# README\n',
	'Document complet': '# Document complet\n',
	Idées: '# Idées\n',
	Notes: '# Notes\n',
	'Compte rendu de la réunion': '# Compte rendu de la réunion\n\n[[README]]\n',
	Brouillon: '# Brouillon\n\n[[Idées]] [[guide]]\n',
	Journal: '# Journal\n',
	Liste: '# Liste\n\n[[Journal]]\n',
	Archive: '# Archive\n\n[[README]]\n'
};

/** Nodes, links and label boxes of the drawn graph, in viewBox units. */
const geometry = (page: Page) =>
	page.evaluate(() => {
		const svg = document.querySelector('.graph-canvas svg')!;
		const number = (element: Element, name: string) => Number(element.getAttribute(name));
		return {
			nodes: [...svg.querySelectorAll('.graph-node-dot')].map((dot) => ({
				x: number(dot, 'cx'),
				y: number(dot, 'cy')
			})),
			links: [...svg.querySelectorAll('line')].map((line) => ({
				x1: number(line, 'x1'),
				y1: number(line, 'y1'),
				x2: number(line, 'x2'),
				y2: number(line, 'y2')
			})),
			labels: [...svg.querySelectorAll('text')].map((text) => {
				const box = text.getBBox();
				return { x: box.x, y: box.y, width: box.width, height: box.height };
			})
		};
	});

for (const count of [3, 5, 10]) {
	test(`draws ${count} linked notes without a false connection`, async ({ page }, info) => {
		await resetAppState(page);
		await page.locator('input[type="file"][accept*="text/markdown"]').setInputFiles(
			Object.entries(NOTES)
				.slice(0, count)
				.map(([name, content]) => ({
					name: `${name}.md`,
					mimeType: 'text/markdown',
					buffer: Buffer.from(content)
				}))
		);
		await openPalette(page);
		await page.getByRole('combobox').fill('Graphe des liens');
		await page.keyboard.press('Enter');
		const dialog = page.getByRole('dialog', { name: 'Graphe des liens' });
		await expect(dialog.locator('.graph-node-dot')).toHaveCount(count);

		const graph = await geometry(page);
		expect(graph.links.length).toBeGreaterThanOrEqual(2);
		for (const link of graph.links) {
			const dx = link.x2 - link.x1;
			const dy = link.y2 - link.y1;
			for (const node of graph.nodes) {
				const t = Math.max(
					0,
					Math.min(1, ((node.x - link.x1) * dx + (node.y - link.y1) * dy) / (dx * dx + dy * dy))
				);
				const distance = Math.hypot(node.x - link.x1 - t * dx, node.y - link.y1 - t * dy);
				// A node on its own link is at an end of it.
				if (t > 0.01 && t < 0.99) expect(distance).toBeGreaterThan(20);
			}
		}
		for (const [i, a] of graph.labels.entries()) {
			expect(a.x).toBeGreaterThanOrEqual(0);
			expect(a.x + a.width).toBeLessThanOrEqual(900);
			for (const b of graph.labels.slice(i + 1)) {
				const apart =
					a.x + a.width <= b.x ||
					b.x + b.width <= a.x ||
					a.y + a.height <= b.y ||
					b.y + b.height <= a.y;
				expect(apart, 'two labels overlap').toBe(true);
			}
		}

		for (const theme of ['light', 'dark']) {
			await page.evaluate((value) => {
				document.documentElement.setAttribute('data-theme', value);
			}, theme);
			for (const width of [1280, 390]) {
				await page.setViewportSize({ width, height: 800 });
				await page.screenshot({ path: info.outputPath(`graph-${count}-${theme}-${width}.png`) });
			}
		}
		await info.attach(`graph-${count}.json`, {
			body: JSON.stringify(graph),
			contentType: 'application/json'
		});
	});
}

// A phone shows the labels at their real size, not scaled down with the graph.
for (const width of [360, 390, 768]) {
	test(`shows readable labels of 3 to 10 notes at ${width} px`, async ({ page }, info) => {
		test.slow();
		await resetAppState(page);
		const notes = Object.entries(NOTES);
		const results: Record<string, unknown> = {};
		for (let count = 3; count <= notes.length; count += 1) {
			await page.setViewportSize({ width: 1280, height: 800 });
			await page.locator('input[type="file"][accept*="text/markdown"]').setInputFiles(
				notes.slice(count === 3 ? 0 : count - 1, count).map(([name, content]) => ({
					name: `${name}.md`,
					mimeType: 'text/markdown',
					buffer: Buffer.from(content)
				}))
			);
			await openPalette(page);
			await page.getByRole('combobox').fill('Graphe des liens');
			await page.keyboard.press('Enter');
			const dialog = page.getByRole('dialog', { name: 'Graphe des liens' });
			await expect(dialog.locator('.graph-node-dot')).toHaveCount(count);
			await page.setViewportSize({ width, height: 800 });
			const measure = () =>
				page.evaluate(() => {
					const svg = document.querySelector<SVGSVGElement>('.graph-canvas svg')!;
					const defects: string[] = [];
					const frame = svg.getBoundingClientRect();
					const scale = svg.getScreenCTM()!.a;
					const nodes = [...svg.querySelectorAll('.graph-node')].map((node) => ({
						label: node.querySelector('text')!.textContent!.trim(),
						size: parseFloat(getComputedStyle(node.querySelector('text')!).fontSize) * scale,
						text: node.querySelector('text')!.getBoundingClientRect(),
						dot: node.querySelector('.graph-node-dot')!.getBoundingClientRect()
					}));
					const apart = (a: DOMRect, b: DOMRect) =>
						a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
					for (const [index, a] of nodes.entries()) {
						if (a.size < 11) defects.push(`${a.label}: text of ${a.size.toFixed(1)} px`);
						if (a.text.left < frame.left || a.text.right > frame.right)
							defects.push(`${a.label}: out of the frame`);
						for (const [other, b] of nodes.entries()) {
							if (other > index && !apart(a.text, b.text))
								defects.push(`${a.label} / ${b.label}: labels overlap`);
							if (other !== index && !apart(a.text, b.dot))
								defects.push(`${a.label}: on the dot of ${b.label}`);
						}
					}
					const center = (box: DOMRect) => [box.left + box.width / 2, box.top + box.height / 2];
					for (const line of svg.querySelectorAll('line')) {
						const number = (name: string) => Number(line.getAttribute(name));
						const matrix = svg.getScreenCTM()!;
						const from = new DOMPoint(number('x1'), number('y1')).matrixTransform(matrix);
						const to = new DOMPoint(number('x2'), number('y2')).matrixTransform(matrix);
						for (const node of nodes) {
							const [x, y] = center(node.dot) as [number, number];
							const dx = to.x - from.x;
							const dy = to.y - from.y;
							const at = ((x - from.x) * dx + (y - from.y) * dy) / (dx * dx + dy * dy);
							if (at < 0.01 || at > 0.99) continue;
							const distance = Math.hypot(x - from.x - at * dx, y - from.y - at * dy);
							if (distance < 14) defects.push(`a link crosses ${node.label}`);
						}
					}
					return defects;
				});
			await expect.poll(measure, `${count} notes`).toEqual([]);
			results[count] = await measure();
			for (const theme of ['light', 'dark']) {
				await page.evaluate((value) => {
					document.documentElement.setAttribute('data-theme', value);
				}, theme);
				await page.screenshot({
					path: info.outputPath(`graph-labels-${count}-${theme}-${width}.png`)
				});
			}
			await page.keyboard.press('Escape');
			await expect(dialog).toBeHidden();
		}
		await info.attach('graph-labels.json', {
			body: JSON.stringify({ width, results }),
			contentType: 'application/json'
		});
	});
}
