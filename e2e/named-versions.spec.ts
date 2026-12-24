import { expect, test, type Page, type TestInfo } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createFirstFile, openPalette, resetAppState, writeSourceContent } from './helpers';
import { databaseState } from './storage-evidence';

const DAY = 24 * 60 * 60 * 1000;

interface SeedRow {
	id: string;
	draftId: string;
	name: string;
	content: string;
	createdAt: number;
	label?: string;
}

async function seedRows(page: Page, rows: SeedRow[]): Promise<void> {
	await page.evaluate(
		(values) =>
			new Promise<void>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const transaction = database.transaction('versions', 'readwrite');
					const store = transaction.objectStore('versions');
					store.clear();
					for (const value of values) store.put(value);
					transaction.oncomplete = () => {
						database.close();
						resolve();
					};
					transaction.onabort = () => reject(transaction.error);
				};
			}),
		rows
	);
}

async function openHistory(page: Page) {
	await openPalette(page);
	await page.getByRole('combobox').fill('Historique des versions');
	await page.keyboard.press('Enter');
	const history = page.getByRole('dialog', { name: /Historique des versions/ });
	await expect(history).toBeVisible();
	return history;
}

async function submitName(page: Page, name: string): Promise<void> {
	const prompt = page.getByRole('dialog', { name: /^(Nommer|Renommer)/ });
	await prompt.getByRole('textbox').fill(name);
	await prompt.getByRole('button', { name: 'Enregistrer le nom', exact: true }).click();
}

async function nameCurrent(page: Page, name: string): Promise<void> {
	const history = page.getByRole('dialog', { name: /Historique des versions/ });
	await history.getByRole('button', { name: 'Nommer la version actuelle', exact: true }).click();
	await submitName(page, name);
}

async function attach(info: TestInfo, name: string, value: unknown): Promise<void> {
	await info.attach(name, {
		body: JSON.stringify(value, null, 2),
		contentType: 'application/json'
	});
}

/** Records each read that can load a version body. Key reads are not recorded. */
async function observeBodyReads(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const reads: string[] = [];
		(window as unknown as { __versionBodyReads: string[] }).__versionBodyReads = reads;
		for (const [prototype, storeName] of [
			[IDBObjectStore.prototype, (source: IDBObjectStore) => source.name],
			[IDBIndex.prototype, (source: IDBIndex) => source.objectStore.name]
		] as Array<[Record<string, unknown>, (source: never) => string]>) {
			for (const method of ['get', 'getAll', 'openCursor']) {
				const original = prototype[method] as (...args: unknown[]) => unknown;
				prototype[method] = function (this: never, ...args: unknown[]) {
					if (storeName(this) === 'versions') reads.push(method);
					return original.apply(this, args);
				};
			}
		}
	});
}

test('names the current version from an empty history and keeps it first', async ({
	page
}, info) => {
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, '# Draft\n\nKnown good\n');
	const draft = (await databaseState(page)).drafts[0]!;
	await seedRows(page, []);

	let history = await openHistory(page);
	await expect(history).toContainText('Aucune version enregistrée');
	await nameCurrent(page, '  before   refactor ');
	const named = history.getByRole('list', { name: 'Versions nommées' });
	await expect(named.getByRole('button')).toHaveCount(1);
	await expect(named.getByRole('button')).toContainText('before refactor');
	await expect(
		history.getByRole('button', { name: 'Nommer la version actuelle', exact: true })
	).toBeFocused();
	const [saved] = (await databaseState(page)).versions;
	expect(saved).toMatchObject({
		draftId: draft.id,
		label: 'before refactor',
		content: '# Draft\n\nKnown good\n'
	});

	// A newer regular version must stay below the named version.
	await seedRows(page, [
		{ ...saved!, createdAt: Date.now() - 2 * DAY } as SeedRow,
		{
			id: 'newer',
			draftId: draft.id,
			name: draft.name,
			content: 'newer regular\n',
			createdAt: Date.now() - 60_000
		}
	]);
	await page.keyboard.press('Escape');
	await page.reload();
	await expect(page.locator('.cm-content')).toContainText('Known good');
	history = await openHistory(page);
	const rows = history.locator('.history-version');
	await expect(rows).toHaveCount(2);
	await expect(rows.first()).toContainText('before refactor');
	await expect(rows.last()).toContainText('la plus récente');

	// Rename, reject an empty name, then remove the name. The body stays.
	await rows.first().click();
	await history.getByRole('button', { name: 'Renommer', exact: true }).click();
	await submitName(page, '   ');
	await expect(page.getByRole('dialog', { name: /^Renommer/ })).toContainText('1 à 80 caractères');
	await submitName(page, 'v1 sent to client');
	await expect(rows.first()).toContainText('v1 sent to client');
	await history.getByRole('button', { name: 'Retirer le nom', exact: true }).click();
	const confirm = page.getByRole('dialog', { name: 'Retirer le nom de cette version ?' });
	await expect(confirm).toContainText('30 jours');
	await confirm.getByRole('button', { name: 'Retirer le nom', exact: true }).click();
	await expect(history.getByRole('list', { name: 'Versions nommées' })).toHaveCount(0);
	await expect(
		history.getByRole('list', { name: 'Versions disponibles' }).getByRole('button')
	).toHaveCount(2);
	const after = (await databaseState(page)).versions;
	expect(after.find((row) => row.id === saved!.id)?.content).toBe(saved!.content);
	expect(after.some((row) => 'label' in row)).toBe(false);
	await attach(info, 'named-version-lifecycle.json', { saved, after });
});

