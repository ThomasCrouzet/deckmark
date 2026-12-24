import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, type Download, type Page } from '@playwright/test';

// Representative library for the backup drills. The rows are fixed, so two runs
// store the same identifiers, dates and bytes.

export const PIXEL = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
	'base64'
);

const AT = 1_760_000_000_000;

export interface CorpusRow {
	id: string;
	[key: string]: unknown;
}

export type Corpus = Record<string, CorpusRow[]>;

export async function backupCorpus(): Promise<Corpus> {
	const deck = await readFile(
		new URL('./fixtures/compat/presentation-v1-framed.md', import.meta.url),
		'utf8'
	);
	const row = (id: string, name: string, content: string, order: number, extra = {}) => ({
		id,
		name,
		content,
		createdAt: AT,
		updatedAt: AT + order,
		order,
		...extra
	});
	return {
		drafts: [
			row('drill-index', 'Index.md', '# Index\n\n[[Target note]] and [[drill-target]].\n', 0, {
				origin: 'created',
				open: true
			}),
			row(
				'drill-target',
				'Target note.md',
				'# Target note\r\n\r\nÉté \u{1F600} exact bytes.\r\n',
				1,
				{
					origin: 'created',
					open: false
				}
			),
			row('drill-deck', 'Deck.md', deck, 2, { origin: 'created', open: false }),
			row(
				'drill-readme',
				'README.md',
				'# Project\n\n![Pixel](assets/pixel.png)\n\n[Guide](notes/guide.md)\n',
				3,
				{
					projectId: 'drill-project',
					relativePath: 'README.md',
					origin: 'imported',
					open: false
				}
			),
			row('drill-guide', 'guide.md', '# Guide\n\n[Home](../README.md)\n', 4, {
				projectId: 'drill-project',
				relativePath: 'notes/guide.md',
				origin: 'imported',
				open: false
			}),
			row('drill-image', 'photo.png', '', 5, {
				kind: 'image',
				mime: 'image/png',
				data: `data:image/png;base64,${PIXEL.toString('base64')}`,
				origin: 'imported',
				open: false
			})
		],
		projects: [{ id: 'drill-project', name: 'Drill project', createdAt: AT, updatedAt: AT }],
		projectAssets: [
			{
				id: 'drill-asset',
				projectId: 'drill-project',
				path: 'assets/pixel.png',
				mime: 'image/png',
				data: PIXEL.toString('base64')
			}
		],
		workspaces: [
			{
				id: 'drill-workspace',
				name: 'Drill workspace',
				fileIds: ['drill-deck', 'drill-target'],
				activeId: 'drill-target',
				createdAt: AT,
				updatedAt: AT
			}
		],
		templates: [
			{
				id: 'drill-template',
				name: 'Drill template',
				content: '# Drill template\n',
				builtin: false,
				kind: 'note',
				createdAt: AT,
				updatedAt: AT
			}
		],
		snippets: [
			{
				id: 'drill-snippet',
				title: 'Drill snippet',
				code: 'const exact = "bytes";\n',
				language: 'typescript',
				tags: ['drill'],
				favorite: true,
				createdAt: AT,
				updatedAt: AT
			}
		],
		comments: [
			{
				id: 'drill-comment',
				draftId: 'drill-target',
				quote: 'exact',
				from: 20,
				to: 25,
				body: 'Drill comment',
				author: 'Reviewer',
				status: 'open',
				createdAt: AT,
				updatedAt: AT
			}
		],
		versions: [
			{
				id: 'drill-version',
				draftId: 'drill-target',
				name: 'Target note.md',
				content: '# Earlier target\n',
				createdAt: AT - 1000
			},
			{
				id: 'drill-named-version',
				draftId: 'drill-target',
				name: 'Target note.md',
				content: '# Named target\n',
				createdAt: AT - 2000,
				label: 'Before the rewrite'
			}
		]
	};
}

const STORES = [
	'drafts',
	'projects',
	'projectAssets',
	'workspaces',
	'templates',
	'snippets',
	'comments',
	'versions'
];

export async function waitForShell(page: Page): Promise<void> {
	await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor({ timeout: 30_000 });
}

