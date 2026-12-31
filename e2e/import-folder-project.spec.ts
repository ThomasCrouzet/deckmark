import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openPalette, resetAppState } from './helpers';

// A service worker that controls the page serves the app chunks from its cache,
// and page.route does not see those requests. Block it in this file.
test.use({ serviceWorkers: 'block' });

// The web "Import a folder" command imports the folder as a project. Notes
// keep their paths, an image becomes a project asset, links still resolve,
// and the report names the files that the project keeps only as assets and
// the ignored folders.

const pixel = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
	'base64'
);

const files: Record<string, string | Buffer> = {
	'README.md': '# Handbook\n\n[Setup](guides/setup.md)\n',
	'guides/setup.md': '# Setup\n\n![Logo](../assets/logo.png)\n\n[Reference](../reference/api.md)\n',
	'reference/api.md': '# API\n\nThe reference page.\n',
	'assets/logo.png': pixel,
	'tools/run.exe': Buffer.from([0x4d, 0x5a, 0x90, 0x00]),
	'node_modules/pkg/index.js': 'ignored\n'
};

let root = '';

test.beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), 'deckmark-folder-'));
	for (const [path, body] of Object.entries(files)) {
		const target = join(root, 'Handbook', path);
		await mkdir(dirname(target), { recursive: true });
		await writeFile(target, body);
	}
});

test.afterAll(async () => {
	if (root) await rm(root, { recursive: true, force: true });
});

test('imports a folder as a project with its paths, assets and links', async ({ page }) => {
	await resetAppState(page);
	await openPalette(page);
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	await palette.getByRole('combobox').fill('Importer un dossier');
	const chooser = page.waitForEvent('filechooser', { timeout: 10_000 });
	await palette.getByRole('option', { name: /Importer un dossier/ }).click();
	await (await chooser).setFiles(join(root, 'Handbook'));

	// The report lists the file that the project keeps only as an asset.
	const panel = page.getByRole('dialog', { name: 'Projets Markdown' });
	const report = panel.getByTestId('migration-report');
	await expect(report).toContainText('3 document(s), 2 ressource(s)');
	await expect(report).toContainText('tools/run.exe');
	// An ignored tree is named once in the report.
	await expect(report).toContainText('node_modules/');
	await panel.getByRole('button', { name: 'Fermer les projets' }).click();

	// The tree keeps the note folders. It lists documents only, so the image
	// asset is checked through the rendered note below.
	const project = page.locator('[data-project-root-name="Handbook"]');
	await expect(project).toBeVisible();
	await project.locator('summary').first().click();
	for (const folder of ['guides', 'reference'])
		await expect(project.locator(`[data-project-folder="${folder}"]`)).toBeVisible();
	const guides = project.locator('[data-project-folder="guides"]');
	await guides.locator('summary').first().click();
	await guides.locator('[data-project-document="guides/setup.md"] button[data-file-id]').click();

	// The image renders from the project asset.
	await page.locator('button[data-mode="read"]').click();
	const image = page.locator('.mdsh-preview img[alt="Logo"]');
	await expect(image).toBeVisible({ timeout: 20_000 });
	await expect
		.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
		.toBe(1);

	// The link to a note in another folder opens that note.
	await page.locator('.mdsh-preview a').filter({ hasText: 'Reference' }).click();
	await expect(page.locator('.mdsh-preview')).toContainText('The reference page.');
	await expect(page.locator('#app-toolbar input')).toHaveValue('api');
});

test('a selection stays unused when the Projects panel cannot load', async ({ page }) => {
	// B-9: a failed panel load must not keep the selection for the next open.
	await resetAppState(page);
	// The browser can ask for the chunk two times: the preload link and then the
	// import. Each request fails until the app shows the failure.
	let blocking = true;
	let blocked = false;
	await page.route('**/_app/immutable/**/*.js', async (route) => {
		const response = await route.fetch();
		const body = await response.text();
		if (blocking && body.includes('migration-report')) {
			blocked = true;
			await route.abort();
			return;
		}
		await route.fulfill({ response, body });
	});
	await openPalette(page);
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	await palette.getByRole('combobox').fill('Importer un dossier');
	const chooser = page.waitForEvent('filechooser', { timeout: 10_000 });
	await palette.getByRole('option', { name: /Importer un dossier/ }).click();
	await (await chooser).setFiles(join(root, 'Handbook'));
	const failure = page.getByRole('alert').filter({ hasText: 'Fermer' });
	await expect(failure).toBeVisible();
	expect(blocked).toBe(true);
	blocking = false;
	await failure.getByRole('button').click();

	await page.getByTestId('projects-open').click();
	const panel = page.getByRole('dialog', { name: 'Projets Markdown' });
	await expect(panel).toBeVisible();
	await expect(panel.getByTestId('migration-report')).toHaveCount(0);
	await expect(page.locator('[data-project-root-name="Handbook"]')).toHaveCount(0);
});

test('single files instead of a folder are refused with a message', async ({ page }) => {
	// B-7: a browser that ignores the folder chooser lets the user pick files.
	await resetAppState(page);
	await openPalette(page);
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	await palette.getByRole('combobox').fill('Importer un dossier');
	const chooser = page.waitForEvent('filechooser', { timeout: 10_000 });
	await palette.getByRole('option', { name: /Importer un dossier/ }).click();
	// Playwright refuses single files for a folder input, so the test sets
	// them on the input the way such a browser delivers them.
	await (await chooser).element().evaluate((input: HTMLInputElement) => {
		const transfer = new DataTransfer();
		transfer.items.add(new File(['# Single\n'], 'README.md', { type: 'text/markdown' }));
		input.files = transfer.files;
		input.dispatchEvent(new Event('change', { bubbles: true }));
	});
	await expect(
		page.getByText('Sélectionnez un dossier, pas des fichiers isolés.', { exact: false })
	).toBeVisible();
	await expect(page.getByRole('dialog', { name: 'Projets Markdown' })).toHaveCount(0);
	await expect(page.locator('[data-project-root-name="README.md"]')).toHaveCount(0);
});
