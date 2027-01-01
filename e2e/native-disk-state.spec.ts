import { expect, test, type Locator, type Page } from '@playwright/test';
import { resetAppState } from './helpers';
import {
	clearDiskCalls,
	diskCalls,
	diskDelete,
	diskRead,
	diskWrite,
	DISK_ROOT,
	mockNativeDisk,
	openFileAlone
} from './native-disk';

// The disk file and the disk folder belong to the DeckMark Desktop edition.
// Serve a desktop build and set NATIVE_PROJECT_DESKTOP=1 to run this file, as
// for native-project-moves.spec.ts (docs/TESTING.md).
test.skip(
	process.env.NATIVE_PROJECT_DESKTOP !== '1',
	'Requires a DeckMark Desktop build and NATIVE_PROJECT_DESKTOP=1.'
);

// Syntax that a visual editor can write back in another form.
const MIXED = [
	'---',
	'title: Mixed',
	'---',
	'',
	'# Mixed',
	'',
	'- a',
	'  - b',
	'- c',
	'',
	'* star',
	'',
	'---',
	'',
	'Hard  ',
	'break and https://example.com and __bold__.',
	'',
	'| a | b |',
	'|---|:-:|',
	'| 1 | 2 |',
	'',
	'```js',
	'const a = 1;',
	'```',
	'',
	'[^1]: note',
	''
].join('\n');

const badge = (page: Page) => page.locator('#app-toolbar [data-testid^="storage-status-"]');
const bar = (page: Page) => page.getByTestId('save-state');
const conflictDialog = (page: Page) =>
	page.getByRole('dialog', { name: /Résoudre le conflit disque/ });
const save = (page: Page) => page.keyboard.press('ControlOrMeta+s');
const projects = (page: Page) => page.getByRole('dialog', { name: 'Projets Markdown' });
const diskRoot = '[data-project-root-name="Disk project"]';
const file = (path: string) => `${DISK_ROOT}/${path}`;

async function openFolder(page: Page): Promise<void> {
	await page.getByTestId('projects-open').click();
	await projects(page).getByRole('button', { name: 'Ouvrir un dossier du disque' }).click();
	await expect(projects(page).locator(diskRoot)).toBeVisible();
	await expect(projects(page).getByTestId('projects-busy')).toHaveCount(0);
}

async function closeProjects(page: Page): Promise<void> {
	await page.getByRole('button', { name: 'Fermer les projets' }).click();
	await expect(projects(page)).toBeHidden();
}

const treeRow = (page: Page, path: string): Locator =>
	page.locator(`#files-panel ${diskRoot} [data-project-document="${path}"] [data-file-id]`);

async function openFromTree(page: Page, path: string): Promise<void> {
	const root = page.locator(`#files-panel ${diskRoot}`);
	if ((await root.locator('details').first().getAttribute('open')) === null)
		await root.locator('summary').first().click();
	const folder = path.split('/').slice(0, -1).join('/');
	if (folder) {
		const nested = root.locator('details details').first();
		if ((await nested.getAttribute('open')) === null) await nested.locator('summary').click();
	}
	await treeRow(page, path).click();
	await expect(page.locator('#app-toolbar input[type="text"]')).toHaveValue(
		path.split('/').pop()!.replace(/\.md$/, '')
	);
}

async function typeAtEnd(page: Page, text: string): Promise<void> {
	await page.locator('button[data-mode="source"]').click();
	await page.locator('.cm-content').first().click();
	await page.keyboard.press('ControlOrMeta+End');
	await page.keyboard.insertText(text);
}

async function visitModes(page: Page): Promise<void> {
	await page.locator('button[data-mode="source"]').click();
	await expect(page.locator('.cm-content').first()).toBeVisible();
	await page.locator('button[data-mode="read"]').click();
	await expect(page.locator('.mdsh-preview').first()).toBeVisible();
	await page.locator('button[data-mode="wysiwyg"]').click();
	await expect(page.locator('.ProseMirror[contenteditable="true"]').first()).toBeVisible();
	await page.locator('.ProseMirror').first().click();
	await page.locator('button[data-mode="source"]').click();
	await expect(page.locator('.cm-content').first()).toBeVisible();
	// The save delay is 400 ms. A late write must not change the state.
	await page.waitForTimeout(1_200);
}

/** All four surfaces must say the same thing about the file on disk. */
async function expectDiskState(page: Page, state: 'saved' | 'pending'): Promise<void> {
	await expect(badge(page)).toHaveAttribute('data-sync', state);
	await expect(badge(page)).toHaveAttribute(
		'aria-label',
		state === 'saved' ? /Enregistré sur le disque/ : /Non enregistré sur le disque/
	);
	await expect(bar(page)).toHaveText(
		state === 'saved' ? 'Disque : enregistré' : 'Disque : non enregistré'
	);
	const row = page.locator('#files-panel [data-file-id][aria-current="true"]').first();
	await expect(row.locator('.file-status')).toHaveAttribute('data-sync', state);
	if (state === 'saved') await expect(row).not.toHaveAttribute('aria-label', /non e/);
	else await expect(row).toHaveAttribute('aria-label', /non enregistrées sur le disque/);
}

