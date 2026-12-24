import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { resetAppState } from './helpers';
import {
	importMarkdown,
	openPresentationSource,
	presentationFixture,
	waitForPresentation
} from './presentation-helpers';

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

const DECK = presentationFixture(['# Opening', '# Middle', '# Closing']);

async function openDeck(page: Page, content = DECK, name = 'Talk.md') {
	await page.clock.install();
	await resetAppState(page);
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
	await importMarkdown(page, content, name);
	const editor = await waitForPresentation(page);
	// A reload before the first save would open the empty library.
	await expect.poll(() => savedContent(page)).toBe(content);
	return editor;
}

/** Reads the stored text of the open document. */
function savedContent(page: Page): Promise<string> {
	return page.evaluate(
		() =>
			new Promise<string>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const rows = request.result.transaction('drafts').objectStore('drafts').getAll();
					rows.onerror = () => reject(rows.error);
					rows.onsuccess = () => {
						request.result.close();
						resolve(rows.result.find((row) => row.open !== false)?.content ?? '');
					};
				};
			})
	);
}

test('shows an optional elapsed timer and keeps the choice for each document', async ({
	page
}, info) => {
	const editor = await openDeck(page);
	await page.getByTestId('slide-present').click();
	const toggle = editor.getByTestId('slide-present-timer-toggle');
	const timer = editor.getByRole('timer');
	await expect(toggle).toHaveAttribute('aria-pressed', 'false');
	await expect(timer).toHaveCount(0);

	// The timer counts from the start of the presentation, not from the toggle.
	await page.clock.fastForward(65_000);
	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-pressed', 'true');
	await expect(timer).toHaveText(/^01:[01]\d$/);
	await expect(timer).toHaveAccessibleName('Elapsed time');
	await expect(editor.getByTestId('slide-present-position')).toHaveText('1 / 3');
	await page.keyboard.press('ArrowRight');
	await expect(editor.getByTestId('slide-present-position')).toHaveText('2 / 3');
	await page.clock.fastForward(3_600_000);
	await expect(timer).toHaveText(/^1:01:[0-5]\d$/);
	await info.attach('timer.png', { body: await page.screenshot(), contentType: 'image/png' });

	// A new presentation of the same document starts at zero with the timer on.
	await page.getByTestId('slide-present-exit').click();
	await page.getByTestId('slide-present').click();
	await expect(timer).toHaveText(/^00:0\d$/);
	await page.getByTestId('slide-present-exit').click();
	expect(await savedContent(page)).toBe(DECK);

	await page.reload();
	await waitForPresentation(page);
	await page.getByTestId('slide-present').click();
	await expect(timer).toBeVisible();
	await page.getByTestId('slide-present-exit').click();

	// Another document keeps its own setting.
	await importMarkdown(page, presentationFixture(['# Other']), 'Other.md');
	await expect(editor.getByTestId('slide-canvas')).toContainText('Other');
	await page.getByTestId('slide-present').click();
	await expect(toggle).toHaveAttribute('aria-pressed', 'false');
	await expect(timer).toHaveCount(0);
});

test('counts down from the duration that the deck stores in its metadata', async ({ page }) => {
	const editor = await openDeck(page);
	const duration = editor.getByTestId('slide-duration');
	await duration.fill('20');
	await duration.press('Tab');
	await expect.poll(() => savedContent(page)).toContain('"version":1,');
	await expect.poll(() => savedContent(page)).toContain('"durationMinutes":20,');

	// An invalid entry keeps the last valid duration.
	await duration.fill('0');
	await duration.press('Tab');
	await expect(duration).toHaveValue('20');

	await page.reload();
	await waitForPresentation(page);
	await expect(duration).toHaveValue('20');
	await page.getByTestId('slide-present').click();
	await editor.getByTestId('slide-present-timer-toggle').click();
	const timer = editor.getByRole('timer');
	await expect(timer).toHaveAccessibleName('Remaining time');
	await expect(timer).toHaveText(/^(20:00|19:5\d)$/);
	await page.clock.fastForward(21 * 60_000);
	await expect(timer).toHaveText(/^-01:[0-5]\d$/);
	await expect(timer).toHaveAccessibleName('Time over the planned duration');
	await page.getByTestId('slide-present-exit').click();

	// An empty field removes the key, so the file has no trace of the option.
	await duration.fill('');
	await duration.press('Tab');
	await expect.poll(() => savedContent(page)).not.toContain('durationMinutes');
	await page.getByTestId('slide-present').click();
	await expect(timer).toHaveAccessibleName('Elapsed time');
});

