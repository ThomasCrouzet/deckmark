import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { resetAppState } from './helpers';
import {
	importMarkdown,
	openPresentationSource,
	waitForPresentation
} from './presentation-helpers';

// Risks (bug wave 3 findings PRESENT-3, PRESENT-4, PRESENT-5 and PRESENT-7):
// - A new text box takes its color from the deck theme, not from its slide
//   background, so it can be invisible on its own slide.
// - An aspect ratio change scales the two axes apart, so images and
//   ellipses change shape.
// - Arrow keys and Delete act on the selected object while the keyboard
//   focus is on a filmstrip thumbnail or a header button.
// - The body order and the metadata order of slides disagree.
//
// Each case imports a deck, uses the visible editor and reads the saved
// presentation metadata from the advanced source view.

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

interface Element {
	id: string;
	type: string;
	x: number;
	y: number;
	width: number;
	height: number;
	color: string;
	fontSize: number;
	strokeWidth: number;
}
interface Deck {
	width: number;
	height: number;
	theme: string;
	slides: Array<{ id: string; background: string; elements: Element[] }>;
}

function element(id: string, type: string, extra: Partial<Element> = {}) {
	return {
		id,
		type,
		x: 100,
		y: 100,
		width: 400,
		height: 225,
		rotation: 0,
		fill: type === 'text' || type === 'image' ? 'transparent' : '#dbeafe',
		stroke: type === 'text' || type === 'image' ? 'none' : '#1f2937',
		strokeWidth: type === 'text' || type === 'image' ? 0 : 4,
		color: '#111827',
		fontSize: 40,
		textAlign: 'left',
		content: '',
		...extra
	};
}

function deckSource(deck: Record<string, unknown>, body: string): string {
	return `${body}\n\n<!-- mdsh-presentation\n${JSON.stringify(deck)}\n-->\n`;
}

async function open(page: Page, source: string): Promise<Locator> {
	await resetAppState(page);
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
	await importMarkdown(page, source, 'Review deck.md');
	const editor = await waitForPresentation(page);
	await expect(editor.getByTestId('slide-canvas')).toBeVisible();
	return editor;
}

async function savedDeck(editor: Locator): Promise<{ deck: Deck; source: string }> {
	await expect(editor.locator('.save-state')).toHaveText('saved', { timeout: 10_000 });
	await openPresentationSource(editor);
	const source = await editor.getByTestId('slide-source-editor').inputValue();
	const match = /<!-- mdsh-presentation\n([\s\S]*?)\n-->/.exec(source);
	if (!match) throw new Error('The presentation metadata is missing.');
	await editor.getByTestId('slide-source-cancel').click();
	await expect(editor.getByTestId('slide-source-editor')).toHaveCount(0);
	return { deck: JSON.parse(match[1]!) as Deck, source };
}

async function evidence(info: TestInfo, name: string, value: unknown): Promise<void> {
	await info.attach(name, {
		body: JSON.stringify(
			{
				command:
					'npx playwright test e2e/presentation-inspector-review.spec.ts --project=chromium --retries=0',
				...info.config.metadata,
				project: info.project.name,
				value
			},
			null,
			2
		),
		contentType: 'application/json'
	});
}

test('a new text box contrasts with its own slide background', async ({ page }, info) => {
	const editor = await open(
		page,
		deckSource(
			{
				version: 1,
				width: 1280,
				height: 720,
				theme: 'dark',
				slides: [
					{ id: 'dark-slide', background: '#172033', notes: '', elements: [] },
					{ id: 'white-slide', background: '#ffffff', notes: '', elements: [] }
				]
			},
			'<!-- mdsh-slide:dark-slide -->\n\n---\n\n<!-- mdsh-slide:white-slide -->\n'
		)
	);
	await editor.getByTestId('slide-thumbnail').nth(1).click();
	await editor.getByTestId('slide-add-text').click();
	const inline = editor.getByTestId('slide-text-editor');
	await inline.press('Escape');
	await editor.getByTestId('slide-thumbnail').nth(0).click();
	await editor.getByTestId('slide-add-text').click();
	await inline.press('Escape');
	const { deck } = await savedDeck(editor);
	const onWhite = deck.slides[1]!.elements.find((entry) => entry.type === 'text');
	const onDark = deck.slides[0]!.elements.find((entry) => entry.type === 'text');
	await evidence(info, 'text-contrast.json', { onWhite, onDark });
	expect(onWhite?.color).toBe('#172033');
	expect(onDark?.color).toBe('#f8fafc');
});