test.describe('#1037 a file is changed only by an edit', () => {
	test('a file opened alone stays saved after each mode', async ({ page }) => {
		await mockNativeDisk(page, { '/work/mixed.md': MIXED });
		await resetAppState(page);
		await openFileAlone(page, '/work/mixed.md');
		await expectDiskState(page, 'saved');
		await visitModes(page);
		await expectDiskState(page, 'saved');

		await typeAtEnd(page, 'A real edit.\n');
		await expectDiskState(page, 'pending');
		await save(page);
		await expectDiskState(page, 'saved');
		expect(await diskRead(page, '/work/mixed.md')).toBe(`${MIXED}A real edit.\n`);
	});

	test('a file of a disk folder stays saved after each mode', async ({ page }) => {
		await mockNativeDisk(page, { [file('mixed.md')]: MIXED });
		await resetAppState(page);
		await openFolder(page);
		await closeProjects(page);
		await openFromTree(page, 'mixed.md');
		await visitModes(page);
		await expectDiskState(page, 'saved');
		expect(await diskRead(page, file('mixed.md'))).toBe(MIXED);
	});

	test('a file with CRLF line ends stays saved after each mode', async ({ page }) => {
		const windows = MIXED.replaceAll('\n', '\r\n');
		await mockNativeDisk(page, { '/work/windows.md': windows });
		await resetAppState(page);
		await openFileAlone(page, '/work/windows.md');
		await visitModes(page);
		await expectDiskState(page, 'saved');
		await page.reload();
		await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
		await expectDiskState(page, 'saved');
		expect(await diskRead(page, '/work/windows.md')).toBe(windows);
	});

	test('an edit that restores the text of the disk clears the mark', async ({ page }) => {
		await mockNativeDisk(page, { '/work/note.md': '# Note\n' });
		await resetAppState(page);
		await openFileAlone(page, '/work/note.md');
		await typeAtEnd(page, 'x');
		await expectDiskState(page, 'pending');
		await page.keyboard.press('Backspace');
		await expectDiskState(page, 'saved');
	});
});

test.describe('#1035 Save on a file of a disk folder', () => {
	test.beforeEach(async ({ page }) => {
		await mockNativeDisk(page, {
			[file('README.md')]: '# Home\n',
			[file('notes/guide.md')]: '# Guide\n'
		});
		await resetAppState(page);
		await openFolder(page);
		await closeProjects(page);
		await openFromTree(page, 'README.md');
	});

	test('Save writes the original file without a Save As dialog', async ({ page }) => {
		await expect(badge(page)).toHaveAttribute('data-origin', 'folder');
		await expect(badge(page)).toContainText('Dossier du disque');
		await expect(badge(page)).toHaveAttribute('aria-label', /Disk project/);
		await expect(page.getByTestId('disk-edit-mode')).toHaveAttribute('data-mode', 'in-place');

		await typeAtEnd(page, 'Edited.\n');
		await expectDiskState(page, 'pending');
		await clearDiskCalls(page);
		await save(page);
		await expect.poll(() => diskRead(page, file('README.md'))).toBe('# Home\nEdited.\n');
		await expectDiskState(page, 'saved');
		expect(await diskCalls(page)).not.toContain('disk_save_dialog');
		// Only the saved file is written.
		expect((await diskCalls(page)).filter((call) => call === 'project_write_text')).toHaveLength(1);

		// A second save proves that the new revision is the baseline.
		await typeAtEnd(page, 'Again.\n');
		await save(page);
		await expect.poll(() => diskRead(page, file('README.md'))).toBe('# Home\nEdited.\nAgain.\n');
		await expect(conflictDialog(page)).toHaveCount(0);
	});

	test('an external change opens the conflict dialog and nothing is overwritten', async ({
		page
	}) => {
		await typeAtEnd(page, 'Local.\n');
		await diskWrite(page, file('README.md'), '# Home\nExternal.\n');
		await save(page);
		await expect(conflictDialog(page)).toBeVisible();
		expect(await diskRead(page, file('README.md'))).toBe('# Home\nExternal.\n');
		await page.keyboard.press('Escape');
		await expect(conflictDialog(page)).toBeHidden();
		expect(await diskRead(page, file('README.md'))).toBe('# Home\nExternal.\n');
		await expectDiskState(page, 'pending');
		await expect(page.locator('.cm-content').first()).toContainText('Local.');

		// The user can still choose each side.
		await save(page);
		await conflictDialog(page)
			.getByRole('button', { name: 'Utiliser la révision du disque' })
			.click();
		await expect(page.locator('.cm-content').first()).toContainText('External.');
		await expectDiskState(page, 'saved');

		await typeAtEnd(page, 'Mine.\n');
		await diskWrite(page, file('README.md'), '# Home\nExternal again.\n');
		await save(page);
		await conflictDialog(page).getByRole('button', { name: 'Écraser le disque' }).click();
		await expect.poll(() => diskRead(page, file('README.md'))).toBe('# Home\nExternal.\nMine.\n');
		await expectDiskState(page, 'saved');
	});

	test('Save works after a restart without the Projects dialog', async ({ page }) => {
		await typeAtEnd(page, 'Before restart.\n');
		await page.waitForTimeout(700);
		await page.reload();
		await expect(page.locator('.cm-content').first()).toContainText('Before restart.');
		await expectDiskState(page, 'pending');
		await save(page);
		await expect.poll(() => diskRead(page, file('README.md'))).toBe('# Home\nBefore restart.\n');
		await expectDiskState(page, 'saved');
	});

	test('Save asks before it creates a file that was deleted on disk', async ({ page }) => {
		await typeAtEnd(page, 'Local.\n');
		await diskDelete(page, file('README.md'));
		await save(page);
		await expect(conflictDialog(page)).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(conflictDialog(page)).toBeHidden();
		expect(await diskRead(page, file('README.md'))).toBeNull();
		await expectDiskState(page, 'pending');
		await save(page);
		await conflictDialog(page).getByRole('button', { name: 'Écraser le disque' }).click();
		await expect.poll(() => diskRead(page, file('README.md'))).toBe('# Home\nLocal.\n');
		await expectDiskState(page, 'saved');
	});

	test('an unsaved change stays visible and stays savable after a restart', async ({ page }) => {
		await typeAtEnd(page, 'Before restart.\n');
		await page.waitForTimeout(700);
		await page.reload();
		await expect(page.locator('.cm-content').first()).toContainText('Before restart.');
		await expectDiskState(page, 'pending');
		await page.getByTestId('projects-open').click();
		await expect(projects(page).getByTestId('projects-busy')).toHaveCount(0);
		await projects(page).getByRole('button', { name: 'Enregistrer le projet sur disque' }).click();
		await expect.poll(() => diskRead(page, file('README.md'))).toBe('# Home\nBefore restart.\n');
		await closeProjects(page);
		await expectDiskState(page, 'saved');
	});
});