test('keeps the exact bytes of a timed deck and refuses an invalid duration', async ({
	page
}, info) => {
	const fixture = await readFile('e2e/fixtures/compat/presentation-v1-duration.md', 'utf8');
	const editor = await openDeck(page, fixture);
	await expect(editor.getByTestId('slide-duration')).toHaveValue('20');
	await page.reload();
	await waitForPresentation(page);
	expect(await savedContent(page)).toBe(fixture);
	for (const value of ['0', '1.5', '601', '"20"', 'null']) {
		const invalid = fixture.replace('"durationMinutes":20', `"durationMinutes":${value}`);
		await openPresentationSource(editor);
		await editor.getByTestId('slide-source-editor').fill(invalid);
		await editor.getByTestId('slide-source-apply').click();
		await expect(editor.getByTestId('slide-source-error')).toBeVisible();
		await expect.poll(() => savedContent(page)).toBe(invalid);
		await editor.getByTestId('slide-source-editor').fill(fixture);
		await editor.getByTestId('slide-source-apply').click();
		await expect(editor.getByTestId('slide-source-error')).toHaveCount(0);
	}
	await info.attach('timed-deck.json', {
		body: JSON.stringify({ sha256: createHash('sha256').update(fixture).digest('hex') }),
		contentType: 'application/json'
	});
});

for (const width of [320, 360, 390]) {
	test(`keeps every Present control reachable at ${width} px`, async ({ page }, info) => {
		await page.setViewportSize({ width, height: 740 });
		// Firefox takes the size of the test display in full screen. The control
		// stays in the bar, and the page keeps the phone viewport.
		await page.addInitScript(() => {
			Element.prototype.requestFullscreen = () => Promise.reject(new Error('refused'));
		});
		const editor = await openDeck(page);
		await page.getByTestId('slide-present').click();
		await editor.getByTestId('slide-present-timer-toggle').click();
		await expect(editor.getByRole('timer')).toBeInViewport({ ratio: 1 });
		await expect(editor.getByTestId('slide-present-position')).toBeInViewport({ ratio: 1 });
		const buttons = editor.locator('.presentation-footer button');
		for (const button of await buttons.all()) await expect(button).toBeInViewport({ ratio: 1 });
		const boxes = await buttons.evaluateAll((nodes) =>
			nodes.map((node) => {
				const box = node.getBoundingClientRect();
				return { left: box.left, right: box.right, width: box.width, height: box.height };
			})
		);
		for (const [index, box] of boxes.entries()) {
			expect(box.width).toBeGreaterThanOrEqual(44);
			expect(box.height).toBeGreaterThanOrEqual(44);
			if (index > 0) expect(box.left).toBeGreaterThanOrEqual(boxes[index - 1]!.right - 0.5);
		}
		await info.attach(`present-${width}.png`, {
			body: await page.screenshot(),
			contentType: 'image/png'
		});
	});
}

test('uses French labels', async ({ page }) => {
	const editor = await openDeck(page);
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'fr'));
	await page.reload();
	await waitForPresentation(page);
	await expect(page.getByLabel('Durée (minutes)')).toBeVisible();
	await page.getByTestId('slide-present').click();
	await editor.getByRole('button', { name: 'Afficher le minuteur' }).click();
	await expect(editor.getByRole('timer', { name: 'Temps écoulé' })).toBeVisible();
	await expect(editor.getByRole('button', { name: 'Masquer le minuteur' })).toBeVisible();
});
