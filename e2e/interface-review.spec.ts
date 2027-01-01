import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createFirstFile, openPalette, resetAppState, writeSourceContent } from './helpers';

// Risks (bug wave 3 findings UI1-5, UI2-3, UI2-4, PLATFORM-4 and the status
// bar backup label):
// - Escape does not close the find bar after a click in the document.
// - A disabled shortcut leaves empty brackets or a dangling comma in the
//   names of the sidebar buttons.
// - The workspaces footer states a count while the list failed to load.
// - The first paint before the locale chunk shows an empty status bar and
//   an empty returning welcome card.
// - Under 400 px the backup reminder button shows nothing.

const DAY = 24 * 60 * 60 * 1000;

async function ready(page: Page): Promise<void> {
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ timeout: 15_000 });
}

async function evidence(info: TestInfo, name: string, value: unknown): Promise<void> {
	await info.attach(name, {
		body: JSON.stringify(
			{
				command: 'npx playwright test e2e/interface-review.spec.ts --project=chromium --retries=0',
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

async function savedNote(page: Page, content: string): Promise<void> {
	await writeSourceContent(page, content);
	await expect(page.locator('#app-statusbar [data-testid="save-state"]')).toBeVisible({
		timeout: 15_000
	});
}

test('Escape closes the find bar after a click in the document', async ({ page }) => {
	await resetAppState(page);
	await createFirstFile(page);
	await savedNote(page, 'texte un\n\ntexte deux\n');
	for (const mode of ['Mode : Éditer', 'Mode : Lire']) {
		await page.getByRole('radio', { name: mode }).click();
		const surface = page.locator(mode === 'Mode : Éditer' ? '.ProseMirror' : '.mdsh-preview');
		await expect(surface).toContainText('texte deux', { timeout: 15_000 });
		await page.keyboard.press('ControlOrMeta+f');
		const find = page.getByRole('searchbox', { name: 'Rechercher dans ce document' });
		await expect(find).toBeFocused();
		await find.fill('texte');
		await surface.getByText('texte deux').click();
		await expect(find).not.toBeFocused();
		await page.keyboard.press('Escape');
		await expect(find, mode).toHaveCount(0);
	}
});

test('Escape that closes the slash menu keeps the find bar open', async ({ page }) => {
	// R3-F3: one Escape closes one surface.
	await resetAppState(page);
	await createFirstFile(page);
	await savedNote(page, 'texte un\n\ntexte deux\n');
	await page.getByRole('radio', { name: 'Mode : Éditer' }).click();
	const surface = page.locator('.ProseMirror');
	await expect(surface).toContainText('texte deux', { timeout: 15_000 });
	await page.keyboard.press('ControlOrMeta+f');
	const find = page.getByRole('searchbox', { name: 'Rechercher dans ce document' });
	await expect(find).toBeFocused();
	await find.fill('texte');
	await surface.getByText('texte deux').click();
	await page.keyboard.press('End');
	await page.keyboard.press('Enter');
	await page.keyboard.type('/');
	const menu = page.locator('.milkdown-slash-menu');
	await expect(menu).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();
	await expect(find).toHaveCount(1);
	await page.keyboard.press('Escape');
	await expect(find).toHaveCount(0);
});

test('a disabled shortcut leaves no empty brackets in sidebar names', async ({ page }, info) => {
	await resetAppState(page);
	await page.evaluate(() =>
		localStorage.setItem(
			'mdsh:shortcuts:web',
			JSON.stringify({ new: null, import: null, 'close-file': null })
		)
	);
	await page.reload();
	await ready(page);
	await createFirstFile(page);
	const aside = page.locator('aside');
	const names = {
		newFile: await aside
			.locator('button[aria-label^="Nouveau fichier"]')
			.first()
			.getAttribute('aria-label'),
		importFile: await aside
			.locator('button[aria-label^="Importer un fichier"]')
			.first()
			.getAttribute('aria-label'),
		closeTitle: await aside.locator('.mdsh-file-close').first().getAttribute('title')
	};
	await evidence(info, 'disabled-shortcut-names.json', names);
	expect(names.newFile).toBe('Nouveau fichier');
	expect(names.importFile).toBe('Importer un fichier markdown, Importer .md');
	expect(names.closeTitle).toBe('Fermer');
});

test('the workspaces footer gives no count when the list fails to load', async ({ page }, info) => {
	await page.addInitScript(() => {
		const fail = (store: IDBObjectStore) =>
			(window as unknown as { __failWorkspaces?: boolean }).__failWorkspaces &&
			store.name === 'workspaces';
		const error = () => new DOMException('Injected workspace read failure', 'UnknownError');
		for (const method of ['getAll', 'openCursor', 'getAllKeys', 'openKeyCursor'] as const) {
			const onStore = IDBObjectStore.prototype[method] as (...args: unknown[]) => IDBRequest;
			IDBObjectStore.prototype[method] = function (this: IDBObjectStore, ...args: unknown[]) {
				if (fail(this)) throw error();
				return onStore.apply(this, args);
			} as never;
			const onIndex = IDBIndex.prototype[method] as (...args: unknown[]) => IDBRequest;
			IDBIndex.prototype[method] = function (this: IDBIndex, ...args: unknown[]) {
				if (fail(this.objectStore)) throw error();
				return onIndex.apply(this, args);
			} as never;
		}
	});
	await resetAppState(page);
	await createFirstFile(page);
	await page.evaluate(() => {
		(window as unknown as { __failWorkspaces?: boolean }).__failWorkspaces = true;
	});
	await openPalette(page);
	await page.keyboard.type('Charger un espace de travail');
	await page.keyboard.press('Enter');
	const dialog = page.getByRole('dialog', { name: 'Espaces de travail' });
	await expect(dialog).toBeVisible();
	await expect(dialog.getByRole('button', { name: /Réessayer/ })).toBeVisible();
	const footer = dialog.locator('footer');
	const text = await footer.innerText();
	await evidence(info, 'workspaces-footer.json', { text });
	expect(text).not.toMatch(/\d+ espaces? de travail/);
	await expect(footer).toContainText('Sauvegardez le jeu de fichiers ouverts');
});

// A service worker that controls the page serves the chunks from its cache,
// and page.route does not see those requests. Block it so the catalog is held.
test.describe('without a service worker', () => {
	test.use({ serviceWorkers: 'block' });

	test('the first paint shows the status bar and the welcome card before the locale chunk', async ({
		page
	}, info) => {
		await resetAppState(page);
		await createFirstFile(page);
		await savedNote(page, '# Boot note\n\nOne two three.\n');
		await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
		// Hold the full English and French catalogs. Only these chunks hold the
		// text of the backup row error.
		const held: string[] = [];
		await page.route('**/_app/immutable/**/*.js', async (route) => {
			const response = await route.fetch();
			const body = await response.text();
			if (
				/\{count\|item is\|items are\} not valid|\{count\|élément enregistré n’est pas valide/.test(
					body
				)
			) {
				held.push(route.request().url());
				await route.abort();
				return;
			}
			await route.fulfill({ response, body });
		});
		await page.reload();
		await ready(page);
		const bar = page.locator('#app-statusbar');
		await expect(bar).toContainText(/\d+ words?/);
		const statusText = await bar.innerText();
		expect(held.length).toBeGreaterThan(0);
		// Close the note: a returning user sees the welcome card.
		await page.locator('aside .mdsh-file-close').first().click();
		const welcome = page.locator('main');
		await expect(welcome.getByRole('heading').first()).not.toHaveText('');
		const welcomeText = await welcome.innerText();
		await evidence(info, 'boot-first-paint.json', { held, statusText, welcomeText });
		await expect(welcome.getByRole('heading', { level: 1 })).toHaveText(/\S/);
	});
});

test('under 400 px the backup reminder button still shows its icon', async ({ page }, info) => {
	await resetAppState(page);
	await createFirstFile(page);
	await savedNote(page, '# Backup note\n\nLocal content that needs a backup.\n');
	await page.evaluate((now) => {
		localStorage.setItem(
			'mdsh:storage:last-external-backup',
			String(now - 60 * 24 * 60 * 60 * 1000)
		);
		localStorage.removeItem('mdsh:storage:last-backup-reminder');
	}, Date.now());
	await page.setViewportSize({ width: 360, height: 740 });
	await page.reload();
	await ready(page);
	const button = page
		.locator('#app-statusbar')
		.getByRole('button', { name: 'Sauvegarder vos documents', exact: true });
	await expect(button).toBeVisible();
	const layout = await button.evaluate((node) => {
		const bar = document.querySelector('#app-statusbar')!.getBoundingClientRect();
		const box = node.getBoundingClientRect();
		const icon = node.querySelector('svg')?.getBoundingClientRect() ?? null;
		return {
			barWidth: bar.width,
			buttonWidth: box.width,
			iconWidth: icon?.width ?? 0,
			iconInside: icon ? icon.left >= box.left - 0.5 && icon.right <= box.right + 0.5 : false
		};
	});
	await evidence(info, 'backup-label-layout.json', { layout, day: DAY });
	expect(layout.barWidth).toBeLessThan(400);
	expect(layout.iconWidth).toBeGreaterThanOrEqual(16);
	expect(layout.iconInside).toBe(true);
	expect(layout.buttonWidth).toBeGreaterThanOrEqual(16);
});

test('a disabled shortcut leaves no empty brackets in toolbar and phone bar titles', async ({
	page
}, info) => {
	await resetAppState(page);
	await page.evaluate(() =>
		localStorage.setItem(
			'mdsh:shortcuts:web',
			JSON.stringify({
				sidebar: null,
				palette: null,
				'mode-wysiwyg': null,
				'mode-source': null,
				'mode-read': null
			})
		)
	);
	await page.reload();
	await ready(page);
	await createFirstFile(page);
	const toolbar = await page
		.locator('button[title^="Panneau"], button[title^="Palette de commandes"]')
		.evaluateAll((buttons) => buttons.map((button) => button.getAttribute('title')));
	await page.setViewportSize({ width: 390, height: 800 });
	const bar = page.getByTestId('phone-document-bar');
	await expect(bar).toBeVisible();
	const phone = await bar
		.locator('button[title]')
		.evaluateAll((buttons) => buttons.map((button) => button.getAttribute('title')));
	await evidence(info, 'disabled-shortcut-titles.json', { toolbar, phone });
	expect(toolbar).toEqual(expect.arrayContaining(['Panneau', 'Palette de commandes']));
	expect(phone).toEqual(expect.arrayContaining(['Mode : Éditer', 'Mode : Source', 'Mode : Lire']));
	for (const title of [...toolbar, ...phone]) expect(title).not.toMatch(/\(\s*\)/);
});
