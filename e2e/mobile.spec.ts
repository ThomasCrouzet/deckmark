import { test, expect, type Page } from '@playwright/test';
import { openPalette, resetAppState } from './helpers';

async function waitForSaved(page: Page): Promise<void> {
	await expect(page.getByTestId('save-state')).toContainText(/enregistr|saved/);
}

/** Seed one project document so a touch test can inspect the project explorer. */
async function seedProjectDocument(page: Page): Promise<void> {
	await page.evaluate(async () => {
		await new Promise<void>((resolve, reject) => {
			const request = indexedDB.open('mdsh');
			request.onerror = () => reject(request.error);
			request.onsuccess = () => {
				const database = request.result;
				const transaction = database.transaction(['projects', 'drafts'], 'readwrite');
				const now = Date.now();
				transaction.objectStore('projects').put({
					id: 'touch-project',
					name: 'Explorer',
					createdAt: now,
					updatedAt: now
				});
				transaction.objectStore('drafts').put({
					id: 'touch-document',
					name: 'guide.md',
					projectId: 'touch-project',
					relativePath: 'notes/guide.md',
					content: '# Guide\n',
					createdAt: now,
					updatedAt: now,
					order: 0,
					open: true
				});
				transaction.oncomplete = () => {
					database.close();
					window.localStorage.setItem('mdsh:activeId', 'touch-document');
					resolve();
				};
				transaction.onerror = () => reject(transaction.error);
			};
		});
	});
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({
		state: 'visible',
		timeout: 15_000
	});
}

/** Seed open drafts directly so a touch test does not need the hidden drawer. */
async function seedLibrary(page: Page, count: number): Promise<void> {
	await page.evaluate(async (total) => {
		await new Promise<void>((resolve, reject) => {
			const request = indexedDB.open('mdsh');
			request.onerror = () => reject(request.error);
			request.onsuccess = () => {
				const database = request.result;
				const transaction = database.transaction('drafts', 'readwrite');
				const store = transaction.objectStore('drafts');
				const now = Date.now();
				for (let index = 0; index < total; index += 1) {
					store.put({
						id: `touch-${index}`,
						name: `touch-${index}.md`,
						content: `# Touch ${index}\n`,
						createdAt: now + index,
						updatedAt: now + index,
						order: index,
						open: true
					});
				}
				transaction.oncomplete = () => {
					database.close();
					resolve();
				};
				transaction.onerror = () => reject(transaction.error);
			};
		});
		window.localStorage.setItem('mdsh:activeId', 'touch-0');
	}, count);
	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({
		state: 'visible',
		timeout: 15_000
	});
}

// Seed one project so the sidebar explorer and its New Project control exist.
async function importProjectForDrawer(page: Page): Promise<void> {
	const zip = new (await import('jszip')).default();
	zip.file('README.md', '# Projet\n');
	await page.getByRole('button', { name: 'Menu' }).click();
	await page.getByTestId('projects-open').click();
	const panel = page.getByRole('dialog', { name: 'Projets Markdown' });
	await panel.locator('input[type=file][accept=".zip"]').setInputFiles({
		name: 'projet-drawer.zip',
		mimeType: 'application/zip',
		buffer: await zip.generateAsync({ type: 'nodebuffer' })
	});
	await expect(panel.locator('select option')).toHaveCount(1);
	await panel.getByRole('button', { name: 'Fermer les projets' }).click();
	await expect(panel).toBeHidden();
	await page.getByRole('button', { name: 'Menu' }).click();
	await expect(page.locator('#files-panel')).toBeVisible();
}

const drawer = (page: Page) => page.locator('#files-panel');

