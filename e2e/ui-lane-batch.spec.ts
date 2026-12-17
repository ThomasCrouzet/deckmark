import { expect, test, type Page } from '@playwright/test';
import {
	createFirstFile,
	openPalette,
	resetAppState,
	seedFiles,
	writeSourceContent
} from './helpers';
import { databaseState } from './storage-evidence';
import { createPresentation } from './presentation-helpers';

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

async function waitReady(page: Page) {
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ timeout: 15_000 });
}

async function openSettings(page: Page) {
	await openPalette(page);
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	await palette.getByRole('option', { name: /réglages/i }).click();
	await expect(page.getByRole('dialog', { name: 'Réglages' })).toBeVisible();
}

async function openProperties(page: Page) {
	await openPalette(page);
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	await palette.getByRole('option', { name: /propriétés du document/i }).click();
	await expect(page.getByTestId('frontmatter-panel')).toBeVisible();
}

test('settings changed in one tab reach another open tab', async ({ page, context }) => {
	await resetAppState(page);
	await createFirstFile(page);
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

	const other = await context.newPage();
	await other.goto('/');
	await waitReady(other);
	await expect(other.locator('html')).toHaveAttribute('data-theme', 'dark');

	await page.getByTestId('theme-toggle').click();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
	await expect(other.locator('html')).toHaveAttribute('data-theme', 'light');

	await openPalette(page);
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	await palette.getByRole('combobox').fill('typewriter');
	await palette
		.getByRole('option', { name: /typewriter/i })
		.first()
		.click();
	await expect(page.locator('body')).toHaveClass(/typewriter-mode/);
	await expect(other.locator('body')).toHaveClass(/typewriter-mode/);
	await other.close();
});

test('focus and table of contents persist while another tab switches mode', async ({
	page,
	context
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await resetAppState(page);
	await seedFiles(page, [{ name: 'prefs', content: '# Heading\n\nBody\n' }]);
	await page.locator('button[data-mode="read"]').click();

	const toc = page.locator('.mdsh-toc-col');
	await expect(toc).toBeVisible();

	const other = await context.newPage();
	await other.goto('/');
	await waitReady(other);
	await other.evaluate(() => {
		const scope = window as unknown as { __mdshPreferenceEvents?: Record<string, number> };
		scope.__mdshPreferenceEvents = {};
		window.addEventListener('storage', (event) => {
			if (!event.key) return;
			scope.__mdshPreferenceEvents![event.key] =
				(scope.__mdshPreferenceEvents![event.key] ?? 0) + 1;
		});
	});
	await other.locator('button[data-mode="wysiwyg"]').click();
	await expect(other.locator('button[data-mode="wysiwyg"]')).toHaveAttribute(
		'aria-checked',
		'true'
	);

	const waitForPreferenceEvent = (key: string) =>
		expect
			.poll(() =>
				other.evaluate(
					(storageKey) =>
						(
							window as unknown as {
								__mdshPreferenceEvents?: Record<string, number>;
							}
						).__mdshPreferenceEvents?.[storageKey] ?? 0,
					key
				)
			)
			.toBeGreaterThan(0);

	await openSettings(page);
	const settings = page.getByRole('dialog', { name: 'Réglages' });
	const tocToggle = settings.getByRole('button', { name: 'Table des matières' });
	await expect(tocToggle).toHaveAttribute('aria-pressed', 'true');
	await tocToggle.click();
	await expect(tocToggle).toHaveAttribute('aria-pressed', 'false');
	await waitForPreferenceEvent('mdsh:toc');
	await expect(toc).toHaveCount(0);
	await expect(other.locator('.mdsh-toc-col')).toHaveCount(0);
	await expect.poll(() => page.evaluate(() => localStorage.getItem('mdsh:toc'))).toBe('0');

	await page.keyboard.press('Escape');
	await expect(settings).toBeHidden();
	const focusToggle = page.getByTestId('focus-toggle');
	await expect(focusToggle).toBeVisible();
	await focusToggle.click();
	await expect(focusToggle).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('body')).toHaveClass(/focus-mode/);
	await waitForPreferenceEvent('mdsh:focus');
	await other.locator('button[data-mode="read"]').click();
	await expect(other.locator('button[data-mode="read"]')).toHaveAttribute('aria-checked', 'true');
	await expect(other.locator('body')).not.toHaveClass(/focus-mode/);
	await expect(page.locator('body')).toHaveClass(/focus-mode/);
	await expect(focusToggle).toHaveAttribute('aria-pressed', 'true');
	await expect.poll(() => page.evaluate(() => localStorage.getItem('mdsh:focus'))).toBe('1');

	await other.close();
});

