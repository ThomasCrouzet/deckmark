import { expect, test, type Page } from '@playwright/test';
import { createFirstFile, resetAppState, writeSourceContent } from './helpers';
import { editSentence, placeCaretBefore, selectText } from './source-fidelity-harness';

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

test.describe('#1034 links and URLs typed in Edit mode', () => {
	/** Read the links of a view as `label -> target`. Bold text splits one link in two. */
	const linksIn = (page: Page, root: string) =>
		page.locator(`${root} a[href]:not(.heading-anchor)`).evaluateAll((links) => {
			const found: { label: string; href: string; block: Element | null }[] = [];
			for (const link of links) {
				const href = link.getAttribute('href') ?? '';
				const block = link.closest('p, li, td, th, h1, h2, h3, h4, h5, h6');
				const previous = found.at(-1);
				if (previous?.href === href && previous.block === block) previous.label += link.textContent;
				else found.push({ label: link.textContent ?? '', href, block });
			}
			return found.map(({ label, href }) => `${label} -> ${href}`);
		});

	/** Check the saved bytes, then Source, Read and Edit, then the bytes again. */
	async function expectRoundTrip(page: Page, note: string, links: string[]) {
		await expectSaved(page, note);
		await expect.poll(() => linksIn(page, '.ProseMirror')).toEqual(links);
		await page.locator('button[data-mode="source"]').click();
		await expect(page.locator('.cm-content').first()).toHaveText(note.replaceAll('\n', ''));
		await page.locator('button[data-mode="read"]').click();
		await expect.poll(() => linksIn(page, '.mdsh-preview')).toEqual(links);
		await page.locator('button[data-mode="wysiwyg"]').click();
		await expect.poll(() => linksIn(page, '.ProseMirror')).toEqual(links);
		await page.keyboard.press('ControlOrMeta+End');
		await page.locator('.ProseMirror').click();
		await page.keyboard.press('ControlOrMeta+End');
		await page.keyboard.type(' ok');
		await expectSaved(page, `${note} ok`);
	}

	const cases = [
		{ typed: 'see [site](https://a.fr) end', links: ['site -> https://a.fr'] },
		{
			typed: 'see [wiki](https://a.fr/Foo_(bar)_baz?q=a_b&r=_c_#d_e) end',
			links: ['wiki -> https://a.fr/Foo_(bar)_baz?q=a_b&r=_c_#d_e']
		},
		{ typed: 'see [note](./_my_/other.md) end', links: ['note -> ./_my_/other.md'] },
		{ typed: 'https://z.fr', links: ['https://z.fr -> https://z.fr'] },
		{ typed: 'see [**bold** text](https://a.fr) end', links: ['bold text -> https://a.fr'] },
		{ typed: 'see [`code`](https://a.fr) end', links: ['code -> https://a.fr'] },
		{ typed: 'see [site](https://a.fr "A title") end', links: ['site -> https://a.fr'] },
		{ typed: 'see https://a.fr, end', links: ['https://a.fr -> https://a.fr'] },
		{
			typed: 'see https://a.fr/_x_/a_b_c?q=*1*&r=$2$&s=~3~4 end',
			links: ['https://a.fr/_x_/a_b_c?q=*1*&r=$2$&s=~3~4'].map((url) => `${url} -> ${url}`)
		},
		{
			typed: 'see (https://a.fr/Foo_(bar)). end',
			links: ['https://a.fr/Foo_(bar) -> https://a.fr/Foo_(bar)']
		},
		{ typed: 'see https://a.fr/x_ end', links: ['https://a.fr/x -> https://a.fr/x'] },
		{
			typed: 'see http://localhost:3000/x end',
			links: ['http://localhost:3000/x -> http://localhost:3000/x']
		},
		{ typed: 'see www.a.fr/x_y end', links: ['www.a.fr/x_y -> http://www.a.fr/x_y'] },
		{ typed: 'see me_too@a.fr end', links: ['me_too@a.fr -> mailto:me_too@a.fr'] },
		{
			typed: '**https://a.fr** and *www.a.fr* end',
			links: ['https://a.fr -> https://a.fr', 'www.a.fr -> http://www.a.fr']
		}
	];
	// Each case is one paragraph. Four paragraphs for each test keep the suite short.
	for (let start = 0; start < cases.length; start += 4) {
		const group = cases.slice(start, start + 4);
		const last = start + group.length;
		test(`saves typed links and URLs as they were typed, ${start + 1} to ${last}`, async ({
			page
		}) => {
			await openInEdit(page, '');
			await caretAfter(page, '');
			for (const [index, { typed }] of group.entries()) {
				if (index > 0) await page.keyboard.press('Enter');
				await page.keyboard.type(typed);
			}
			await expectRoundTrip(
				page,
				group.map(({ typed }) => typed).join('\n\n'),
				group.flatMap(({ links }) => links)
			);
		});
	}

	test('saves a typed ftp address as it was typed', async ({ page }) => {
		const note = 'see ftp://a.fr/x end';
		await openInEdit(page, '');
		await caretAfter(page, '');
		await page.keyboard.type(note);
		await expectSaved(page, note);
		// Read links this scheme. Edit follows the GFM rule, which has only http and https.
		expect(await linksIn(page, '.ProseMirror')).toEqual([]);
		await page.locator('button[data-mode="read"]').click();
		await expect
			.poll(() => linksIn(page, '.mdsh-preview'))
			.toEqual(['ftp://a.fr/x -> ftp://a.fr/x']);
	});

	test('saves a link and a URL that arrive in one event', async ({ page }) => {
		await openInEdit(page, 'Start');
		await caretAfter(page, 'Start');
		await page.keyboard.insertText(' https://b.fr/a_b and [site](https://a.fr/c_d)');
		await page.keyboard.type(' end');
		await expectRoundTrip(page, 'Start https://b.fr/a_b and [site](https://a.fr/c_d) end', [
			'https://b.fr/a_b -> https://b.fr/a_b',
			'site -> https://a.fr/c_d'
		]);
	});

	for (const { name, anchor, note } of places.filter((place) => place.anchor)) {
		test(`saves a link and a URL typed in ${name}`, async ({ page }) => {
			const typed = ' [site](https://a.fr) https://b.fr/x_y';
			await openInEdit(page, note(anchor));
			await caretAfter(page, anchor);
			await page.keyboard.type(typed);
			await expectSaved(page, note(`${anchor}${typed}`));
			await expect
				.poll(() => linksIn(page, '.ProseMirror'))
				.toEqual(['site -> https://a.fr', 'https://b.fr/x_y -> https://b.fr/x_y']);
		});
	}

	test('keeps a typed URL correct through edits, a split, undo and redo', async ({ page }) => {
		await openInEdit(page, '');
		await caretAfter(page, '');
		await page.keyboard.type('https://a.frx');
		await page.keyboard.press('Backspace');
		await expectSaved(page, 'https://a.fr');
		await page.keyboard.type('/ab');
		await page.keyboard.press('ArrowLeft');
		await page.keyboard.press('Enter');
		await expectSaved(page, 'https://a.fr/a\n\nb');
		await page.keyboard.press('Backspace');
		await expectSaved(page, 'https://a.fr/ab');
		await expect
			.poll(() => linksIn(page, '.ProseMirror'))
			.toEqual(['https://a.fr/ab -> https://a.fr/ab']);
		// Redo with nothing left to redo runs undo, so count the steps.
		const editor = page.locator('.ProseMirror');
		let steps = 0;
		while ((await editor.textContent()) !== '' && steps < 20) {
			await page.keyboard.press('ControlOrMeta+z');
			steps += 1;
		}
		await expectSaved(page, '');
		for (let step = 0; step < steps; step += 1) await page.keyboard.press('ControlOrMeta+Shift+z');
		await expectSaved(page, 'https://a.fr/ab');
	});

	const literals = [
		{
			typed: 'a [b] and [c](d e) and \\[f](g)',
			saved: 'a \\[b] and \\[c]\\(d e) and \\\\\\[f]\\(g)'
		},
		{ typed: 'a *b and c_d and _e and `f', saved: 'a \\*b and c_d and \\_e and \\`f' },
		{ typed: '![a](b.png) end', saved: '!\\[a]\\(b.png) end' }
	];
	for (const { typed, saved } of literals) {
		test(`keeps the escapes of ${typed}`, async ({ page }) => {
			await openInEdit(page, '');
			await caretAfter(page, '');
			await page.keyboard.type(typed);
			await expectSaved(page, saved);
			await page.locator('button[data-mode="read"]').click();
			await expect(page.locator('.mdsh-preview')).toHaveText(typed);
			expect(await linksIn(page, '.mdsh-preview')).toEqual([]);
		});
	}

	for (const mark of ['[site](https://a.fr)', '**bold**'])
		test(`keeps a plain space when a save lands after ${mark}`, async ({ page }) => {
			await openInEdit(page, '');
			await caretAfter(page, '');
			await page.keyboard.type(`see ${mark} `);
			await expect.poll(() => savedNote(page)).toContain(mark);
			// The save delay is 400 ms. Let the note rest with the space at its end.
			await page.waitForTimeout(900);
			await page.keyboard.type('end');
			await expectSaved(page, `see ${mark} end`);
		});

	test('keeps an escaped URL as text, with its source bytes', async ({ page }) => {
		const source = String.raw`Literal https\://a.fr www\.b.fr me\@c.fr [x](https\://d.fr) here`;
		await openInEdit(page, source);
		const links = ['x -> https://d.fr'];
		await expect.poll(() => linksIn(page, '.ProseMirror')).toEqual(links);
		await page.getByText('Literal').click();
		await page.keyboard.press('End');
		await page.keyboard.type(' and https://e.fr');
		await expectSaved(page, `${source} and https://e.fr`);
		await page.locator('button[data-mode="read"]').click();
		await expect
			.poll(() => linksIn(page, '.mdsh-preview'))
			.toEqual([...links, 'https://e.fr -> https://e.fr']);
	});

	test('keeps the angle brackets that an address needs', async ({ page }) => {
		const source =
			'Tom<tom@b.fr> <a@b.fr>x <a@b.fr>.fr <me@a.b1> see<https://a.fr>suite (<c@d.fr>) word';
		await openInEdit(page, source);
		await editSentence(page, 'word', 'last');
		// A new mark writes the complete paragraph again.
		await selectText(page, page.locator('.ProseMirror'), 'last');
		await page.keyboard.press('ControlOrMeta+b');
		await expect.poll(() => savedNote(page)).toContain('**last**');
		const note = await savedNote(page);
		for (const address of source.split(' ').slice(0, 5)) expect(note).toContain(address);
		const links = [
			'tom@b.fr -> mailto:tom@b.fr',
			'a@b.fr -> mailto:a@b.fr',
			'a@b.fr -> mailto:a@b.fr',
			'me@a.b1 -> mailto:me@a.b1',
			'https://a.fr -> https://a.fr',
			'c@d.fr -> mailto:c@d.fr'
		];
		await page.locator('button[data-mode="source"]').click();
		await page.locator('button[data-mode="wysiwyg"]').click();
		await expect.poll(() => linksIn(page, '.ProseMirror').then((all) => all.length)).toBe(5);
		const shown = await page
			.locator('.ProseMirror a[href]')
			.evaluateAll((all) => all.map((a) => `${a.textContent} -> ${a.getAttribute('href')}`));
		expect(shown).toEqual(links);
	});

	test('keeps a URL as text after the user removes its link', async ({ page }) => {
		await openInEdit(page, '');
		await caretAfter(page, '');
		await page.keyboard.type('see https://a.fr');
		await page.locator('.ProseMirror a').hover();
		await page.locator('.milkdown-link-preview .link-remove-button').click();
		await expectSaved(page, String.raw`see https\://a.fr`);
		await page.locator('.ProseMirror p').click();
		await page.keyboard.press('End');
		await page.keyboard.type(' end');
		await expectSaved(page, String.raw`see https\://a.fr end`);
	});

	test('keeps a URL and a link literal in code', async ({ page }) => {
		await openInEdit(page, '');
		await caretAfter(page, '');
		await page.keyboard.type('a `https://a.fr [b](c)` d');
		await expectSaved(page, 'a `https://a.fr [b](c)` d');
		expect(await linksIn(page, '.ProseMirror')).toEqual([]);
	});

	// The serializer uses U+FDD0 to U+FDEF for itself. A note can hold them too.
	test('keeps the reserved characters that a note already holds', async ({ page }) => {
		const blocks = [
			'Alpha [site](https://a.fr/x_(y)?a=1&b=2) \uFDD0\uFDE7 end.',
			'Bravo https\\://b.fr and \uFDEF `\uFDDA` end.',
			'Charlie www.c.fr and [\uFDE1](https://c.fr/\uFDE2?a&b) end.',
			'Delta end.'
		];
		await openInEdit(page, blocks.join('\n\n'));
		const editor = page.locator('.ProseMirror');
		const shown = ['\uFDD0\uFDE7', '\uFDEF \uFDDA', '\uFDE1', 'Delta'];
		for (const [index, text] of shown.entries())
			await expect(editor.locator('> p').nth(index)).toContainText(text);
		// The last block first: an edit elsewhere. Then an edit in each block.
		for (const index of [3, 2, 1, 0]) {
			await editSentence(page, blocks[index]!.split(' ')[0]!, `Edited${index}`);
			blocks[index] = blocks[index]!.replace(/^\w+/, `Edited${index}`);
			await expectSaved(page, blocks.join('\n\n'));
		}
		// A new block type makes the serializer write the block again.
		await placeCaretBefore(page, 'Edited0');
		await page.keyboard.type('## ');
		await expect(editor.locator('h2')).toContainText('Edited0');
		blocks[0] = `## ${blocks[0]}`;
		await expectSaved(page, blocks.join('\n\n'));
	});

	test('keeps reserved characters typed beside links', async ({ page }) => {
		await openInEdit(page, '');
		await caretAfter(page, '');
		await page.keyboard.insertText('\uFDD0 \uFDEF ');
		await page.keyboard.type('[a](https://a.fr/(b)?c&d) www.a.fr/?c&d end');
		await expectSaved(page, '\uFDD0 \uFDEF [a](https://a.fr/(b)?c&d) www.a.fr/?c&d end');
	});

	test('saves a composed URL without an escape', async ({ page, browserName }) => {
		test.skip(browserName !== 'chromium', 'Only the Chromium protocol drives a composition.');
		await openInEdit(page, 'Start');
		await caretAfter(page, 'Start');
		await page.keyboard.type(' ');
		const cdp = await page.context().newCDPSession(page);
		for (const text of ['https', 'https://a', 'https://a.fr/b_c'])
			await cdp.send('Input.imeSetComposition', {
				text,
				selectionStart: text.length,
				selectionEnd: text.length
			});
		await cdp.send('Input.insertText', { text: 'https://a.fr/b_c' });
		await expectSaved(page, 'Start https://a.fr/b_c');
		await page.keyboard.press('ControlOrMeta+z');
		await expectSaved(page, 'Start');
	});
});

