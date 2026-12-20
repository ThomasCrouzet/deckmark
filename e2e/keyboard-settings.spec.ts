import { expect, test, type Page } from '@playwright/test';
import {
	createFirstFile,
	openPalette,
	resetAppState,
	switchToSource,
	writeSourceContent
} from './helpers';

async function openSettings(page: Page) {
	await openPalette(page);
	await page.getByRole('combobox').fill('parametres');
	await page.getByRole('option').first().click();
	return page.getByRole('dialog', { name: 'Réglages', exact: true });
}

async function draftCount(page: Page): Promise<number> {
	return page.evaluate(
		() =>
			new Promise<number>((resolve, reject) => {
				const opening = indexedDB.open('mdsh');
				opening.onerror = () => reject(opening.error);
				opening.onsuccess = () => {
					const database = opening.result;
					if (!database.objectStoreNames.contains('drafts')) {
						database.close();
						resolve(0);
						return;
					}
					const request = database.transaction('drafts').objectStore('drafts').count();
					request.onerror = () => {
						database.close();
						reject(request.error);
					};
					request.onsuccess = () => {
						database.close();
						resolve(request.result);
					};
				};
			})
	);
}

async function savedMarkdown(page: Page): Promise<string[]> {
	return page.evaluate(
		() =>
			new Promise<string[]>((resolve, reject) => {
				const opening = indexedDB.open('mdsh');
				opening.onerror = () => reject(opening.error);
				opening.onsuccess = () => {
					const database = opening.result;
					const request = database.transaction('drafts').objectStore('drafts').getAll();
					request.onerror = () => {
						database.close();
						reject(request.error);
					};
					request.onsuccess = () => {
						database.close();
						resolve(request.result.map((row: { content: string }) => row.content.trim()));
					};
				};
			})
	);
}

test.beforeEach(async ({ page }) => {
	await resetAppState(page);
});

test('lists supported writing shortcuts with localized mode and platform labels', async ({
	page
}, testInfo) => {
	const dialog = await openSettings(page);
	await dialog.locator('[data-settings-section="shortcuts"]').click();

	const writing = dialog.getByRole('region', { name: 'Raccourcis d’écriture' });
	await expect(writing).toContainText('mode Éditer');
	await expect(writing).toContainText('mode Source');
	await expect(writing.locator('dt')).toHaveText([
		'Gras',
		'Italique',
		'Lien',
		'Code en ligne',
		'Barré',
		'Paragraphe',
		'Titre 1',
		'Titre 2',
		'Titre 3',
		'Titre 4',
		'Titre 5',
		'Titre 6',
		'Citation',
		'Bloc de code',
		'Saut de ligne forcé',
		'Liste à puces',
		'Liste numérotée',
		'Insérer une indentation',
		'Quitter le focus de l’éditeur',
		'Barre de mise en forme',
		'Nouvel élément de liste',
		'Indenter l’élément de liste',
		'Désindenter l’élément de liste',
		'Cellule de tableau suivante',
		'Cellule de tableau précédente',
		'Quitter le tableau',
		'Indenter la sélection',
		'Désindenter la sélection',
		'Déplacer la ligne vers le haut',
		'Déplacer la ligne vers le bas',
		'Copier la ligne vers le haut',
		'Copier la ligne vers le bas',
		'Aller à la ligne',
		'Sélectionner l’occurrence suivante',
		'Annuler',
		'Rétablir'
	]);

	const expected = await page.evaluate(() => {
		const mac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
		return {
			bold: mac ? '⌘B' : 'Ctrl+B',
			link: mac ? '⌘⇧K' : 'Ctrl+Shift+K',
			heading: mac ? '⌘⌥2' : 'Ctrl+Alt+2',
			bulletList: mac ? '⌘⌥8' : 'Ctrl+Alt+8',
			indentList: mac ? ['Tab', '⌘]'] : ['Tab', 'Ctrl+]'],
			moveLine: mac ? '⌥↑' : 'Alt+↑',
			undo: mac ? '⌘Z' : 'Ctrl+Z',
			redo: mac ? '⌘⇧Z' : 'Ctrl+Y'
		};
	});
	await expect(writing.locator('[data-writing-shortcut="bold"] kbd')).toHaveText(expected.bold);
	await expect(writing.locator('[data-writing-shortcut="link"] kbd')).toHaveText(expected.link);
	await expect(writing.locator('[data-writing-shortcut="link"]')).toContainText('Mode Éditer');
	await expect(writing.locator('[data-writing-shortcut="heading-2"] kbd')).toHaveText(
		expected.heading
	);
	await expect(writing.locator('[data-writing-shortcut="bullet-list"] kbd')).toHaveText(
		expected.bulletList
	);
	await expect(writing.locator('[data-writing-shortcut="indent-list-item"] kbd')).toHaveText(
		expected.indentList
	);
	await expect(writing.locator('[data-writing-shortcut="move-line-up"] kbd')).toHaveText(
		expected.moveLine
	);
	await expect(writing.locator('[data-writing-shortcut="undo"] kbd')).toHaveText(expected.undo);
	await expect(writing.locator('[data-writing-shortcut="redo"] kbd')).toHaveText(expected.redo);

	// The language control is on the Appearance page. Go back to the
	// Shortcuts page after the change.
	await dialog.locator('[data-settings-section="appearance"]').click();
	await dialog.getByRole('button', { name: 'English', exact: true }).click();
	const englishDialog = page.getByRole('dialog', { name: 'Settings', exact: true });
	await englishDialog.locator('[data-settings-section="shortcuts"]').click();
	const englishWriting = englishDialog.getByRole('region', { name: 'Writing shortcuts' });
	await expect(englishWriting).toContainText('Edit mode');
	await expect(englishWriting).toContainText('Source mode');
	await expect(englishWriting.locator('dt')).toHaveText([
		'Bold',
		'Italic',
		'Link',
		'Inline code',
		'Strikethrough',
		'Paragraph',
		'Heading 1',
		'Heading 2',
		'Heading 3',
		'Heading 4',
		'Heading 5',
		'Heading 6',
		'Quote',
		'Code block',
		'Hard line break',
		'Bullet list',
		'Numbered list',
		'Insert indentation',
		'Release focus from the editor',
		'Formatting toolbar',
		'New list item',
		'Indent list item',
		'Outdent list item',
		'Next table cell',
		'Previous table cell',
		'Exit table',
		'Indent selection',
		'Outdent selection',
		'Move line up',
		'Move line down',
		'Copy line up',
		'Copy line down',
		'Go to line',
		'Select next occurrence',
		'Undo',
		'Redo'
	]);

	await testInfo.attach('writing-shortcuts', {
		body: JSON.stringify({ locale: 'en', shortcuts: expected }),
		contentType: 'application/json'
	});
});