test('announces a Markdown export in a polite status message', async ({ page }) => {
	await resetAppState(page);
	await seedFiles(page, [{ name: 'demo', content: '# Demo\n\nContent.\n' }]);
	const downloadPromise = page.waitForEvent('download');
	await page.keyboard.press('Control+Shift+E');
	const download = await downloadPromise;
	const filename = download.suggestedFilename();
	const status = page.getByRole('status').filter({ hasText: filename });
	await expect(status).toBeVisible({ timeout: 5_000 });
	await expect(status).toContainText(filename);
});

test('moves focus to the import report heading and announces its summary', async ({ page }) => {
	await resetAppState(page);
	await page.locator('input[type="file"][accept*="text/markdown"]').setInputFiles({
		name: 'report.md',
		mimeType: 'text/markdown',
		buffer: Buffer.from('# Report\n\nBody\n')
	});
	const report = page.locator('section[aria-label="Bilan d’import"]');
	await expect(report).toBeVisible();
	const heading = report.getByRole('heading', { name: 'Import terminé', level: 2 });
	await expect(heading).toBeFocused();
	await expect(report.getByRole('status')).toContainText('Import terminé');
});

test('sidebar rows keep one current state and omit selection toggles outside selection mode', async ({
	page
}) => {
	await resetAppState(page);
	await seedFiles(page, [
		{ name: 'one', content: '# One\n' },
		{ name: 'two', content: '# Two\n' }
	]);
	const rows = page.locator('aside ul[aria-label*="Fichiers ouverts"] button[data-file-id]');
	await expect(rows).toHaveCount(2);
	const active = page.locator(
		'aside ul[aria-label*="Fichiers ouverts"] button[aria-current="true"]'
	);
	await expect(active).toHaveCount(1);
	await expect(active).not.toHaveAttribute('aria-pressed');
	await expect(rows.nth(0)).not.toHaveAttribute('aria-pressed');
	const activeId = await active.getAttribute('data-file-id');
	const activeRow = page.locator(
		`aside ul[aria-label*="Fichiers ouverts"] button[data-file-id="${activeId}"]`
	);

	await active.focus();
	await page.keyboard.press('Space');
	await expect(activeRow).toHaveAttribute('aria-pressed', 'true');
	await expect(activeRow).not.toHaveAttribute('aria-current');
	const otherRow = page.locator(
		`aside ul[aria-label*="Fichiers ouverts"] button[data-file-id]:not([data-file-id="${activeId}"])`
	);
	await expect(otherRow).toHaveAttribute('aria-pressed', 'false');
	await expect(otherRow).not.toHaveAttribute('aria-current');
});

test('collection formats updatedAt with the app language, not the browser locale', async ({
	page
}) => {
	await resetAppState(page);
	await seedFiles(page, [
		{
			name: 'dated',
			content: '---\ntitle: Dated\nupdatedAt: placeholder\n---\n\n# Dated\n'
		}
	]);
	const draft = (await databaseState(page)).drafts[0]!;
	const updatedAt = draft.updatedAt;
	await openPalette(page);
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	await palette.getByRole('option', { name: /vues tableau/i }).click();
	const table = page.getByTestId('collection-table');
	await expect(table).toBeVisible();
	const cell = table.locator('tbody tr').first().locator('td').last();
	const expected = await page.evaluate(
		(timestamp) => new Date(timestamp).toLocaleString('fr'),
		updatedAt
	);
	const wrong = await page.evaluate(
		(timestamp) => new Date(timestamp).toLocaleString('en-US'),
		updatedAt
	);
	expect(expected).not.toBe(wrong);
	await expect(cell).toHaveText(expected);
});

