import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { marpDeck, ordinaryNotes, revealDeck, slidevDeck } from './fixtures/import-decks';
import { resetAppState } from './helpers';
import { presentationFixture, waitForPresentation } from './presentation-helpers';

// Block the service worker so that page.route and the request log see each chunk.
test.use({ locale: 'en-US', reducedMotion: 'reduce', serviceWorkers: 'block' });

const pixel = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
	'base64'
);

interface Row {
	relativePath: string;
	content: string;
}
interface Element {
	id: string;
	type: string;
	x: number;
	y: number;
	width: number;
	height: number;
	color: string;
	content: string;
}
interface Deck {
	width: number;
	height: number;
	slides: Array<{ background: string; notes: string; elements: Element[] }>;
}

async function openProjects(page: Page, locale: 'en' | 'fr' = 'en'): Promise<Locator> {
	await resetAppState(page);
	if (locale === 'en') {
		await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
		await page.reload();
		await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
	}
	await page.getByTestId('projects-open').click();
	const dialog = page.getByRole('dialog', {
		name: locale === 'en' ? 'Markdown projects' : 'Projets Markdown'
	});
	await expect(dialog).toBeVisible();
	return dialog;
}

async function zipOf(files: Record<string, string | Buffer>): Promise<Buffer> {
	const { default: JSZip } = await import('jszip');
	const zip = new JSZip();
	for (const [path, body] of Object.entries(files)) zip.file(path, body);
	return zip.generateAsync({ type: 'nodebuffer' });
}

async function importZip(dialog: Locator, buffer: Buffer, name = 'decks.zip'): Promise<void> {
	await dialog
		.locator('input[type="file"][accept=".zip"]')
		.setInputFiles({ name, mimeType: 'application/zip', buffer });
	await expect(dialog.getByTestId('migration-report')).toBeVisible({ timeout: 20_000 });
	// The report can appear before the storage write ends.
	await expect(dialog.getByTestId('projects-busy')).toHaveCount(0, { timeout: 20_000 });
}

async function projectRows(page: Page): Promise<Record<string, string>> {
	const rows = await page.evaluate(
		() =>
			new Promise<Row[]>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const all = request.result.transaction('drafts').objectStore('drafts').getAll();
					all.onerror = () => reject(all.error);
					all.onsuccess = () => {
						request.result.close();
						resolve(
							all.result
								.filter((row) => row.projectId)
								.map((row) => ({ relativePath: row.relativePath, content: row.content }))
						);
					};
				};
			})
	);
	return Object.fromEntries(rows.map((row) => [row.relativePath, row.content]));
}

/** Reads the version 1 metadata and puts each framed body back in its element. */
function readDeck(markdown: string): Deck {
	const json = /<!-- mdsh-presentation\n([\s\S]*?)\n-->\s*$/.exec(markdown)?.[1];
	expect(json, 'the document holds a version 1 metadata block').toBeTruthy();
	const deck = JSON.parse(json!) as Deck & { version: number };
	expect(deck.version).toBe(1);
	for (const element of deck.slides.flatMap((slide) => slide.elements)) {
		const body = new RegExp(
			`<!-- mdsh-element:${element.id} -->\\n([\\s\\S]*?)<!-- mdsh-end-element:${element.id} `
		).exec(markdown)?.[1];
		// The format puts a literal marker before a dash line inside an element.
		if (body !== undefined)
			element.content = body.replaceAll('<!-- mdsh-literal -->\n', '').replace(/\n$/, '');
	}
	return deck;
}

async function openDocument(page: Page, dialog: Locator, path: string): Promise<Locator> {
	await dialog.locator(`[data-project-document="${path}"] button[data-file-id]`).first().click();
	return waitForPresentation(page);
}

async function record(info: TestInfo, page: Page, name: string, value: unknown): Promise<void> {
	await info.attach(`${name}.json`, {
		body: JSON.stringify(value, null, 2),
		contentType: 'application/json'
	});
	await info.attach(`${name}.png`, { body: await page.screenshot() });
}