test.describe('#1036 a rename updates the links on disk', () => {
	async function renameFromHeader(page: Page, name: string) {
		const input = page.locator('#app-toolbar input[type="text"]');
		await input.fill(name);
		await input.press('Enter');
	}

	test.beforeEach(async ({ page }) => {
		await mockNativeDisk(page, {
			[file('complet.md')]: '# Complet\n',
			[file('guide.md')]: '# Guide\n\n[[complet]]\n',
			[file('other.md')]: '# Other\n'
		});
		await resetAppState(page);
		await openFolder(page);
		await closeProjects(page);
	});

	test('the files with a changed link are written', async ({ page }) => {
		await openFromTree(page, 'complet.md');
		await renameFromHeader(page, 'complet2');
		await expect.poll(() => diskRead(page, file('complet2.md'))).toBe('# Complet\n');
		await expect.poll(() => diskRead(page, file('guide.md'))).toBe('# Guide\n\n[[complet2]]\n');
		expect(await diskRead(page, file('complet.md'))).toBeNull();
		await expectDiskState(page, 'saved');
		await openFromTree(page, 'guide.md');
		await expectDiskState(page, 'saved');
	});

	test('a folder rename writes the files with a changed link', async ({ page }) => {
		await diskWrite(page, file('docs/page.md'), '# Page\n');
		await diskWrite(page, file('index.md'), '# Index\n\n[page](docs/page.md)\n');
		await page.getByTestId('projects-open').click();
		await expect(projects(page).getByTestId('projects-busy')).toHaveCount(0);
		await projects(page).getByRole('button', { name: 'Actualiser depuis le disque' }).click();
		await expect(projects(page).locator('[data-project-document="index.md"]')).toBeVisible();
		await expect(projects(page).getByTestId('projects-busy')).toHaveCount(0);
		await closeProjects(page);
		const root = page.locator(`#files-panel ${diskRoot}`);
		if ((await root.locator('details').first().getAttribute('open')) === null)
			await root.locator('summary').first().click();
		const docs = root.locator('details details').first();
		if ((await docs.getAttribute('open')) === null) await docs.locator('summary').click();
		await docs.locator('[data-project-action="rename-folder"]').click();
		const prompt = page
			.getByRole('dialog')
			.filter({ has: page.locator('input') })
			.last();
		await prompt.locator('input').fill('pages');
		await page.keyboard.press('Enter');
		await expect.poll(() => diskRead(page, file('pages/page.md'))).toBe('# Page\n');
		await expect
			.poll(() => diskRead(page, file('index.md')))
			.toBe('# Index\n\n[page](pages/page.md)\n');
		await openFromTree(page, 'index.md');
		await expectDiskState(page, 'saved');
	});

	test('an external change in a linking file opens the conflict dialog', async ({ page }) => {
		await openFromTree(page, 'complet.md');
		await diskWrite(page, file('guide.md'), '# Guide\n\nExternal [[complet]]\n');
		await renameFromHeader(page, 'complet2');
		await expect(conflictDialog(page)).toBeVisible();
		await expect(conflictDialog(page)).toContainText('guide.md');
		await page.keyboard.press('Escape');
		await expect(conflictDialog(page)).toBeHidden();
		expect(await diskRead(page, file('guide.md'))).toBe('# Guide\n\nExternal [[complet]]\n');
		// A message names the file that still has the old link.
		await expect(page.getByText('Fichiers non écrits sur le disque : guide.md')).toBeVisible();
		await openFromTree(page, 'guide.md');
		await expectDiskState(page, 'pending');
	});

	test('a text edit that waits in a linking file is not written by the rename', async ({
		page
	}) => {
		await openFromTree(page, 'guide.md');
		await typeAtEnd(page, 'Draft only.\n');
		await expectDiskState(page, 'pending');
		await openFromTree(page, 'complet.md');
		await renameFromHeader(page, 'complet2');
		await expect.poll(() => diskRead(page, file('complet2.md'))).toBe('# Complet\n');
		await expect(page.getByText('Fichiers non écrits sur le disque : guide.md')).toBeVisible();
		expect(await diskRead(page, file('guide.md'))).toBe('# Guide\n\n[[complet]]\n');
		await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
		await expect
			.poll(() => diskRead(page, file('guide.md')))
			.toBe('# Guide\n\n[[complet2]]\nDraft only.\n');
	});
});