// Run this spec only in the `mobile-chromium` project. The desktop viewport does
// not use the drawer.
test.describe('Mobile UI - sidebar drawer', () => {
	test.beforeEach(async ({ page }, testInfo) => {
		test.skip(!testInfo.project.name.startsWith('mobile-'), 'mobile-only');
		await resetAppState(page);
	});

	test('hides the sidebar by default on a mobile viewport', async ({ page }) => {
		// The sidebar `<aside>` stays in the DOM but is not visible until it opens.
		const drawer = page.locator('aside').first();
		const isHiddenInitially = await drawer.evaluate((el) => {
			const r = el.getBoundingClientRect();
			// Accept an off-screen, zero-width, or hidden drawer.
			const style = getComputedStyle(el);
			return (
				style.display === 'none' || style.visibility === 'hidden' || r.right <= 0 || r.width === 0
			);
		});
		expect(isHiddenInitially).toBe(true);
	});

	test('opens the sidebar drawer from the Menu button', async ({ page }) => {
		// The mobile toolbar menu button has the "Menu" accessible name.
		await page.getByRole('button', { name: 'Menu' }).click();
		const drawer = page.locator('aside').first();
		await expect(drawer).toBeVisible();
	});

	test('Welcome CTAs are reachable without horizontal overflow on toolbar', async ({ page }) => {
		await expect(page.getByTestId('welcome-new')).toBeVisible();
		await expect(page.getByTestId('welcome-demo')).toBeVisible();
		const header = page.locator('header').first();
		const overflow = await header.evaluate((el) => {
			const r = el.getBoundingClientRect();
			return r.right > window.innerWidth + 1 || r.left < -1;
		});
		expect(overflow).toBe(false);
	});

	test('palette opens from the toolbar on mobile viewport', async ({ page }) => {
		// Palette control is always present; open via FR aria-label (locale pinned).
		await page.getByRole('button', { name: 'Palette de commandes' }).click();
		await expect(page.getByRole('dialog', { name: 'Palette de commandes' })).toBeVisible();
	});

	test('Escape cancels a nested project prompt and keeps the drawer open', async ({ page }) => {
		await importProjectForDrawer(page);
		await page.getByTestId('sidebar-new-project').click();
		const prompt = page.getByRole('dialog', { name: 'Nom du projet' });
		await expect(prompt).toBeVisible();
		await expect(prompt.locator('input')).toBeFocused();

		await page.evaluate(() => {
			const records: Array<{ defaultPrevented: boolean; composing: boolean }> = [];
			(window as unknown as { __mdshEscapeRecords: typeof records }).__mdshEscapeRecords = records;
			window.addEventListener('keydown', (event) => {
				if (event.key === 'Escape')
					records.push({ defaultPrevented: event.defaultPrevented, composing: event.isComposing });
			});
		});

		// One Escape belongs to the foreground prompt only.
		await page.keyboard.press('Escape');
		await expect(prompt).toBeHidden();
		await expect(drawer(page)).toBeVisible();
		await expect(drawer(page)).not.toHaveAttribute('aria-hidden', 'true');
		await expect(page.getByTestId('sidebar-new-project')).toBeFocused();

		// Tab and Shift+Tab stay inside the drawer after the prompt closes.
		const projectSummary = drawer(page).locator('summary').first();
		await page.keyboard.press('Tab');
		await expect(projectSummary).toBeFocused();
		await page.keyboard.press('Shift+Tab');
		await expect(page.getByTestId('sidebar-new-project')).toBeFocused();

		expect(
			await page.evaluate(
				() =>
					(window as unknown as { __mdshEscapeRecords: Array<{ defaultPrevented: boolean }> })
						.__mdshEscapeRecords
			)
		).toEqual([{ defaultPrevented: true, composing: false }]);

		// With no foreground dialog, Escape closes the drawer and only the drawer.
		await page.keyboard.press('Escape');
		await expect(drawer(page)).toHaveAttribute('aria-hidden', 'true');
		await expect(drawer(page)).toHaveAttribute('inert', '');
		await expect(drawer(page)).toHaveClass(/-translate-x-full/);
		expect(
			await page.evaluate(
				() =>
					(window as unknown as { __mdshEscapeRecords: Array<{ defaultPrevented: boolean }> })
						.__mdshEscapeRecords
			)
		).toEqual([
			{ defaultPrevented: true, composing: false },
			{ defaultPrevented: false, composing: false }
		]);

		// The closed drawer returns focus to the visible toolbar trigger.
		const menuTrigger = page.getByRole('button', { name: 'Menu' });
		await expect(menuTrigger).toBeFocused();
		await expect(menuTrigger).toBeVisible();
	});

	test('Escape cancels a deletion confirmation opened from the drawer', async ({ page }) => {
		await page.getByTestId('welcome-new').click();
		await page.getByTestId('create-note').click();
		await expect(page.locator('input[aria-label^="Nom du fichier"]')).toBeVisible();
		await page.getByRole('button', { name: 'Menu' }).click();
		await expect(drawer(page)).toBeVisible();
		// The delete action is in the row menu of the document (decision D6).
		// Focus returns to the row menu trigger when the menu closes.
		const deleteButton = drawer(page).locator('[data-row-menu][data-active="true"]');
		const confirm = page.getByRole('dialog', { name: 'Déplacer ce document dans la corbeille ?' });

		async function openDeleteConfirm() {
			await deleteButton.click();
			await page.getByRole('menuitem', { name: /corbeille/ }).click();
			await expect(confirm).toBeVisible();
		}

		await openDeleteConfirm();
		await page.keyboard.press('Escape');
		await expect(confirm).toBeHidden();
		await expect(drawer(page)).toBeVisible();
		await expect(drawer(page)).not.toHaveAttribute('aria-hidden', 'true');
		await expect(deleteButton).toBeFocused();

		// The explicit Cancel button leaves the same state as Escape.
		await openDeleteConfirm();
		await confirm.getByRole('button', { name: 'Annuler' }).click();
		await expect(confirm).toBeHidden();
		await expect(drawer(page)).toBeVisible();
		await expect(drawer(page)).not.toHaveAttribute('aria-hidden', 'true');
		await expect(deleteButton).toBeFocused();
	});

	test('an IME composition Escape does not cancel the prompt or close the drawer', async ({
		page
	}) => {
		await importProjectForDrawer(page);
		await page.getByTestId('sidebar-new-project').click();
		const prompt = page.getByRole('dialog', { name: 'Nom du projet' });
		const input = prompt.locator('input');
		await expect(input).toBeFocused();

		await input.evaluate((element) => {
			element.dispatchEvent(
				new KeyboardEvent('keydown', {
					key: 'Escape',
					isComposing: true,
					bubbles: true,
					cancelable: true
				})
			);
		});

		await expect(prompt).toBeVisible();
		await expect(drawer(page)).toBeVisible();
		await expect(drawer(page)).not.toHaveAttribute('aria-hidden', 'true');
	});

	test('an IME composition end Escape with keyCode 229 keeps the prompt and drawer', async ({
		page
	}) => {
		await importProjectForDrawer(page);
		await page.getByTestId('sidebar-new-project').click();
		const prompt = page.getByRole('dialog', { name: 'Nom du projet' });
		const input = prompt.locator('input');
		await expect(input).toBeFocused();

		// Some engines end a composition with `isComposing` false and key code 229.
		const records = await input.evaluate((element) => {
			const seen: Array<{ keyCode: number; composing: boolean; defaultPrevented: boolean }> = [];
			const event = new KeyboardEvent('keydown', {
				key: 'Escape',
				isComposing: false,
				keyCode: 229,
				bubbles: true,
				cancelable: true
			});
			element.dispatchEvent(event);
			seen.push({
				keyCode: event.keyCode,
				composing: event.isComposing,
				defaultPrevented: event.defaultPrevented
			});
			return seen;
		});

		expect(records).toEqual([{ keyCode: 229, composing: false, defaultPrevented: false }]);
		await expect(prompt).toBeVisible();
		await expect(drawer(page)).toBeVisible();
		await expect(drawer(page)).not.toHaveAttribute('aria-hidden', 'true');
	});
});