test('converts a Marp deck in a project ZIP and keeps the original', async ({ page }, info) => {
	const dialog = await openProjects(page);
	const log = '# Log\n\nDay\n\n---\n\nNight\n';
	await importZip(
		dialog,
		await zipOf({ 'talks/tides.md': marpDeck, 'talks/log.md': log, 'talks/harbor.png': pixel })
	);
	const report = dialog.getByTestId('deck-import-report');
	await expect(report).toBeVisible();
	const entry = report.locator('[data-deck-path="talks/tides.md"]');
	await expect(entry).toContainText('Marp');
	await expect(entry).toContainText('4 slide(s)');
	await expect(entry).toContainText('1 slide(s) with presenter notes');
	await expect(entry).toContainText('talks/tides.original.md');
	for (const loss of ['theme', 'style', 'script', 'class', 'paginate'])
		await expect(entry.locator(`[data-deck-loss="${loss}"]`)).toHaveCount(1);
	await expect(report.locator('[data-deck-path]')).toHaveCount(1);

	const axe = await new AxeBuilder({ page })
		.include('[data-testid="deck-import-report"]')
		.withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
		.analyze();
	expect(axe.violations).toEqual([]);

	const rows = await projectRows(page);
	expect(Object.keys(rows).sort()).toEqual([
		'talks/log.md',
		'talks/tides.md',
		'talks/tides.original.md'
	]);
	expect(rows['talks/tides.original.md']).toBe(marpDeck);
	expect(rows['talks/log.md']).toBe(log);
	const deck = readDeck(rows['talks/tides.md']!);
	expect(deck.slides).toHaveLength(4);
	expect(deck.slides[0]!.notes).toBe('Greet the room.\n---\nThen start the clock.');
	expect(deck.slides.slice(1).map((slide) => slide.notes)).toEqual(['', '', '']);
	expect(deck.slides.map((slide) => slide.background)).toEqual([
		'#102030',
		'#ffffff',
		'#102030',
		'#102030'
	]);
	expect(deck.slides[0]!.elements[0]!.color).toBe('#f0f0f0');
	// The dash line after a paragraph is a heading underline in Marp, not a new slide.
	expect(deck.slides[1]!.elements[0]!.content).toContain('Two readings a day\n---');
	expect(deck.slides[2]!.elements[0]!.content).toContain('kept: "<!-- inside code -->"');
	expect(deck.slides[0]!.elements.map((element) => element.content)).toContain('Harbor team');
	const image = deck.slides[3]!.elements.find((element) => element.type === 'image')!;
	expect(image).toMatchObject({ x: 0, y: 0, width: 640, height: 720 });
	expect(rows['talks/tides.md']).toContain('![Image](harbor.png)');

	const editor = await openDocument(page, dialog, 'talks/tides.md');
	const canvas = editor.getByTestId('slide-canvas');
	await expect(canvas).toContainText('Tide tables');
	await expect(editor.getByTestId('slide-notes')).toHaveValue(/Greet the room/);
	await expect(canvas).not.toContainText('letter-spacing');
	await editor.getByTestId('slide-thumbnail').nth(3).click();
	await expect(canvas).toContainText('Harbor');
	await expect
		.poll(() =>
			canvas
				.locator('.mdsh-slide-element-image img')
				.evaluate((element: HTMLImageElement) => element.naturalWidth)
		)
		.toBe(1);
	expect(await canvas.locator('[onerror], script, style').count()).toBe(0);
	expect(await page.evaluate(() => (window as { __deckImportXss?: number }).__deckImportXss)).toBe(
		undefined
	);
	await record(info, page, 'marp-import', { deck });
});