test('compares two named versions and loads only the bodies that it shows', async ({
	page,
	browserName
}, info) => {
	await observeBodyReads(page);
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, 'shared\ncurrent text\n');
	const draft = (await databaseState(page)).drafts[0]!;
	const now = Date.now();
	const row = (id: string, content: string, age: number, label?: string): SeedRow => ({
		id,
		draftId: draft.id,
		name: draft.name,
		content,
		createdAt: now - age,
		...(label ? { label } : {})
	});
	await seedRows(page, [
		row('first', 'shared\nfirst text\n', 3 * DAY, 'first draft'),
		row('second', 'shared\n<b>second text</b>\n', 2 * DAY, 'second draft'),
		...Array.from({ length: 12 }, (_, index) =>
			row(`regular-${index}`, `regular ${index}\n`, 60_000 * (index + 1))
		)
	]);
	await page.evaluate(() => {
		(window as unknown as { __versionBodyReads: string[] }).__versionBodyReads.length = 0;
	});
	const reads = () =>
		page.evaluate(() => (window as unknown as { __versionBodyReads: string[] }).__versionBodyReads);

	const history = await openHistory(page);
	const named = history.getByRole('list', { name: 'Versions nommées' });
	await expect(named.getByRole('button')).toHaveCount(2);
	await expect(named.getByRole('button').first()).toContainText('second draft');
	await expect(history.locator('[data-diff-kind="add"]')).toContainText('regular 0');
	// Fourteen summaries, one body.
	expect(await reads()).toEqual(['get']);
	// A regular version has no named comparison.
	await expect(history.getByRole('combobox', { name: 'Comparer à' })).toHaveCount(0);

	await named.getByRole('button').filter({ hasText: 'second draft' }).click();
	await expect(history.locator('[data-diff-kind="remove"]')).toContainText('current text');
	await history
		.getByRole('combobox', { name: 'Comparer à' })
		.selectOption({ label: 'first draft' });
	const diff = history.getByRole('region', { name: 'first draft, second draft' });
	await expect(diff.locator('[data-diff-kind="remove"]')).toContainText('first text');
	await expect(diff.locator('[data-diff-kind="add"]')).toContainText('<b>second text</b>');
	await expect(diff.locator('[data-diff-kind="equal"]').first()).toContainText('shared');
	await expect(diff).not.toContainText('current text');
	const observed = await reads();
	expect(observed).toEqual(['get', 'get', 'get']);

	for (const theme of ['light', 'dark']) {
		await page.evaluate((value) => {
			document.documentElement.dataset.theme = value;
		}, theme);
		// This rule crashes the page process of Firefox. The locator of the dialog
		// checks its name.
		const scan = await new AxeBuilder({ page })
			.include('[role="dialog"]')
			.disableRules(browserName === 'firefox' ? ['aria-dialog-name'] : [])
			.analyze();
		expect(
			scan.violations
				.filter((entry) => entry.impact === 'serious' || entry.impact === 'critical')
				.map((entry) => entry.id)
		).toEqual([]);
	}
	await info.attach('named-comparison.png', {
		body: await page.screenshot(),
		contentType: 'image/png'
	});

	// The comparison target never changes what Restore writes.
	await history.getByRole('button', { name: 'Restaurer cette version' }).click();
	await page
		.getByRole('dialog', { name: 'Restaurer cette version ?' })
		.getByRole('button', { name: 'Restaurer', exact: true })
		.click();
	await expect(page.locator('.cm-content')).toContainText('<b>second text</b>');
	await attach(info, 'named-comparison.json', { bodyReads: observed });
});

