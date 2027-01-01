import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createFirstFile, openPalette, resetAppState } from './helpers';
import { editSentence, importSource, selectText } from './source-fidelity-harness';
import { databaseState } from './storage-evidence';

async function downloadMarkdown(page: Page, info: TestInfo) {
	await openPalette(page);
	const pending = page.waitForEvent('download');
	await page.locator('#cmd-palette-opt-export-md').click();
	const download = await pending;
	const chunks: Buffer[] = [];
	for await (const chunk of (await download.createReadStream())!) chunks.push(chunk);
	const bytes = Buffer.concat(chunks);
	await info.attach('export.md', { body: bytes, contentType: 'text/markdown' });
	await info.attach('export-context.json', {
		body: JSON.stringify({
			...info.config.metadata,
			browser: info.project.name,
			filename: download.suggestedFilename()
		}),
		contentType: 'application/json'
	});
	expect(download.suggestedFilename()).toMatch(/\.md$/);
	return bytes.toString('utf8');
}

test('empty visual paragraphs export as blank Markdown lines', async ({ page }, info) => {
	await resetAppState(page, { mode: 'wysiwyg' });
	await createFirstFile(page);
	const editor = page.locator('.ProseMirror');
	await editor.click();
	await page.keyboard.type('First paragraph.');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Enter');
	await page.keyboard.type('Second paragraph.');
	expect(await downloadMarkdown(page, info)).toBe('First paragraph.\n\n\n\nSecond paragraph.');
	await page.locator('[data-mode="source"]').click();
	await page.locator('[data-mode="wysiwyg"]').click();
	await editSentence(page, 'Second paragraph.', 'Last paragraph.');
	const expected = 'First paragraph.\n\n\n\nLast paragraph.';
	expect(await downloadMarkdown(page, info)).toBe(expected);
	await expect
		.poll(async () => (await databaseState(page)).drafts.map((draft) => draft.content))
		.toEqual([expected]);
	await page.reload();
	await expect(page.locator('.ProseMirror')).toContainText('Last paragraph.');
	expect(await downloadMarkdown(page, info)).toBe(expected);
});

for (const { name, source, inserted } of [
	...[
		{ name: 'LF', newline: '\n' },
		{ name: 'CRLF', newline: '\r\n' }
	].map(({ name, newline }) => ({
		name,
		source: `First paragraph.${newline}${newline}Second paragraph.${newline}`,
		inserted: `First paragraph.${newline.repeat(4)}Second paragraph.${newline}`
	})),
	{
		name: 'reference definition',
		source: 'First paragraph.\n\n[link]: https://example.invalid/\n\nSecond paragraph.\n',
		inserted: 'First paragraph.\n\n[link]: https://example.invalid/\n\n\n\nSecond paragraph.\n'
	},
	{
		name: 'blockquote',
		source: '> First paragraph.\n>\n> Second paragraph.\n',
		inserted: '> First paragraph.\n>\n>\n>\n> Second paragraph.\n'
	}
]) {
	test(`an inserted empty paragraph survives export and reload in an existing ${name} note`, async ({
		page
	}, info) => {
		const edited = inserted.replace('Second paragraph.', 'Last paragraph.');
		await info.attach('fixture.json', {
			body: JSON.stringify({ source, inserted, edited }),
			contentType: 'application/json'
		});
		await resetAppState(page);
		await importSource(page, source);
		await page.locator('[data-mode="wysiwyg"]').click();
		await editSentence(page, 'First paragraph.', 'First paragraph.');
		await page.keyboard.press('Enter');
		await expect(
			page.locator(name === 'blockquote' ? '.ProseMirror blockquote p' : '.ProseMirror > p')
		).toHaveText(['First paragraph.', '', 'Second paragraph.']);
		expect.soft(await downloadMarkdown(page, info), 'After insertion').toBe(inserted);
		await editSentence(page, 'Second paragraph.', 'Last paragraph.');
		const downloaded = await downloadMarkdown(page, info);
		expect.soft(downloaded, 'After nearby edit').toBe(edited);
		await expect
			.poll(async () => (await databaseState(page)).drafts.map((draft) => draft.content))
			.toEqual([downloaded]);
		await page.reload();
		await expect(page.locator('.ProseMirror')).toContainText('Last paragraph.');
		expect.soft(await downloadMarkdown(page, info), 'After reload').toBe(edited);
	});
}

/**
 * Publish the note now, as an export or a hidden tab does. A pause in the typing
 * has the same effect, so a test that publishes after each key types slowly.
 */
async function publish(page: Page) {
	await page.evaluate(() => window.dispatchEvent(new Event('mdsh:flush-editor')));
}

