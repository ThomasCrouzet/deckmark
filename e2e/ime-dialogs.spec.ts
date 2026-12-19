import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { createFirstFile, resetAppState, seedFiles } from './helpers';

async function dispatchEscape(
	locator: Locator,
	options: { composing?: boolean; legacyKeyCode?: boolean } = {}
) {
	return locator.evaluate(
		(element, value) => {
			const event = new KeyboardEvent('keydown', {
				key: 'Escape',
				bubbles: true,
				cancelable: true,
				isComposing: value.composing
			});
			if (value.legacyKeyCode) Object.defineProperty(event, 'keyCode', { value: 229 });
			element.dispatchEvent(event);
			return event.defaultPrevented;
		},
		{ composing: options.composing ?? true, legacyKeyCode: options.legacyKeyCode ?? false }
	);
}

async function dispatchEnter(
	locator: Locator,
	options: { composing?: boolean; legacyKeyCode?: boolean } = {}
) {
	return locator.evaluate(
		(element, value) => {
			const event = new KeyboardEvent('keydown', {
				key: 'Enter',
				bubbles: true,
				cancelable: true,
				isComposing: value.composing
			});
			if (value.legacyKeyCode) Object.defineProperty(event, 'keyCode', { value: 229 });
			element.dispatchEvent(event);
			return event.defaultPrevented;
		},
		{ composing: options.composing ?? true, legacyKeyCode: options.legacyKeyCode ?? false }
	);
}

async function openCommand(page: Page, label: string) {
	await page.keyboard.press('ControlOrMeta+Shift+P');
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	await expect(palette).toBeVisible();
	await palette.locator('input[type="text"]').fill(label);
	await page.keyboard.press('Enter');
}

async function attach(info: TestInfo, name: string, value: unknown) {
	await info.attach(name, {
		body: JSON.stringify(value, null, 2),
		contentType: 'application/json'
	});
}

test('keeps cross-file search open for composing Escape', async ({ page }, info) => {
	await resetAppState(page);
	await openCommand(page, 'Recherche dans tous les fichiers');
	const dialog = page.getByRole('dialog', { name: 'Recherche dans tous les fichiers' });
	await expect(dialog).toBeVisible();
	const input = dialog.getByRole('combobox');
	await expect(input).toBeFocused();

	const composing = await dispatchEscape(input, { composing: true });
	await expect(dialog).toBeVisible();
	const legacy = await dispatchEscape(input, { legacyKeyCode: true });
	await expect(dialog).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await attach(info, 'ime-search.json', { composing, legacy, normal: 'closed' });
});

test('keeps the command palette open for composing Escape', async ({ page }, info) => {
	await resetAppState(page);
	await page.keyboard.press('ControlOrMeta+Shift+P');
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	await expect(palette).toBeVisible();
	const input = palette.locator('input[type="text"]');
	await expect(input).toBeFocused();

	await dispatchEscape(input, { composing: true });
	await expect(palette).toBeVisible();
	await dispatchEscape(input, { legacyKeyCode: true });
	await expect(palette).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(palette).toBeHidden();
	await attach(info, 'ime-palette.json', { composing: 'kept open', legacy: 'kept open' });
});

test('keeps an unsaved snippet form for composing Escape', async ({ page }, info) => {
	await resetAppState(page);
	await openCommand(page, 'extraits');
	const snippets = page.getByTestId('snippets-dialog');
	const search = page.getByTestId('snippet-search');
	await expect(snippets).toBeVisible({ timeout: 20_000 });
	await page.getByTestId('snippet-new').click();
	const title = page.getByTestId('snippet-title');
	await expect(title).toBeFocused();
	await title.fill('Composition draft');

	await dispatchEscape(title, { composing: true });
	await expect(page.getByTestId('snippet-form')).toBeVisible();
	await expect(title).toHaveValue('Composition draft');
	await expect(title).toBeFocused();
	await dispatchEscape(title, { legacyKeyCode: true });
	await expect(title).toHaveValue('Composition draft');
	await expect(title).toBeFocused();
	await expect(snippets).toBeVisible();

	await page.keyboard.press('Escape');
	await expect(page.getByTestId('snippet-form')).toHaveCount(0);
	await expect(snippets).toBeVisible();
	await expect(search).toBeFocused();

	await page.getByTestId('snippet-new').click();
	await expect(title).toBeFocused();
	await title.fill('Composition saved');
	await dispatchEscape(title, { composing: true });
	await expect(title).toHaveValue('Composition saved');
	await title.press('Enter');
	await expect(page.getByTestId('snippet-row')).toContainText('Composition saved');
	await expect(search).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(search).toHaveAttribute('aria-activedescendant', /.+/);

	await attach(info, 'ime-snippets.json', {
		titleAfterComposition: 'Composition draft',
		formAfterNormalEscape: 'closed',
		dialog: 'open',
		focusAfterNormalEscape: 'snippet-search',
		titleAfterCompositionSaved: 'Composition saved',
		focusAfterCompositionSave: 'snippet-search',
		arrowAfterComposition: 'active descendant moved'
	});
	await info.attach('ime-snippets.png', { body: await page.screenshot() });
});

