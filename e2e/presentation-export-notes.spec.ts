import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { resetAppState } from './helpers';
import {
	exportPresentation,
	importMarkdown,
	presentationFixture,
	waitForPresentation
} from './presentation-helpers';

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

// The build before the notes option wrote these bytes for `deckSource(NOTES)`.
// Replace the file only when a change to the default export is intended.
const DEFAULT_EXPORT = 'e2e/fixtures/presentation-export-default.html.txt';

const NOTES = [
	[
		'Welcome the **audience**.',
		'Second spoken line.',
		'',
		'- Pause here',
		'',
		'Energy is $E = mc^2$.',
		'',
		'<script>globalThis.notesAttack = 1</script>',
		'<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="Dot" onload="globalThis.notesAttack = 2" onerror="globalThis.notesAttack = 2">',
		'</section></details></main><h1 id="escaped">Escape</h1>',
		'[unsafe link](javascript:globalThis.notesAttack=3)'
	].join('\n'),
	'',
	'Thank everyone.'
];

function deckSource(notes: string[]): string {
	const source = presentationFixture(['# Opening', '# Middle', '# Closing']);
	const marker = '<!-- mdsh-presentation\n';
	const start = source.indexOf(marker) + marker.length;
	const end = source.lastIndexOf('\n-->');
	const metadata = JSON.parse(source.slice(start, end)) as { slides: { notes: string }[] };
	metadata.slides.forEach((slide, index) => (slide.notes = notes[index] ?? ''));
	// The metadata sits in an HTML comment, so its JSON escapes angle brackets.
	const json = JSON.stringify(metadata).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
	return source.slice(0, start) + json + source.slice(end);
}

async function openDeck(page: Page, source: string, name: string): Promise<Locator> {
	await importMarkdown(page, source, name);
	const editor = await waitForPresentation(page);
	await expect(editor.getByTestId('slide-thumbnail')).toHaveCount(3);
	return editor;
}

async function download(page: Page, action: () => Promise<void>, path: string): Promise<string> {
	const pending = page.waitForEvent('download');
	await action();
	await (await pending).saveAs(path);
	return readFile(path, 'utf8');
}

async function openExport(browser: Browser, html: string) {
	const context = await browser.newContext({ locale: 'en-US' });
	const requests: string[] = [];
	const url = 'https://presentation-export.invalid/deck.html';
	await context.route('**/*', async (route) => {
		if (route.request().url() === url) {
			await route.fulfill({ status: 200, contentType: 'text/html', body: html });
			return;
		}
		requests.push(route.request().url());
		await route.abort('internetdisconnected');
	});
	const page = await context.newPage();
	await page.goto(url);
	return { context, page, requests };
}

test.beforeEach(async ({ page }) => {
	await resetAppState(page);
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
});

test('keeps the default HTML export byte-identical', async ({ page }, info) => {
	const editor = await openDeck(page, deckSource(NOTES), 'deck.md');
	const path = info.outputPath('default.html');
	const html = await download(page, () => exportPresentation(editor, 'html'), path);
	await info.attach('default-export.html', { path, contentType: 'text/html' });
	expect(html === (await readFile(DEFAULT_EXPORT, 'utf8'))).toBe(true);
});

test('restores the default bytes after the option returns to off', async ({ page }, info) => {
	const editor = await openDeck(page, deckSource(NOTES), 'deck.md');
	const toggle = page.getByRole('checkbox', { name: 'Include presenter notes' });
	await page.getByTestId('slide-export').click();
	await expect(toggle).not.toBeChecked();
	await toggle.check();
	await toggle.uncheck();
	await page.getByTestId('slide-export').click();
	const html = await download(
		page,
		() => exportPresentation(editor, 'html'),
		info.outputPath('off-again.html')
	);
	expect(html === (await readFile(DEFAULT_EXPORT, 'utf8'))).toBe(true);
});