test('applies documented formatting, block, and history shortcuts in Edit mode', async ({
	page
}, testInfo) => {
	await createFirstFile(page);
	await page.locator('button[data-mode="wysiwyg"]').click();
	const editor = page.locator('.ProseMirror');
	await expect(editor).toBeVisible({ timeout: 20_000 });
	await editor.click();
	await page.keyboard.insertText('Keyboard text');
	await page.waitForTimeout(600);
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.press('ControlOrMeta+b');
	await expect(editor.locator('strong')).toHaveText('Keyboard text');
	await page.waitForTimeout(600);

	await page.keyboard.press('ControlOrMeta+Alt+2');
	await expect(editor.locator('h2 strong')).toHaveText('Keyboard text');
	await expect.poll(() => savedMarkdown(page)).toEqual(['## **Keyboard text**']);

	await page.keyboard.press('ControlOrMeta+z');
	await expect(editor.locator('h2')).toHaveCount(0);
	await expect(editor.locator('p strong')).toHaveText('Keyboard text');
	await page.keyboard.press('ControlOrMeta+z');
	await expect(editor.locator('strong')).toHaveCount(0);
	await expect.poll(() => savedMarkdown(page)).toEqual(['Keyboard text']);

	await testInfo.attach('writing-shortcut-effects', {
		body: JSON.stringify({ bold: true, headingLevel: 2, undoSteps: 2, markdown: 'Keyboard text' }),
		contentType: 'application/json'
	});
});

