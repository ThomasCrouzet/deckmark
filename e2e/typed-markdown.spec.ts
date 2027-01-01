import { expect, test, type Page } from '@playwright/test';
import { createFirstFile, resetAppState, writeSourceContent } from './helpers';

// resetAppState sets the mode and the locale before the first app boot.
test.use({ storageState: { cookies: [], origins: [] } });

/** Read the note from IndexedDB, so the tests check the saved bytes. */
async function savedNote(page: Page): Promise<string> {
	return page.evaluate(
		() =>
			new Promise<string>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const rows = database.transaction('drafts').objectStore('drafts').getAll();
					rows.onerror = () => {
						database.close();
						reject(rows.error);
					};
					rows.onsuccess = () => {
						database.close();
						const row = rows.result.find((item) => item.open !== false);
						if (typeof row?.content !== 'string') reject(new Error('Missing note content'));
						else resolve(row.content.trim());
					};
				};
			})
	);
}

async function expectSaved(page: Page, note: string) {
	await expect.poll(() => savedNote(page), { intervals: [100] }).toBe(note);
}

/** Open a note in Edit mode. An empty source gives an empty paragraph. */
async function openInEdit(page: Page, source: string) {
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, source);
	await page.locator('button[data-mode="wysiwyg"]').click();
	await expect(page.locator('.ProseMirror')).toBeVisible({ timeout: 20_000 });
}

/** Put the caret at the end of the block that holds `text`, or in the empty note. */
async function caretAfter(page: Page, text: string) {
	const editor = page.locator('.ProseMirror');
	if (!text) {
		await editor.click();
		return;
	}
	await editor.getByText(text, { exact: true }).first().click();
	await page.keyboard.press('End');
}

const forms = [
	{ text: '**bold**', selector: 'strong', shown: 'bold' },
	{ text: '*soft*', selector: 'em', shown: 'soft' },
	{ text: '`code`', selector: 'code', shown: 'code' },
	{ text: '~~gone~~', selector: 'del', shown: 'gone' }
];

const table = (cell: string) => `| Head | Other |\n| --- | --- |\n| ${cell} | Last |`;

const places = [
	{ name: 'an empty paragraph', anchor: '', note: (text: string) => text },
	{ name: 'a paragraph with text', anchor: 'Start', note: (text: string) => text },
	{ name: 'a heading', anchor: 'Title', note: (text: string) => `## ${text}` },
	{ name: 'a list item', anchor: 'Item', note: (text: string) => `* ${text}` },
	{ name: 'a table cell', anchor: 'Cell', note: table }
];