test('converts reveal.js Markdown with vertical slides and notes', async ({ page }, info) => {
	const dialog = await openProjects(page);
	await importZip(dialog, await zipOf({ 'night.md': revealDeck }));
	const entry = dialog.locator('[data-deck-path="night.md"]');
	await expect(entry).toContainText('reveal.js');
	await expect(entry).toContainText('3 slide(s)');
	await expect(entry).toContainText('2 slide(s) with presenter notes');
	for (const loss of ['animation', 'vertical'])
		await expect(entry.locator(`[data-deck-loss="${loss}"]`)).toHaveCount(1);
	const rows = await projectRows(page);
	// The original keeps its CRLF line ends.
	expect(rows['night.original.md']).toBe(revealDeck);
	const deck = readDeck(rows['night.md']!);
	expect(deck.slides.map((slide) => slide.notes)).toEqual([
		'Lower the lights first.',
		'',
		'Show the spare lamp.'
	]);
	expect(deck.slides[0]!.background).toBe('#222244');
	expect(deck.slides[1]!.elements[0]!.content).toBe(
		'## Agenda\n\n- Check the lamps\n- Write the report'
	);
	expect(deck.slides[2]!.elements[0]!.content).toContain('// Note: a comment in code');
	const editor = await openDocument(page, dialog, 'night.md');
	await expect(editor.getByTestId('slide-canvas')).toContainText('Night shift');
	await record(info, page, 'reveal-import', { deck });
});

test('converts a Slidev deck with slide headers and columns', async ({ page }, info) => {
	const dialog = await openProjects(page);
	await importZip(dialog, await zipOf({ 'slides.md': slidevDeck }));
	const entry = dialog.locator('[data-deck-path="slides.md"]');
	await expect(entry).toContainText('Slidev');
	await expect(entry).toContainText('4 slide(s)');
	for (const loss of ['theme', 'animation', 'include'])
		await expect(entry.locator(`[data-deck-loss="${loss}"]`)).toHaveCount(1);
	await expect(entry.locator('[data-deck-loss="include"]')).toContainText('./pages/extra.md');
	const rows = await projectRows(page);
	expect(rows['slides.original.md']).toBe(slidevDeck);
	const deck = readDeck(rows['slides.md']!);
	expect(deck.slides).toHaveLength(4);
	expect(deck.slides[0]!.notes).toBe('Ask who has a garden.');
	const [left, right] = deck.slides[1]!.elements;
	expect(left!.content).toBe('# Beds\n\nLeft bed');
	expect(right!.content).toBe('Right bed');
	expect(right!.x).toBeGreaterThanOrEqual(left!.x + left!.width);
	expect(deck.slides[2]!.elements[0]!.content).toBe('- Dig\n- Plant');
	const editor = await openDocument(page, dialog, 'slides.md');
	await expect(editor.getByTestId('slide-canvas')).toContainText('Garden plan');
	await record(info, page, 'slidev-import', { deck });
});

test('leaves ordinary notes and DeckMark files unchanged', async ({ page }, info) => {
	const dialog = await openProjects(page);
	const files = { ...ordinaryNotes, 'ready.md': presentationFixture(['# One', '# Two']) };
	await importZip(dialog, await zipOf(files));
	await expect(dialog.getByTestId('deck-import-report')).toHaveCount(0);
	expect(await projectRows(page)).toEqual(files);
	await record(info, page, 'ordinary-notes', { files: Object.keys(files) });
});

test('does not convert a deck source inside a DeckMark project archive', async ({ page }, info) => {
	const dialog = await openProjects(page);
	await importZip(dialog, await zipOf({ 'tides.md': marpDeck }));
	await expect(dialog.getByTestId('deck-import-report')).toBeVisible();
	const first = await projectRows(page);
	const pending = page.waitForEvent('download');
	await dialog.getByRole('button', { name: 'Export project', exact: true }).click();
	const stream = await (await pending).createReadStream();
	const chunks: Buffer[] = [];
	for await (const chunk of stream) chunks.push(chunk as Buffer);

	const again = await openProjects(page);
	await importZip(again, Buffer.concat(chunks), 'round-trip.zip');
	await expect(again.getByTestId('deck-import-report')).toHaveCount(0);
	expect(await projectRows(page)).toEqual(first);
	await record(info, page, 'archive-round-trip', { paths: Object.keys(first) });
});