test('malformed front matter falls back to the file name and warns in properties', async ({
	page
}) => {
	await resetAppState(page);
	await page.locator('input[type="file"][accept*="text/markdown"]').setInputFiles({
		name: 'bad-fm.md',
		mimeType: 'text/markdown',
		buffer: Buffer.from('---\ntitle: [unclosed\ntags: : :\n---\n# Body\n')
	});
	const report = page.locator('section[aria-label="Bilan d’import"]');
	await expect(report).toBeVisible();
	const heading = report.getByRole('heading', { name: 'Import terminé', level: 2 });
	await expect(heading).toBeFocused();
	await expect(report.getByRole('status')).toContainText('Import terminé');
});

test('sidebar rows keep one current state and omit selection toggles outside selection mode', async ({
	page
}) => {
	await resetAppState(page);
	await seedFiles(page, [
		{ name: 'one', content: '# One\n' },
		{ name: 'two', content: '# Two\n' }
	]);
	const rows = page.locator('aside ul[aria-label*="Fichiers ouverts"] button[data-file-id]');
	await expect(rows).toHaveCount(2);
	const active = page.locator(
		'aside ul[aria-label*="Fichiers ouverts"] button[aria-current="true"]'
	);
	await expect(active).toHaveCount(1);
	await expect(active).not.toHaveAttribute('aria-pressed');
	await expect(rows.nth(0)).not.toHaveAttribute('aria-pressed');
	const activeId = await active.getAttribute('data-file-id');
	const activeRow = page.locator(
		`aside ul[aria-label*="Fichiers ouverts"] button[data-file-id="${activeId}"]`
	);

	await active.focus();
	await page.keyboard.press('Space');
	await expect(activeRow).toHaveAttribute('aria-pressed', 'true');
	await expect(activeRow).not.toHaveAttribute('aria-current');
	const otherRow = page.locator(
		`aside ul[aria-label*="Fichiers ouverts"] button[data-file-id]:not([data-file-id="${activeId}"])`
	);
	await expect(otherRow).toHaveAttribute('aria-pressed', 'false');
	await expect(otherRow).not.toHaveAttribute('aria-current');
});

test('collection formats updatedAt with the app language, not the browser locale', async ({
	page
}) => {
	await resetAppState(page);
	await seedFiles(page, [
		{
			name: 'dated',
			content: '---\ntitle: Dated\nupdatedAt: placeholder\n---\n\n# Dated\n'
		}
	]);
	const draft = (await databaseState(page)).drafts[0]!;
	const updatedAt = draft.updatedAt;
	await openPalette(page);
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	await palette.getByRole('option', { name: /vues tableau/i }).click();
	const table = page.getByTestId('collection-table');
	await expect(table).toBeVisible();
	const cell = table.locator('tbody tr').first().locator('td').last();
	const expected = await page.evaluate(
		(timestamp) => new Date(timestamp).toLocaleString('fr'),
		updatedAt
	);
	const wrong = await page.evaluate(
		(timestamp) => new Date(timestamp).toLocaleString('en-US'),
		updatedAt
	);
	expect(expected).not.toBe(wrong);
	await expect(cell).toHaveText(expected);
});

test('malformed front matter falls back to the file name and warns in properties', async ({
	page
}) => {
	await resetAppState(page);
	await page.locator('input[type="file"][accept*="text/markdown"]').setInputFiles({
		name: 'bad-fm.md',
		mimeType: 'text/markdown',
		buffer: Buffer.from('---\ntitle: [unclosed\ntags: : :\n---\n# Body\n')
	});
	const report = page.locator('section[aria-label="Bilan d’import"]');
	await expect(report).toBeVisible();
	await expect(report.locator('details')).toHaveAttribute('open', '');
	await expect(report.locator('details li')).toContainText('bad-fm.md');
	await expect(report.locator('details li')).toContainText(
		'Le front matter n’est pas un YAML valide. Le titre reprend le nom du fichier.'
	);
	await expect.poll(() => page.title()).toBe('bad-fm - DeckMark');
	const row = page.locator('aside .mdsh-file-row button[data-file-id]').first();
	await expect(row).toContainText('bad-fm');
	await expect(row).not.toContainText('[unclosed');
	await openProperties(page);
	await expect(page.getByTestId('frontmatter-error')).toContainText(
		'Le front matter YAML est invalide.'
	);
});

