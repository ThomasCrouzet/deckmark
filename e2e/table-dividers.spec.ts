import { expect, test, type Locator, type Page } from '@playwright/test';
import { createFirstFile, resetAppState, writeSourceContent } from './helpers';

// User report on 4.0.2 (Edit mode, WYSIWYG, dark theme): the column
// separators are gone, and a selected row must be highlighted edge to edge.
// The inner cells draw a 1 px Line divider; the outer edge stays the table
// border. The selection overlay of a cell covers its divider, so the union
// of the overlays of a selected row is the row box.

const SOURCE =
	'# T\n\n| Name | Role | City |\n| --- | --- | --- |\n| Ada | Eng | Paris |\n| Bob | Ops | Lyon |\n';
const SHOTS = process.env.TABLE_SHOTS_DIR;

test.use({ colorScheme: 'dark' });

async function openTable(page: Page): Promise<void> {
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, SOURCE);
	await page.locator('button[data-mode="wysiwyg"]').click();
	await expect(page.locator('.ProseMirror td')).toHaveCount(6);
}

async function dividers(table: Locator) {
	return table.evaluate((element) => {
		const probe = document.createElement('span');
		probe.style.color = 'var(--color-line)';
		element.append(probe);
		const line = getComputedStyle(probe).color;
		probe.remove();
		return {
			line,
			rows: [...element.querySelectorAll('tr')].map((row) =>
				[...row.children].map((cell) => {
					const style = getComputedStyle(cell);
					return { width: style.borderLeftWidth, color: style.borderLeftColor };
				})
			)
		};
	});
}

function expectInnerDividers(result: Awaited<ReturnType<typeof dividers>>) {
	for (const row of result.rows) {
		expect(row[0]!.width).toBe('0px');
		for (const cell of row.slice(1)) {
			expect(cell.width).toBe('1px');
			expect(cell.color).toBe(result.line);
		}
	}
}

test('inner table cells draw a column divider in the editor and in Read mode', async ({
	page
}, info) => {
	await openTable(page);
	const editorTable = page.locator('.ProseMirror table.children');
	const editor = await dividers(editorTable);
	await page.locator('button[data-mode="read"]').click();
	const read = await dividers(page.locator('.mdsh-preview table'));
	await info.attach('table-dividers.json', {
		body: JSON.stringify({ editor, read }, null, 2),
		contentType: 'application/json'
	});
	if (SHOTS) await page.screenshot({ path: `${SHOTS}/${info.project.name}-read.png` });
	expectInnerDividers(editor);
	expectInnerDividers(read);
});

test('a row selected with its handle is highlighted edge to edge', async ({ page }, info) => {
	await openTable(page);
	const block = page.locator('.milkdown-table-block').first();
	await block.locator('td').first().hover();
	await block.locator('td').first().click();
	await block.locator('[data-role="row-drag-handle"]').first().click({ force: true });
	const table = page.locator('.ProseMirror table.children');
	await expect(table.locator('.selectedCell')).toHaveCount(3);
	const geometry = await table.evaluate((element) => {
		const cells = [...element.querySelectorAll('.selectedCell')] as HTMLElement[];
		const row = cells[0]!.closest('tr')!.getBoundingClientRect();
		const boxes = cells.map((cell) => {
			const rect = cell.getBoundingClientRect();
			const style = getComputedStyle(cell);
			const after = getComputedStyle(cell, '::after');
			const borderLeft = parseFloat(style.borderLeftWidth);
			const borderTop = parseFloat(style.borderTopWidth);
			const left = rect.left + borderLeft + parseFloat(after.left);
			const top = rect.top + borderTop + parseFloat(after.top);
			return {
				left,
				right: left + parseFloat(after.width),
				top,
				bottom: top + parseFloat(after.height),
				opacity: after.opacity
			};
		});
		return { row: { left: row.left, right: row.right }, boxes };
	});
	await info.attach('row-highlight.json', {
		body: JSON.stringify(geometry, null, 2),
		contentType: 'application/json'
	});
	if (SHOTS) await page.screenshot({ path: `${SHOTS}/${info.project.name}-row.png` });
	const { row, boxes } = geometry;
	expect(Math.abs(boxes[0]!.left - row.left)).toBeLessThanOrEqual(1);
	expect(Math.abs(boxes.at(-1)!.right - row.right)).toBeLessThanOrEqual(1);
	for (let index = 1; index < boxes.length; index += 1)
		expect(boxes[index]!.left).toBeLessThanOrEqual(boxes[index - 1]!.right + 0.5);
	for (const box of boxes) expect(box.opacity).toBe('0.6');
});