async function writeFolder(
	info: TestInfo,
	name: string,
	files: Record<string, string>
): Promise<string> {
	for (const [path, body] of Object.entries(files)) {
		const target = join(info.outputPath(name), path);
		await mkdir(dirname(target), { recursive: true });
		await writeFile(target, body);
	}
	return info.outputPath(name);
}

async function importFolder(dialog: Locator, path: string): Promise<void> {
	await dialog.locator('input[type="file"][webkitdirectory]').setInputFiles(path);
	await expect(dialog.getByTestId('migration-report')).toBeVisible({ timeout: 20_000 });
	// The report can appear before the storage write ends.
	await expect(dialog.getByTestId('projects-busy')).toHaveCount(0, { timeout: 20_000 });
}

test('keeps the source of a converted deck without a project manifest', async ({ page }, info) => {
	const dialog = await openProjects(page);
	// The second source takes a numbered name, because the first name is in use.
	await importZip(
		dialog,
		await zipOf({
			'a/tides.md': marpDeck,
			'night.md': revealDeck,
			'night.original.md': 'My own note\n'
		})
	);
	const first = await projectRows(page);
	expect(Object.keys(first).sort()).toEqual([
		'a/tides.md',
		'a/tides.original.md',
		'night.md',
		'night.original-2.md',
		'night.original.md'
	]);

	const zipDialog = await openProjects(page);
	await importZip(zipDialog, await zipOf(first));
	expect(await projectRows(page)).toEqual(first);
	await expect(zipDialog.getByTestId('deck-import-report')).toHaveCount(0);

	const folderDialog = await openProjects(page);
	await importFolder(folderDialog, await writeFolder(info, 'extracted', first));
	expect(await projectRows(page)).toEqual(first);
	await expect(folderDialog.getByTestId('deck-import-report')).toHaveCount(0);

	// The name alone proves nothing: these decks have no presentation beside them.
	const nameDialog = await openProjects(page);
	await importZip(
		nameDialog,
		await zipOf({
			'alone.original.md': marpDeck,
			'plan.md': '# Plan\n',
			'plan.original.md': marpDeck,
			'b/tides.original.md': marpDeck,
			'tides.md': first['a/tides.md']!
		})
	);
	const report = nameDialog.getByTestId('deck-import-report');
	for (const path of ['alone.original.md', 'plan.original.md', 'b/tides.original.md'])
		await expect(report.locator(`[data-deck-path="${path}"]`)).toBeVisible();
	await expect(report.locator('[data-deck-path]')).toHaveCount(3);
	await record(info, page, 'kept-source', { paths: Object.keys(first) });
});

test('converts a deck in a folder and reads the manifest of an extracted export', async ({
	page,
	browserName
}, info) => {
	const manifest = JSON.stringify({ format: 'mdsh-project', schemaVersion: 1, name: 'Kept' });
	const dialog = await openProjects(page);
	await importFolder(dialog, await writeFolder(info, 'talks', { 'a/tides.md': marpDeck }));
	await expect(dialog.locator('[data-deck-path="a/tides.md"]')).toBeVisible();

	const again = await openProjects(page);
	await importFolder(
		again,
		await writeFolder(info, 'export', { 'tides.md': marpDeck, '.mdsh/project.json': manifest })
	);
	const report = again.getByTestId('deck-import-report');
	const rows = await projectRows(page);
	if (browserName === 'webkit') {
		// Safari omits hidden files from a folder, so the manifest is not available.
		// The user guide states this limit. The source stays beside the presentation.
		await expect(report.locator('[data-deck-path="tides.md"]')).toBeVisible();
		expect(Object.keys(rows).sort()).toEqual(['tides.md', 'tides.original.md']);
		expect(readDeck(rows['tides.md']!).slides).toHaveLength(4);
		expect(rows['tides.original.md']).toBe(marpDeck);
	} else {
		expect(rows).toEqual({ 'tides.md': marpDeck });
		await expect(report).toHaveCount(0);
	}
	await record(info, page, 'folder-import', { browserName, paths: Object.keys(rows) });
});

