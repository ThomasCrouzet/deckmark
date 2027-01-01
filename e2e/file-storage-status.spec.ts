import { expect, test, type Page, type TestInfo } from '@playwright/test';
import {
	createFirstFile,
	openPalette,
	resetAppState,
	runAction,
	writeSourceContent
} from './helpers';
import { databaseState } from './storage-evidence';

test.use({ locale: 'en-US', reducedMotion: 'reduce' });

const toolbarStatus = (page: Page) => page.locator('#app-toolbar [data-testid^="storage-status-"]');

test('labels a created note as a local draft and agrees with the status bar after an edit', async ({
	page
}, info: TestInfo) => {
	await resetAppState(page);
	await createFirstFile(page);
	await expect(toolbarStatus(page)).toHaveAttribute('data-origin', 'draft');
	await expect(toolbarStatus(page)).toHaveAttribute('data-sync', 'saved');
	await expect(toolbarStatus(page)).toHaveAttribute('aria-label', /Brouillon local/);

	await writeSourceContent(page, 'Local content');
	// The draft has no disk file. The local write holds the last change, so no
	// surface can say that a change waits (#1038).
	await expect(toolbarStatus(page)).toHaveAttribute('data-sync', 'saved');
	await expect(toolbarStatus(page)).toHaveAttribute(
		'aria-label',
		/^Brouillon local\. Enregistré\./
	);
	await expect(page.getByTestId('save-state')).toHaveText(/^Brouillon local : enregistré/);
	await expect(page.locator('aside [data-file-id]')).toHaveAttribute(
		'aria-label',
		/modifications non exportées/
	);
	await expect(page.locator('aside [data-testid^="storage-status-"]')).toHaveAttribute(
		'data-origin',
		'draft'
	);

	await info.attach('draft-status.json', {
		body: JSON.stringify({
			origin: await toolbarStatus(page).getAttribute('data-origin'),
			sync: await toolbarStatus(page).getAttribute('data-sync'),
			label: await toolbarStatus(page).getAttribute('aria-label')
		}),
		contentType: 'application/json'
	});
});

test('labels an imported copy as temporary and persists that state', async ({
	page
}, info: TestInfo) => {
	await resetAppState(page);
	await page.locator('input[type="file"][accept*="text/markdown"]').setInputFiles({
		name: 'imported.md',
		mimeType: 'text/markdown',
		buffer: Buffer.from('# Imported')
	});
	await expect(page.locator('.cm-content').first()).toContainText('Imported');
	// The badge mounts with the active toolbar. Wait for the element itself so a
	// mount race does not fail the attribute check.
	await expect(toolbarStatus(page)).toHaveCount(1);
	await expect(toolbarStatus(page)).toHaveAttribute('data-origin', 'temporary');
	await expect(toolbarStatus(page)).toHaveAttribute('aria-label', /Copie temporaire/);
	await expect(
		page.locator('#app-statusbar').getByText('Brouillon local : enregistré', { exact: true })
	).toBeVisible();
	const draftId = await toolbarStatus(page).evaluate((element) =>
		(element.getAttribute('data-testid') ?? '').replace(/^storage-status-/, '')
	);
	expect(draftId).not.toBe('');
	const readDrafts = async () =>
		(await databaseState(page)).drafts.map(({ id, content, origin }) => ({ id, content, origin }));
	const expectedDrafts = [{ id: draftId, content: '# Imported', origin: 'imported' }];
	await expect.poll(readDrafts).toEqual(expectedDrafts);
	const beforeReload = await readDrafts();
	expect(beforeReload).toEqual(expectedDrafts);

	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
	await expect(toolbarStatus(page)).toHaveAttribute('data-testid', `storage-status-${draftId}`);
	await expect(toolbarStatus(page)).toHaveAttribute('data-origin', 'temporary');
	await expect(page.locator('.cm-content').first()).toHaveText('# Imported');
	const afterReload = await readDrafts();
	expect(afterReload).toEqual(beforeReload);

	await info.attach('temporary-status.json', {
		body: JSON.stringify({
			origin: await toolbarStatus(page).getAttribute('data-origin'),
			beforeReload,
			afterReload
		}),
		contentType: 'application/json'
	});
});