test.describe('#1042 Cancel in the conflict dialog of a project', () => {
	test('shows one neutral message that lists the files', async ({ page }) => {
		await mockNativeDisk(page, {
			[file('a.md')]: '# A\n',
			[file('b.md')]: '# B\n'
		});
		await resetAppState(page);
		await openFolder(page);
		await closeProjects(page);
		await openFromTree(page, 'a.md');
		await typeAtEnd(page, 'Local A.\n');
		await openFromTree(page, 'b.md');
		await typeAtEnd(page, 'Local B.\n');
		await diskWrite(page, file('a.md'), '# A external\n');
		await page.getByTestId('projects-open').click();
		await expect(projects(page).getByTestId('projects-busy')).toHaveCount(0);
		await projects(page).getByRole('button', { name: 'Enregistrer le projet sur disque' }).click();
		await expect(conflictDialog(page)).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(conflictDialog(page)).toBeHidden();
		await expect(projects(page).getByTestId('projects-busy')).toHaveCount(0);

		await expect(page.getByRole('alert')).toHaveCount(0);
		const message = projects(page).locator('[data-native-project-cancelled]');
		await expect(message).toHaveText('Fichiers non écrits sur le disque : a.md');
		await expect(message).toHaveAttribute('role', 'status');
		// The other file is still written and no success message hides the rest.
		expect(await diskRead(page, file('b.md'))).toBe('# B\nLocal B.\n');
		expect(await diskRead(page, file('a.md'))).toBe('# A external\n');
		await expect(page.getByText('Projet enregistré sur disque.')).toHaveCount(0);
	});

	test('a cancelled refresh shows the same neutral message', async ({ page }) => {
		await mockNativeDisk(page, { [file('a.md')]: '# A\n' });
		await resetAppState(page);
		await openFolder(page);
		await closeProjects(page);
		await openFromTree(page, 'a.md');
		await typeAtEnd(page, 'Local A.\n');
		await diskWrite(page, file('a.md'), '# A external\n');
		await page.getByTestId('projects-open').click();
		await expect(projects(page).getByTestId('projects-busy')).toHaveCount(0);
		await projects(page).getByRole('button', { name: 'Actualiser depuis le disque' }).click();
		await expect(conflictDialog(page)).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(projects(page).getByTestId('projects-busy')).toHaveCount(0);
		await expect(page.getByRole('alert')).toHaveCount(0);
		await expect(projects(page).locator('[data-native-project-cancelled]')).toHaveText(
			'Fichiers non actualisés depuis le disque : a.md'
		);
	});
});