test('an undone word does not come back in the file with the next edit', async ({ page }) => {
	const source = 'The first word here.\n\nThe second place here.';
	await openInEdit(page, source);
	// The new word has the same length, so the length of the note cannot show the change.
	await editSentence(page, 'word', 'WORD');
	await expectSaved(page, source.replace('word', 'WORD'));
	const editor = page.locator('.ProseMirror');
	await expect(async () => {
		await page.keyboard.press('ControlOrMeta+z');
		await expect(editor).toContainText('first word', { timeout: 200 });
	}).toPass();
	await expectSaved(page, source);
	await editSentence(page, 'place', 'line');
	await expectSaved(page, source.replace('place', 'line'));
});

test('Source: the redo key with Caps Lock does not run undo', async ({ page }) => {
	await openInEdit(page, 'Start');
	await page.locator('button[data-mode="source"]').click();
	const source = page.locator('.cm-content');
	await source.click();
	await page.keyboard.press('ControlOrMeta+End');
	await page.keyboard.type(' one');
	await page.keyboard.press('ControlOrMeta+z');
	await expect(source).toHaveText('Start');
	// The browser reports `z` for Shift+Z with Caps Lock on, as Playwright does.
	await page.keyboard.press('ControlOrMeta+Shift+z');
	await expect(source).toHaveText('Start one');
	await page.keyboard.press('ControlOrMeta+Shift+z');
	await expect(source).toHaveText('Start one');
});