test('an aspect ratio change keeps the shape of every object', async ({ page }, info) => {
	const editor = await open(
		page,
		deckSource(
			{
				version: 1,
				width: 1280,
				height: 720,
				theme: 'light',
				slides: [
					{
						id: 'shapes',
						background: '#ffffff',
						notes: '',
						elements: [
							element('circle', 'ellipse', { width: 300, height: 300 }),
							element('box', 'rectangle')
						]
					}
				]
			},
			'<!-- mdsh-slide:shapes -->\n'
		)
	);
	const steps: Array<{ aspect: string; deck: Deck }> = [];
	for (const aspect of ['1:1', '4:3', '16:9']) {
		await editor.getByTestId('slide-aspect').selectOption(aspect);
		const { deck } = await savedDeck(editor);
		steps.push({ aspect, deck });
	}
	await evidence(info, 'aspect-geometry.json', steps);
	for (const { aspect, deck } of steps) {
		const [circle, box] = deck.slides[0]!.elements;
		expect(circle!.width / circle!.height, `${aspect} circle`).toBeCloseTo(1, 5);
		expect(box!.width / box!.height, `${aspect} box`).toBeCloseTo(400 / 225, 5);
		for (const entry of [circle!, box!]) {
			expect(entry.x).toBeGreaterThanOrEqual(0);
			expect(entry.y).toBeGreaterThanOrEqual(0);
			expect(entry.x + entry.width).toBeLessThanOrEqual(deck.width + 0.001);
			expect(entry.y + entry.height).toBeLessThanOrEqual(deck.height + 0.001);
		}
	}
	// 16:9 to 1:1 keeps the size and centers the slide content vertically.
	const square = steps[0]!.deck;
	expect(square.height).toBe(1280);
	expect(square.slides[0]!.elements[1]).toMatchObject({ x: 100, y: 380, width: 400, height: 225 });
	// 1:1 to 4:3 scales the content to fit, with its stroke.
	const four = steps[1]!.deck.slides[0]!.elements[1]!;
	expect(four.width).toBeCloseTo(300, 5);
	expect(four.strokeWidth).toBeCloseTo(3, 5);
});

test('keys on a thumbnail or a header button do not change the selected object', async ({
	page
}, info) => {
	const editor = await open(
		page,
		deckSource(
			{
				version: 1,
				width: 1280,
				height: 720,
				theme: 'light',
				slides: [
					{
						id: 'first',
						background: '#ffffff',
						notes: '',
						elements: [element('box', 'rectangle')]
					},
					{ id: 'second', background: '#ffffff', notes: '', elements: [] }
				]
			},
			'<!-- mdsh-slide:first -->\n\n---\n\n<!-- mdsh-slide:second -->\n'
		)
	);
	const box = editor.locator('[data-testid="slide-object"][data-object-id="box"]');
	await editor.getByTestId('slide-object-list-item').first().click();
	await expect(box).toHaveAttribute('aria-pressed', 'true');
	const before = await box.boundingBox();

	await editor.getByTestId('slide-thumbnail').first().focus();
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('Shift+ArrowDown');
	await page.keyboard.press('Backspace');
	await page.keyboard.press('Delete');
	await editor.getByTestId('slide-add-text').focus();
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('Delete');

	await expect(box).toHaveCount(1);
	const after = await box.boundingBox();
	await evidence(info, 'focus-keys.json', { before, after });
	expect(after).toEqual(before);

	// The object list keeps its keyboard path to move and delete the object.
	await editor.getByTestId('slide-object-list-item').first().click();
	await page.keyboard.press('ArrowRight');
	await expect.poll(async () => (await box.boundingBox())!.x).toBeGreaterThan(before!.x);
	await page.keyboard.press('Delete');
	await expect(box).toHaveCount(0);
});

test('the body order of slides wins over the metadata array order', async ({ page }, info) => {
	const body =
		'<!-- mdsh-slide:alpha -->\n\n<!-- mdsh-element:alpha-text -->\nAlpha slide\n\n---\n\n' +
		'<!-- mdsh-slide:beta -->\n\n<!-- mdsh-element:beta-text -->\nBeta slide\n';
	const editor = await open(
		page,
		deckSource(
			{
				version: 1,
				width: 1280,
				height: 720,
				theme: 'light',
				slides: [
					{
						id: 'beta',
						background: '#ffffff',
						notes: '',
						elements: [element('beta-text', 'text')]
					},
					{
						id: 'alpha',
						background: '#ffffff',
						notes: '',
						elements: [element('alpha-text', 'text')]
					}
				]
			},
			body
		)
	);
	await expect(editor.getByTestId('slide-thumbnail').nth(0)).toHaveAttribute(
		'data-slide-id',
		'alpha'
	);
	await expect(editor.getByTestId('slide-thumbnail').nth(1)).toHaveAttribute(
		'data-slide-id',
		'beta'
	);
	await editor.getByTestId('slide-background').fill('#fefefe');
	const { deck, source } = await savedDeck(editor);
	await evidence(info, 'slide-order.json', { order: deck.slides.map((slide) => slide.id), source });
	expect(deck.slides.map((slide) => slide.id)).toEqual(['alpha', 'beta']);
	expect(source.indexOf('Alpha slide')).toBeLessThan(source.indexOf('Beta slide'));
});

test('a new text box starts empty and shows the hint only while editing', async ({
	page
}, info) => {
	const editor = await open(
		page,
		deckSource(
			{
				version: 1,
				width: 1280,
				height: 720,
				theme: 'light',
				slides: [{ id: 'only', background: '#ffffff', notes: '', elements: [] }]
			},
			'<!-- mdsh-slide:only -->\n'
		)
	);
	await editor.getByTestId('slide-add-text').click();
	const inline = editor.getByTestId('slide-text-editor');
	await expect(inline).toHaveValue('');
	await expect(inline).toHaveAttribute('placeholder', 'Your text');
	await inline.press('Escape');
	const content = editor
		.getByTestId('slide-canvas')
		.locator('.mdsh-slide-element-content[data-empty-hint]');
	await expect(content).toHaveCount(1);
	const hint = await content.evaluate((element) => getComputedStyle(element, '::before').content);
	const { deck } = await savedDeck(editor);
	const text = deck.slides[0]!.elements.find((entry) => entry.type === 'text');
	await evidence(info, 'empty-text-hint.json', { text, hint });
	expect(text?.content).toBe('');
	expect(hint).toBe('"Your text"');
});
