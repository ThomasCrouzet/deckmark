import { expect, test, type Page } from '@playwright/test';
import { createFirstFile, resetAppState, switchToSource, writeSourceContent } from './helpers';

async function savedMarkdown(page: Page): Promise<string[]> {
	return page.evaluate(
		() =>
			new Promise<string[]>((resolve, reject) => {
				if (typeof indexedDB === 'undefined') {
					reject(new Error('IndexedDB is not available'));
					return;
				}
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const transaction = database.transaction('drafts');
					const rows = transaction.objectStore('drafts').getAll();
					rows.onerror = () => reject(rows.error);
					rows.onsuccess = () =>
						resolve(
							rows.result.map((row: { content: string }) => row.content.trim()).filter(Boolean)
						);
					transaction.oncomplete = () => database.close();
					transaction.onabort = () => {
						database.close();
						reject(transaction.error);
					};
				};
			})
	);
}

async function openVisualEditor(page: Page) {
	await resetAppState(page, { mode: 'wysiwyg' });
	await createFirstFile(page);
	await page.locator('button[data-mode="wysiwyg"]').click();
	await expect(page.locator('.ProseMirror')).toBeVisible({ timeout: 20_000 });
}

test.describe('Editor batch fixes', () => {
	test('#919 keeps text typed after a bare URL outside the link', async ({ page }) => {
		await resetAppState(page);
		await createFirstFile(page);
		await switchToSource(page);
		const source = page.locator('.cm-content').first();
		await source.click();
		await page.keyboard.press('ControlOrMeta+a');
		await page.keyboard.press('Delete');
		await page.keyboard.insertText('https://bare.example.invalid');
		await expect.poll(() => savedMarkdown(page)).toEqual(['https://bare.example.invalid']);
		await page.locator('button[data-mode="wysiwyg"]').click();
		const editor = page.locator('.ProseMirror');
		await expect(editor).toBeVisible({ timeout: 20_000 });
		await editor.locator('p').click();
		await page.keyboard.press('End');
		await page.keyboard.type('Q');
		await expect(editor).toContainText('https://bare.example.invalidQ');
		await expect.poll(() => savedMarkdown(page)).toEqual(['https://bare.example.invalidQ']);
	});

	test('#919 typing after a labeled link still extends that link', async ({ page }) => {
		await resetAppState(page);
		await createFirstFile(page);
		await switchToSource(page);
		const source = page.locator('.cm-content').first();
		await source.click();
		await page.keyboard.press('ControlOrMeta+a');
		await page.keyboard.press('Delete');
		await page.keyboard.insertText('[label](https://labeled.example.invalid)');
		await expect
			.poll(() => savedMarkdown(page))
			.toEqual(['[label](https://labeled.example.invalid)']);
		await page.locator('button[data-mode="wysiwyg"]').click();
		const editor = page.locator('.ProseMirror');
		await expect(editor).toBeVisible({ timeout: 20_000 });
		await editor.locator('p').click();
		await page.keyboard.press('End');
		await page.keyboard.type('s');
		await expect
			.poll(() => savedMarkdown(page))
			.toEqual(['[labels](https://labeled.example.invalid)']);
	});

	test('#893 empty image block does not serialize ratio as alt text', async ({ page }) => {
		await openVisualEditor(page);
		const editor = page.locator('.ProseMirror');
		await editor.click();
		await page.keyboard.type('/image');
		await expect(page.locator('.milkdown-slash-menu')).toBeVisible();
		await page.keyboard.press('Enter');
		await expect.poll(() => savedMarkdown(page)).toEqual([]);
		await switchToSource(page);
		const text = await page.locator('.cm-content').first().innerText();
		expect(text).not.toContain('![1.00]()');
		expect(text).not.toContain('![]()');
	});

	test('#893 real image without alt serializes with empty alt at default ratio', async ({
		page
	}) => {
		await openVisualEditor(page);
		const editor = page.locator('.ProseMirror');
		await editor.click();
		await page.keyboard.type('/image');
		await expect(page.locator('.milkdown-slash-menu')).toBeVisible();
		await page.keyboard.press('Enter');
		const input = page.locator('.milkdown-image-block .link-input-area').first();
		await expect(input).toBeVisible();
		await input.fill('data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==');
		await input.press('Enter');
		await expect(page.locator('.milkdown-image-block img').first()).toHaveAttribute(
			'src',
			'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
		);
		await expect
			.poll(() => savedMarkdown(page))
			.toEqual(['![](data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==)']);
		await switchToSource(page);
		const text = await page.locator('.cm-content').first().innerText();
		expect(text).not.toContain('![1.00]');
	});

	test('#892 divider from slash menu places the caret after it', async ({ page }) => {
		await openVisualEditor(page);
		const editor = page.locator('.ProseMirror');
		await editor.click();
		await page.keyboard.type('Intro paragraph.');
		await page.keyboard.press('Enter');
		await page.keyboard.type('/séparateur');
		await expect(page.locator('.milkdown-slash-menu')).toBeVisible();
		await page.keyboard.press('Enter');
		await expect(editor.locator('hr')).toHaveCount(1);
		await page.keyboard.type('after');
		await expect(editor.locator('p').last()).toHaveText('after');
		await expect.poll(() => savedMarkdown(page)).toEqual(['Intro paragraph.\n\n***\n\nafter']);
	});

	test('#901 Alt+F10 reaches the selection toolbar and Escape returns to the editor', async ({
		page
	}) => {
		await openVisualEditor(page);
		const editor = page.locator('.ProseMirror');
		await editor.click();
		await page.keyboard.type('hello world');
		await page.keyboard.press('Shift+Home');
		const toolbar = page.locator('.milkdown-toolbar');
		await expect(toolbar).toBeVisible();
		await expect(toolbar).toHaveAttribute('role', 'toolbar');
		await expect(toolbar).toHaveAttribute('aria-label', /mise en forme/);
		await page.keyboard.press('Alt+F10');
		await expect
			.poll(() =>
				page.evaluate(() => document.activeElement?.getAttribute('data-toolbar-item') ?? '')
			)
			.toBe('bold');
		await page.keyboard.press('ArrowRight');
		await expect
			.poll(() =>
				page.evaluate(() => document.activeElement?.getAttribute('data-toolbar-item') ?? '')
			)
			.toBe('italic');
		await page.keyboard.press('Escape');
		await expect
			.poll(() => page.evaluate(() => document.activeElement?.className ?? ''))
			.toContain('ProseMirror');
	});

	test('#900 table and block handles are named, keyboard reachable and at least 24 px', async ({
		page
	}) => {
		await openVisualEditor(page);
		const editor = page.locator('.ProseMirror');
		await editor.click();
		await page.keyboard.type('Intro');
		await page.keyboard.press('Enter');
		await page.keyboard.type('/tableau');
		await expect(page.locator('.milkdown-slash-menu')).toBeVisible();
		await page.keyboard.press('Enter');
		const table = page.locator('.milkdown-table-block');
		await expect(table.locator('th, td').first()).toBeVisible();
		const cell = table.locator('th, td').first();
		const lastCell = table.locator('th, td').last();
		await cell.click();
		await expect
			.poll(() => page.evaluate(() => document.activeElement?.className ?? ''))
			.toContain('ProseMirror');
		const addRow = table.locator('[data-role="x-line-drag-handle"] .add-button');
		const addColumn = table.locator('[data-role="y-line-drag-handle"] .add-button');
		await expect(addRow).toHaveAttribute('aria-label', 'Ajouter une ligne');
		await expect(addColumn).toHaveAttribute('aria-label', 'Ajouter une colonne');
		for (const control of [
			addRow,
			addColumn,
			table.locator('[data-role="row-drag-handle"]').first()
		]) {
			const box = await control.boundingBox();
			expect(box?.width ?? 0).toBeGreaterThanOrEqual(24);
			expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
		}
		await lastCell.click();
		const lastBox = await lastCell.boundingBox();
		expect(lastBox).toBeTruthy();
		await page.mouse.move(
			(lastBox?.x ?? 0) + (lastBox?.width ?? 0) / 2,
			(lastBox?.y ?? 0) + (lastBox?.height ?? 0) - 2
		);
		await expect(addRow).toBeVisible();
		await page.keyboard.press('Tab');
		await expect
			.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ''))
			.toBe('Ajouter une ligne');
		const rows = await table.locator('tr').count();
		await page.keyboard.press('Enter');
		await expect(table.locator('tr')).toHaveCount(rows + 1);
		const handle = page.locator('.milkdown-block-handle').first();
		const blockAdd = handle.locator('.operation-item').first();
		const dragIcon = handle.locator('.operation-item').nth(1);
		await expect(blockAdd).toHaveAttribute('role', 'button');
		await expect(blockAdd).toHaveAttribute('aria-label', /Ajouter un bloc/);
		const handleBox = await blockAdd.boundingBox();
		expect(handleBox?.width ?? 0).toBeGreaterThanOrEqual(24);
		expect(handleBox?.height ?? 0).toBeGreaterThanOrEqual(24);
		await expect(dragIcon).toHaveAttribute('aria-hidden', 'true');
		await expect(dragIcon).not.toHaveAttribute('role');
		await expect(dragIcon).not.toHaveAttribute('tabindex');

		await cell.click();
		await page.keyboard.press('Escape');
		await expect(handle).toHaveAttribute('data-show', 'false');
		await expect(blockAdd).toHaveAttribute('tabindex', '-1');
		await editor.locator('p').first().hover();
		await expect(handle).toHaveAttribute('data-show', 'true');
		await expect(blockAdd).toHaveAttribute('tabindex', '0');
		await expect
			.poll(() => page.evaluate(() => document.activeElement?.className ?? ''))
			.toContain('ProseMirror');
		await page.keyboard.press('Tab');
		await expect
			.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ''))
			.toBe('Ajouter un bloc');
		await page.keyboard.press('Enter');
		await expect(handle).toHaveAttribute('data-show', 'false');
	});

	test('#839 Escape then Tab releases focus like source mode', async ({ page }) => {
		await openVisualEditor(page);
		const editor = page.locator('.ProseMirror');
		await editor.click();
		await page.keyboard.type('alpha');
		await page.evaluate(() => {
			const skip = document.createElement('button');
			skip.tabIndex = -1;
			skip.textContent = 'skip';
			skip.dataset.fixASkip = 'true';
			document.querySelector('.mdsh-editor')?.after(skip);
		});
		await page.keyboard.press('Escape');
		await page.keyboard.press('Tab');
		await expect
			.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('.ProseMirror'))))
			.toBe(false);
		await expect
			.poll(() =>
				page.evaluate(() => document.activeElement?.getAttribute('data-fix-a-skip') ?? null)
			)
			.toBeNull();
		expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
		expect(await editor.innerText()).not.toContain('	');

		await editor.click();
		await page.keyboard.press('Escape');
		await page.keyboard.press('Shift+Tab');
		await expect
			.poll(() =>
				page.evaluate(() => {
					const active = document.activeElement;
					const content = document.querySelector('.ProseMirror');
					return Boolean(
						active &&
						active !== document.body &&
						active !== content &&
						content &&
						(active.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
					);
				})
			)
			.toBe(true);
		await expect
			.poll(() =>
				page.evaluate(() => document.activeElement?.getAttribute('data-fix-a-skip') ?? null)
			)
			.toBeNull();
		expect(await editor.innerText()).not.toContain('	');
	});

	test('the add row and add column lines stay thin while their buttons keep 24 px', async ({
		page
	}) => {
		await openVisualEditor(page);
		const editor = page.locator('.ProseMirror');
		await editor.click();
		await page.keyboard.type('Intro');
		await page.keyboard.press('Enter');
		await page.keyboard.type('/tableau');
		await expect(page.locator('.milkdown-slash-menu')).toBeVisible();
		await page.keyboard.press('Enter');
		const table = page.locator('.milkdown-table-block');
		const cell = table.locator('td').first();
		await expect(cell).toBeVisible();
		await cell.click();
		const box = (await cell.boundingBox())!;
		const lines = [
			// A row boundary shows the add row line, a column boundary the add column line.
			{ role: 'x-line-drag-handle', x: box.x + box.width / 2, y: box.y + box.height - 2 },
			{ role: 'y-line-drag-handle', x: box.x + box.width - 2, y: box.y + box.height / 2 }
		];
		for (const line of lines) {
			await page.mouse.move(line.x, line.y);
			const handle = table.locator(`[data-role="${line.role}"]`);
			await expect(handle).toBeVisible();
			const thin = await handle.evaluate((element, role) => {
				const rect = element.getBoundingClientRect();
				return role === 'x-line-drag-handle' ? rect.height : rect.width;
			}, line.role);
			// The painted Accent line must not grow into a band over a row or a column.
			expect(thin, line.role).toBeLessThanOrEqual(2);
			const button = (await handle.locator('.add-button').boundingBox())!;
			expect(button.width, line.role).toBeGreaterThanOrEqual(24);
			expect(button.height, line.role).toBeGreaterThanOrEqual(24);
		}
	});

	test('#900 Tab from a focused table control leaves that control', async ({ page }) => {
		await openVisualEditor(page);
		const editor = page.locator('.ProseMirror');
		await editor.click();
		await page.keyboard.type('Intro');
		await page.keyboard.press('Enter');
		await page.keyboard.type('/tableau');
		await expect(page.locator('.milkdown-slash-menu')).toBeVisible();
		await page.keyboard.press('Enter');
		const table = page.locator('.milkdown-table-block');
		const lastCell = table.locator('th, td').last();
		const addRow = table.locator('[data-role="x-line-drag-handle"] .add-button');
		await expect(lastCell).toBeVisible();
		await lastCell.click();
		const box = await lastCell.boundingBox();
		await page.mouse.move(
			(box?.x ?? 0) + (box?.width ?? 0) / 2,
			(box?.y ?? 0) + (box?.height ?? 0) - 2
		);
		await page.keyboard.press('Tab');
		await expect
			.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ''))
			.toBe('Ajouter une ligne');
		await expect(addRow).toBeFocused();
		await page.keyboard.press('Tab');
		await expect
			.poll(() => page.evaluate(() => document.activeElement === document.body))
			.toBe(false);
		await expect
			.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ''))
			.not.toBe('Ajouter une ligne');
	});

	test('#922 WYSIWYG Mermaid preview debounces typing and shares the diagram cache', async ({
		page
	}) => {
		await page.addInitScript(() => {
			const counters: Record<string, number> = {};
			(window as unknown as { __fixAEditorCounters: Record<string, number> }).__fixAEditorCounters =
				counters;
			(window as unknown as { __MDSH_EDITOR_PERF__: boolean }).__MDSH_EDITOR_PERF__ = true;
			window.addEventListener('deckmark:editor-perf', (event) => {
				const detail = (event as CustomEvent<{ kind: string; name?: string }>).detail;
				if (detail?.kind === 'counter' && detail.name) {
					counters[detail.name] = (counters[detail.name] ?? 0) + 1;
				}
			});
		});
		const mermaidStarts = () =>
			page.evaluate(
				() =>
					(window as unknown as { __fixAEditorCounters?: Record<string, number> })
						.__fixAEditorCounters?.['mermaid.start'] ?? 0
			);
		await resetAppState(page, { mode: 'source' });
		await createFirstFile(page);
		await writeSourceContent(page, '```mermaid\ngraph LR\nA-->B\n```\n\nNote');
		await expect
			.poll(() => savedMarkdown(page))
			.toEqual(['```mermaid\ngraph LR\nA-->B\n```\n\nNote']);
		await page.locator('button[data-mode="wysiwyg"]').click();
		const editor = page.locator('.ProseMirror');
		const block = editor.locator('.milkdown-code-block');
		await expect(block.locator('.mdsh-mermaid-svg svg')).toBeVisible({ timeout: 20_000 });
		// A language change updates the code block node and makes the CodeMirror view editable.
		await block.locator('.language-button').click();
		await block.locator('.language-list-item', { hasText: /^text$/ }).click();
		await expect(block.locator('.language-button')).toHaveText(/^\s*text\s*$/);
		await editor
			.locator('p')
			.filter({ hasText: /^Note$/ })
			.click();
		await page.keyboard.press('Control+z');
		await expect(block.locator('.language-button')).not.toHaveText(/^\s*text\s*$/);
		await expect(block.locator('.mdsh-mermaid-svg svg')).toBeVisible({ timeout: 20_000 });
		await block.locator('.preview-toggle-button').click();
		const code = block.locator('.cm-content');
		await code.click();
		await expect
			.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('.cm-editor'))))
			.toBe(true);
		const baseline = await mermaidStarts();
		await code.press('Control+End');
		await code.pressSequentially('B-->C', { delay: 20 });
		await expect.poll(() => code.innerText()).toContain('A-->BB-->C');
		await expect
			.poll(() => savedMarkdown(page))
			.toEqual(['```mermaid\ngraph LR\nA-->BB-->C\n```\n\nNote']);
		await expect.poll(() => mermaidStarts(), { timeout: 10_000 }).toBe(baseline + 1);
		expect(await mermaidStarts()).toBe(baseline + 1);
		const beforeRead = await mermaidStarts();
		await page.locator('button[data-mode="read"]').click();
		await expect(page.locator('.mdsh-preview .mermaid-block svg').first()).toBeVisible({
			timeout: 20_000
		});
		await expect.poll(() => mermaidStarts()).toBe(beforeRead);
	});

	test('#1017 a Mermaid block starts with its preview when its CodeMirror starts late', async ({
		page
	}) => {
		// Control the order instead of repeating the run. The code block view
		// creates its CodeMirror from an IntersectionObserver callback, and the
		// editor mounts read-only before it becomes editable. Hold that callback
		// until the editor has left the read-only window: the block then starts
		// its CodeMirror when the editor is already editable, the order that
		// made the #922 test fail in CI.
		await page.addInitScript(() => {
			const NativeObserver = window.IntersectionObserver;
			window.IntersectionObserver = class extends NativeObserver {
				constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
					super((entries, observer) => {
						const isCodeBlock = entries.some(
							(entry) =>
								entry.target instanceof Element && entry.target.closest('.milkdown-code-block')
						);
						if (!isCodeBlock) {
							callback(entries, observer);
							return;
						}
						const release = () => {
							const editor = document.querySelector('.ProseMirror');
							if (editor?.getAttribute('contenteditable') === 'true') {
								callback(entries, observer);
							} else {
								setTimeout(release, 20);
							}
						};
						release();
					}, options);
				}
			};
		});
		await resetAppState(page, { mode: 'source' });
		await createFirstFile(page);
		await writeSourceContent(page, '```mermaid\ngraph LR\nA-->B\n```\n\nNote');
		await expect
			.poll(() => savedMarkdown(page))
			.toEqual(['```mermaid\ngraph LR\nA-->B\n```\n\nNote']);
		await page.locator('button[data-mode="wysiwyg"]').click();
		const block = page.locator('.ProseMirror .milkdown-code-block');
		await expect(block.locator('.mdsh-mermaid-svg svg')).toBeVisible({ timeout: 20_000 });
		// The preview comes first: the code stays hidden until the user asks for
		// it, whatever the mount order was.
		await expect(block.locator('.codemirror-host')).toHaveClass(/hidden/);
		await block.locator('.preview-toggle-button').click();
		await expect(block.locator('.cm-content')).toBeVisible();
	});

	test('#1017 a Mermaid block written in the editor keeps its code visible while the user types', async ({
		page
	}) => {
		// This order was correct before #1017. The test refuses a correction that
		// starts each block with its preview, also a block that the user adds.
		await openVisualEditor(page);
		const editor = page.locator('.ProseMirror');
		await editor.click();
		await page.keyboard.type('```mermaid ');
		const block = editor.locator('.milkdown-code-block');
		const code = block.locator('.cm-content');
		await expect(code).toBeVisible();
		await expect(block.locator('.language-button')).toHaveText(/mermaid/i);
		await code.click();
		// The first letter starts the preview, and the pause lets it render.
		await page.keyboard.type('graph LR');
		await page.keyboard.press('Enter');
		await page.keyboard.type('A-->B');
		await expect(block.locator('.mdsh-mermaid-svg svg')).toBeVisible({ timeout: 20_000 });
		await expect(code).toBeVisible();
		await page.keyboard.type('C');
		await expect.poll(() => savedMarkdown(page)).toEqual(['```mermaid\ngraph LR\nA-->BC\n```']);
	});

	test('#1017 an empty Mermaid block of an opened note keeps its code visible while the user types', async ({
		page
	}) => {
		await resetAppState(page, { mode: 'source' });
		await createFirstFile(page);
		await writeSourceContent(page, '```mermaid\n```\n\nNote');
		await expect.poll(() => savedMarkdown(page)).toEqual(['```mermaid\n```\n\nNote']);
		await page.locator('button[data-mode="wysiwyg"]').click();
		const block = page.locator('.ProseMirror .milkdown-code-block');
		const code = block.locator('.cm-content');
		await code.click();
		await page.keyboard.type('graph LR');
		await page.keyboard.press('Enter');
		await page.keyboard.type('A-->B');
		await expect(block.locator('.mdsh-mermaid-svg svg')).toBeVisible({ timeout: 20_000 });
		await expect(code).toBeFocused();
		await expect(code).toBeVisible();
		// The block goes back to its preview when the caret leaves the code.
		await page.locator('.ProseMirror > p', { hasText: 'Note' }).click();
		await expect(code).toBeHidden();
		await expect
			.poll(() => savedMarkdown(page))
			.toEqual(['```mermaid\ngraph LR\nA-->B\n```\n\nNote']);
	});
});