test('Panel and Edit mode display chords that do not overlap writing shortcuts', async ({
	page
}, testInfo) => {
	await createFirstFile(page);
	const panel = page
		.locator('#app-toolbar button[aria-controls="files-panel"][aria-keyshortcuts]')
		.first();
	const edit = page.locator('#app-toolbar [data-mode="wysiwyg"]');
	const panelChord = await panel.getAttribute('aria-keyshortcuts');
	const editChord = await edit.getAttribute('aria-keyshortcuts');
	expect(panelChord).toBeTruthy();
	expect(editChord).toBeTruthy();
	expect(panelChord).not.toMatch(/(^|\+)B$/i);
	expect(editChord).not.toMatch(/(^|\+)E$/i);
	expect(editChord).not.toBe(panelChord);

	await edit.click();
	const editor = page.locator('.ProseMirror');
	await expect(editor).toBeVisible({ timeout: 20_000 });
	const sidebarBefore = await panel.getAttribute('aria-expanded');
	await editor.click();
	await page.keyboard.insertText('alpha');
	await page.waitForTimeout(600);
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.press('ControlOrMeta+b');
	await expect(editor.locator('strong')).toHaveText('alpha');
	await expect(panel).toHaveAttribute('aria-expanded', sidebarBefore ?? 'true');
	await page.keyboard.press('ControlOrMeta+e');
	await expect(editor.locator('code')).toHaveText('alpha');
	await expect(edit).toHaveAttribute('aria-checked', 'true');

	await page.locator('#app-toolbar [data-mode="read"]').click();
	await expect(edit).toHaveAttribute('aria-checked', 'false');
	await page.locator('#app-toolbar [data-mode="read"]').focus();
	await page.keyboard.press(panelChord!);
	await expect(panel).not.toHaveAttribute('aria-expanded', sidebarBefore ?? 'true');
	await page.keyboard.press(editChord!);
	await expect(edit).toHaveAttribute('aria-checked', 'true');

	await testInfo.attach('distinct-command-shortcuts.json', {
		body: JSON.stringify({
			command: 'npx playwright test e2e/keyboard-settings.spec.ts --project=chromium --workers=1',
			panelChord,
			editChord,
			boldShortcut: 'ControlOrMeta+B',
			inlineCodeShortcut: 'ControlOrMeta+E',
			panelToggled: true,
			editModeSwitched: true
		}),
		contentType: 'application/json'
	});
});

test('Panel chord toggles from the Source editor without changing the document', async ({
	page
}, testInfo) => {
	await createFirstFile(page);
	await writeSourceContent(page, 'alpha');
	const panel = page
		.locator('#app-toolbar button[aria-controls="files-panel"][aria-keyshortcuts]')
		.first();
	const chord = await panel.getAttribute('aria-keyshortcuts');
	expect(chord).toBeTruthy();
	const editor = page.locator('.cm-content').first();
	await editor.click();
	const expanded = await panel.getAttribute('aria-expanded');
	await page.keyboard.press(chord!);
	await expect(panel).not.toHaveAttribute('aria-expanded', expanded ?? 'true');
	await expect(editor).toHaveText('alpha');
	await page.waitForTimeout(600);
	await expect.poll(() => savedMarkdown(page)).toEqual(['alpha']);
	await page.keyboard.press(chord!);
	await expect(panel).toHaveAttribute('aria-expanded', expanded ?? 'true');
	await testInfo.attach('panel-chord-source-editor.json', {
		body: JSON.stringify({
			command: 'npx playwright test e2e/keyboard-settings.spec.ts --project=chromium --workers=1',
			chord,
			content: 'alpha',
			toggled: true
		}),
		contentType: 'application/json'
	});
});

test('Panel chord toggles from the Edit editor without changing the document', async ({
	page
}, testInfo) => {
	await createFirstFile(page);
	await page.locator('button[data-mode="wysiwyg"]').click();
	const editor = page.locator('.ProseMirror');
	await expect(editor).toBeVisible({ timeout: 20_000 });
	await editor.click();
	await page.keyboard.insertText('alpha');
	await page.waitForTimeout(600);
	await expect.poll(() => savedMarkdown(page)).toEqual(['alpha']);
	const panel = page
		.locator('#app-toolbar button[aria-controls="files-panel"][aria-keyshortcuts]')
		.first();
	const chord = await panel.getAttribute('aria-keyshortcuts');
	expect(chord).toBeTruthy();
	const expanded = await panel.getAttribute('aria-expanded');
	await page.keyboard.press(chord!);
	await expect(panel).not.toHaveAttribute('aria-expanded', expanded ?? 'true');
	await expect(editor).toHaveText('alpha');
	await expect(editor.locator('strong')).toHaveCount(0);
	await page.waitForTimeout(600);
	await expect.poll(() => savedMarkdown(page)).toEqual(['alpha']);
	await page.keyboard.press(chord!);
	await expect(panel).toHaveAttribute('aria-expanded', expanded ?? 'true');
	await testInfo.attach('panel-chord-edit-editor.json', {
		body: JSON.stringify({
			command: 'npx playwright test e2e/keyboard-settings.spec.ts --project=chromium --workers=1',
			chord,
			content: 'alpha',
			toggled: true
		}),
		contentType: 'application/json'
	});
});