/** Press one key at a time, and check the exact source that the note holds after it. */
async function typeSlowly(page: Page, steps: [string, string][]) {
	for (const [index, [key, source]] of steps.entries()) {
		await page.keyboard.press(key);
		await publish(page);
		await expect
			.poll(
				async () => (await databaseState(page)).drafts.map((draft) => draft.content),
				`Step ${index + 1}, ${key}`
			)
			.toEqual([source]);
	}
}

for (const { name, before, after, end } of [
	{ name: 'without a final newline', before: '', after: '', end: '' },
	{ name: 'with a final newline', before: 'First paragraph.\n\n', after: '', end: '\n' },
	{ name: 'after a list', before: '- One\n- Two\n\n', after: '', end: '\n' },
	{
		name: 'before a reference definition',
		before: 'First paragraph.\n\n',
		after: '\n\n[link]: https://example.invalid/',
		end: '\n'
	}
]) {
	test(`blank lines typed slowly at the end stay in a note ${name}`, async ({ page }, info) => {
		const text = `${before}Keep &amp; this.`;
		const edited = `${text}!`;
		const steps: [string, string][] = [
			['!', edited + after + end],
			['Enter', edited + after + end],
			['Enter', `${edited}${after}\n\n`],
			['Enter', `${edited}${after}\n\n\n\n`],
			['Backspace', `${edited}${after}\n\n`],
			['x', `${edited}\n\n\n\nx${after}${end}`],
			['Backspace', `${edited}${after}\n\n`],
			['x', `${edited}\n\n\n\nx${after}${end}`],
			['Enter', `${edited}\n\n\n\nx${after}${end}`],
			['Enter', `${edited}\n\n\n\nx${after}\n\n`],
			['y', `${edited}\n\n\n\nx\n\n\n\ny${after}${end}`]
		];
		const expected = steps.at(-1)![1];
		await info.attach('fixture.json', {
			body: JSON.stringify({ source: text + after + end, steps }),
			contentType: 'application/json'
		});
		await resetAppState(page);
		await importSource(page, text + after + end);
		await page.locator('[data-mode="wysiwyg"]').click();
		await selectText(page, page.locator('.ProseMirror'), 'Keep & this.');
		await page.keyboard.press('ArrowRight');
		await typeSlowly(page, steps);
		expect(await downloadMarkdown(page, info)).toBe(expected);
		await page.reload();
		await expect(page.locator('.ProseMirror > p').last()).toHaveText('y');
		expect(await downloadMarkdown(page, info), 'After reload').toBe(expected);
	});
}

test('a block typed slowly in a gap keeps the blank lines on each side', async ({ page }, info) => {
	const note = (top: string, gap: string) =>
		`${top}First &amp; one.\n\nKeep this.${gap}Last *one*.\n`;
	await resetAppState(page);
	await importSource(page, note('', '\n\n'));
	await page.locator('[data-mode="wysiwyg"]').click();
	await selectText(page, page.locator('.ProseMirror'), 'Keep this.');
	await page.keyboard.press('ArrowRight');
	await typeSlowly(page, [
		['Enter', note('', '\n\n\n\n')],
		['Enter', note('', '\n\n\n\n\n\n')],
		['x', note('', '\n\n\n\nx\n\n')],
		['Backspace', note('', '\n\n\n\n\n\n')],
		['x', note('', '\n\n\n\nx\n\n')],
		['Enter', note('', '\n\n\n\nx\n\n\n\n')]
	]);
	await selectText(page, page.locator('.ProseMirror'), 'First & one.');
	await page.keyboard.press('ArrowLeft');
	const gap = '\n\n\n\nx\n\n\n\n';
	await typeSlowly(page, [
		['Enter', note('\n\n', gap)],
		['Enter', note('\n\n\n\n', gap)],
		['ArrowUp', note('\n\n\n\n', gap)],
		['y', note('\n\ny\n\n', gap)],
		['Backspace', note('\n\n\n\n', gap)],
		['y', note('\n\ny\n\n', gap)]
	]);
	expect(await downloadMarkdown(page, info)).toBe(note('\n\ny\n\n', gap));
});