test.describe('#1032 text inserted in one event', () => {
	// Two forms for each test keep one test short on a slow runner.
	const cases = places.flatMap((place) =>
		[forms.slice(0, 2), forms.slice(2)].map((pair) => ({ ...place, pair }))
	);
	for (const { name, anchor, note, pair } of cases) {
		const label = pair.map((form) => form.text).join(' and ');
		test(`keeps all the text with ${label} in ${name}, with undo and redo`, async ({ page }) => {
			const source = note(anchor);
			await openInEdit(page, source);
			await caretAfter(page, anchor);
			const editor = page.locator('.ProseMirror');
			const lead = anchor ? `${anchor} ` : '';
			for (const form of pair) {
				// One input event carries the whole string.
				await page.keyboard.insertText(`${anchor ? ' ' : ''}important text and ${form.text}`);
				const mark = editor.locator(form.selector);
				await expect(mark).toHaveText(form.shown);
				await expect(editor).toContainText(`${lead}important text and ${form.shown}`);
				const expected = note(`${lead}important text and ${form.text}`);
				await expectSaved(page, expected);

				await page.keyboard.press('ControlOrMeta+z');
				await expect(mark).toHaveCount(0);
				await expectSaved(page, source);
				await page.keyboard.press('ControlOrMeta+Shift+z');
				await expect(mark).toHaveText(form.shown);
				await expectSaved(page, expected);
				await page.keyboard.press('ControlOrMeta+z');
				await expect(mark).toHaveCount(0);
			}
		});
	}

	const others = [
		{ text: 'see __strong__', saved: 'see __strong__', selector: 'strong', shown: 'strong' },
		{ text: 'see _soft_', saved: 'see _soft_', selector: 'em', shown: 'soft' },
		{ text: 'see ~gone~', saved: 'see ~~gone~~', selector: 'del', shown: 'gone' },
		{
			text: 'see [[Other note|label]]',
			saved: 'see [[Other note|label]]',
			selector: '[data-mdsh-wiki-link]',
			shown: '[[Other note|label]]'
		},
		{ text: 'sum $a+b$', saved: 'sum $a+b$', selector: '[data-type="math_inline"]', shown: null }
	];
	for (const { text, saved, selector, shown } of others) {
		test(`keeps all the text before ${text.split(' ')[1]}`, async ({ page }) => {
			await openInEdit(page, 'Start');
			await caretAfter(page, 'Start');
			await page.keyboard.insertText(` important, ${text}`);
			const inserted = page.locator('.ProseMirror').locator(selector);
			await expect(inserted).toHaveCount(1);
			if (shown) await expect(inserted).toHaveText(shown);
			await expectSaved(page, `Start important, ${saved}`);
			await page.keyboard.press('ControlOrMeta+z');
			await expectSaved(page, 'Start');
			await page.keyboard.press('ControlOrMeta+Shift+z');
			await expectSaved(page, `Start important, ${saved}`);
		});
	}

	test('replaces a selection with all the text', async ({ page }) => {
		await openInEdit(page, 'Start');
		await page.locator('.ProseMirror p').dblclick();
		await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('Start');
		await page.keyboard.insertText('important text and **bold**');
		await expectSaved(page, 'important text and **bold**');
		await page.keyboard.press('ControlOrMeta+z');
		await expectSaved(page, 'Start');
	});

	test('keeps a closed mark of more than 500 characters', async ({ page }) => {
		const words = 'word '.repeat(120).trim();
		await openInEdit(page, 'Start');
		await caretAfter(page, 'Start');
		await page.keyboard.insertText(` **${words}**`);
		await expect(page.locator('.ProseMirror')).toContainText(words);
		await expect.poll(() => savedNote(page)).toContain(words);
	});

	test('Backspace after the insertion gives the literal text back', async ({ page }) => {
		await openInEdit(page, 'Start');
		await caretAfter(page, 'Start');
		await page.keyboard.insertText(' important text and **bold**');
		await expect(page.locator('.ProseMirror strong')).toHaveText('bold');
		await page.keyboard.press('Backspace');
		await expect(page.locator('.ProseMirror p')).toHaveText('Start important text and **bold**');
	});

	test('keeps inserted text literal in a code block', async ({ page }) => {
		await openInEdit(page, '```text\nline\n```');
		await page.locator('.ProseMirror .cm-line').first().click();
		await page.keyboard.press('End');
		await page.keyboard.insertText(' important **bold**');
		await expectSaved(page, '```text\nline important **bold**\n```');
	});

	test('keeps the marks when the text arrives one character at a time', async ({ page }) => {
		await openInEdit(page, '');
		await caretAfter(page, '');
		const typed = 'a **bold** b *soft* c `code` d ~~gone~~ e $x+y$ f';
		await page.keyboard.type(typed);
		await expectSaved(page, typed);
		for (const { selector, shown } of forms)
			await expect(page.locator('.ProseMirror').locator(selector)).toHaveText(shown);
	});

	test('keeps composed text that ends with a mark', async ({ page, browserName }) => {
		test.skip(browserName !== 'chromium', 'Only the Chromium protocol drives a composition.');
		await openInEdit(page, 'Start');
		await caretAfter(page, 'Start');
		const cdp = await page.context().newCDPSession(page);
		for (const text of [' に', ' にほ', ' にほん **太字**'])
			await cdp.send('Input.imeSetComposition', {
				text,
				selectionStart: text.length,
				selectionEnd: text.length
			});
		await cdp.send('Input.insertText', { text: ' にほん **太字**' });
		await expect(page.locator('.ProseMirror strong')).toHaveText('太字');
		await expectSaved(page, 'Start にほん **太字**');
	});
});
