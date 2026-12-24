import { readFile } from 'node:fs/promises';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { waitForPresentation } from './presentation-helpers';

// Issue 951. Retained failure risks:
// - The samples appear for an existing user, after a deletion, after a restore
//   or twice when two tabs open at the same time.
// - The samples delay the start view, or replace it under the pointer.
// - The samples stay out of a backup, or need more than one action to delete.
// These cases use a profile without a DeckMark preference. The Playwright
// configuration stores one, so all other specs keep an empty library.

test.use({ locale: 'en-US', storageState: { cookies: [], origins: [] } });

interface Row {
	id: string;
	name: string;
	content: string;
	kind?: string;
}

async function ready(page: Page): Promise<void> {
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
}

async function visit(page: Page, path = '/'): Promise<void> {
	await page.goto(path);
	await ready(page);
}

async function rows(page: Page, store: 'drafts' | 'trashed' = 'drafts'): Promise<Row[]> {
	return page.evaluate(
		(name) =>
			new Promise<Row[]>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const all = request.result.transaction(name).objectStore(name).getAll();
					all.onerror = () => reject(all.error);
					all.onsuccess = () => {
						request.result.close();
						resolve(all.result as Row[]);
					};
				};
			}),
		store
	);
}

const names = async (page: Page) => (await rows(page)).map((row) => row.name).sort();
const samples = ['Sample deck.md', 'Welcome to DeckMark.md'];

/** The seed runs after the shell is ready, so a zero count needs a settled page. */
async function expectNoSamples(page: Page): Promise<void> {
	await expect(page.getByTestId('welcome-new')).toBeVisible();
	await page.waitForTimeout(1_000);
	expect(await rows(page)).toEqual([]);
	await expect(page.getByTestId('welcome-open')).toHaveCount(0);
}

async function runPaletteCommand(page: Page, label: string): Promise<void> {
	await page.keyboard.press('ControlOrMeta+Shift+P');
	await page.getByRole('combobox').fill(label);
	await expect(page.getByRole('option', { name: label })).toBeVisible();
	await page.keyboard.press('Enter');
}

/** Selects each slide. The editor shows a status when a text leaves its box. */
async function expectSlidesFit(page: Page): Promise<void> {
	const deck = await waitForPresentation(page);
	const thumbnails = deck.getByTestId('slide-thumbnail');
	await expect(thumbnails).toHaveCount(3);
	for (let index = 0; index < 3; index += 1) {
		await thumbnails.nth(index).click();
		await page.waitForTimeout(500);
		await expect(deck.getByTestId('slide-overflow')).toHaveCount(0);
	}
}

async function openData(page: Page): Promise<void> {
	await page.keyboard.press('ControlOrMeta+,');
	await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
	await page.locator('[data-settings-section="data"]').click();
}

async function attach(info: TestInfo, name: string, value: unknown): Promise<void> {
	await info.attach(name, {
		body: JSON.stringify(value, null, 2),
		contentType: 'application/json'
	});
}

test('a first run shows the start view and leads from the note to the presented deck', async ({
	page
}, info) => {
	await visit(page);
	// The introduction stays. The first action opens the sample note.
	await expect(page.getByRole('heading', { level: 1 })).toContainText(
		'Markdown notes and slides, on your device'
	);
	await expect.poll(() => names(page)).toEqual(samples);
	for (const name of ['Sample deck', 'Welcome to DeckMark'])
		await expect(page.locator('#files-panel').getByText(name).first()).toBeVisible();
	await info.attach('first-run.png', { body: await page.screenshot(), contentType: 'image/png' });

	await page.getByTestId('welcome-open').click();
	const title = page.locator('input[aria-label^="File name"]');
	await expect(title).toHaveValue('Welcome to DeckMark');
	const editor = page.locator('.ProseMirror');
	await expect(editor).toContainText('Open the deck and press Present');
	await info.attach('sample-note.png', { body: await page.screenshot(), contentType: 'image/png' });
	await editor
		.locator('span[data-mdsh-wiki-link]')
		.first()
		.click({ position: { x: 20, y: 5 }, modifiers: ['ControlOrMeta'] });

	await expectSlidesFit(page);
	await info.attach('sample-deck.png', { body: await page.screenshot(), contentType: 'image/png' });
	await page.getByTestId('slide-present').click();
	await expect(page.getByTestId('slide-present-exit')).toBeAttached();
	await attach(info, 'first-run.json', await rows(page));
});