test('blocks typed slowly after a new heading stay before the next block', async ({
	page
}, info) => {
	await resetAppState(page);
	await importSource(page, 'First.\n\nTitle\n\nLast.\n');
	await page.locator('[data-mode="wysiwyg"]').click();
	await selectText(page, page.locator('.ProseMirror'), 'Title');
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.type('# ');
	await expect(page.locator('.ProseMirror h1')).toHaveText('Title');
	await selectText(page, page.locator('.ProseMirror'), 'Title');
	await page.keyboard.press('ArrowRight');
	await typeSlowly(page, [
		['!', 'First.\n\n# Title!\n\nLast.\n'],
		['Enter', 'First.\n\n# Title!\n\n\n\nLast.\n'],
		['Enter', 'First.\n\n# Title!\n\n\n\n\n\nLast.\n'],
		['Enter', 'First.\n\n# Title!\n\n\n\n\n\n\n\nLast.\n'],
		['x', 'First.\n\n# Title!\n\n\n\n\n\nx\n\nLast.\n']
	]);
	expect(await downloadMarkdown(page, info)).toBe('First.\n\n# Title!\n\n\n\n\n\nx\n\nLast.\n');
});

test('visual hard breaks use Markdown syntax in downloaded notes', async ({ page }, info) => {
	await resetAppState(page, { mode: 'wysiwyg' });
	await createFirstFile(page);
	await page.locator('.ProseMirror').click();
	await page.keyboard.type('First line.');
	await page.keyboard.press('Shift+Enter');
	await page.keyboard.type('Second line.');
	expect(await downloadMarkdown(page, info)).toBe('First line.\\\nSecond line.');
});

test('blank lines at document edges preserve adjacent edits and source syntax', async ({
	page
}, info) => {
	await resetAppState(page);
	await importSource(page, 'Keep &amp; this.');
	await page.locator('[data-mode="wysiwyg"]').click();
	// One input event replaces the text. Typed keys would let a save store the
	// sentence without its entity, and the note could not get it back.
	await editSentence(page, 'Keep & this.', 'Keep & this.!', true);
	await page.keyboard.press('Enter');
	await page.keyboard.press('Enter');
	expect
		.soft(await downloadMarkdown(page, info), 'Trailing blank paragraph')
		.toBe('Keep &amp; this.!\n\n');
	await page
		.locator('.ProseMirror > p')
		.first()
		.click({ position: { x: 0, y: 8 } });
	await page.evaluate(
		() =>
			new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
			)
	);
	await expect
		.poll(() =>
			page.evaluate(() => ({
				text: window.getSelection()?.anchorNode?.textContent,
				offset: window.getSelection()?.anchorOffset,
				collapsed: window.getSelection()?.isCollapsed
			}))
		)
		.toEqual({ text: 'Keep & this.!', offset: 0, collapsed: true });
	await page.keyboard.press('Enter');
	await expect(page.locator('.ProseMirror > p').first()).toHaveText('');
	await page.keyboard.type('Now ');
	expect(await downloadMarkdown(page, info)).toBe('\n\nNow Keep &amp; this.!\n\n');
});

test('a text edit preserves authored HTML and table breaks in Markdown export', async ({
	page
}, info) => {
	await resetAppState(page);
	const source =
		'# Existing note\n\nBefore<br>After.\n\n<br />\n\n```html\n<br>\n```\n\n| A | B |\n| --- | --- |\n| One<br>Two | Other |\n';
	await importSource(page, source);
	await page.locator('[data-mode="wysiwyg"]').click();
	await editSentence(page, 'Before', 'Edited');
	expect(await downloadMarkdown(page, info)).toBe(source.replace('Before', 'Edited'));
});

test('the delayed heading update does not put an old selection back', async ({ page }) => {
	await resetAppState(page);
	await importSource(page, 'First.\n\nTitle\n\nLast.\n');
	await page.locator('[data-mode="wysiwyg"]').click();
	const editor = page.locator('.ProseMirror');
	await selectText(page, editor, 'Title');
	await page.keyboard.press('ArrowLeft');
	// Hold the 200 ms timers, so the heading update runs at an exact time.
	await page.evaluate(() => {
		const original = window.setTimeout;
		const held: (() => void)[] = [];
		Object.assign(window, { heldTimers: held });
		window.setTimeout = ((run: () => void, delay?: number, ...rest: unknown[]) =>
			delay === 200
				? held.push(run)
				: original(run, delay, ...rest)) as unknown as typeof window.setTimeout;
	});
	await page.keyboard.type('# ');
	const heading = page.locator('.ProseMirror h1');
	await expect(heading).toHaveText('Title');
	await selectText(page, editor, 'Title');
	// One task moves the caret and runs the update. The editor reads the new
	// caret only after it, as with a real arrow key.
	const ran = await page.evaluate(() => {
		const held = (window as unknown as { heldTimers: (() => void)[] }).heldTimers;
		window.getSelection()!.collapseToEnd();
		const count = held.length;
		for (const run of held.splice(0)) run();
		return count;
	});
	expect(ran).toBeGreaterThan(0);
	await page.keyboard.type('!');
	await expect(heading).toHaveText('Title!');
	await expect(heading).toHaveAttribute('id', /title/);
});