test('closes only the nested confirmation for Escape over Snippets', async ({ page }, info) => {
	await resetAppState(page);
	await openCommand(page, 'extraits');
	const snippets = page.getByTestId('snippets-dialog');
	await expect(snippets).toBeVisible({ timeout: 20_000 });
	await page.getByTestId('snippet-new').click();
	await page.getByTestId('snippet-title').fill('Nested confirmation');
	await page.getByTestId('snippet-save').click();
	await expect(page.getByTestId('snippet-row')).toContainText('Nested confirmation');

	await page.getByTestId('snippet-delete').click();
	const confirmation = page.getByRole('dialog', { name: 'Supprimer cet extrait ?' });
	await expect(confirmation).toBeVisible();
	await page.keyboard.press('Escape');

	await expect(confirmation).toBeHidden();
	await expect(snippets).toBeVisible();
	await expect(page.getByTestId('snippet-row')).toContainText('Nested confirmation');
	await attach(info, 'ime-snippets-nested-escape.json', {
		confirmationAfterEscape: 'closed',
		dialogAfterEscape: 'open',
		snippetAfterEscape: 'retained'
	});
});

test('keeps the New Document code form for composing Escape', async ({ page }, info) => {
	await resetAppState(page);
	await page
		.locator('aside')
		.getByRole('button', { name: /Nouveau fichier|New file/ })
		.first()
		.click();
	await expect(page.getByTestId('create-note')).toBeVisible();
	await page.getByTestId('create-code').click();
	const name = page.getByTestId('create-code-name');
	await expect(page.getByTestId('create-code-language')).toBeFocused();
	await name.fill('draft.py');

	await dispatchEscape(name, { composing: true });
	await expect(name).toBeVisible();
	await expect(page.getByTestId('create-code')).toHaveAttribute('aria-expanded', 'true');
	await dispatchEscape(name, { legacyKeyCode: true });
	await expect(name).toHaveValue('draft.py');

	await page.keyboard.press('Escape');
	await expect(page.getByTestId('create-code-name')).toHaveCount(0);
	await expect(page.getByTestId('create-code')).toHaveAttribute('aria-expanded', 'false');
	await expect(page.getByTestId('create-code')).toBeFocused();
	await attach(info, 'ime-new-document.json', {
		valueAfterComposition: 'draft.py',
		focusAfterEscape: 'create-code'
	});
});

test('keeps Settings open for composing Escape', async ({ page }, info) => {
	await resetAppState(page);
	await page.keyboard.press('ControlOrMeta+,');
	const settings = page.getByRole('dialog', { name: 'Réglages' });
	await expect(settings).toBeVisible();
	const field = settings.getByTestId('ai-model');
	await expect(settings.getByRole('button', { name: 'Fermer' })).toBeFocused();
	await settings.getByTestId('ai-settings').locator('summary').click();
	await field.click();
	await expect(field).toBeFocused();

	await dispatchEscape(field, { composing: true });
	await expect(settings).toBeVisible();
	await dispatchEscape(field, { legacyKeyCode: true });
	await expect(settings).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(settings).toBeHidden();
	await attach(info, 'ime-settings.json', { composing: 'kept open', legacy: 'kept open' });
});

