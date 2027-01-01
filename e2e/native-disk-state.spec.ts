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