test('imports selected deck files, also without a deck marker', async ({ page }, info) => {
	const dialog = await openProjects(page);
	const plain = '# One\n\n---\n\n# Two\n\nHeading\n---\n\nNote: Slow down.\n';
	const input = dialog.locator('input[type="file"][accept*=".markdown"]');
	await input.setInputFiles([
		{ name: 'plain.md', mimeType: 'text/markdown', buffer: Buffer.from(plain) },
		{ name: 'tides.md', mimeType: 'text/markdown', buffer: Buffer.from(marpDeck) }
	]);
	const report = dialog.getByTestId('deck-import-report');
	await expect(report.locator('[data-deck-path]')).toHaveCount(2);
	const entry = report.locator('[data-deck-path="plain.md"]');
	await expect(entry).toContainText('2 slide(s)');
	const rows = await projectRows(page);
	expect(rows['plain.original.md']).toBe(plain);
	const deck = readDeck(rows['plain.md']!);
	expect(deck.slides[1]!.notes).toBe('Slow down.');
	expect(deck.slides[1]!.elements[0]!.content).toBe('# Two\n\nHeading\n---');
	await record(info, page, 'selected-decks', { deck });
});

test('applies the import limits and keeps a refused deck as a note', async ({ page }, info) => {
	const dialog = await openProjects(page);
	// The presentation format holds 1,000 slides.
	const long = `---\nmarp: true\n---\n\n${Array.from({ length: 1001 }, (_, n) => `S${n}`).join('\n\n---\n\n')}\n`;
	await importZip(dialog, await zipOf({ 'long.md': long, 'tides.md': marpDeck }));
	const report = dialog.getByTestId('deck-import-report');
	await expect(report.locator('[data-deck-refused="long.md"]')).toBeVisible();
	await expect(report.locator('[data-deck-path="tides.md"]')).toBeVisible();
	const rows = await projectRows(page);
	expect(rows['long.md']).toBe(long);
	expect(rows['long.original.md']).toBeUndefined();

	// 300 documents fill a Web project. No room is left for a kept original.
	const again = await openProjects(page);
	const full: Record<string, string> = { 'tides.md': marpDeck };
	for (let index = 1; index < 300; index++) full[`note-${index}.md`] = `Note ${index}\n`;
	await importZip(again, await zipOf(full));
	await expect(again.locator('[data-deck-refused="tides.md"]')).toBeVisible();
	expect((await projectRows(page))['tides.md']).toBe(marpDeck);

	// A selected file above 16 MiB fails before a project exists.
	const last = await openProjects(page);
	await last.locator('input[type="file"][accept*=".markdown"]').setInputFiles({
		name: 'huge.md',
		mimeType: 'text/markdown',
		buffer: Buffer.alloc(16 * 1024 * 1024 + 1, 0x61)
	});
	await expect(last.getByRole('alert')).toBeVisible();
	expect(await projectRows(page)).toEqual({});
	await record(info, page, 'deck-limits', { refused: ['long.md', 'tides.md', 'huge.md'] });
});

test('loads the converter only for an import and shows the French report', async ({
	page
}, info) => {
	const loaded: string[] = [];
	page.on('response', async (response) => {
		if (!/_app\/immutable\/.*\.js$/.test(response.url())) return;
		const body = await response.text().catch(() => '');
		if (body.includes('themeConfig') && body.includes('routerMode')) loaded.push(response.url());
	});
	const dialog = await openProjects(page, 'fr');
	await page.waitForLoadState('networkidle');
	expect(loaded).toEqual([]);
	await importZip(dialog, await zipOf({ 'tides.md': marpDeck }));
	const report = dialog.getByTestId('deck-import-report');
	await expect(report).toContainText('4 diapositive(s)');
	await expect(report).toContainText('Thème');
	await expect.poll(() => loaded.length).toBeGreaterThan(0);
	await record(info, page, 'converter-load', { loaded });
});