test.describe('Touch-only multi-file selection', () => {
	test.beforeEach(async ({ page }, testInfo) => {
		test.skip(!testInfo.project.name.startsWith('mobile-'), 'mobile-only');
		await resetAppState(page);
		await seedLibrary(page, 3);
		await page.getByRole('button', { name: 'Menu' }).click();
		await expect(page.locator('#files-panel')).toBeVisible();
	});

	test('selects files by tap and reaches the batch actions', async ({ page }) => {
		const toggle = page.getByTestId('selection-mode-toggle');
		await expect(toggle).toBeVisible();
		await expect(toggle).toHaveAttribute('aria-pressed', 'false');
		await expect(toggle).toHaveAccessibleName('Sélectionner plusieurs fichiers');

		const activeBefore = await page.locator('#app-toolbar input').inputValue();
		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-pressed', 'true');
		await expect(toggle).toHaveAccessibleName('Terminer la sélection');

		const rows = page.locator('aside ul[aria-label*="Fichiers ouverts"] button[data-file-id]');
		await expect(rows).toHaveCount(3);
		await rows.nth(0).click();
		await rows.nth(2).click();

		// The taps build a selection and do not open the file or close the drawer.
		await expect(page.getByTestId('selection-count')).toHaveText('2 sélectionnés');
		await expect(rows.nth(0)).toHaveAttribute('aria-pressed', 'true');
		await expect(rows.nth(1)).toHaveAttribute('aria-pressed', 'false');
		await expect(rows.nth(2)).toHaveAttribute('aria-pressed', 'true');
		await expect(page.locator('#files-panel')).toBeVisible();
		await expect(page.locator('#app-toolbar input')).toHaveValue(activeBefore);

		const group = page.locator('aside [aria-label="Sélection de fichiers"]');
		await expect(group.getByRole('button', { name: 'Exporter la sélection en ZIP' })).toBeEnabled();
		await expect(group.getByRole('button', { name: 'Fermer la sélection' })).toBeEnabled();
		await expect(group.getByRole('button', { name: 'Désélectionner tout' })).toBeEnabled();

		const downloadPromise = page.waitForEvent('download');
		await group.getByRole('button', { name: 'Exporter la sélection en ZIP' }).click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toMatch(/\.zip$/);

		await group.getByRole('button', { name: 'Désélectionner tout' }).click();
		await expect(page.getByTestId('selection-count')).toHaveText('0 sélectionné');
		await expect(rows.nth(0)).toHaveAttribute('aria-pressed', 'false');

		await rows.nth(0).click();
		await rows.nth(2).click();
		await group.getByRole('button', { name: 'Fermer la sélection' }).click();
		await expect(rows).toHaveCount(1);

		// A normal tap after leaving the mode opens the file and closes the drawer.
		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-pressed', 'false');
		await rows.first().click();
		await expect(page.locator('#files-panel')).toHaveAttribute('aria-hidden', 'true');
		await expect(page.locator('.cm-content')).toContainText('Touch');
	});

	test('supports the keyboard and starts clean after the drawer closes', async ({ page }) => {
		const toggle = page.getByTestId('selection-mode-toggle');
		await toggle.focus();
		await page.keyboard.press('Enter');
		await expect(toggle).toHaveAttribute('aria-pressed', 'true');

		const rows = page.locator('aside ul[aria-label*="Fichiers ouverts"] button[data-file-id]');
		await rows.nth(1).focus();
		await page.keyboard.press(' ');
		await expect(rows.nth(1)).toHaveAttribute('aria-pressed', 'true');
		await expect(page.getByTestId('selection-count')).toHaveText('1 sélectionné');
		await page.keyboard.press(' ');
		await expect(rows.nth(1)).toHaveAttribute('aria-pressed', 'false');

		await page.keyboard.press('Escape');
		await expect(page.locator('#files-panel')).toHaveAttribute('aria-hidden', 'true');
		await page.getByRole('button', { name: 'Menu' }).click();
		await expect(toggle).toHaveAttribute('aria-pressed', 'false');
		await expect(page.getByTestId('selection-count')).toHaveCount(0);
		await expect(rows.nth(1)).not.toHaveAttribute('aria-pressed');
	});

	test('keeps focus in the drawer when the last file closes', async ({ page }) => {
		const panel = page.locator('#files-panel');
		const rows = page.locator('aside ul[aria-label*="Fichiers ouverts"] button[data-file-id]');
		const toggle = page.getByTestId('selection-mode-toggle');

		await toggle.click();
		for (let index = 0; index < 3; index += 1) await rows.nth(index).click();
		await expect(page.getByTestId('selection-count')).toHaveText('3 sélectionnés');
		await page
			.locator('aside [aria-label="Sélection de fichiers"]')
			.getByRole('button', { name: 'Fermer la sélection' })
			.click();

		// Closing the last file removes the batch bar. Focus must stay inside the
		// open drawer, and the explicit mode must not wait unseen behind the list.
		await expect(rows).toHaveCount(0);
		await expect(panel).not.toHaveAttribute('aria-hidden', 'true');
		await expect(toggle).toHaveCount(0);
		expect(await panel.evaluate((element) => element.contains(document.activeElement))).toBe(true);

		// A saved document reopens with normal navigation, not a hidden selection.
		const saved = page.locator('aside details').filter({ hasText: 'Documents conservés' });
		await saved.locator('summary').click();
		await saved.locator('button').first().click();
		await expect(panel).toHaveAttribute('aria-hidden', 'true');

		await page.getByRole('button', { name: 'Menu' }).click();
		await expect(toggle).toHaveAttribute('aria-pressed', 'false');
		await expect(rows).toHaveCount(1);
		await rows.first().click();
		await expect(panel).toHaveAttribute('aria-hidden', 'true');
		await expect(page.locator('.cm-content')).toContainText('Touch');
	});
});

