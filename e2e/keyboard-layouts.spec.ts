import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createFirstFile, openPalette, resetAppState } from './helpers';

// Issue #1033. Playwright types with a US layout only. These cases dispatch the
// `key` and `code` pairs that French (AZERTY), US (QWERTY) and German (QWERTZ)
// keyboards produce. With Command held, macOS can report the character of the
// key without Shift, so both shapes are covered.

interface Chord {
	code: string;
	key: string;
	shift: boolean;
}

const chord = (code: string, key: string, shift = false): Chord => ({ code, key, shift });

const SOURCE = [
	['AZERTY', chord('Period', '/', true)],
	['AZERTY with Command', chord('Period', ':', true)],
	['QWERTY', chord('Slash', '/')],
	['QWERTZ', chord('Digit7', '/', true)],
	['QWERTZ with Command', chord('Digit7', '7', true)]
] as const;

const FOCUS = [
	['AZERTY', chord('Comma', '.', true)],
	['AZERTY with Command', chord('Comma', ';', true)],
	['QWERTY', chord('Period', '.', true)],
	['QWERTY shifted', chord('Period', '>', true)],
	['QWERTZ', chord('Period', '.', true)]
] as const;

async function press(page: Page, { code, key, shift }: Chord, modifier: 'meta' | 'ctrl' = 'meta') {
	await page.evaluate(
		(init) => {
			(document.activeElement ?? document.body).dispatchEvent(
				new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true })
			);
		},
		{ code, key, shiftKey: shift, metaKey: modifier === 'meta', ctrlKey: modifier === 'ctrl' }
	);
}

async function usePlatform(page: Page, platform: string) {
	await page.addInitScript((value) => {
		Object.defineProperty(navigator, 'platform', { get: () => value });
	}, platform);
}

async function openReadMode(page: Page) {
	await resetAppState(page);
	await createFirstFile(page);
	await page.locator('button[data-mode="read"]').click();
	await expect(page.locator('.mdsh-preview')).toBeVisible({ timeout: 20_000 });
}

const source = (page: Page) => page.locator('button[data-mode="source"]');
const read = (page: Page) => page.locator('button[data-mode="read"]');

async function attach(info: TestInfo, name: string, value: unknown) {
	await info.attach(name, { body: JSON.stringify(value), contentType: 'application/json' });
}

test('the chord that types / opens Source mode on AZERTY, QWERTY and QWERTZ', async ({
	page
}, info) => {
	await usePlatform(page, 'MacIntel');
	await openReadMode(page);
	for (const [layout, event] of SOURCE) {
		await read(page).click();
		await expect(source(page), layout).toHaveAttribute('aria-checked', 'false');
		await press(page, event);
		await expect(source(page), layout).toHaveAttribute('aria-checked', 'true');
		await expect(page.locator('body'), layout).not.toHaveClass(/focus-mode/);
	}
	await expect(source(page)).toHaveAttribute('aria-keyshortcuts', 'Meta+/');
	await openPalette(page);
	await page.getByRole('combobox').fill('source');
	await expect(page.getByRole('option', { name: 'Mode : Source' })).toContainText('⌘/');
	await attach(info, 'source-chords.json', SOURCE);
});

test('the keys beside / do not open Source mode', async ({ page }) => {
	await usePlatform(page, 'MacIntel');
	await openReadMode(page);
	// AZERTY: the = key sits where QWERTY has /. Cmd+: has no Shift.
	// QWERTZ: the - key sits there. Cmd+- is the zoom chord.
	for (const event of [
		chord('Slash', '='),
		chord('Slash', '+', true),
		chord('Period', ':'),
		chord('Slash', '-')
	]) {
		await press(page, event);
		await page.waitForTimeout(250);
		await expect(read(page), event.key).toHaveAttribute('aria-checked', 'true');
	}
});

test('Focus mode keeps its own chord on AZERTY, QWERTY and QWERTZ', async ({ page }, info) => {
	await usePlatform(page, 'MacIntel');
	await openReadMode(page);
	const body = page.locator('body');
	for (const [layout, event] of FOCUS) {
		await press(page, event);
		await expect(body, layout).toHaveClass(/focus-mode/);
		await press(page, event);
		await expect(body, layout).not.toHaveClass(/focus-mode/);
		await expect(read(page), layout).toHaveAttribute('aria-checked', 'true');
	}
	await attach(info, 'focus-chords.json', FOCUS);
});

test('a German keyboard with Control keeps Focus mode on the . key', async ({ page }) => {
	await usePlatform(page, 'Linux x86_64');
	await openReadMode(page);
	await press(page, chord('Period', ':', true), 'ctrl');
	await expect(page.locator('body')).toHaveClass(/focus-mode/);
});

test('the section sign of a French PC keyboard does not open Source mode', async ({ page }) => {
	await usePlatform(page, 'Win32');
	await openReadMode(page);
	await press(page, chord('Slash', '\u00a7', true), 'ctrl');
	await page.waitForTimeout(250);
	await expect(read(page)).toHaveAttribute('aria-checked', 'true');
});

test.describe('a German system', () => {
	test.use({ locale: 'de-DE' });
	test('keeps Focus mode when macOS reports : for Shift and the . key', async ({ page }) => {
		await usePlatform(page, 'MacIntel');
		await openReadMode(page);
		await press(page, chord('Period', ':', true));
		await expect(page.locator('body')).toHaveClass(/focus-mode/);
		await expect(read(page)).toHaveAttribute('aria-checked', 'true');
	});
});

test('Settings records AZERTY chords and reports their real conflicts', async ({ page }, info) => {
	await usePlatform(page, 'MacIntel');
	await resetAppState(page);
	await createFirstFile(page);
	// AZERTY: the , key is where QWERTY has M.
	await press(page, chord('KeyM', ','));
	const dialog = page.getByRole('dialog', { name: 'Réglages', exact: true });
	await expect(dialog).toBeVisible();
	await dialog.locator('[data-settings-section="shortcuts"]').click();
	const feedback = dialog.getByTestId('shortcut-settings').getByRole('status');
	const field = (name: string) =>
		dialog.getByRole('textbox', { name: `Raccourci pour ${name}`, exact: true });

	const palette = field('Commandes');
	for (const [event, owner] of [
		[chord('Period', '/', true), 'Source'],
		[chord('Period', ':', true), 'Source'],
		[chord('Comma', ';', true), 'Mode focus']
	] as const) {
		await palette.focus();
		await press(page, event);
		await expect(feedback).toContainText(`utilise déjà ce raccourci : ${owner}`);
		await expect(palette).toHaveValue('⌘⇧P');
	}

	// Disable Source mode, then record its chord again. It is Cmd+/ and not
	// Cmd+Shift+/: Shift only types the character.
	await dialog
		.getByRole('button', { name: 'Désactiver le raccourci pour Source', exact: true })
		.click();
	await field('Source').focus();
	await press(page, chord('Period', '/', true));
	await expect(field('Source')).toHaveValue('⌘/');

	// A custom chord with a character stays on that character.
	await palette.focus();
	await press(page, chord('Comma', ';'));
	await expect(palette).toHaveValue('⌘;');
	await attach(info, 'recorded.json', { source: '⌘/', palette: '⌘;' });
});