test.describe('#1038 one save state on each surface', () => {
	test('the folder badge and the state text are not cut at 1280 px', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 800 });
		await mockNativeDisk(page, { [file('README.md')]: '# Home\n' });
		await resetAppState(page);
		await openFolder(page);
		await closeProjects(page);
		await openFromTree(page, 'README.md');
		await typeAtEnd(page, 'Edit.\n');
		await expect(badge(page)).toHaveAttribute('data-sync', 'pending');
		const switchBox = (await page.locator('#app-toolbar .mdsh-mode-switch').boundingBox())!;
		const badgeBox = (await badge(page).boundingBox())!;
		expect(badgeBox.x + badgeBox.width).toBeLessThanOrEqual(switchBox.x);
		expect(
			await bar(page).evaluate((element) => {
				for (let node: Element | null = element; node; node = node.parentElement) {
					if (
						node.scrollWidth > node.clientWidth + 1 &&
						getComputedStyle(node).display !== 'inline'
					)
						return node.className || node.tagName;
					if (node.id === 'app-statusbar') return null;
				}
				return 'no status bar';
			})
		).toBeNull();
	});

	test('a file linked to disk shows one message during an edit and after it', async ({ page }) => {
		await mockNativeDisk(page, { '/work/note.md': '# Note\n' });
		await resetAppState(page);
		await openFileAlone(page, '/work/note.md');
		await typeAtEnd(page, 'Edit.\n');
		// No wait: the state during the local write must not contradict either.
		await expectDiskState(page, 'pending');
		await page.waitForTimeout(900);
		await expectDiskState(page, 'pending');
		await expect(page.locator('#app-statusbar')).not.toContainText('Brouillon local');
		await expect(page.locator('#app-statusbar')).not.toContainText('manuel');
		await save(page);
		await expectDiskState(page, 'saved');
	});

	test('a linked file with an unsaved change keeps its state after a restart', async ({ page }) => {
		await mockNativeDisk(page, { '/work/note.md': '# Note\n', '/work/clean.md': '# Clean\n' });
		await resetAppState(page);
		await openFileAlone(page, '/work/clean.md');
		await openFileAlone(page, '/work/note.md');
		await typeAtEnd(page, 'Edit.\n');
		await page.waitForTimeout(700);
		await page.reload();
		await expect(page.locator('.cm-content').first()).toContainText('Edit.');
		await expectDiskState(page, 'pending');
		await page.locator('#files-panel [data-file-id]', { hasText: 'clean' }).first().click();
		await expectDiskState(page, 'saved');
	});
});