test.describe('Touch-only project document actions', () => {
	test.beforeEach(async ({ page }, testInfo) => {
		test.skip(!testInfo.project.name.startsWith('mobile-'), 'mobile-only');
		await resetAppState(page);
		await seedProjectDocument(page);
		await page.getByRole('button', { name: 'Menu' }).click();
		await expect(page.locator('#files-panel')).toBeVisible();
	});

	test('shows rename, move and delete without hover', async ({ page }) => {
		const root = page.locator('[data-project-root-name="Explorer"]');
		const details = root.locator('details').first();
		if ((await details.getAttribute('open')) === null)
			await root.locator('summary').first().click();
		await expect(details).toHaveAttribute('open', '');

		const row = page.locator('[data-project-document="notes/guide.md"]');
		await expect(row).toBeVisible();
		const actions = row.locator('[data-project-document-actions]');
		await expect(actions).toHaveCSS('opacity', '1');

		const rename = actions.getByRole('button', { name: 'Renommer le document' });
		const move = actions.getByRole('button', {
			name: 'Déplacer ou copier vers un autre projet ou dossier'
		});
		const remove = actions.getByRole('button', { name: 'Déplacer guide.md dans la corbeille' });
		await page.locator('#files-panel').evaluate(async (drawer) => {
			await Promise.all(drawer.getAnimations().map((animation) => animation.finished));
		});
		for (const action of [rename, move, remove]) {
			await expect(action).toBeVisible();
			const box = await action.boundingBox();
			expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
			expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
		}

		const activeBefore = await page.evaluate(() => localStorage.getItem('mdsh:activeId'));
		await rename.click();
		const renameDialog = page.getByRole('dialog', { name: 'Renommer le document' });
		await expect(renameDialog).toBeVisible();
		await renameDialog.getByRole('button', { name: 'Annuler' }).click();
		await expect(renameDialog).toHaveCount(0);
		expect(await page.evaluate(() => localStorage.getItem('mdsh:activeId'))).toBe(activeBefore);

		await move.click();
		const moveDialog = page.getByRole('dialog', { name: 'Déplacer ou copier' });
		await expect(moveDialog).toBeVisible();
		await moveDialog.getByRole('button', { name: 'Annuler' }).click();
		await expect(moveDialog).toHaveCount(0);
		expect(await page.evaluate(() => localStorage.getItem('mdsh:activeId'))).toBe(activeBefore);

		await remove.click();
		const deleteDialog = page.getByRole('dialog', {
			name: 'Déplacer ce document dans la corbeille ?'
		});
		await expect(deleteDialog).toBeVisible();
		await deleteDialog.getByRole('button', { name: 'Annuler' }).click();
		await expect(deleteDialog).toHaveCount(0);
		await expect(row).toBeVisible();
		expect(await page.evaluate(() => localStorage.getItem('mdsh:activeId'))).toBe(activeBefore);

		// The regular document tap still opens the file and closes the drawer.
		await row.locator('button[data-file-id]').click();
		await expect(page.locator('#files-panel')).toHaveAttribute('aria-hidden', 'true');
		await expect(page.locator('.cm-content')).toContainText('Guide');
	});
});

test('mobile actions expose export and the document library with a neutral keyboard icon', async ({
	page,
	isMobile
}) => {
	await resetAppState(page);
	await page.getByTestId('welcome-new').click();
	await page.getByTestId('create-note').click();
	// New notes open in Edit mode; this action bar check uses the source editor.
	await page.locator('button[data-mode="source"]').click();
	await page.locator('.cm-content').fill('# Mobile note');
	await expect(page.locator('#app-toolbar .lucide-keyboard')).toBeVisible();
	await expect(page.locator('#app-toolbar .lucide-command')).toHaveCount(0);
	await page.getByRole('button', { name: 'Actions', exact: true }).click();
	const actions = page.getByRole('menu', { name: 'Actions', exact: true });
	// The phone sheet lists the exports. A narrow window puts them in a submenu.
	if (!isMobile) await actions.locator('[data-menu-item="group-save-export"]').click();
	await expect(page.getByRole('menuitem', { name: 'Exporter en PDF' })).toBeVisible();
	await actions.getByRole('menuitem', { name: 'Bibliothèque de documents', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Bibliothèque de documents' })).toBeVisible();
});

test.describe('Read mode on phones', () => {
	test.beforeEach(async ({ page }, testInfo) => {
		test.skip(!testInfo.project.name.startsWith('mobile-'), 'mobile-only');
		await resetAppState(page);
	});

	test('a wide table scrolls horizontally inside its own box', async ({ page }) => {
		await page.getByTestId('welcome-new').click();
		await page.getByTestId('create-note').click();
		await page.locator('button[data-mode="source"]').click();
		const table = [
			'| A | B | C | D | E | F |',
			'| --- | --- | --- | --- | --- | --- |',
			'| alpha-one | bravo-two | charlie-three | delta-four | echo-five | foxtrot-six |'
		].join('\n');
		await page.locator('.cm-content').fill(`# Wide\n\n${table}\n`);
		await page.waitForTimeout(600);
		await page.locator('[data-mode="read"]').click();
		const rendered = page.locator('.mdsh-preview table');
		await expect(rendered).toBeVisible();
		const metrics = await rendered.evaluate((element) => {
			const style = getComputedStyle(element);
			return {
				overflowX: style.overflowX,
				clientWidth: element.clientWidth,
				scrollWidth: element.scrollWidth
			};
		});
		expect(['auto', 'scroll']).toContain(metrics.overflowX);
		expect(metrics.clientWidth).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth));
		expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);
		const scrolled = await rendered.evaluate((element) => {
			element.scrollLeft = 120;
			return element.scrollLeft;
		});
		expect(scrolled).toBeGreaterThan(0);
	});
});

test('the status bar keeps the save state readable on phones', async ({ page }, testInfo) => {
	test.skip(!testInfo.project.name.startsWith('mobile-'), 'mobile-only');
	await resetAppState(page);
	await page.getByTestId('welcome-new').click();
	await page.getByTestId('create-note').click();
	await page.locator('button[data-mode="source"]').click();
	await page
		.locator('.cm-content')
		.fill(
			'# Note sur mobile\n\nUn texte long pour remplir la note et produire des statistiques.\n'
		);
	await page.waitForTimeout(900);
	const saveState = page.getByTestId('save-state');
	await expect(saveState).toBeVisible();
	const metrics = await saveState.evaluate((element) => {
		const rect = element.getBoundingClientRect();
		const bar = element.closest('footer')?.getBoundingClientRect();
		return {
			width: rect.width,
			scrollWidth: element.scrollWidth,
			clientWidth: element.clientWidth,
			barRight: bar?.right ?? 0
		};
	});
	const viewportWidth = await page.evaluate(() => window.innerWidth);
	expect(metrics.width).toBeGreaterThan(60);
	expect(metrics.barRight).toBeLessThanOrEqual(viewportWidth + 1);
	expect(metrics.clientWidth).toBeGreaterThanOrEqual(metrics.scrollWidth);
});