test('follows link, save, conflict and unlink transitions', async ({ page }, info: TestInfo) => {
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, 'Linked content');
	await page.evaluate(async () => {
		const root = await navigator.storage.getDirectory();
		const handle = await root.getFileHandle('status.md', { create: true });
		const writer = await handle.createWritable();
		await writer.write('Linked content');
		await writer.close();
		Object.defineProperty(window, 'showSaveFilePicker', {
			configurable: true,
			value: async () => handle
		});
	});

	await runAction(page, 'save-disk');
	await expect(toolbarStatus(page)).toHaveAttribute('data-origin', 'disk');
	await expect(toolbarStatus(page)).toHaveAttribute('data-sync', 'saved');
	await expect(toolbarStatus(page)).toHaveAttribute('aria-label', /Lié au disque/);
	// op/shell.jsx SaveState: the origin, then the state in words when it is not saved.
	await expect(toolbarStatus(page)).toHaveText('Lié au disque');
	await expect(toolbarStatus(page)).toHaveAttribute('aria-label', /Enregistré sur le disque/);
	await expect(page.getByTestId('save-state')).toHaveText('Disque : enregistré');

	await writeSourceContent(page, 'Local change');
	await expect(toolbarStatus(page)).toHaveAttribute('data-sync', 'pending');
	await expect(toolbarStatus(page)).toHaveText('Lié au disque · Non enregistré sur le disque');
	await expect(page.getByTestId('save-state')).toHaveText('Disque : non enregistré');
	await page.evaluate(async () => {
		const root = await navigator.storage.getDirectory();
		const writer = await (await root.getFileHandle('status.md')).createWritable();
		await writer.write('External content');
		await writer.close();
	});
	await runAction(page, 'save-disk');
	const conflict = page.getByRole('dialog', { name: /Résoudre le conflit disque/ });
	await expect(conflict).toBeVisible();
	await expect(toolbarStatus(page)).toHaveAttribute('data-sync', 'conflict');
	await expect(toolbarStatus(page)).toHaveAttribute('aria-label', /Conflit disque/);
	await expect(toolbarStatus(page)).toHaveText('Lié au disque · Conflit disque');
	await expect(page.getByTestId('save-state')).toHaveText('Conflit disque');
	await page.keyboard.press('Escape');
	await expect(conflict).toBeHidden();
	await expect(toolbarStatus(page)).toHaveAttribute('data-sync', 'pending');

	await openPalette(page);
	await page
		.getByRole('dialog', { name: 'Palette de commandes' })
		.getByRole('option', { name: /Gérer les liens disque/ })
		.click();
	const links = page.getByRole('dialog', { name: /Liens disque|Fichiers liés/ });
	await expect(links).toBeVisible();
	await links
		.getByRole('button', { name: /Dissocier/ })
		.first()
		.click();
	await expect(toolbarStatus(page)).toHaveAttribute('data-origin', 'draft');

	await info.attach('disk-status.json', {
		body: JSON.stringify({
			linked: 'disk',
			conflict: 'conflict',
			afterUnlink: 'draft',
			final: await toolbarStatus(page).getAttribute('aria-label')
		}),
		contentType: 'application/json'
	});
	await info.attach('disk-status.png', { body: await page.screenshot() });
});

// Line ends and a byte order mark are in the file, but the editor and the
// browser picker do not keep them. Neither is a change of the user (#1037).
for (const [name, content] of [
	['mixed syntax', '# A\n\n- a\n  - b\n\n* c\n\n---\n\n__bold__  \nend\n\n|a|b|\n|-|:-:|\n|1|2|\n'],
	['CRLF line ends', '# A\r\n\r\n* c\r\n\r\nend\r\n'],
	['a byte order mark', '\uFEFF# A\n\nend\n']
] as const) {
	test(`a linked file with ${name} stays saved after each mode and a reload`, async ({ page }) => {
		await resetAppState(page);
		await page.evaluate(async (content) => {
			const root = await navigator.storage.getDirectory();
			const handle = await root.getFileHandle('opened.md', { create: true });
			const writer = await handle.createWritable();
			await writer.write(content);
			await writer.close();
			Object.defineProperty(window, 'showOpenFilePicker', {
				configurable: true,
				value: async () => [handle]
			});
		}, content);
		await openPalette(page);
		await page
			.getByRole('dialog', { name: 'Palette de commandes' })
			.getByRole('option', { name: /Ouvrir un fichier/ })
			.first()
			.click();
		await expect(toolbarStatus(page)).toHaveAttribute('data-origin', 'disk');
		const expectSaved = async () => {
			await expect(toolbarStatus(page)).toHaveAttribute('data-sync', 'saved');
			await expect(page.getByTestId('save-state')).toHaveText('Disque : enregistré');
		};
		await expectSaved();
		for (const mode of ['source', 'read', 'wysiwyg', 'source']) {
			await page.locator(`button[data-mode="${mode}"]`).click();
			await page.waitForTimeout(600);
			await expectSaved();
		}
		await page.reload();
		await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
		await page.waitForTimeout(600);
		await expectSaved();

		await page.locator('.cm-content').first().click();
		await page.keyboard.press('ControlOrMeta+End');
		await page.keyboard.insertText('edit');
		await expect(toolbarStatus(page)).toHaveAttribute('data-sync', 'pending');
		await page.waitForTimeout(600);
		await page.reload();
		await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
		await expect(toolbarStatus(page)).toHaveAttribute('data-sync', 'pending');
	});
}