test('pruning keeps named versions, the total bound and the name limit', async ({ page }, info) => {
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, 'current\n');
	const draft = (await databaseState(page)).drafts[0]!;
	const now = Date.now();
	const base = { draftId: draft.id, name: draft.name };
	await seedRows(page, [
		...Array.from({ length: 9 }, (_, index) => ({
			...base,
			id: `named-${index}`,
			label: `Milestone ${index}`,
			content: `named ${index}\n`,
			createdAt: now - (90 + index) * DAY
		})),
		{ ...base, id: 'expired', content: 'expired\n', createdAt: now - 31 * DAY },
		...Array.from({ length: 30 }, (_, index) => ({
			...base,
			id: `regular-${String(index).padStart(2, '0')}`,
			content: `regular ${index}\n`,
			createdAt: now - (index + 1) * 60_000
		}))
	]);

	const history = await openHistory(page);
	await nameCurrent(page, 'Milestone 9');
	await expect(
		history.getByRole('list', { name: 'Versions nommées' }).getByRole('button')
	).toHaveCount(10);
	const pruned = (await databaseState(page)).versions;
	expect(pruned).toHaveLength(30);
	expect(pruned.filter((row) => row.label).map((row) => row.label)).toHaveLength(10);
	expect(
		pruned
			.filter((row) => !row.label)
			.map((row) => row.id)
			.sort()
	).toEqual(Array.from({ length: 20 }, (_, index) => `regular-${String(index).padStart(2, '0')}`));

	// The name limit refuses a new name and changes no row.
	await nameCurrent(page, 'One too many');
	await expect(
		page.getByRole('alert').filter({ hasText: '10 versions nommées' }).first()
	).toBeVisible();
	expect((await databaseState(page)).versions).toEqual(pruned);
	await attach(info, 'named-version-pruning.json', {
		kept: pruned.map(({ id, label, createdAt }) => ({ id, label, createdAt }))
	});
});

/** Creates the exact stores and indexes that Dexie schema 19 has on disk. */
async function seedVersion19(page: Page, now: number): Promise<void> {
	await page.evaluate(
		(stamp) =>
			new Promise<void>((resolve, reject) => {
				const request = indexedDB.open('mdsh', 190);
				request.onerror = () => reject(request.error);
				request.onupgradeneeded = () => {
					const stores: Record<string, string> = {
						drafts:
							'id, updatedAt, order, projectId, &[projectId+relativePath], manifest, metadata',
						trashed: 'id, trashedAt, summary',
						workspaces: 'id, updatedAt',
						versions: 'id, draftId, createdAt, [draftId+createdAt]',
						templates: 'id, updatedAt, manifest',
						metadata: 'key',
						projects: 'id, updatedAt',
						projectAssets: 'id, projectId, bytes, [projectId+bytes], &[projectId+path]',
						comments: 'id, draftId, status, createdAt',
						snippets: 'id, updatedAt, favorite, projectId, folder, language, codeHash, manifest',
						semanticIndex: 'id, projectId, draftId'
					};
					for (const [name, schema] of Object.entries(stores)) {
						const [keyPath, ...indexes] = schema.split(', ');
						const store = request.result.createObjectStore(name, { keyPath: keyPath! });
						for (const spec of indexes) {
							const unique = spec.startsWith('&');
							const indexName = unique ? spec.slice(1) : spec;
							store.createIndex(
								indexName,
								indexName.startsWith('[') ? indexName.slice(1, -1).split('+') : indexName,
								{ unique }
							);
						}
					}
				};
				request.onsuccess = () => {
					const database = request.result;
					const transaction = database.transaction(['drafts', 'versions'], 'readwrite');
					const content = '# Schema 19\n';
					transaction.objectStore('drafts').put({
						id: 'v19',
						name: 'v19.md',
						content,
						createdAt: stamp - 5000,
						updatedAt: stamp - 4000,
						order: 0,
						open: true,
						manifest: '',
						metadata: ''
					});
					for (const [id, body, age] of [
						['v19-old', 'older body\n', 120_000],
						['v19-new', 'newer body\n', 60_000]
					] as const)
						transaction.objectStore('versions').put({
							id,
							draftId: 'v19',
							name: 'v19.md',
							content: body,
							createdAt: stamp - age
						});
					transaction.oncomplete = () => {
						database.close();
						resolve();
					};
					transaction.onabort = () => reject(transaction.error);
				};
			}),
		now
	);
}

