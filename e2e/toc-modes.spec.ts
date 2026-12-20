import { expect, test } from '@playwright/test';
import {
	createFirstFile,
	openPalette,
	resetAppState,
	switchToSource,
	writeSourceContent
} from './helpers';

const fixture = [
	'---\ntitle: Outline fixture\n---',
	'# First',
	'```md\n# Hidden example\n```',
	...Array.from({ length: 30 }, (_, index) => `Paragraph ${index}.`),
	'## Repeated',
	'### Third',
	'#### Fourth',
	'##### Fifth',
	'###### Last',
	'## Repeated'
].join('\n\n');

test('the persistent outline navigates and updates in every document mode', async ({
	page
}, testInfo) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, fixture);
	const toc = page.locator('.mdsh-toc-col nav');

	for (const mode of ['source', 'wysiwyg', 'read']) {
		await page.locator(`button[data-mode="${mode}"]`).click();
		await expect(toc).toBeVisible();
		await expect(toc.getByRole('button')).toHaveCount(7);
		await expect(toc).not.toContainText('Hidden example');
		await toc.getByRole('button', { name: 'Last', exact: true }).click();
		await expect(page.locator(`button[data-mode="${mode}"]`)).toHaveAttribute(
			'aria-checked',
			'true'
		);
		if (mode === 'source') {
			await expect(page.locator('.cm-content')).toBeFocused();
			await expect(toc.getByRole('button', { name: 'Last', exact: true })).toHaveAttribute(
				'aria-current',
				'location'
			);
			await page.keyboard.press('Home');
			await page.keyboard.press('End');
			await page.keyboard.type(' updated');
			await expect(toc.getByRole('button', { name: 'Last updated', exact: true })).toBeVisible();
			await page.keyboard.press('ControlOrMeta+z');
			await expect(toc.getByRole('button', { name: 'Last', exact: true })).toBeVisible();
		} else {
			const heading = page.locator(mode === 'read' ? '.mdsh-preview h6' : '.ProseMirror h6');
			await expect(heading).toBeInViewport();
			if (mode === 'wysiwyg') {
				await expect(page.locator('.ProseMirror')).toBeFocused();
				await page.keyboard.insertText('Edited ');
				await expect(toc.getByRole('button', { name: 'Edited Last', exact: true })).toBeVisible();
				// The visual editor applies a synthetic text input to its state on a
				// deferred DOM read, and the outline reads the DOM. Wait until the
				// editor state holds the edit, so the undo below has a history step
				// to apply. The e2e build exposes the view for this check.
				await expect
					.poll(() =>
						page.evaluate(() => {
							const view = (
								window as unknown as {
									__MDSH_EDITOR_VIEW__?: { state: { doc: { textContent: string } } };
								}
							).__MDSH_EDITOR_VIEW__;
							return view?.state.doc.textContent ?? '';
						})
					)
					.toContain('Edited Last');
				await page.keyboard.press('ControlOrMeta+z');
				// Every later mode lists this heading from the document projection, and
				// the next iteration clicks the entry by its exact name. Wait for the undo
				// to reach the outline, so a lost undo cannot leave the read outline
				// without "Last" and turn that click into a 30 s wait.
				await expect(toc.getByRole('button', { name: 'Last', exact: true })).toBeVisible();
			}
		}
		await testInfo.attach(`outline-${mode}`, {
			body: await page.screenshot(),
			contentType: 'image/png'
		});
	}
	await writeSourceContent(page, 'No headings remain.');
	await expect(page.locator('.mdsh-toc-col')).toBeHidden();
	await writeSourceContent(page, '# New heading');
	await expect(toc.getByRole('button', { name: 'New heading' })).toBeVisible();
	await page.reload();
	await expect(toc.getByRole('button', { name: 'New heading' })).toBeVisible();
	await page.setViewportSize({ width: 800, height: 900 });
	await expect(toc).toBeHidden();
	await testInfo.attach('outline-fixture', { body: fixture, contentType: 'text/markdown' });
});

test('keeps a long outline reachable and honors focus and visibility preferences', async ({
	page
}, testInfo) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await resetAppState(page);
	const longFixture = Array.from(
		{ length: 300 },
		(_, index) => `## Section ${index + 1}\n\nParagraph ${index + 1}.`
	).join('\n\n');
	// Import the note as a file. Typed text goes through the native
	// contenteditable insertion, which used most of the 30 s budget on WebKit.
	await page.locator('input[type=file][accept*="text/markdown"]').setInputFiles({
		name: 'Long outline.md',
		mimeType: 'text/markdown',
		buffer: Buffer.from(longFixture)
	});
	await page.getByRole('button', { name: 'Fermer le bilan d’import', exact: true }).click();
	await expect(page.locator('.cm-content')).toBeVisible();
	const toc = page.locator('.mdsh-toc-col nav');
	await expect(toc.getByRole('button')).toHaveCount(300);
	const last = toc.getByRole('button', { name: 'Section 300', exact: true });
	await last.click();
	await expect(last).toBeInViewport();
	await expect(last).toHaveAttribute('aria-current', 'location');
	await page.keyboard.press('ControlOrMeta+Home');
	await expect(toc.getByRole('button', { name: 'Section 1', exact: true })).toHaveAttribute(
		'aria-current',
		'location'
	);
	// The outline toggles through its command, not through a global shortcut.
	await openPalette(page);
	await page.getByRole('combobox').fill('Masquer la table des matières');
	await page.getByRole('option').first().click();
	await expect(page.locator('.mdsh-toc-col')).toHaveCount(0);
	await page.reload();
	await expect(page.locator('.cm-content')).toBeVisible();
	await expect(page.locator('.mdsh-toc-col')).toHaveCount(0);
	await openPalette(page);
	await page.getByRole('combobox').fill('Afficher la table des matières');
	await page.getByRole('option').first().click();
	await expect(toc).toBeVisible();
	await page.locator('button[data-mode="read"]').click();
	await expect(toc.getByRole('button')).toHaveCount(300);
	await last.click();
	await expect(page.locator('.mdsh-preview h2').last()).toBeInViewport();
	await expect(last).toBeInViewport();
	await testInfo.attach('long-outline', {
		body: await page.screenshot(),
		contentType: 'image/png'
	});
	await testInfo.attach('long-outline-fixture', {
		body: longFixture,
		contentType: 'text/markdown'
	});
});