test('table and board views fit an iPhone SE width', async ({ page }, testInfo) => {
	test.skip(!testInfo.project.name.startsWith('mobile-'), 'mobile-only');
	await page.setViewportSize({ width: 320, height: 568 });
	await resetAppState(page);
	await page.getByTestId('welcome-new').click();
	await page.getByTestId('create-note').click();
	await page.locator('button[data-mode="source"]').click();
	await page.locator('.cm-content').fill('---\ntitle: Alpha\nstatus: active\n---\n\n# Alpha\n');
	await page.waitForTimeout(600);
	await openPalette(page);
	await page.getByRole('option', { name: /vues tableau/i }).click();
	await expect(page.getByTestId('collection-panel')).toBeVisible();
	const panelWidth = await page
		.getByTestId('collection-panel')
		.evaluate((element) => element.getBoundingClientRect().width);
	expect(panelWidth).toBeGreaterThan(240);
	const tableBody = await page.locator('.collection-body').evaluate((element) => ({
		clientWidth: element.clientWidth,
		scrollWidth: element.scrollWidth,
		clientHeight: element.clientHeight,
		bodyBottom: element.getBoundingClientRect().bottom
	}));
	expect(tableBody.clientWidth).toBeGreaterThan(200);
	expect(tableBody.scrollWidth).toBeGreaterThanOrEqual(tableBody.clientWidth);
	expect(tableBody.clientHeight).toBeGreaterThan(180);
	const rowBottom = await page
		.getByTestId('collection-table')
		.locator('tbody tr')
		.first()
		.evaluate((element) => element.getBoundingClientRect().bottom);
	expect(rowBottom).toBeLessThanOrEqual(tableBody.bodyBottom + 1);
	await page.getByRole('button', { name: 'Tableau blanc' }).click();
	await expect(page.getByTestId('collection-board')).toBeVisible();
	const boardWidth = await page
		.getByTestId('collection-board')
		.evaluate((element) => element.getBoundingClientRect().width);
	expect(boardWidth).toBeGreaterThan(200);
});