test('upgrades a schema 19 history and names an existing version', async ({ page }, info) => {
	await resetAppState(page);
	const blank = '**/api/__mdsh_e2e_v19__';
	await page.route(blank, (route) =>
		route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html>' })
	);
	await page.goto('/api/__mdsh_e2e_v19__');
	await page.evaluate(
		() =>
			new Promise<void>((resolve, reject) => {
				const request = indexedDB.deleteDatabase('mdsh');
				request.onsuccess = () => resolve();
				request.onerror = () => reject(request.error);
				request.onblocked = () => reject(new Error('Deletion blocked'));
			})
	);
	await seedVersion19(page, Date.now());
	const before = (await databaseState(page)).versions;
	await page.goto('/');
	await expect(page.locator('.cm-content')).toContainText('# Schema 19');
	const upgraded = await page.evaluate(
		() =>
			new Promise<{ version: number; indexes: string[] }>((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const store = database.transaction('versions').objectStore('versions');
					const value = { version: database.version, indexes: [...store.indexNames] };
					database.close();
					resolve(value);
				};
			})
	);
	expect((await databaseState(page)).versions).toEqual(before);

	const history = await openHistory(page);
	const available = history.getByRole('list', { name: 'Versions disponibles' });
	await expect(available.getByRole('button')).toHaveCount(2);
	await available.getByRole('button').last().click();
	await expect(history.locator('[data-diff-kind="add"]')).toContainText('older body');
	await history.getByRole('button', { name: 'Nommer cette version', exact: true }).click();
	await submitName(page, 'from schema 19');
	await expect(
		history.getByRole('list', { name: 'Versions nommées' }).getByRole('button')
	).toContainText('from schema 19');
	expect(upgraded.version).toBe(200);
	expect(upgraded.indexes).toContain('[draftId+createdAt+label]');
	const after = (await databaseState(page)).versions;
	expect(after).toEqual(
		before.map((row) => (row.id === 'v19-old' ? { ...row, label: 'from schema 19' } : row))
	);
	await attach(info, 'schema-19-upgrade.json', { before, upgraded, after });
});

async function openData(page: Page): Promise<void> {
	await page.keyboard.press('ControlOrMeta+,');
	await expect(page.getByRole('dialog', { name: 'Réglages' })).toBeVisible();
	await page.locator('[data-settings-section="data"]').click();
}

async function exportBackup(page: Page): Promise<Buffer> {
	await openData(page);
	const pending = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Exporter une sauvegarde', exact: true }).click();
	const chunks: Buffer[] = [];
	for await (const chunk of await (await pending).createReadStream())
		chunks.push(Buffer.from(chunk));
	await page.keyboard.press('Escape');
	return Buffer.concat(chunks);
}

async function chooseBackup(page: Page, buffer: Buffer): Promise<void> {
	await openData(page);
	await page
		.locator('input[type=file][accept*="json"]')
		.setInputFiles({ name: 'named.json', mimeType: 'application/json', buffer });
}

async function restoreBackup(page: Page, buffer: Buffer, mode: 'Remplacer' | 'Fusionner') {
	await chooseBackup(page, buffer);
	const dialog = page.getByRole('dialog', { name: 'Restaurer la sauvegarde' });
	await dialog.getByRole('button', { name: mode, exact: true }).click();
	await expect(dialog).toBeHidden();
	await expect(
		page.getByRole('status').filter({ hasText: 'Sauvegarde restaurée' }).last()
	).toBeVisible();
	await page.keyboard.press('Escape');
}