test('the trash toast action is labelled Undo in English', async ({ page }) => {
	await resetAppState(page);
	await createFirstFile(page);
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
	await page.reload();
	await waitReady(page);
	const summary = page.locator('aside summary').filter({ hasText: 'Document actions' });
	await summary.click();
	await page
		.locator('aside')
		.getByRole('button', { name: 'Move document to trash', exact: true })
		.click();
	const confirm = page.getByRole('dialog', { name: 'Move this document to trash?' });
	await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
	const toast = page.getByRole('status').filter({ hasText: 'Moved to trash' });
	await expect(toast).toBeVisible();
	await expect(toast.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
	await expect(toast.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
});

test('the palette shows the Save As chord only on the Save As row', async ({ page }) => {
	await resetAppState(page);
	await createFirstFile(page);
	await openPalette(page);
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	await palette.getByRole('combobox').fill('enregistrer');
	const saveAs = palette.getByRole('option', { name: /Enregistrer sous/ });
	const saveDisk = palette.getByRole('option', { name: /Enregistrer sur le disque/ });
	await expect(saveAs).toBeVisible();
	await expect(saveDisk).toBeVisible();
	await expect(saveAs.locator('kbd')).toHaveCount(1);
	await expect(saveDisk.locator('kbd')).toHaveCount(0);
});

test('every editor view has one document heading and dialog titles are headings', async ({
	page
}) => {
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, '---\ntitle: Headed document\n---\n\nBody only.\n');
	const heading = page.getByRole('heading', { level: 1 });
	await expect(heading).toHaveCount(1);
	await expect(heading).toHaveText('Headed document');

	for (const mode of ['wysiwyg', 'read', 'source']) {
		await page.locator(`button[data-mode="${mode}"]`).click();
		await expect(heading).toHaveCount(1);
		await expect(heading).toHaveText('Headed document');
	}
	await page.getByTestId('split-view-toggle').click();
	await expect(heading).toHaveCount(1);
	await expect(heading).toHaveText('Headed document');
	await page.getByTestId('split-view-toggle').click();

	await openSettings(page);
	const settings = page.getByRole('dialog', { name: 'Réglages' });
	await expect(settings.getByRole('heading', { name: 'Réglages' })).toBeVisible();
	await page.keyboard.press('Escape');

	await page.keyboard.press('Control+Shift+F');
	const search = page.getByRole('dialog', { name: 'Recherche dans tous les fichiers' });
	await expect(search).toBeVisible();
	await expect(
		search.getByRole('heading', { name: 'Recherche dans tous les fichiers', level: 2 })
	).toBeVisible();
	await page.keyboard.press('Escape');

	await openPalette(page);
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	await expect(
		palette.getByRole('heading', { name: 'Palette de commandes', level: 2 })
	).toBeVisible();
	await page.keyboard.press('Escape');
});

test('a presentation view also has one document heading', async ({ page }) => {
	await resetAppState(page);
	const editor = await createPresentation(page);
	await expect(editor).toBeVisible();
	const heading = page.getByRole('heading', { level: 1 });
	await expect(heading).toHaveCount(1);
	await editor.getByTestId('slide-present').click();
	await expect(editor).toHaveAttribute('aria-modal', 'true');
	const dialog = page.getByRole('dialog', { name: 'Éditeur de présentations' });
	await expect(dialog).toBeVisible();
	const dialogHeading = dialog.getByRole('heading', { level: 1 });
	await expect(dialogHeading).toHaveCount(1);
	await expect(dialogHeading).toHaveText('Éditeur de présentations');
});

test('a document heading replaces the shell heading in rendered views', async ({ page }) => {
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, '# Heading\n\nBody.\n');
	const heading = page.getByRole('heading', { level: 1 });
	for (const mode of ['wysiwyg', 'read']) {
		await page.locator(`button[data-mode="${mode}"]`).click();
		await expect(heading).toHaveCount(1);
		await expect(heading).toHaveText('Heading');
	}
	await page.locator('button[data-mode="source"]').click();
	await expect(page.getByTestId('split-view-toggle')).toBeVisible();
	await page.getByTestId('split-view-toggle').click();
	await expect(heading).toHaveCount(1);
	await expect(heading).toHaveText('Heading');
	await page.getByTestId('split-view-toggle').click();
	await expect(heading).toHaveCount(1);
	await writeSourceContent(page, 'Body only.\n');
	for (const mode of ['wysiwyg', 'read', 'source']) {
		await page.locator(`button[data-mode="${mode}"]`).click();
		await expect(heading).toHaveCount(1);
	}
});