test('reports the real owner of a shortcut conflict and accepts the default Save chord', async ({
	page
}, testInfo) => {
	const dialog = await openSettings(page);
	await dialog.locator('[data-settings-section="shortcuts"]').click();
	const shortcuts = dialog.getByTestId('shortcut-settings');
	const save = dialog.getByRole('textbox', {
		name: 'Raccourci pour Enregistrer',
		exact: true
	});
	const feedback = shortcuts.getByRole('status');
	const labels = await page.evaluate(() => {
		const mac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
		return { alternative: mac ? '⌘;' : 'Ctrl+;', save: mac ? '⌘S' : 'Ctrl+S' };
	});

	await save.focus();
	await page.keyboard.press('ControlOrMeta+;');
	await expect(save).toHaveValue(labels.alternative);
	await expect(feedback).toHaveText('Raccourcis enregistrés localement.');

	// Ctrl+S is the default chord of Save, so the app owns it. Restoring that
	// default must not report a browser reservation.
	await save.focus();
	await page.keyboard.press('ControlOrMeta+s');
	await expect(save).toHaveValue(labels.save);
	await expect(feedback).toHaveText('Raccourcis enregistrés localement.');

	// A chord bound to another command names that command.
	await save.focus();
	await page.keyboard.press('ControlOrMeta+,');
	await expect(save).toHaveValue(labels.save);
	await expect(feedback).toHaveText(
		'Une autre commande utilise déjà ce raccourci : Réglages. Désactivez-le d’abord ou choisissez-en un autre.'
	);

	// A chord that no command owns keeps the browser reservation message.
	await save.focus();
	await page.keyboard.press('ControlOrMeta+Shift+k');
	await expect(save).toHaveValue(labels.save);
	await expect(feedback).toHaveText(
		'Cette combinaison est réservée par le navigateur, le système ou l’éditeur de texte. Choisissez-en une autre.'
	);

	await testInfo.attach('shortcut-conflict-owner', {
		body: JSON.stringify({
			command: 'save',
			restored: labels.save,
			conflictOwner: 'settings',
			reservedChord: 'Ctrl+Shift+K'
		}),
		contentType: 'application/json'
	});
});

test('persists a customized shortcut and executes it once after reload', async ({
	page
}, testInfo) => {
	let dialog = await openSettings(page);
	await dialog.locator('[data-settings-section="shortcuts"]').click();
	const binding = dialog.getByRole('textbox', {
		name: 'Raccourci pour Nouveau fichier',
		exact: true
	});
	await binding.focus();
	await page.keyboard.press('ControlOrMeta+;');
	const expectedShortcut = await page.evaluate(() =>
		/Mac|iPhone|iPad|iPod/i.test(navigator.platform) ? '⌘;' : 'Ctrl+;'
	);
	await expect(binding).toHaveValue(expectedShortcut);
	await dialog.getByRole('button', { name: 'Fermer', exact: true }).click();

	await page.reload();
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
	await page.keyboard.press('ControlOrMeta+;');
	await expect(page.getByTestId('create-note')).toBeFocused();
	await expect.poll(() => draftCount(page)).toBe(0);
	await page.keyboard.press('Enter');
	await expect.poll(() => draftCount(page)).toBe(1);

	dialog = page.getByRole('dialog', { name: 'Réglages', exact: true });
	await page.getByRole('button', { name: 'Palette de commandes', exact: true }).focus();
	await page.keyboard.press('ControlOrMeta+,');
	await expect(dialog).toBeVisible();
	await dialog.locator('[data-settings-section="shortcuts"]').click();
	await expect(
		dialog.getByRole('textbox', { name: 'Raccourci pour Nouveau fichier', exact: true })
	).toHaveValue(expectedShortcut);

	await testInfo.attach('custom-shortcut', {
		body: JSON.stringify({ command: 'new', shortcut: expectedShortcut, draftCount: 1 }),
		contentType: 'application/json'
	});
});