/** Writes the corpus to the open library, then reloads the application. */
export async function seedCorpus(page: Page, corpus: Corpus): Promise<void> {
	await page.evaluate(
		({ corpus: rows, stores }) =>
			new Promise<void>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const tx = database.transaction(stores, 'readwrite');
					for (const store of stores)
						for (const row of rows[store] ?? [])
							tx.objectStore(store).put(
								store === 'projectAssets'
									? {
											...row,
											data: Uint8Array.from(atob(row.data as string), (c) => c.charCodeAt(0))
										}
									: row
							);
					tx.oncomplete = () => {
						database.close();
						resolve();
					};
					tx.onabort = () => reject(tx.error);
				};
			}),
		{ corpus, stores: STORES }
	);
	await page.reload();
	await waitForShell(page);
}

/** Reads the durable library. Binary rows are returned as Base64 text. */
export async function readLibrary(page: Page): Promise<Corpus> {
	return page.evaluate(
		(stores) =>
			new Promise<Corpus>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const tx = database.transaction(stores);
					const reads = stores.map((store) => tx.objectStore(store).getAll());
					tx.oncomplete = () => {
						database.close();
						resolve(
							Object.fromEntries(
								stores.map((store, index) => [
									store,
									reads[index]!.result.map((row) =>
										store === 'projectAssets'
											? { ...row, data: btoa(String.fromCharCode(...(row.data as Uint8Array))) }
											: row
									)
								])
							)
						);
					};
					tx.onabort = () => reject(tx.error);
				};
			}),
		STORES
	);
}

export function sha256(bytes: Buffer | string): string {
	return createHash('sha256').update(bytes).digest('hex');
}

export async function downloadBytes(download: Download): Promise<Buffer> {
	const chunks: Buffer[] = [];
	for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
	return Buffer.concat(chunks);
}

export async function openBackupSettings(page: Page): Promise<void> {
	// Playwright turns the chooser interception on with the first listener and off
	// with the last one. In Firefox, the click can come before that change, so one
	// listener stays for the page.
	page.on('filechooser', () => {});
	await page.keyboard.press('ControlOrMeta+,');
	await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
	await page.locator('[data-settings-section="data"]').click();
}

async function answerPassphrase(page: Page, title: string, passphrase: string): Promise<void> {
	const prompt = page.getByRole('dialog', { name: title });
	await prompt.locator('input[type=password]').fill(passphrase);
	await prompt.getByRole('button', { name: 'OK', exact: true }).click();
}

/** Exports from the open Data section of Settings. */
export async function exportFromSettings(page: Page, passphrase?: string): Promise<Buffer> {
	const download = page.waitForEvent('download');
	if (passphrase === undefined) {
		await page.getByRole('button', { name: 'Export a backup', exact: true }).click();
	} else {
		await page.getByRole('button', { name: 'Export (encrypted)...', exact: true }).click();
		await answerPassphrase(page, 'Encrypt the backup', passphrase);
		await answerPassphrase(page, 'Confirm the passphrase', passphrase);
	}
	return downloadBytes(await download);
}

/** Follows the guided export and encrypts the file. */
export async function exportWithGuide(page: Page, passphrase: string): Promise<Buffer> {
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Start the guided export...', exact: true }).click();
	const choice = page.getByRole('dialog', { name: 'Encrypt this backup?' });
	await choice.getByRole('button', { name: 'Encrypt', exact: true }).click();
	await answerPassphrase(page, 'Encrypt the backup', passphrase);
	await answerPassphrase(page, 'Confirm the passphrase', passphrase);
	return downloadBytes(await download);
}

/** Selects a file for a check or a restore and answers the passphrase prompt. */
export async function chooseBackupFile(
	page: Page,
	action: 'check' | 'restore',
	bytes: Buffer,
	passphrase?: string
): Promise<void> {
	const chooser = page.waitForEvent('filechooser');
	await page
		.getByRole('button', {
			name: action === 'check' ? 'Check a backup...' : 'Import a backup...',
			exact: true
		})
		.click();
	await (
		await chooser
	).setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: bytes });
	if (passphrase !== undefined) await answerPassphrase(page, 'Encrypted backup', passphrase);
}