test('keeps the Library open for composing Enter and activates once after composition', async ({
	page
}, info) => {
	await resetAppState(page);
	await seedFiles(page, [
		{ name: 'alpha-library', content: '# Alpha' },
		{ name: 'beta-library', content: '# Beta' }
	]);
	const toolbar = page.locator('#app-toolbar input');
	await expect(toolbar).toHaveValue('beta-library');
	await page.getByRole('button', { name: 'Actions', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Bibliothèque de documents', exact: true }).click();
	const library = page.getByRole('dialog', { name: 'Bibliothèque de documents', exact: true });
	const input = library.getByRole('textbox');
	await expect(input).toBeFocused();
	await input.fill('alpha-library');
	await expect(
		library.getByRole('button', { name: 'Ouvrir alpha-library.md', exact: true })
	).toBeVisible();

	const composing = await dispatchEnter(input, { composing: true });
	await expect(library).toBeVisible();
	await expect(input).toHaveValue('alpha-library');
	await expect(input).toBeFocused();
	await expect(toolbar).toHaveValue('beta-library');

	const legacy = await dispatchEnter(input, { legacyKeyCode: true });
	await expect(library).toBeVisible();
	await expect(input).toHaveValue('alpha-library');
	await expect(input).toBeFocused();
	await expect(toolbar).toHaveValue('beta-library');

	await page.keyboard.press('Enter');
	await expect(library).toBeHidden();
	await expect(toolbar).toHaveValue('alpha-library');
	await attach(info, 'ime-library.json', {
		composingDefaultPrevented: composing,
		legacyDefaultPrevented: legacy,
		queryAfterComposition: 'alpha-library',
		activeAfterComposition: 'beta-library',
		activeAfterNormalEnter: 'alpha-library'
	});
});

test('keeps a drafted comment for composing Escape and a filled body', async ({ page }, info) => {
	await resetAppState(page);
	await createFirstFile(page);
	await openCommand(page, 'commentaires');
	const panel = page.getByTestId('comments-panel');
	await expect(panel).toBeVisible({ timeout: 20_000 });
	const body = page.getByTestId('comment-body');
	await body.fill('Brouillon de commentaire');

	const composing = await dispatchEscape(body, { composing: true });
	await expect(panel).toBeVisible();
	await expect(body).toHaveValue('Brouillon de commentaire');
	const legacy = await dispatchEscape(body, { legacyKeyCode: true });
	await expect(panel).toBeVisible();
	await expect(body).toHaveValue('Brouillon de commentaire');
	// A normal Escape keeps a filled body. Only an explicit control discards it.
	const normal = await dispatchEscape(body, { composing: false });
	expect(normal).toBe(true);
	await expect(panel).toBeVisible();
	await expect(body).toHaveValue('Brouillon de commentaire');

	// An empty body closes the panel as before.
	await info.attach('ime-comments.png', { body: await page.screenshot() });
	await body.fill('');
	await page.keyboard.press('Escape');
	await expect(panel).toHaveCount(0);
	await attach(info, 'ime-comments.json', {
		composingKept: 'Brouillon de commentaire',
		legacyKept: 'Brouillon de commentaire',
		composingPrevented: composing,
		legacyPrevented: legacy,
		normalEscapePrevented: normal,
		emptyBodyClosed: true
	});
});

test('keeps Collection and Link Graph panels open for composing Escape', async ({ page }, info) => {
	await resetAppState(page);
	await createFirstFile(page);
	await openCommand(page, 'vues tableau');
	const collection = page.getByTestId('collection-panel');
	await expect(collection).toBeVisible({ timeout: 20_000 });

	const collectionComposing = await dispatchEscape(collection, { composing: true });
	await expect(collection).toBeVisible();
	const collectionLegacy = await dispatchEscape(collection, { legacyKeyCode: true });
	await expect(collection).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(collection).toHaveCount(0);

	await openCommand(page, 'Graphe des liens');
	const graph = page.getByRole('dialog', { name: 'Graphe des liens' });
	await expect(graph).toBeVisible({ timeout: 20_000 });

	const graphComposing = await dispatchEscape(graph, { composing: true });
	await expect(graph).toBeVisible();
	const graphLegacy = await dispatchEscape(graph, { legacyKeyCode: true });
	await expect(graph).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(graph).toHaveCount(0);

	await attach(info, 'ime-panels.json', {
		collectionComposingPrevented: collectionComposing,
		collectionLegacyPrevented: collectionLegacy,
		collectionNormalEscape: 'closed',
		graphComposingPrevented: graphComposing,
		graphLegacyPrevented: graphLegacy,
		graphNormalEscape: 'closed'
	});
});