test.describe('#1056 one document for one file on disk', () => {
	const body = '# Complet\n\nShared file.\n';
	const files = {
		[file('complet.md')]: body,
		[file('notes/complet.md')]: '# Complet\n\nOther file.\n',
		'/elsewhere/complet.md': '# Complet\n\nThird file.\n'
	};
	const copies = (page: Page) =>
		page.evaluate(
			() =>
				new Promise<Array<{ path: string; content: string }>>((resolve, reject) => {
					const request = indexedDB.open('mdsh');
					request.onerror = () => reject(request.error);
					request.onsuccess = () => {
						const rows = request.result.transaction('drafts').objectStore('drafts').getAll();
						rows.onsuccess = () => {
							request.result.close();
							resolve(
								(rows.result as Array<{ relativePath?: string; content: string }>).map((row) => ({
									path: row.relativePath ?? '',
									content: row.content
								}))
							);
						};
					};
				})
		);

	test('a file opened alone joins its project with its edits', async ({ page }) => {
		await mockNativeDisk(page, files);
		await resetAppState(page);
		await openFileAlone(page, file('complet.md'));
		await typeAtEnd(page, 'Local edit.\n');
		await page.waitForTimeout(600);
		await openFolder(page);
		await closeProjects(page);
		await expect
			.poll(async () => (await copies(page)).map((row) => row.path).sort())
			.toEqual(['complet.md', 'notes/complet.md']);
		expect((await copies(page)).find((row) => row.path === 'complet.md')!.content).toBe(
			`${body}Local edit.\n`
		);
		await expect(badge(page)).toHaveAttribute('data-origin', 'folder');
		await expectDiskState(page, 'pending');
		await clearDiskCalls(page);
		await save(page);
		await expect.poll(() => diskRead(page, file('complet.md'))).toBe(`${body}Local edit.\n`);
		await expectDiskState(page, 'saved');
		expect(await diskCalls(page)).not.toContain('disk_save_dialog');
	});

	test('a joined file keeps both sides of an external change', async ({ page }) => {
		await mockNativeDisk(page, files);
		await resetAppState(page);
		await openFileAlone(page, file('complet.md'));
		await typeAtEnd(page, 'Local edit.\n');
		await page.waitForTimeout(600);
		await diskWrite(page, file('complet.md'), `${body}External edit.\n`);
		await openFolder(page);
		await closeProjects(page);
		expect((await copies(page)).filter((row) => row.path === 'complet.md')).toEqual([
			{ path: 'complet.md', content: `${body}Local edit.\n` }
		]);
		await save(page);
		await expect(conflictDialog(page)).toBeVisible();
		await expect(conflictDialog(page)).toContainText('External edit.');
		await page.keyboard.press('Escape');
		expect(await diskRead(page, file('complet.md'))).toBe(`${body}External edit.\n`);
	});

	test('a file that is new in the folder joins its project on refresh', async ({ page }) => {
		await mockNativeDisk(page, files);
		await resetAppState(page);
		await openFolder(page);
		await closeProjects(page);
		await diskWrite(page, file('new.md'), '# New\n');
		await openFileAlone(page, file('new.md'));
		await expect(badge(page)).toHaveAttribute('data-origin', 'disk');
		// The disk changes after the open. The document has no edit to protect.
		await diskWrite(page, file('new.md'), '# New\nExternal.\n');
		await page.getByTestId('projects-open').click();
		await expect(projects(page).getByTestId('projects-busy')).toHaveCount(0);
		await projects(page).getByRole('button', { name: 'Actualiser depuis le disque' }).click();
		await expect(projects(page).locator('[data-project-document="new.md"]')).toBeVisible();
		await expect(projects(page).getByTestId('projects-busy')).toHaveCount(0);
		await closeProjects(page);
		expect((await copies(page)).filter((row) => row.content.startsWith('# New'))).toEqual([
			{ path: 'new.md', content: '# New\nExternal.\n' }
		]);
		await expect(badge(page)).toHaveAttribute('data-origin', 'folder');
		await expect(page.locator('.cm-content').first()).toContainText('External.');
		await expectDiskState(page, 'saved');
	});

	test('a file of an open project opens the project document', async ({ page }) => {
		await mockNativeDisk(page, files);
		await resetAppState(page);
		await openFolder(page);
		await closeProjects(page);
		await openFromTree(page, 'complet.md');
		await typeAtEnd(page, 'Project edit.\n');
		await page.waitForTimeout(600);
		await openFromTree(page, 'notes/complet.md');
		await openFileAlone(page, file('complet.md'));
		await expect(page.locator('.cm-content').first()).toContainText('Project edit.');
		await expect(badge(page)).toHaveAttribute('data-origin', 'folder');
		expect(await copies(page)).toHaveLength(2);
		// A file outside the folder is another file and gets its own document.
		await openFileAlone(page, '/elsewhere/complet.md');
		await expect.poll(async () => (await copies(page)).length).toBe(3);
	});

	test('a closed app keeps the link between the file and its project', async ({ page }) => {
		await mockNativeDisk(page, files);
		await resetAppState(page);
		await openFolder(page);
		await closeProjects(page);
		await page.reload();
		await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
		await openFileAlone(page, file('complet.md'));
		await expect(badge(page)).toHaveAttribute('data-origin', 'folder');
		expect(await copies(page)).toHaveLength(2);
	});

	test('a long path keeps its end, where equal names differ', async ({ page }) => {
		const deep = '/work/a-long-folder-name/another-long-folder-name/one-more-long-folder-name';
		const paths = [`${deep}/first/complet.md`, `${deep}/second/complet.md`];
		await mockNativeDisk(page, { [paths[0]!]: '# One\n', [paths[1]!]: '# Two\n' });
		await resetAppState(page);
		for (const path of paths) await openFileAlone(page, path);
		const expectEnd = async (path: Locator) => {
			await expect(path).toBeVisible();
			const edges = await path.evaluate((element) => {
				const range = document.createRange();
				range.selectNodeContents(element);
				const box = element.closest('[title], .palette-command-note')!.getBoundingClientRect();
				return { text: range.getBoundingClientRect().right, box: box.right, view: innerWidth };
			});
			expect(edges.text).toBeLessThanOrEqual(edges.box + 1);
			expect(edges.box).toBeLessThanOrEqual(edges.view);
		};
		for (const path of paths)
			await expectEnd(page.locator('#files-panel').getByText(path, { exact: true }));
		await page.setViewportSize({ width: 390, height: 800 });
		await page.getByRole('button', { name: 'Palette de commandes' }).click();
		const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
		await palette.getByRole('combobox').fill('complet');
		for (const path of paths) await expectEnd(palette.getByText(path, { exact: true }));
	});

	test('equal names show a path on each surface', async ({ page }) => {
		await mockNativeDisk(page, { ...files, '/elsewhere/unique.md': '# Unique\n' });
		await resetAppState(page);
		await openFolder(page);
		await closeProjects(page);
		await openFileAlone(page, '/elsewhere/complet.md');
		await openFileAlone(page, '/elsewhere/unique.md');
		const paths = [
			'Disk project/complet.md',
			'Disk project/notes/complet.md',
			'/elsewhere/complet.md'
		];

		const row = page.locator('#files-panel [data-file-id]', { hasText: '/elsewhere/complet.md' });
		await expect(row).toHaveCount(1);

		const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
		const search = async (text: string) => {
			await page.getByRole('button', { name: 'Palette de commandes' }).click();
			await palette.getByRole('combobox').fill(text);
		};
		await search('complet');
		for (const path of paths) await expect(palette.getByText(path, { exact: true })).toHaveCount(1);
		await page.keyboard.press('Escape');

		await search('graphe');
		await palette
			.getByRole('option', { name: /Graphe/ })
			.first()
			.click();
		const graph = page.getByRole('dialog', { name: 'Graphe des liens' });
		for (const path of paths) {
			await expect(
				graph.getByRole('button', { name: new RegExp(`^Ouvrir complet( \\(2\\))? \\(${path}\\)$`) })
			).toBeVisible();
			await expect(graph.locator('.graph-links').getByText(path, { exact: true })).toBeVisible();
		}
		await expect(graph.getByText('/elsewhere/unique.md')).toHaveCount(0);
		await page.keyboard.press('Escape');

		await search('tableau');
		await palette
			.getByRole('option', { name: /tableau/i })
			.first()
			.click();
		const table = page.getByTestId('collection-panel');
		for (const path of paths) await expect(table.getByText(path, { exact: true })).toBeVisible();
		await expect(table.getByText('/elsewhere/unique.md')).toHaveCount(0);
		await page.keyboard.press('Escape');

		await search('Bibliothèque');
		await palette
			.getByRole('option', { name: /Bibliothèque/ })
			.first()
			.click();
		const library = page.getByRole('dialog', { name: 'Bibliothèque de documents' });
		for (const path of paths) await expect(library.getByText(path, { exact: true })).toBeVisible();
	});
});

