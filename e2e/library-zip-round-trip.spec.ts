import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { resetAppState } from './helpers';

// Issue #946. src/lib/archive-round-trip.test.ts checks generated libraries.
// This case checks one library through the interface and a real download.

test.use({ reducedMotion: 'reduce' });

const library = [
	{ name: 'Index.md', type: 'text/markdown', content: '---\ntags: [plan]\n---\n[[My Note]]\r\n' },
	{ name: 'My Note.md', type: 'text/markdown', content: '\uFEFF# My Note\r\n' },
	{
		name: 'Page 0123456789abcdef0123456789abcdef.md',
		type: 'text/markdown',
		content: 'The name ends with an identifier.\n'
	},
	{ name: 'build.py', type: 'text/x-python', content: 'print("ok")\n' }
];

interface StoredDocument {
	name: string;
	content: string;
	kind: string | undefined;
}

async function storedDocuments(page: Page): Promise<StoredDocument[]> {
	return page.evaluate(
		() =>
			new Promise<StoredDocument[]>((resolve, reject) => {
				const opening = indexedDB.open('mdsh');
				opening.onerror = () => reject(opening.error);
				opening.onsuccess = () => {
					const rows = opening.result.transaction('drafts').objectStore('drafts').getAll();
					rows.onerror = () => reject(rows.error);
					rows.onsuccess = () => {
						opening.result.close();
						resolve(
							rows.result
								.map((row) => ({
									name: row.relativePath ?? row.name,
									content: row.content,
									// A note has no stored type until a project archive names one.
									kind: row.kind === 'note' ? undefined : row.kind
								}))
								.sort((left, right) => (left.name < right.name ? -1 : 1))
						);
					};
				};
			})
	);
}

test('a library ZIP returns the same documents after its import', async ({ page }, info) => {
	await resetAppState(page);
	await page.locator('input[type="file"][accept*="text/markdown"]').setInputFiles(
		library.map(({ name, type, content }) => ({
			name,
			mimeType: type,
			buffer: Buffer.from(content)
		}))
	);
	await expect.poll(async () => (await storedDocuments(page)).length).toBe(library.length);
	const before = await storedDocuments(page);
	expect(before.map(({ name, content }) => ({ name, content }))).toEqual(
		library.map(({ name, content }) => ({ name, content }))
	);

	await page.keyboard.press('ControlOrMeta+Shift+p');
	const palette = page.getByRole('dialog', { name: 'Palette de commandes' });
	await palette.getByRole('combobox').fill('Exporter tous les fichiers');
	const option = palette.getByRole('option', { name: 'Exporter tous les fichiers' });
	await expect(option).toHaveAttribute('aria-selected', 'true');
	const pending = page.waitForEvent('download');
	await page.keyboard.press('Enter');
	const archive = info.outputPath('library.zip');
	await (await pending).saveAs(archive);
	await info.attach('library.zip', { path: archive, contentType: 'application/zip' });

	await resetAppState(page);
	await page.getByTestId('projects-open').click();
	const panel = page.getByRole('dialog', { name: 'Projets Markdown' });
	await panel.locator('input[type=file][accept=".zip"]').setInputFiles({
		name: 'library.zip',
		mimeType: 'application/zip',
		buffer: await readFile(archive)
	});
	await expect(panel.getByRole('button', { name: 'Ouvrir Index.md', exact: true })).toBeVisible();
	const after = await storedDocuments(page);
	await info.attach('round-trip.json', {
		body: JSON.stringify({ before, after }, null, 2),
		contentType: 'application/json'
	});
	expect(after).toEqual(before);
});