test.describe('Mobile touch text and controls', () => {
	test.beforeEach(async ({ page }, testInfo) => {
		test.skip(!testInfo.project.name.startsWith('mobile-'), 'mobile-only');
		await resetAppState(page);
	});

	test('shows an install entry in settings when the browser offers an install prompt', async ({
		page
	}) => {
		await page.getByTestId('welcome-new').click();
		await page.getByTestId('create-note').click();
		await page.locator('button[data-mode="source"]').click();
		await page.locator('.cm-content').fill('# Installation\n\nUn paragraphe.\n');
		await waitForSaved(page);
		await page.evaluate(() => {
			const event = new Event('beforeinstallprompt', { cancelable: true });
			Object.assign(event, {
				prompt: () => {
					(window as unknown as { __mdshInstallPrompted?: boolean }).__mdshInstallPrompted = true;
					return Promise.resolve();
				},
				userChoice: Promise.resolve({ outcome: 'accepted' })
			});
			window.dispatchEvent(event);
		});
		await openPalette(page);
		const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
		await palette.locator('input[type="text"]').fill('paramètres');
		await palette.getByRole('option').first().click();
		const settings = page.locator('[role="dialog"][aria-labelledby="settings-title"]');
		await expect(settings).toBeVisible();
		// The phone shows the section list first. Install is on the About page.
		await settings.locator('[data-settings-section="about"]').click();
		const install = settings.getByTestId('install-app');
		await expect(install).toBeVisible();
		await install.click();
		await expect
			.poll(() =>
				page.evaluate(
					() =>
						(window as unknown as { __mdshInstallPrompted?: boolean }).__mdshInstallPrompted ===
						true
				)
			)
			.toBe(true);
		await expect(install).toHaveCount(0);
	});

	test('the bottom bar stays under Settings with Settings as the current destination', async ({
		page
	}) => {
		// op/screens/phone/settings.jsx: the phone bottom bar stays under Settings.
		const nav = page.getByTestId('phone-nav');
		await expect(nav).toBeVisible();
		await nav.getByRole('button', { name: 'Réglages', exact: true }).click();
		const settings = page.locator('[role="dialog"][aria-labelledby="settings-title"]');
		await expect(settings).toBeVisible();
		await expect(nav).toBeVisible();
		await expect(nav.getByRole('button', { name: 'Réglages', exact: true })).toHaveAttribute(
			'aria-current',
			'page'
		);
		// The Settings view ends at the top of the bar: nothing covers the bar.
		const navBox = (await nav.boundingBox())!;
		const settingsBox = (await settings.boundingBox())!;
		expect(settingsBox.y + settingsBox.height).toBeLessThanOrEqual(navBox.y + 1);
		const hit = await page.evaluate(
			({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-testid="phone-nav"]') !== null,
			{ x: navBox.x + navBox.width / 8, y: navBox.y + navBox.height / 2 }
		);
		expect(hit).toBe(true);
		// Another destination closes Settings and opens its surface.
		await nav.getByRole('button', { name: 'Recherche', exact: true }).click();
		await expect(settings).toBeHidden();
		await expect(page.getByRole('dialog').first()).toBeVisible();
	});

	test('shows a dismissible Add to Home Screen hint on iOS Safari', async ({ page }) => {
		await page.addInitScript(() => {
			Object.defineProperty(navigator, 'userAgent', {
				configurable: true,
				get: () =>
					'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
			});
			Object.defineProperty(navigator, 'standalone', {
				configurable: true,
				get: () => false
			});
		});
		await page.reload();
		await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ timeout: 15_000 });
		const hint = page.getByTestId('ios-install-hint');
		await expect(hint).toBeVisible();
		await expect(hint).toContainText('écran d’accueil');
		const dismiss = page.getByTestId('ios-install-dismiss');
		const box = await dismiss.boundingBox();
		expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
		expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
		await dismiss.click();
		await expect(hint).toHaveCount(0);
		await page.reload();
		await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ timeout: 15_000 });
		await expect(page.getByTestId('ios-install-hint')).toHaveCount(0);
	});

	test('keeps the iOS hint hidden when the app runs standalone', async ({ page }) => {
		await page.addInitScript(() => {
			Object.defineProperty(navigator, 'userAgent', {
				configurable: true,
				get: () =>
					'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
			});
			Object.defineProperty(navigator, 'standalone', {
				configurable: true,
				get: () => true
			});
		});
		await page.reload();
		await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ timeout: 15_000 });
		await expect(page.getByTestId('ios-install-hint')).toHaveCount(0);
	});

	test('the installed app ships iOS launch images for common devices', async ({
		page,
		request
	}) => {
		const links = await page
			.locator('link[rel="apple-touch-startup-image"]')
			.evaluateAll((elements) =>
				elements.map((element) => ({
					href: (element as HTMLLinkElement).href,
					media: element.getAttribute('media') ?? ''
				}))
			);
		expect(links.length).toBeGreaterThanOrEqual(8);
		const orientations = new Set<string>();
		for (const link of links) {
			expect(link.media).toMatch(/device-width/);
			expect(link.media).toMatch(/device-height/);
			expect(link.media).toMatch(/-webkit-device-pixel-ratio/);
			const orientation = /orientation:\s*(portrait|landscape)/.exec(link.media)?.[1];
			expect(orientation).toBeTruthy();
			orientations.add(orientation!);
			const response = await request.get(link.href);
			expect(response.status(), link.href).toBe(200);
			const bytes = await response.body();
			expect(bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
			const width = bytes.readUInt32BE(16);
			const height = bytes.readUInt32BE(20);
			expect(width).toBeGreaterThan(0);
			expect(height).toBeGreaterThan(0);
			if (orientation === 'portrait') expect(height).toBeGreaterThan(width);
			else expect(width).toBeGreaterThan(height);
		}
		expect([...orientations].sort()).toEqual(['landscape', 'portrait']);
	});

	test('the command palette wraps French command names on narrow phones', async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 568 });
		await resetAppState(page);
		await page.getByTestId('welcome-new').click();
		await page.getByTestId('create-note').click();
		await page.locator('button[data-mode="source"]').click();
		await page.locator('.cm-content').fill('# Palette\n\nUn paragraphe.\n');
		await waitForSaved(page);
		await openPalette(page);
		const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
		await palette.locator('input[type="text"]').fill('enregistrer');
		const labels = palette.locator('.palette-command > span:not(.palette-command-index)');
		await expect(labels.first()).toBeVisible();
		const metrics = await labels.evaluateAll((elements) =>
			elements.map((element) => ({
				text: element.textContent?.trim() ?? '',
				clientWidth: element.clientWidth,
				scrollWidth: element.scrollWidth,
				height: element.getBoundingClientRect().height
			}))
		);
		expect(metrics.length).toBeGreaterThan(0);
		for (const metric of metrics) {
			expect(
				metric.scrollWidth,
				`${metric.text} is clipped (${metric.scrollWidth} > ${metric.clientWidth})`
			).toBeLessThanOrEqual(metric.clientWidth + 1);
		}
		expect(metrics.some((metric) => metric.height > 24)).toBe(true);
	});

	test('the status bar and title metadata use at least 12 px text', async ({ page }) => {
		await page.getByTestId('welcome-new').click();
		await page.getByTestId('create-note').click();
		await page.locator('button[data-mode="source"]').click();
		await page
			.locator('.cm-content')
			.fill('# Statut\n\nUn paragraphe avec assez de mots pour produire des statistiques.\n');
		await waitForSaved(page);
		// A late autosave can swap the save-state label for the saving label, so
		// the save-state size is polled until the label is back.
		await expect
			.poll(() =>
				page.evaluate(() => {
					const element = document.querySelector('[data-testid="save-state"]');
					return element ? Number.parseFloat(getComputedStyle(element).fontSize) : 0;
				})
			)
			.toBeGreaterThanOrEqual(12);
		const sizes = await page.evaluate(() => {
			const size = (element: Element | null) =>
				element ? Number.parseFloat(getComputedStyle(element).fontSize) : 0;
			return {
				statusBar: size(document.querySelector('#app-statusbar')),
				stats: size(document.querySelector('[data-testid="document-stats"] span')),
				typeBadge: size(document.querySelector('[data-testid="document-kind"]')),
				titleSave: size(document.querySelector('.title-save'))
			};
		});
		expect(sizes.statusBar).toBeGreaterThanOrEqual(12);
		expect(sizes.stats).toBeGreaterThanOrEqual(12);
		expect(sizes.typeBadge).toBeGreaterThanOrEqual(12);
		if (sizes.titleSave > 0) expect(sizes.titleSave).toBeGreaterThanOrEqual(12);
	});

	test('the Read mode annotate button is 44 px high on touch', async ({ page }) => {
		await page.getByTestId('welcome-new').click();
		await page.getByTestId('create-note').click();
		await page.locator('button[data-mode="source"]').click();
		await page.locator('.cm-content').fill('# Lecture\n\nUn paragraphe rendu.\n');
		await waitForSaved(page);
		await page.locator('[data-mode="read"]').click();
		await page.locator('.annotation-bar').waitFor();
		const toggle = page.getByTestId('annotation-toggle');
		await expect(toggle).toBeVisible();
		const box = await toggle.boundingBox();
		expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
		expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
	});

	// Decision O1 removed the shortcut legend. The start choices must not show
	// shortcut keys on touch tablets either.
	test('the welcome start choices show no shortcut keys on touch tablets', async ({ page }) => {
		await page.setViewportSize({ width: 810, height: 1080 });
		await resetAppState(page);
		await page.getByTestId('welcome-new').click();
		await page.getByTestId('create-note').click();
		await page.locator('button[data-mode="source"]').click();
		await page.locator('.cm-content').fill('# Note\n\nUn paragraphe.\n');
		await waitForSaved(page);
		// A touch tablet in portrait shows the sidebar as a drawer.
		await page.locator('#app-toolbar button[aria-controls="files-panel"]').click();
		await page.getByTestId('home-logo').click();
		await expect(page.getByTestId('welcome-new')).toBeVisible();
		await expect(page.locator('.welcome-hint')).toBeHidden();
		expect(
			await page
				.locator('.welcome-actions kbd')
				.first()
				.evaluate((element) => getComputedStyle(element).display)
		).toBe('none');
	});

	test('the snippets panel title stays readable on an iPhone SE', async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 568 });
		await resetAppState(page);
		await page.getByTestId('welcome-new').click();
		await page.getByTestId('create-note').click();
		await page.locator('button[data-mode="source"]').click();
		await page.locator('.cm-content').fill('# Extraits\n\nUn paragraphe.\n');
		await waitForSaved(page);
		await openPalette(page);
		const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
		await palette.locator('input[type="text"]').fill('Extraits');
		await palette.getByRole('option').first().click();
		const dialog = page.getByTestId('snippets-dialog');
		await expect(dialog).toBeVisible();
		const heading = dialog.locator('#snippets-title');
		const metrics = await heading.evaluate((element) => {
			const rect = element.getBoundingClientRect();
			return {
				width: rect.width,
				clientWidth: element.clientWidth,
				scrollWidth: element.scrollWidth,
				height: rect.height
			};
		});
		expect(metrics.width).toBeGreaterThanOrEqual(120);
		expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
	});

	test('links graph nodes expose a 44 px touch target on phones', async ({ page }) => {
		await page.getByTestId('welcome-new').click();
		await page.getByTestId('create-note').click();
		await page.locator('button[data-mode="source"]').click();
		await page.locator('.cm-content').fill('# Graphe\n\nUn [[lien]] vers une note.\n');
		await waitForSaved(page);
		await openPalette(page);
		const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
		await palette.locator('input[type="text"]').fill('Graphe des liens');
		await palette.getByRole('option').first().click();
		const dialog = page.getByRole('dialog', { name: 'Graphe des liens' });
		await expect(dialog).toBeVisible();
		const node = dialog.locator('.graph-node').first();
		await expect(node).toBeVisible();
		const box = await node.boundingBox();
		expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
		expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
		const hit = await dialog
			.locator('.graph-node-hit')
			.first()
			.evaluate((element) => {
				const box = element.getBoundingClientRect();
				return { width: box.width, height: box.height };
			});
		expect(hit.width).toBeGreaterThanOrEqual(44);
		expect(hit.height).toBeGreaterThanOrEqual(44);
	});

	test('secondary panels keep 44 px touch targets for fields, toggles and links', async ({
		page
	}) => {
		await page.getByTestId('welcome-new').click();
		await page.getByTestId('create-note').click();
		await page.locator('button[data-mode="source"]').click();
		await page
			.locator('.cm-content')
			.fill('---\ntitle: Alpha\nstatus: actif\n---\n\n# Alpha\n\nUn paragraphe.\n');
		await waitForSaved(page);

		async function runPalette(query: string): Promise<void> {
			await openPalette(page);
			const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
			await palette.locator('input[type="text"]').fill(query);
			await palette.getByRole('option').first().click();
		}

		async function offenders(selector: string): Promise<unknown[]> {
			const scope = page.locator(selector);
			await expect(scope).toBeVisible();
			return scope.evaluate((root) => {
				const small: Array<Record<string, unknown>> = [];
				for (const element of root.querySelectorAll(
					'input, select, textarea, button, a[href], summary, label'
				)) {
					const style = getComputedStyle(element);
					const rect = element.getBoundingClientRect();
					if (rect.width <= 0 || rect.height <= 0 || style.visibility === 'hidden') continue;
					const input = element as HTMLInputElement;
					const toggle =
						element.tagName === 'INPUT' && (input.type === 'checkbox' || input.type === 'radio');
					if (element.tagName === 'LABEL' && !element.querySelector('input')) continue;
					const target = toggle ? (element.closest('label') ?? element) : element;
					const box = target.getBoundingClientRect();
					const minimum = 44 - 0.5;
					if (box.height < minimum || (toggle && box.width < minimum)) {
						small.push({
							tag: element.tagName,
							type: element.getAttribute('type'),
							text: (element.textContent || element.getAttribute('aria-label') || '')
								.trim()
								.slice(0, 40),
							width: Math.round(box.width),
							height: Math.round(box.height)
						});
					}
				}
				return small;
			});
		}

		await runPalette('paramètres');
		// The phone shows the section list, then one section page. Check the
		// list and every section page.
		const settingsDialog = '[role="dialog"][aria-labelledby="settings-title"]';
		expect(await offenders(settingsDialog)).toEqual([]);
		const sections = await page
			.locator(`${settingsDialog} [data-settings-section]`)
			.evaluateAll((rows) => rows.map((row) => row.getAttribute('data-settings-section')));
		expect(sections.length).toBeGreaterThan(8);
		for (const section of sections) {
			await page.locator(`${settingsDialog} [data-settings-section="${section}"]`).click();
			expect(await offenders(settingsDialog), `section ${section}`).toEqual([]);
			await page
				.locator(settingsDialog)
				.getByRole('button', { name: 'Réglages', exact: true })
				.click();
		}
		await page.keyboard.press('Escape');
		await expect(page.locator('[role="dialog"][aria-labelledby="settings-title"]')).toBeHidden();

		await runPalette('profils');
		expect(await offenders('[data-testid="export-profiles"]')).toEqual([]);
		await page.keyboard.press('Escape');
		await expect(page.getByTestId('export-profiles')).toBeHidden();

		await runPalette('extraits');
		expect(await offenders('[data-testid="snippets-dialog"]')).toEqual([]);
		await page.keyboard.press('Escape');
		await expect(page.getByTestId('snippets-dialog')).toBeHidden();

		await runPalette('vues tableau');
		expect(await offenders('[data-testid="collection-panel"]')).toEqual([]);
	});

	test('source editor text is at least 16 px on touch so iOS does not zoom', async ({ page }) => {
		await page.getByTestId('welcome-new').click();
		await page.getByTestId('create-note').click();
		await page.locator('button[data-mode="source"]').click();
		await page.locator('.cm-content').fill('# Source texte\n\nUn paragraphe.\n');
		const fontSize = await page.locator('.cm-content').evaluate((element) => {
			return Number.parseFloat(getComputedStyle(element).fontSize);
		});
		expect(fontSize).toBeGreaterThanOrEqual(16);
	});
});