test('navigates beyond heading 300 with a complete source and read outline', async ({
	page
}, info) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await resetAppState(page);
	await createFirstFile(page);
	const source = Array.from(
		{ length: 1000 },
		(_, index) => `## Complete ${index + 1}\n\nParagraph ${index + 1}.`
	).join('\n\n');
	await page.evaluate(
		(content) =>
			new Promise<void>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const transaction = database.transaction('drafts', 'readwrite');
					const store = transaction.objectStore('drafts');
					const rows = store.getAll();
					rows.onsuccess = () => {
						const row = rows.result[0];
						if (!row) {
							transaction.abort();
							return;
						}
						store.put({ ...row, content, updatedAt: Date.now() });
					};
					transaction.oncomplete = () => {
						database.close();
						resolve();
					};
					transaction.onabort = () => {
						database.close();
						reject(transaction.error ?? new Error('Fixture transaction aborted'));
					};
				};
			}),
		source
	);
	await page.reload();
	await switchToSource(page);
	const toc = page.locator('.mdsh-toc-col nav');
	for (const mode of ['source', 'read']) {
		await page.locator(`button[data-mode="${mode}"]`).click();
		await expect(toc.getByRole('button')).toHaveCount(1000);
		await toc.getByRole('button', { name: 'Complete 900', exact: true }).click();
		if (mode === 'source') {
			await expect(page.locator('.cm-content')).toBeFocused();
			await expect(toc.getByRole('button', { name: 'Complete 900', exact: true })).toHaveAttribute(
				'aria-current',
				'location'
			);
		} else await expect(page.locator('.mdsh-preview h2').nth(899)).toBeInViewport();
	}
	await info.attach('complete-outline.md', { body: source, contentType: 'text/markdown' });
});

test('navigates with one click after a render replaces the heading nodes', async ({
	page
}, testInfo) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await resetAppState(page);
	await createFirstFile(page);
	const fixture = Array.from(
		{ length: 40 },
		(_, index) => `## Section ${index + 1}\n\nParagraph ${index + 1} with enough text.`
	).join('\n\n');
	await writeSourceContent(page, fixture);
	await page.locator('button[data-mode="read"]').click();
	const toc = page.locator('.mdsh-toc-col nav');
	await expect(toc.getByRole('button')).toHaveCount(40);
	const scroller = page.locator('.mdsh-read');
	await scroller.evaluate((element) => (element.scrollTop = element.scrollHeight));
	await expect
		.poll(() => scroller.evaluate((element) => Math.round(element.scrollTop)))
		.toBeGreaterThan(1000);

	// Replace the heading nodes without waiting for the 120 ms outline refresh.
	// This matches a rendered document update: the stored heading elements become
	// detached. A click in the same frame must still find the new node.
	await page.evaluate(() => {
		const root = document.querySelector('.mdsh-preview');
		root?.querySelectorAll('h2').forEach((heading) => heading.replaceWith(heading.cloneNode(true)));
		document.querySelectorAll<HTMLButtonElement>('.mdsh-toc button')[1]?.click();
	});

	await expect(page.locator('.mdsh-preview h2').nth(1)).toBeInViewport();
	await expect(toc.getByRole('button', { name: 'Section 2', exact: true })).toHaveAttribute(
		'aria-current',
		'location'
	);
	await testInfo.attach('outline-stale-node', {
		body: await page.screenshot(),
		contentType: 'image/png'
	});
});

test('navigates with one click from the document outline after a render', async ({
	page
}, testInfo) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await resetAppState(page);
	await createFirstFile(page);
	const fixture = Array.from(
		{ length: 40 },
		(_, index) => `## Section ${index + 1}\n\nParagraph ${index + 1} with enough text.`
	).join('\n\n');
	await writeSourceContent(page, fixture);
	await page.locator('button[data-mode="read"]').click();
	await expect(page.locator('.mdsh-preview h2')).toHaveCount(40);
	await openPalette(page);
	await page.getByRole('combobox').fill('Plan du document');
	await page.keyboard.press('Enter');
	const outline = page.locator('[data-document-navigation]');
	await expect(outline.getByRole('button')).toHaveCount(41);
	const scroller = page.locator('.mdsh-read');
	await scroller.evaluate((element) => (element.scrollTop = element.scrollHeight));
	await expect
		.poll(() => scroller.evaluate((element) => Math.round(element.scrollTop)))
		.toBeGreaterThan(1000);

	await page.evaluate(() => {
		const root = document.querySelector('.mdsh-preview');
		root?.querySelectorAll('h2').forEach((heading) => heading.replaceWith(heading.cloneNode(true)));
		document
			.querySelectorAll<HTMLButtonElement>('[data-document-navigation] nav button')[1]
			?.click();
	});

	await expect(page.locator('.mdsh-preview h2').nth(1)).toBeInViewport();
	await expect(outline).toHaveCount(0);
	await testInfo.attach('outline-panel-stale-node', {
		body: await page.screenshot(),
		contentType: 'image/png'
	});
});
