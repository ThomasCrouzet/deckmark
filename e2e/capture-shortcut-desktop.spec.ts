import { expect, test, type Page } from '@playwright/test';
import { resetAppState } from './helpers';

// Issue #1058. The quick capture section belongs to DeckMark Desktop. Serve a
// desktop build (playwright.capture.config.ts) and set CAPTURE_REVIEW_DESKTOP=1.
// The native registration is a mock, so this run does not prove the system
// hotkey.

test.skip(process.env.CAPTURE_REVIEW_DESKTOP !== '1', 'Requires the Desktop edition server.');

const TAKEN = 'CommandOrControl+Shift+KeyK';

async function mockNative(page: Page) {
	await page.addInitScript((taken) => {
		Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' });
		const calls: string[] = [];
		let registered: string | null = null;
		const invoke = async (command: string, args: Record<string, unknown> = {}) => {
			switch (command) {
				case 'desktop_capture_register':
					calls.push(`register ${args.shortcut as string}`);
					if (args.shortcut === taken) throw 'HotKey already registered';
					registered = args.shortcut as string;
					return;
				case 'desktop_capture_unregister':
					calls.push('unregister');
					registered = null;
					return;
				case 'desktop_capture_status':
					return { registered: registered !== null, shortcut: registered };
				case 'plugin:menu|new':
					return [1, String(args.kind)];
				case 'take_pending_open_paths':
					return { grants: [], rejected: [], remaining: 0 };
				case 'plugin:event|listen':
					return 1;
				case 'agent_consent_get':
					return { allowAgents: false, clients: [], folders: [] };
				case 'agent_pending':
					return { requests: [] };
				case 'agent_log':
					return { entries: [] };
				case 'vault_status':
					return false;
				default:
					return null;
			}
		};
		Object.defineProperty(window, '__TAURI_INTERNALS__', {
			value: { transformCallback: () => 1, unregisterCallback: () => {}, invoke }
		});
		Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
			value: { unregisterListener: () => {} }
		});
		Object.assign(window, { __captureCalls__: calls });
	}, TAKEN);
}

const press = (page: Page, init: KeyboardEventInit) =>
	page.evaluate((value) => {
		document.activeElement?.dispatchEvent(
			new KeyboardEvent('keydown', { ...value, bubbles: true, cancelable: true })
		);
	}, init);

for (const [language, names] of [
	[
		'fr',
		{
			dialog: 'Réglages',
			taken: 'n’est pas disponible',
			invalid: 'Utilisez'
		}
	],
	['en', { dialog: 'Settings', taken: 'is not available', invalid: 'Use ' }]
] as const) {
	test(`records the quick capture shortcut with the keys (${language})`, async ({ page }, info) => {
		await mockNative(page);
		await resetAppState(page);
		await page.evaluate((value) => localStorage.setItem('mdsh:locale', value), language);
		await page.reload();
		await expect(page.locator('.mdsh-shell[aria-busy="false"]')).toBeVisible();
		await page.keyboard.press('Meta+,');
		const dialog = page.getByRole('dialog', { name: names.dialog, exact: true });
		await dialog.locator('[data-settings-section="capture"]').click();
		const section = dialog.getByTestId('capture-settings');
		const field = section.getByTestId('capture-shortcut');
		const space = language === 'fr' ? 'Espace' : 'Space';

		await expect(field).toHaveAttribute('readonly', '');
		await expect(field).toHaveValue(`⇧⌘${space}`);
		await section.getByTestId('capture-enabled').click();
		await expect(section.getByTestId('capture-enabled')).toBeChecked();

		// The field ignores a key until the registration ends.
		await expect(section.getByTestId('capture-enabled')).toBeEnabled();
		// AZERTY: A is on the US Q key.
		await field.focus();
		await press(page, { code: 'KeyQ', key: 'a', metaKey: true, shiftKey: true });
		await expect(field).toHaveValue('⇧⌘A');
		await expect(section.getByTestId('capture-settings-status')).toContainText('⇧⌘A');
		await expect(field).toBeFocused();

		// A shortcut that the system refuses keeps the previous one.
		await press(page, { code: 'KeyK', key: 'k', metaKey: true, shiftKey: true });
		await expect(section.getByRole('alert')).toContainText('⇧⌘K');
		await expect(section.getByRole('alert')).toContainText(names.taken);
		await expect(field).toHaveValue('⇧⌘A');
		await expect(section.getByTestId('capture-settings-status')).toContainText('⇧⌘A');

		for (const theme of ['light', 'dark'] as const) {
			await page.evaluate((value) => {
				document.documentElement.setAttribute('data-theme', value);
			}, theme);
			for (const width of [1280, 390]) {
				await page.setViewportSize({ width, height: 800 });
				// The message keeps the error color at each width.
				await expect
					.poll(() =>
						section.getByRole('alert').evaluate((node) => {
							const probe = document.createElement('i');
							probe.style.color = 'var(--color-danger)';
							node.append(probe);
							const danger = getComputedStyle(probe).color;
							probe.remove();
							return getComputedStyle(node).color === danger;
						})
					)
					.toBe(true);
				await page.screenshot({
					path: info.outputPath(`capture-${language}-${theme}-${width}.png`)
				});
			}
		}
		await page.setViewportSize({ width: 1280, height: 720 });

		await field.focus();
		await press(page, { code: 'KeyK', key: 'k' });
		await expect(section.getByRole('alert')).toContainText(names.invalid);
		// A chord of an app command cannot become a global shortcut.
		await press(page, { code: 'KeyS', key: 's', metaKey: true });
		await expect(section.getByRole('alert')).toBeVisible();
		await expect(field).toHaveValue('⇧⌘A');

		const calls = await page.evaluate(
			() => (window as unknown as { __captureCalls__: string[] }).__captureCalls__
		);
		expect(calls).not.toContain('register CommandOrControl+KeyS');
		expect(calls).toContain('register CommandOrControl+Shift+KeyQ');
		expect(await page.evaluate(() => localStorage.getItem('mdsh:capture-shortcut'))).toBe(
			'CommandOrControl+Shift+KeyQ'
		);
		await info.attach('capture-shortcut-calls.json', {
			body: JSON.stringify({ language, calls }),
			contentType: 'application/json'
		});
	});
}