test('the docked sidebar returns when the viewport widens again after split view', async ({
	page
}, testInfo) => {
	test.skip(!testInfo.project.name.startsWith('mobile-'), 'mobile-only');
	await page.setViewportSize({ width: 1024, height: 768 });
	await resetAppState(page);
	const panel = page.locator('#files-panel');
	await expect(panel).toBeVisible();
	await expect(panel).not.toHaveAttribute('aria-hidden', 'true');
	const widthBefore = await panel.evaluate((element) => element.getBoundingClientRect().width);
	expect(widthBefore).toBeGreaterThanOrEqual(200);

	// An iPad Split View narrowing closes the drawer and does not forget the
	// docked state of the sidebar.
	await page.setViewportSize({ width: 320, height: 768 });
	await expect(panel).toHaveAttribute('aria-hidden', 'true');
	await page.setViewportSize({ width: 1024, height: 768 });
	await expect(panel).not.toHaveAttribute('aria-hidden', 'true');
	const box = await panel.boundingBox();
	expect(box?.width ?? 0).toBeGreaterThanOrEqual(200);
	expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
});

test('the source editor caret stays above the software keyboard', async ({ page }, testInfo) => {
	test.skip(!testInfo.project.name.startsWith('mobile-'), 'mobile-only');
	await page.addInitScript(() => {
		const target = new EventTarget();
		const state = { height: window.innerHeight, offsetTop: 0 };
		Object.defineProperty(target, 'height', { get: () => state.height });
		Object.defineProperty(target, 'offsetTop', { get: () => state.offsetTop });
		Object.defineProperties(target, {
			width: { get: () => window.innerWidth },
			offsetLeft: { get: () => 0 },
			pageTop: { get: () => state.offsetTop },
			pageLeft: { get: () => 0 },
			scale: { get: () => 1 }
		});
		Object.defineProperty(window, 'visualViewport', {
			configurable: true,
			value: target
		});
		(
			window as unknown as {
				__mdshTestViewport: { set: (height: number, offsetTop: number) => void };
			}
		).__mdshTestViewport = {
			set(height: number, offsetTop: number) {
				state.height = height;
				state.offsetTop = offsetTop;
				target.dispatchEvent(new Event('resize'));
				target.dispatchEvent(new Event('scroll'));
			}
		};
	});
	await page.setViewportSize({ width: 390, height: 600 });
	await resetAppState(page);
	await page.getByTestId('welcome-new').click();
	await page.getByTestId('create-note').click();
	await page.locator('button[data-mode="source"]').click();
	const lines = Array.from({ length: 60 }, (_, index) => `Ligne ${index + 1} du document`).join(
		'\n'
	);
	await page.locator('.cm-content').fill(`# Note longue\n\n${lines}\n`);
	await waitForSaved(page);
	const keyboardHeight = 280;
	await page.evaluate(
		(height) =>
			(
				window as unknown as { __mdshTestViewport: { set: (h: number, top: number) => void } }
			).__mdshTestViewport.set(height, 0),
		keyboardHeight
	);
	await page.locator('.cm-content').click({ position: { x: 12, y: 12 } });
	await page.keyboard.press('Control+End');
	await page.keyboard.press('Meta+ArrowDown');
	const viewportHeight = await page.evaluate(() => window.innerHeight);
	const expectedInset = viewportHeight - keyboardHeight;
	await expect
		.poll(
			() =>
				page.evaluate((keyboard) => {
					const line = document.querySelector('.cm-activeLine');
					const active = document.documentElement.style.getPropertyValue('--mdsh-keyboard-inset');
					const bottom = line?.getBoundingClientRect().bottom ?? 9999;
					const inset = Number.parseFloat(active);
					return inset >= keyboard - 1 && bottom <= keyboard + 1 && bottom > 0;
				}, keyboardHeight),
			{ timeout: 4_000 }
		)
		.toBe(true);
	expect(
		await page.evaluate(() =>
			document.documentElement.style.getPropertyValue('--mdsh-keyboard-inset')
		)
	).toBe(`${expectedInset}px`);
});