test.describe('a save writes the exact text to the exact file', () => {
	const prompt = (page: Page) =>
		page
			.getByRole('dialog')
			.filter({ has: page.locator('input') })
			.last();
	const rootRow = (page: Page) => page.locator(`#files-panel ${diskRoot}`);

	async function openTree(page: Page): Promise<void> {
		if ((await rootRow(page).locator('details').first().getAttribute('open')) === null)
			await rootRow(page).locator('summary').first().click();
	}

	// A closed body above the memory budget leaves the store. The durable row is
	// then the only source, and an empty placeholder must never reach the disk.
	test('Save now writes the full text of a closed file that left the memory', async ({ page }) => {
		const large = `# Guide\n\n[[complet]]\n\n${'Long text. '.repeat(120_000)}\n`;
		await mockNativeDisk(page, {
			'/work/guide.md': large,
			'/work/complet.md': '# Complet\n',
			'/work/last.md': '# Last\n'
		});
		await resetAppState(page);
		await openFileAlone(page, '/work/guide.md');
		await page.keyboard.press('ControlOrMeta+w');
		await openFileAlone(page, '/work/last.md');
		await openFileAlone(page, '/work/complet.md');
		const title = page.locator('#app-toolbar input[type="text"]');
		await title.fill('complet2');
		await title.press('Enter');
		await expect(page.getByText('Fichiers non écrits sur le disque : guide.md')).toBeVisible();
		// A later close releases the closed bodies that are above the budget.
		await page.keyboard.press('ControlOrMeta+w');
		await page.waitForTimeout(1_500);
		await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
		await expect
			.poll(async () => (await diskRead(page, '/work/guide.md')) !== large, { timeout: 10_000 })
			.toBe(true);
		const written = (await diskRead(page, '/work/guide.md'))!;
		expect(written.length).toBe(large.length + 1);
		expect(written.startsWith('# Guide\n\n[[complet2]]\n')).toBe(true);
	});

	test('text typed while a save runs does not stop the save', async ({ page }) => {
		await mockNativeDisk(page, { [file('note.md')]: '# Note\n' });
		await resetAppState(page);
		await openFolder(page);
		await closeProjects(page);
		await openFromTree(page, 'note.md');
		await typeAtEnd(page, 'First.\n');
		// A large folder needs time for its list.
		await page.evaluate(() => {
			const internals = (
				window as unknown as {
					__TAURI_INTERNALS__: { invoke: (command: string, args?: unknown) => Promise<unknown> };
				}
			).__TAURI_INTERNALS__;
			const invoke = internals.invoke;
			internals.invoke = async (command, args) => {
				if (command === 'project_manifest') await new Promise((done) => setTimeout(done, 300));
				return invoke(command, args);
			};
		});
		await save(page);
		await page.waitForTimeout(150);
		await page.keyboard.insertText('Second.\n');
		await expect.poll(() => diskRead(page, file('note.md'))).toContain('First.\n');
		await expect(page.getByText(/Échec de l'enregistrement/)).toHaveCount(0);
		await save(page);
		await expect.poll(() => diskRead(page, file('note.md'))).toBe('# Note\nFirst.\nSecond.\n');
		await expectDiskState(page, 'saved');
	});

	test('a new document at the path of a deleted one is not shown as saved', async ({ page }) => {
		await mockNativeDisk(page, { [file('note.md')]: '# Old\n', [file('other.md')]: '# Other\n' });
		await resetAppState(page);
		await openFolder(page);
		await closeProjects(page);
		await openTree(page);
		await rootRow(page).locator('[data-project-document="note.md"]').hover();
		await rootRow(page)
			.locator('[data-project-document="note.md"] [data-project-action="delete-document"]')
			.click();
		await page.getByRole('dialog').last().getByRole('button').last().click();
		await expect(rootRow(page).locator('[data-project-document="note.md"]')).toHaveCount(0);
		await rootRow(page).locator('summary').first().hover();
		await rootRow(page).locator('[data-project-action="new-document"]').first().click();
		await prompt(page).locator('input').fill('note.md');
		await page.keyboard.press('Enter');
		await expect(page.locator('#app-toolbar input[type="text"]')).toHaveValue('note');
		// The file still holds the text of the deleted document.
		expect(await diskRead(page, file('note.md'))).toBe('# Old\n');
		await expectDiskState(page, 'pending');
	});

	test('names that differ only in case are two files', async ({ page }) => {
		await mockNativeDisk(page, { [file('README.md')]: '# Upper\n' });
		await resetAppState(page);
		await openFolder(page);
		await closeProjects(page);
		await diskWrite(page, file('readme.md'), '# Lower\n');
		await openFileAlone(page, file('readme.md')).catch(() => undefined);
		await page.locator('button[data-mode="source"]').click();
		await expect(page.locator('.cm-content').first()).toContainText('Lower');
	});

	test('a linked file that moves into a disk folder leaves its first file', async ({ page }) => {
		await mockNativeDisk(page, {
			[file('other.md')]: '# Other\n',
			'/elsewhere/note.md': '# Note\n'
		});
		await resetAppState(page);
		await openFolder(page);
		await closeProjects(page);
		await openFileAlone(page, '/elsewhere/note.md');
		await openTree(page);
		await page
			.locator('aside .mdsh-file-row:not([data-project-document])')
			.filter({ hasText: 'note' })
			.locator('button[data-file-id]')
			.dragTo(rootRow(page).locator('summary').first());
		await expect(rootRow(page).locator('[data-project-document="note.md"]')).toBeVisible();
		await typeAtEnd(page, 'Folder copy.\n');
		await save(page);
		await expect.poll(() => diskRead(page, file('note.md'))).toBe('# Note\nFolder copy.\n');
		expect(await diskRead(page, '/elsewhere/note.md')).toBe('# Note\n');
		// The user opens the first file again. Save must write that file.
		await openFileAlone(page, '/elsewhere/note.md');
		await expect(badge(page)).toHaveAttribute('data-origin', 'disk');
		await typeAtEnd(page, 'First file.\n');
		await save(page);
		await expect.poll(() => diskRead(page, '/elsewhere/note.md')).toBe('# Note\nFirst file.\n');
		expect(await diskRead(page, file('note.md'))).toBe('# Note\nFolder copy.\n');
	});

	test('a folder with two names that differ only in case changes no open file', async ({
		page
	}) => {
		await mockNativeDisk(page, {
			[file('README.md')]: '# Upper\n',
			[file('readme.md')]: '# Lower\n'
		});
		await resetAppState(page);
		await openFileAlone(page, file('readme.md'));
		await page.getByTestId('projects-open').click();
		await projects(page).getByRole('button', { name: 'Ouvrir un dossier du disque' }).click();
		await expect(projects(page).getByRole('alert')).toBeVisible();
		await closeProjects(page);
		await page.locator('button[data-mode="source"]').click();
		await expect(page.locator('.cm-content').first()).toContainText('Lower');
		await expect(badge(page)).toHaveAttribute('data-origin', 'disk');
		await expectDiskState(page, 'saved');
	});

	// The folder holds Markdown and images only. A code file stays a local draft.
	test('Save on a code file of a disk folder makes a copy', async ({ page }) => {
		await mockNativeDisk(page, { [file('note.md')]: '# Note\n', [file('plain.txt')]: 'Plain\n' });
		await resetAppState(page);
		await openFolder(page);
		await closeProjects(page);
		await openTree(page);
		// A text file belongs to the folder.
		await treeRow(page, 'plain.txt').click();
		await expect(badge(page)).toHaveAttribute('data-origin', 'folder');
		await page.evaluate((selector) => {
			// A plain object: WebKit gives an entry that it cannot read for a file
			// that a script made, and it drops the files of a constructor.
			const dataTransfer = {
				types: ['Files'],
				items: [],
				files: [new File(['let a = 1;\n'], 'code.js', { type: 'text/javascript' })]
			};
			for (const type of ['dragover', 'drop']) {
				const event = new DragEvent(type, { bubbles: true, cancelable: true });
				Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
				document.querySelector(selector)!.dispatchEvent(event);
			}
		}, `#files-panel ${diskRoot}`);
		await treeRow(page, 'code.js').click();
		await expect(page.locator('#app-toolbar input[type="text"]')).toHaveValue(/^code/);
		await expect(badge(page)).not.toHaveAttribute('data-origin', 'folder');
		await clearDiskCalls(page);
		await save(page);
		await expect.poll(() => diskCalls(page)).toContain('disk_save_dialog');
		await expect(page.getByText(/Échec de l'enregistrement/)).toHaveCount(0);
	});
});
