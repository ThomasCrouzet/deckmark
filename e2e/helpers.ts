import { expect, type Page } from '@playwright/test';

const firstResetGenerations = new WeakMap<Page, number>();

/**
 * Delete all app IndexedDB databases before a test to get a clean state.
 * Select source mode in localStorage by default. This prevents the Milkdown Crepe
 * lazy load and makes tests faster and deterministic.
 *
 * The first call on a fresh test page (about:blank) uses one init script and one
 * navigation instead of the reset page plus the application page: no app boot has
 * run in the context yet, so no IndexedDB database exists to delete and the only
 * stored value is the mode of the config storageState, which the script
 * overwrites. The generation guard keeps a reload inside a test from resetting
 * the state the test created. The origin guard keeps the script off other
 * origins a test visits on purpose: an init script runs on every later
 * navigation, and sessionStorage is per origin, so without it a second origin
 * would get the forced mode and locale (host-transfer.spec.ts). Later calls
 * keep the reset page flow, which clears the storage the test created and lets
 * the init scripts of the test run again on the application page.
 */
export async function resetAppState(
	page: Page,
	opts: { mode?: 'wysiwyg' | 'source' | 'read' } = {}
) {
	const mode = opts.mode ?? 'source';
	if (page.url() === 'about:blank') {
		const generation = (firstResetGenerations.get(page) ?? 0) + 1;
		firstResetGenerations.set(page, generation);
		// page.request resolves '/' against the same baseURL as page.goto and
		// answers the absolute URL without booting the application.
		const probe = await page.request.get('/');
		const appOrigin = new URL(probe.url()).origin;
		await probe.dispose();
		await page.addInitScript(
			({ forcedMode, current, key, appOrigin }) => {
				if (location.origin !== appOrigin) return;
				if (Number(sessionStorage.getItem(key) ?? 0) >= current) return;
				sessionStorage.setItem(key, String(current));
				localStorage.setItem('mdsh:mode', forcedMode);
				localStorage.setItem('mdsh:locale', 'fr');
				// Best effort: a fresh context has no database to delete. A delete
				// queued here runs before the app opens the database on this same
				// navigation, so that open sees the deleted state.
				for (const name of ['mdsh', 'mdsh-fs']) {
					indexedDB.deleteDatabase(name).onblocked = () => {};
				}
			},
			{ forcedMode: mode, current: generation, key: 'mdsh:e2e:reset-generation', appOrigin }
		);
		await page.goto('/');
	} else {
		// The service worker fallback excludes /api. A controlled context must still open
		// this neutral document without running the app.
		const resetPath = '/api/__mdsh_e2e_reset__';
		const resetRoute = '**' + resetPath;
		await page.route(resetRoute, (route) =>
			route.fulfill({
				status: 200,
				contentType: 'text/html',
				body: '<!doctype html><html><head><title>Reset</title></head><body></body></html>'
			})
		);
		try {
			await page.goto(resetPath);
			await page.evaluate(async (forcedMode) => {
				await Promise.all(
					['mdsh', 'mdsh-fs'].map(
						(name) =>
							new Promise<void>((resolve, reject) => {
								const request = indexedDB.deleteDatabase(name);
								request.onsuccess = () => resolve();
								request.onerror = () =>
									reject(request.error ?? new Error(`Deletion failed: ${name}`));
								request.onblocked = () =>
									reject(new Error(`Deletion blocked by an open connection: ${name}`));
							})
					)
				);
				localStorage.clear();
				localStorage.setItem('mdsh:mode', forcedMode);
				localStorage.setItem('mdsh:locale', 'fr');
			}, mode);
		} finally {
			await page.unroute(resetRoute);
		}
		await page.goto('/');
	}
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({
		state: 'visible',
		timeout: 15_000
	});
}

/**
 * Create the first note from the Welcome screen button in `<main>`.
 * Wait until the toolbar rename input shows the active file.
 */