// Review B6: the touch keyboard bar shows while the software keyboard is up,
// and a tap runs its command without taking the caret from the editor.
test('the keyboard bar runs Bold and keeps the caret', async ({ page }, testInfo) => {
	test.skip(!testInfo.project.name.startsWith('mobile-'), 'mobile-only');
	await page.addInitScript(() => {
		const target = new EventTarget();
		const state = { height: window.innerHeight };
		Object.defineProperties(target, {
			height: { get: () => state.height },
			width: { get: () => window.innerWidth },
			offsetTop: { get: () => 0 },
			offsetLeft: { get: () => 0 },
			pageTop: { get: () => 0 },
			pageLeft: { get: () => 0 },
			scale: { get: () => 1 }
		});
		Object.defineProperty(window, 'visualViewport', { configurable: true, value: target });
		(window as unknown as { __mdshKeyboard: (height: number) => void }).__mdshKeyboard = (
			height: number
		) => {
			state.height = height;
			target.dispatchEvent(new Event('resize'));
		};
	});
	await page.setViewportSize({ width: 390, height: 700 });
	await resetAppState(page);
	await page.getByTestId('welcome-new').click();
	await page.getByTestId('create-note').click();
	await page.locator('button[data-mode="wysiwyg"]').click();
	const editor = page.locator('.milkdown .ProseMirror');
	await expect(editor).toBeVisible({ timeout: 20_000 });
	await editor.click();
	await page.keyboard.press('Control+End');
	await page.keyboard.type('Plain');
	await page.keyboard.press('Shift+Home');

	const bar = page.getByTestId('keyboard-bar');
	await expect(bar).toHaveCount(0);
	await page.evaluate(() =>
		(window as unknown as { __mdshKeyboard: (height: number) => void }).__mdshKeyboard(400)
	);
	await expect(bar).toBeVisible();

	await bar.locator('[data-key="bold"]').tap();
	await expect(editor.locator('strong')).toHaveText('Plain');
	await expect(editor).toBeFocused();
	expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('Plain');
	await expect(bar.locator('[data-key="bold"]')).toHaveAttribute('aria-pressed', 'true');
});
