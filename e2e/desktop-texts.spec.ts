import { expect, test, type Page } from '@playwright/test';

// Issue #1048. DeckMark Desktop shows no text written for the Web edition and no
// developer detail. The native layer is a mock, so this run checks texts only.
test.skip(process.env.E2E_EDITION !== 'desktop', 'requires a desktop edition build');
// A first run: no stored mode, so the welcome samples are added.
test.use({ storageState: { cookies: [], origins: [] } });

const FORBIDDEN =
	/navigateur|\bbrowser|localhost|développement local|local development|DeckMark Web|sha-?256|\b0600\b|scripts\//i;

async function mockNative(page: Page) {
	await page.addInitScript(() => {
		const invoke = async (command: string, args: Record<string, unknown> = {}) => {
			switch (command) {
				case 'desktop_capture_status':
					return { registered: false, shortcut: null };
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
				case 'agent_skill_info':
					return { name: 'deckmark', version: '1.0.0', sha256: 'ab'.repeat(32), installed: null };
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
	});
}

for (const [language, names] of [
	[
		'fr',
		{ settings: 'Réglages', welcome: 'Ouvrir la note de bienvenue', profiles: /profils d’export/i }
	],
	['en', { settings: 'Settings', welcome: 'Open the welcome note', profiles: /export profiles/i }]
] as const) {
	test(`Desktop texts name no browser and no developer detail (${language})`, async ({
		page
	}, info) => {
		await mockNative(page);
		await page.addInitScript((value) => localStorage.setItem('mdsh:locale', value), language);
		await page.goto('/');
		await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
		const found: string[] = [];
		const check = async (where: string, text: string) => {
			const lines = text.split('\n').filter((line) => FORBIDDEN.test(line));
			if (!lines.length) return;
			found.push(...lines.map((line) => `${where}: ${line.trim()}`));
			await page.screenshot({ path: info.outputPath(`${language}-${where}.png`) });
		};

		// The welcome note of a first run.
		await page.getByRole('button', { name: names.welcome }).click();
		await expect(page.locator('.ProseMirror')).toContainText(/DeckMark/);
		await check('welcome', await page.locator('body').innerText());

		await page.keyboard.press('ControlOrMeta+,');
		const dialog = page.getByRole('dialog', { name: names.settings, exact: true });
		await expect(dialog.locator('[data-settings-section]').first()).toBeVisible();
		const sections = await dialog
			.locator('[data-settings-section]')
			.evaluateAll((rows) => rows.map((row) => row.getAttribute('data-settings-section')!));
		expect(sections.length).toBeGreaterThan(8);
		for (const section of sections) {
			await dialog.locator(`[data-settings-section="${section}"]`).click();
			await page.waitForTimeout(700);
			await check(`settings-${section}`, await dialog.innerText());
		}
		await page.keyboard.press('Escape');

		await openPaletteByKey(page);
		await page.getByRole('option', { name: names.profiles }).click();
		const profiles = page.getByTestId('export-profiles');
		await expect(profiles).toBeVisible();
		await check('export-profiles', await profiles.innerText());

		expect(found).toEqual([]);
	});
}

async function openPaletteByKey(page: Page) {
	await page.keyboard.press('ControlOrMeta+Shift+p');
	await expect(page.getByRole('combobox')).toBeVisible();
}