test('named versions survive a backup, a replacement and repeated merges', async ({
	page
}, info) => {
	await resetAppState(page);
	await createFirstFile(page);
	await writeSourceContent(page, 'milestone text\n');
	const draft = (await databaseState(page)).drafts[0]!;
	await seedRows(page, [
		{
			id: 'regular',
			draftId: draft.id,
			name: draft.name,
			content: 'regular text\n',
			createdAt: Date.now() - DAY
		}
	]);
	await openHistory(page);
	await nameCurrent(page, 'sent to client');
	await expect(page.getByRole('list', { name: 'Versions nommées' })).toBeVisible();
	await page.keyboard.press('Escape');
	const original = (await databaseState(page)).versions.find((row) => row.label)!;
	await writeSourceContent(page, 'later text\n');
	const exported = await exportBackup(page);
	await info.attach('named-backup.json', { body: exported, contentType: 'application/json' });
	const parsed = JSON.parse(exported.toString('utf8'));
	expect(parsed.schemaVersion).toBe(2);
	// Regular versions stay outside the backup.
	expect(parsed.namedVersions).toEqual([original]);

	// The same document changed after the backup. Its own named version goes to
	// the recovery copy, and the backup copy returns with the restored document.
	await writeSourceContent(page, 'local change after backup\n');
	await restoreBackup(page, exported, 'Remplacer');
	const replaced = await databaseState(page);
	const live = replaced.versions.filter((row) => row.draftId === draft.id);
	expect(live).toEqual([expect.objectContaining({ label: 'sent to client' })]);
	expect(live[0]!.content).toBe('milestone text\n');
	const recovery = replaced.trashed[0]!;
	expect(replaced.versions.filter((row) => row.draftId === recovery.id && row.label)).toHaveLength(
		1
	);

	// A new device has no local rows.
	await resetAppState(page);
	await restoreBackup(page, exported, 'Remplacer');
	expect((await databaseState(page)).versions).toEqual([original]);
	await restoreBackup(page, exported, 'Fusionner');
	expect((await databaseState(page)).versions).toHaveLength(1);

	await resetAppState(page);
	await restoreBackup(page, exported, 'Fusionner');
	await restoreBackup(page, exported, 'Fusionner');
	const merged = await databaseState(page);
	expect(merged.drafts).toHaveLength(1);
	expect(merged.versions).toEqual([
		expect.objectContaining({
			draftId: merged.drafts[0]!.id,
			label: 'sent to client',
			content: 'milestone text\n'
		})
	]);
	await page.locator('.mdsh-file-row').first().click();
	const history = await openHistory(page);
	await expect(history.getByRole('list', { name: 'Versions nommées' })).toContainText(
		'sent to client'
	);
	await page.keyboard.press('Escape');

	// A malformed named version rejects the file before any change.
	const damaged = structuredClone(parsed);
	damaged.namedVersions[0].label = ' ';
	await chooseBackup(page, Buffer.from(JSON.stringify(damaged)));
	await expect(page.getByText(/version nommée/).first()).toBeVisible();
	expect((await databaseState(page)).versions).toEqual(merged.versions);
	await attach(info, 'named-restore.json', { replaced: live, merged: merged.versions });
});

test.describe('phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('names and compares versions on a phone without overflow', async ({ page }, info) => {
		await resetAppState(page);
		await createFirstFile(page);
		await writeSourceContent(page, 'current\n');
		const draft = (await databaseState(page)).drafts[0]!;
		await seedRows(
			page,
			['one', 'two'].map((name, index) => ({
				id: name,
				draftId: draft.id,
				name: draft.name,
				label: `${name} ${'long '.repeat(14)}`.trim(),
				content: `${name}\n`,
				createdAt: Date.now() - (index + 1) * DAY
			}))
		);
		const history = await openHistory(page);
		await expect(
			history.getByRole('button', { name: 'Nommer la version actuelle', exact: true })
		).toBeInViewport({ ratio: 1 });
		await history.getByRole('combobox', { name: 'Comparer à' }).selectOption('two');
		await expect(history.locator('[data-diff-kind="add"]')).toContainText('one');
		await expect(history.getByRole('button', { name: 'Restaurer cette version' })).toBeInViewport({
			ratio: 1
		});
		expect(await history.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
			true
		);
		await info.attach('named-phone.png', {
			body: await page.screenshot(),
			contentType: 'image/png'
		});
	});
});