test('the samples follow the interface language', async ({ browser }) => {
	const context = await browser.newContext({ locale: 'fr-FR' });
	const page = await context.newPage();
	await visit(page);
	await expect
		.poll(() => names(page))
		.toEqual(['Bienvenue dans DeckMark.md', 'Exemple de présentation.md']);
	await page.getByTestId('welcome-open').click();
	await expect(page.locator('.ProseMirror')).toContainText('Présenter');
	await page.locator('#files-panel').getByText('Exemple de présentation').first().click();
	await expectSlidesFit(page);
	await context.close();
});

test('the start view does not wait for the samples', async ({ page }) => {
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	let heldChunks = 0;
	await page.route('**/_app/immutable/**/*.js', async (route) => {
		const response = await route.fetch();
		const body = await response.text();
		if (body.includes('Sample deck.md')) {
			heldChunks += 1;
			await held;
		}
		await route.fulfill({ response, body });
	});
	await visit(page);
	await expect(page.getByTestId('welcome-open')).toBeVisible();
	await expect.poll(() => heldChunks).toBe(1);
	expect(await rows(page)).toEqual([]);
	const before = await page.getByTestId('welcome-new').boundingBox();
	// A click before the seed ends opens the note when it exists.
	await page.getByTestId('welcome-open').hover();
	release();
	await expect.poll(() => names(page)).toEqual(samples);
	expect(await page.getByTestId('welcome-new').boundingBox()).toEqual(before);
});

test('one action deletes the samples and no later visit creates them again', async ({
	page
}, info) => {
	await visit(page);
	await expect.poll(() => names(page)).toEqual(samples);
	await runPaletteCommand(page, 'Delete the welcome samples');
	await expect.poll(() => names(page)).toEqual([]);
	expect(await rows(page, 'trashed')).toHaveLength(2);
	await expect(page.getByTestId('welcome-open')).toHaveCount(0);

	await page.reload();
	await ready(page);
	await expectNoSamples(page);

	// The database remains the proof when the browser lost the preferences.
	await page.evaluate(() => localStorage.clear());
	await page.reload();
	await ready(page);
	await expectNoSamples(page);
	await attach(info, 'deleted.json', { drafts: await rows(page) });
});

test('an existing user never receives the samples', async ({ page }) => {
	// A stored editor mode is the mark of an earlier session.
	await page.addInitScript(() => localStorage.setItem('mdsh:mode', 'wysiwyg'));
	await visit(page);
	await expectNoSamples(page);
});

test('two tabs of one first run hold one pair of samples', async ({ context }) => {
	const [first, second] = [await context.newPage(), await context.newPage()];
	await Promise.all([visit(first), visit(second)]);
	for (const page of [first, second]) {
		await expect
			.poll(() => page.locator('#files-panel').innerText())
			.toMatch(/Welcome to DeckMark[\s\S]*Sample deck/);
	}
	await first.waitForTimeout(1_000);
	expect(await names(first)).toEqual(samples);

	await runPaletteCommand(first, 'Delete the welcome samples');
	await expect.poll(() => names(first)).toEqual([]);
	const third = await context.newPage();
	await visit(third);
	await expectNoSamples(third);
	// The other tab moves the samples to its trash list and shows no document.
	await expect(second.locator('#files-panel')).toContainText('Document library (0)');
});

test('content that starts the first run replaces the samples', async ({ page }) => {
	await visit(page, '/?title=Shared&text=Body');
	await expect.poll(() => names(page)).toEqual(['Shared.md']);
	await page.waitForTimeout(1_000);
	expect(await names(page)).toEqual(['Shared.md']);
});

test('a backup holds the samples and a restore does not create them', async ({ page }, info) => {
	await visit(page);
	await expect.poll(() => names(page)).toEqual(samples);
	await openData(page);
	const pending = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Export a backup', exact: true }).click();
	const path = info.outputPath('welcome-backup.json');
	await (await pending).saveAs(path);
	const backup = JSON.parse(await readFile(path, 'utf8')) as { drafts: Row[] };
	expect(backup.drafts.map((row) => row.name).sort()).toEqual(samples);

	// Replace the library with an empty backup, then start again.
	await page.locator('input[type=file][accept*="json"]').setInputFiles({
		name: 'empty.json',
		mimeType: 'application/json',
		buffer: Buffer.from(JSON.stringify({ ...backup, drafts: [] }))
	});
	const choice = page.getByRole('dialog', { name: 'Restore the backup' });
	await choice.getByRole('button', { name: 'Replace', exact: true }).click();
	await expect.poll(() => names(page)).toEqual([]);
	await page.reload();
	await ready(page);
	await expectNoSamples(page);

	// The samples come back only from a backup that holds them.
	await openData(page);
	await page.locator('input[type=file][accept*="json"]').setInputFiles(path);
	await choice.getByRole('button', { name: 'Replace', exact: true }).click();
	await expect.poll(() => names(page)).toEqual(samples);
	await attach(info, 'backup.json', backup);
});