test('exports sanitized notes for each slide in an accessible panel', async ({
	page,
	browser
}, info) => {
	await openDeck(page, deckSource(NOTES), 'deck.md');
	await page.getByTestId('slide-export').click();
	const toggle = page.getByRole('checkbox', { name: 'Include presenter notes' });
	await toggle.focus();
	await page.keyboard.press('Space');
	await expect(toggle).toBeChecked();
	const path = info.outputPath('with-notes.html');
	const html = await download(page, () => page.getByTestId('slide-export-html').click(), path);
	await info.attach('notes-export.html', { path, contentType: 'text/html' });

	const exported = await openExport(browser, html);
	try {
		const view = exported.page;
		const panel = view.locator('details.mdsh-notes');
		const summary = panel.locator('summary');
		await expect(summary).toHaveText('Presenter notes');
		await expect(view.getByText('Second spoken line.')).toBeHidden();

		// Space opens the focused control and must not change the slide.
		await summary.focus();
		await view.keyboard.press('Space');
		const first = view.getByRole('region', { name: 'Presenter notes, Slide 1' });
		await expect(first).toBeVisible();
		await expect(view.locator('.mdsh-slide-counter')).toHaveText('1 / 3');
		await expect(first.locator('strong')).toHaveText('audience');
		await expect(first.getByRole('listitem')).toHaveText('Pause here');
		await expect(first.locator('.katex').first()).toBeVisible();
		// A line break in the notes field stays a line break.
		expect(await first.locator('p').first().innerText()).toMatch(/audience\.\nSecond/);

		// Hostile notes stay inert and inside their own section.
		expect(await view.evaluate(() => 'notesAttack' in globalThis)).toBe(false);
		await expect(panel.locator('script, [onerror], [onload], a[href^="javascript"]')).toHaveCount(
			0
		);
		await expect(view.locator('main.mdsh-presentation section.mdsh-slide')).toHaveCount(3);
		await expect(panel.locator('section')).toHaveCount(3);

		const axe = await new AxeBuilder({ page: view }).include('.mdsh-notes').analyze();
		expect(axe.violations).toEqual([]);
		await info.attach('notes-panel.png', {
			body: await view.screenshot(),
			contentType: 'image/png'
		});

		// Arrow keys scroll focused notes. They do not change the slide.
		await panel.locator('.mdsh-notes-body').focus();
		await view.keyboard.press('ArrowDown');
		await expect(view.locator('.mdsh-slide-counter')).toHaveText('1 / 3');

		await summary.focus();
		await view.keyboard.press('ArrowRight');
		await expect(first).toBeHidden();
		await expect(view.getByText('This slide has no notes.')).toBeVisible();
		await view.keyboard.press('End');
		await expect(view.getByText('Thank everyone.')).toBeVisible();
		await expect(summary).toBeFocused();

		// The narrow layout keeps the panel in the viewport and off the controls.
		await view.setViewportSize({ width: 360, height: 640 });
		const notesBox = await panel.boundingBox();
		const controlsBox = await view.locator('.mdsh-slide-controls').boundingBox();
		if (!notesBox || !controlsBox) throw new Error('The exported controls have no box.');
		expect(notesBox.x).toBeGreaterThanOrEqual(0);
		expect(notesBox.x + notesBox.width).toBeLessThanOrEqual(360);
		expect(notesBox.y).toBeGreaterThanOrEqual(0);
		expect(notesBox.y + notesBox.height).toBeLessThanOrEqual(controlsBox.y);

		// Print keeps one page per slide.
		await view.emulateMedia({ media: 'print' });
		await expect(panel).toBeHidden();
		expect(exported.requests).toEqual([]);
		await info.attach('notes-export.json', {
			body: JSON.stringify(
				{
					command:
						'npx playwright test e2e/presentation-export-notes.spec.ts --project=chromium --workers=1 --retries=0',
					project: info.project.name,
					fixture: { slides: 3, notes: NOTES },
					requests: exported.requests,
					axeViolations: axe.violations.length,
					notesBox,
					controlsBox
				},
				null,
				2
			),
			contentType: 'application/json'
		});
	} finally {
		await exported.context.close();
	}
});

test('adds nothing to a deck without notes', async ({ page }, info) => {
	const editor = await openDeck(page, deckSource(['', ' \n', '']), 'deck.md');
	await page.getByTestId('slide-export').click();
	await page.getByRole('checkbox', { name: 'Include presenter notes' }).check();
	const html = await download(
		page,
		() => page.getByTestId('slide-export-html').click(),
		info.outputPath('no-notes.html')
	);
	expect(html === (await readFile(DEFAULT_EXPORT, 'utf8'))).toBe(true);
	await expect(editor).toBeVisible();
});