export async function createFirstFile(page: Page) {
	// Prefer data-testid (locale-stable). Fallback: FR label in <main>.
	const byTestId = page.locator('main [data-testid="welcome-new"]');
	if (await byTestId.count()) {
		await byTestId.click();
	} else {
		await page
			.locator('main')
			.getByRole('button', { name: /Nouveau fichier/ })
			.click();
	}
	await page.getByTestId('create-note').click();
	// §B1.7/B1.8 - The accessible name includes keyboard hints. Match its prefix.
	await expect(page.locator('input[aria-label^="Nom du fichier"]')).toBeVisible({
		timeout: 10_000
	});
	await expect
		.poll(
			() =>
				page.evaluate(
					() =>
						new Promise<number>((resolve) => {
							const request = indexedDB.open('mdsh');
							request.onerror = () => resolve(0);
							request.onsuccess = () => {
								const database = request.result;
								if (!database.objectStoreNames.contains('drafts')) {
									database.close();
									resolve(0);
									return;
								}
								const count = database.transaction('drafts').objectStore('drafts').count();
								count.onerror = () => {
									database.close();
									resolve(0);
								};
								count.onsuccess = () => {
									database.close();
									resolve(count.result);
								};
							};
						})
				),
			{ timeout: 10_000 }
		)
		.toBeGreaterThan(0);
}

/** Open the command palette from the toolbar button. */
export async function openPalette(page: Page, timeout = 5_000) {
	await page.getByRole('button', { name: 'Palette de commandes' }).click();
	await expect(page.getByRole('dialog', { name: 'Palette de commandes' })).toBeVisible({
		timeout
	});
}

/** Open the labeled Actions menu from the toolbar. */
export async function openActions(page: Page) {
	await page.locator('[data-actions-trigger]').click();
	await expect(actionsMenu(page)).toBeVisible();
}

/** The Actions menu of the top bar (decision O2): an anchored menu, not a dialog. */
export function actionsMenu(page: Page) {
	return page.getByRole('menu', { name: 'Actions', exact: true });
}

// The Export menu holds these commands, and the document row menu holds the
// copy and original commands (issue #1057). The Actions menu holds the rest.
const EXPORT_MENU_IDS = [
	'save',
	'save-as',
	'save-disk',
	'export-md',
	'export-pdf',
	'export-html',
	'export-all',
	'backup'
];

/** Run one command from its menu of the shell. `id` is the command palette id. */
export async function runAction(page: Page, id: string) {
	if (EXPORT_MENU_IDS.includes(id)) {
		await page.locator('#app-toolbar .export-action').click();
		await page.locator(`#export-menu [data-menu-item="${id}"]`).click();
		return;
	}
	if (id === 'edit-copy' || id === 'edit-original') {
		const menu = await openRowMenu(page);
		await menu.locator(`[data-menu-item="${id}"]`).click();
		return;
	}
	await openActions(page);
	await actionsMenu(page).locator(`[data-menu-item="${id}"]`).click();
}

/**
 * Download the active document from the top bar. The Export button opens the
 * "Save and export" menu (decision O2); its Download item writes the file.
 */
export async function exportFromToolbar(page: Page) {
	await page.locator('#app-toolbar .export-action').click();
	await page.locator('#export-menu [data-menu-item="export-md"]').click();
}

/**
 * Open the row menu of the active document in the sidebar (decision D6). It
 * replaces the former "Actions du document" disclosure.
 */
export async function openRowMenu(page: Page) {
	await page.locator('#files-panel [data-row-menu][data-active="true"]').click();
	const menu = page.locator('[role="menu"][id^="row-menu-"]');
	await expect(menu).toBeVisible();
	return menu;
}

/** Select source mode from the toolbar for deterministic CodeMirror behavior. */
export async function switchToSource(page: Page) {
	// The mode control has `role="radio"`. Use its unique and stable `data-mode` value.
	await page.locator('button[data-mode="source"]').click();
	await expect(page.locator('.cm-content').first()).toBeVisible({ timeout: 10_000 });
}