test('the Source shortcut does not comment text in the source editor', async ({
	page
}, testInfo) => {
	await createFirstFile(page);
	await switchToSource(page);
	const editor = page.locator('.cm-content').first();
	await editor.click();
	await page.keyboard.insertText('line one');
	await page.waitForTimeout(600);
	await page.keyboard.press('ControlOrMeta+/');
	await expect(editor).toHaveText('line one');
	await expect.poll(() => savedMarkdown(page)).toEqual(['line one']);
	await expect(page.locator('[data-mode][aria-checked="true"]')).toHaveAttribute(
		'data-mode',
		'source'
	);
	await testInfo.attach('source-shortcut-in-source.json', {
		body: JSON.stringify({
			command: 'npx playwright test e2e/keyboard-settings.spec.ts --project=chromium --workers=1',
			input: 'line one',
			saved: await savedMarkdown(page)
		}),
		contentType: 'application/json'
	});
});

test('the Source shortcut leaves a code block unchanged and switches to Source', async ({
	page
}, testInfo) => {
	await createFirstFile(page);
	const input = '```js\nconst a = 1;\n```\n';
	await writeSourceContent(page, input);
	await page.locator('button[data-mode="wysiwyg"]').click();
	const code = page.locator('.ProseMirror .cm-content').first();
	await expect(code).toBeVisible({ timeout: 20_000 });
	await code.click();
	await page.keyboard.press('ControlOrMeta+/');
	await expect(page.locator('[data-mode][aria-checked="true"]')).toHaveAttribute(
		'data-mode',
		'source'
	);
	await expect.poll(() => savedMarkdown(page)).toEqual([input.trim()]);
	await testInfo.attach('source-shortcut-in-code-block.json', {
		body: JSON.stringify({
			command: 'npx playwright test e2e/keyboard-settings.spec.ts --project=chromium --workers=1',
			input,
			saved: await savedMarkdown(page),
			mode: 'source'
		}),
		contentType: 'application/json'
	});
});

// Review B7: the link chord reservation (Mod+Shift+K) is newer than the
// desktop shortcut rules, which accepted that chord. A stored desktop binding
// must survive load, and setting the chord again must still be refused.
test('keeps a stored desktop link chord and refuses it when set again', async ({ page }) => {
	test.skip(
		(globalThis as { process?: { env?: Record<string, string> } }).process?.env?.E2E_EDITION !==
			'desktop',
		'requires a desktop edition build'
	);
	await page.addInitScript(() => {
		// The desktop rules apply only with the native bridge. The calls of the
		// shell boot get empty answers, so it boots without a desktop backend.
		Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
			value: { unregisterListener: () => {} }
		});
		let nextCallback = 0;
		Object.defineProperty(window, '__TAURI_INTERNALS__', {
			value: {
				transformCallback: () => ++nextCallback,
				invoke: async (command: string) => {
					if (command === 'desktop_capture_status') return { registered: false, shortcut: null };
					if (command === 'take_pending_open_paths')
						return { grants: [], rejected: [], remaining: 0 };
					if (command === 'vault_status') return false;
					return null;
				}
			}
		});
		localStorage.setItem(
			'mdsh:shortcuts:desktop',
			JSON.stringify({ palette: { key: 'k', shift: true } })
		);
	});
	const pageErrors: string[] = [];
	page.on('pageerror', (error) => pageErrors.push(error.message));
	await resetAppState(page);
	// The stored chord replaces the palette shortcut, so open Settings with its
	// own shortcut instead of the palette.
	await page.keyboard.press('ControlOrMeta+,');
	const dialog = page.getByRole('dialog', { name: 'Réglages', exact: true });
	await dialog.locator('[data-settings-section="shortcuts"]').click();
	const shortcuts = dialog.getByTestId('shortcut-settings');
	const palette = dialog.getByRole('textbox', { name: 'Raccourci pour Commandes', exact: true });
	const feedback = shortcuts.getByRole('status');

	// The stored binding survives load.
	await expect(palette).toHaveValue(/^(Ctrl\+Shift\+K|⌘⇧K)$/);

	// Setting the chord again is refused as reserved, and the field keeps the
	// disabled state that the Disable button gave it.
	await dialog.getByRole('button', { name: 'Désactiver le raccourci pour Commandes' }).click();
	const disabled = await palette.inputValue();
	await palette.focus();
	await page.keyboard.press('ControlOrMeta+Shift+k');
	await expect(feedback).toHaveText(
		'Cette combinaison est réservée par le navigateur, le système ou l’éditeur de texte. Choisissez-en une autre.'
	);
	await expect(palette).toHaveValue(disabled);
	expect(pageErrors).toEqual([]);
});