/**
 * Rename the active file through the toolbar input. The sidebar shows this name
 * unless a YAML `title` value has priority.
 */
export async function renameActiveFile(page: Page, newName: string) {
	const input = page.locator('input[aria-label^="Nom du fichier"]');
	await input.waitFor({ timeout: 10_000 });
	await input.fill(newName);
	await input.press('Enter');
	// Wait for the 800 ms success flash and for the store to update the sidebar.
	await page.waitForTimeout(900);
}

/**
 * Replace all CodeMirror content in source mode. Select all text, then insert text.
 * resetAppState must already have selected source mode.
 */
export async function writeSourceContent(page: Page, content: string) {
	// Select source mode explicitly. Async restoration of `mdsh:mode` can finish after
	// automation creates a file and leave the app in WYSIWYG mode without `.cm-content`.
	// The click is idempotent when source mode is already active.
	const sourceBtn = page.locator('button[data-mode="source"]');
	if (await sourceBtn.count()) await sourceBtn.click();
	const editor = page.locator('.cm-content').first();
	await editor.waitFor({ timeout: 10_000 });
	await editor.click();
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.press('Delete');
	await page.keyboard.insertText(content);
	// Wait for the 400 ms save delay and a margin so persistence can finish.
	await page.waitForTimeout(600);
}

/**
 * Make the selected localStorage keys fail like a blocked or exhausted store.
 * Reads raise SecurityError; writes and removals raise QuotaExceededError.
 * The patch applies to the current document and to each later navigation.
 */
export async function blockPreferenceStorage(page: Page, keys: string[]): Promise<void> {
	const install = (blockedKeys: string[]) => {
		const blocked = new Set(blockedKeys);
		const get = Storage.prototype.getItem;
		const set = Storage.prototype.setItem;
		const remove = Storage.prototype.removeItem;
		Storage.prototype.getItem = function (key: string) {
			if (blocked.has(key)) throw new DOMException('Storage blocked', 'SecurityError');
			return get.call(this, key);
		};
		Storage.prototype.setItem = function (key: string, value: string) {
			if (blocked.has(key)) throw new DOMException('Storage full', 'QuotaExceededError');
			return set.call(this, key, value);
		};
		Storage.prototype.removeItem = function (key: string) {
			if (blocked.has(key)) throw new DOMException('Storage full', 'QuotaExceededError');
			return remove.call(this, key);
		};
	};
	await page.addInitScript(install, keys);
	await page.evaluate(install, keys);
}

export interface SeedFile {
	name: string;
	content: string;
}

/**
 * Import notes through the file input, then close the import report.
 * Use this for long notes: WebKit needs about 25 s to insert 280 KB as keyboard text.
 */
export async function importNotes(page: Page, files: SeedFile[]) {
	await page.locator('input[type=file][accept*="text/markdown"]').setInputFiles(
		files.map(({ name, content }) => ({
			name: `${name}.md`,
			mimeType: 'text/markdown',
			buffer: Buffer.from(content)
		}))
	);
	await page.getByRole('button', { name: 'Fermer le bilan d’import', exact: true }).click();
}

/**
 * Seed `n` files through the UI: create, rename, and write each file.
 * This is slower than direct IndexedDB insertion, but it uses the user APIs and
 * supports Dexie schema migrations. The last file stays active.
 */
export async function seedFiles(page: Page, files: SeedFile[]) {
	const [first, ...rest] = files;
	if (!first) return;
	// Create the first file from the Welcome screen.
	await page
		.locator('main')
		.getByRole('button', { name: /Nouveau fichier/ })
		.click();
	await page.getByTestId('create-note').click();
	await renameActiveFile(page, first.name);
	await writeSourceContent(page, first.content);
	// Create later files from the sidebar button.
	for (const f of rest) {
		await page.locator('aside button[aria-label^="Nouveau fichier"]').first().click();
		await page.getByTestId('create-note').click();
		await renameActiveFile(page, f.name);
		await writeSourceContent(page, f.content);
	}
}
