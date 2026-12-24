import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { resetAppState } from './helpers';
import {
	backupCorpus,
	chooseBackupFile,
	downloadBytes,
	exportFromSettings,
	exportWithGuide,
	openBackupSettings,
	PIXEL,
	readLibrary,
	seedCorpus,
	sha256,
	waitForShell,
	type Corpus
} from './backup-corpus';
import { waitForPresentation } from './presentation-helpers';

// Fresh-profile restore drill and backup verification in Settings.
// See docs/testing/backup-verification.md.

test.use({ locale: 'en-US' });

const PASSPHRASE = 'drill passphrase 4711';
const cli = resolve(import.meta.dirname, '../bin/deckmark.mjs');
const fixture = (name: string) => readFile(new URL(`./fixtures/compat/${name}`, import.meta.url));

interface Report {
	schema: string;
	status: string;
	application: { name: string; version: string; surface: string };
	platform: { os: string; runtime: string };
	source: { sha256: string; bytes: number; encrypted: boolean };
	backup: { schemaVersion: number; integrity: string; counts: Record<string, number> } | null;
	scope: { checks: Array<{ id: string; result: string }>; excluded: string[] };
	issues: Array<{ code: string; severity: string; collection?: string; position?: number }>;
}

/** Runs the packaged command on a file and proves that the file did not change. */
async function verifyWithCli(bytes: Buffer, passphrase?: string) {
	const directory = await mkdtemp(join(tmpdir(), 'deckmark-drill-cli-'));
	try {
		const path = join(directory, 'backup.json');
		await writeFile(path, bytes);
		const before = await stat(path);
		const result = spawnSync(
			process.execPath,
			[
				cli,
				'backup',
				'verify',
				path,
				'--json',
				...(passphrase === undefined ? [] : ['--passphrase-stdin'])
			],
			{ encoding: 'utf8', input: passphrase ?? '', timeout: 60_000 }
		);
		const after = await stat(path);
		expect(sha256(await readFile(path))).toBe(sha256(bytes));
		expect(after.mtimeMs).toBe(before.mtimeMs);
		if (passphrase) expect(result.stdout + result.stderr).not.toContain(passphrase);
		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}

async function openEnglish(page: Page): Promise<void> {
	await resetAppState(page);
	await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
	await page.reload();
	await waitForShell(page);
}

/** Portable rows only: derived index keys belong to one profile. */
function portable(library: Corpus) {
	const drop = new Set(['manifest', 'metadata', 'codeHash', 'bytes', 'summary']);
	return Object.fromEntries(
		Object.entries(library)
			.filter(([store]) => store !== 'versions')
			.map(([store, rows]) => [
				store,
				rows
					.filter((row) => row.id.startsWith('drill-'))
					.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !drop.has(key))))
					.sort((left, right) => String(left.id).localeCompare(String(right.id)))
			])
	);
}

function contentHashes(library: Corpus) {
	return {
		documents: Object.fromEntries(
			library.drafts!.map((row) => [row.id, sha256(String(row.data ?? row.content))])
		),
		assets: Object.fromEntries(
			library.projectAssets!.map((row) => [row.id, sha256(Buffer.from(String(row.data), 'base64'))])
		)
	};
}

async function attachJson(info: TestInfo, name: string, value: unknown): Promise<void> {
	await info.attach(name, {
		body: JSON.stringify(value, null, 2),
		contentType: 'application/json'
	});
}

test('restores an encrypted backup into a fresh profile with the same hashes', async ({
	playwright,
	browserName,
	baseURL
}, info) => {
	const openProfile = async (directory: string): Promise<[BrowserContext, Page]> => {
		const context = await playwright[browserName].launchPersistentContext(directory, {
			baseURL: baseURL!,
			locale: 'en-US',
			acceptDownloads: true
		});
		// A persistent profile ignores the stored state of the configuration. The
		// editor mode keeps the first-run samples out of the compared library.
		await context.addInitScript(() => {
			localStorage.setItem('mdsh:locale', 'en');
			localStorage.setItem('mdsh:mode', 'source');
		});
		const page = context.pages()[0] ?? (await context.newPage());
		await page.goto('/');
		await waitForShell(page);
		return [context, page];
	};

	const sourceProfile = await mkdtemp(join(tmpdir(), 'deckmark-drill-source-'));
	const freshProfile = await mkdtemp(join(tmpdir(), 'deckmark-drill-fresh-'));
	try {
		// 1. Create the library and export it with a passphrase.
		let [context, page] = await openProfile(sourceProfile);
		await seedCorpus(page, await backupCorpus());
		const before = await readLibrary(page);
		expect(before.versions).toHaveLength(2);
		await openBackupSettings(page);
		const encrypted = await exportFromSettings(page, PASSPHRASE);
		await context.close();
		expect(encrypted.toString('utf8')).not.toContain('Target note');

		// 2. Remove the profile.
		await rm(sourceProfile, { recursive: true, force: true });

		// 3. Verify the file with the command, without a change to the file.
		const verified = await verifyWithCli(encrypted, PASSPHRASE);
		await info.attach('drill-backup.encrypted.json', {
			body: encrypted,
			contentType: 'application/json'
		});
		await info.attach('cli-verify.json', {
			body: verified.stdout,
			contentType: 'application/json'
		});
		expect(verified.status, verified.stderr).toBe(0);
		const report = JSON.parse(verified.stdout) as Report;
		expect(report.status).toBe('passed');
		expect(report.backup?.integrity).toBe('verified');
		expect(report.source).toMatchObject({ sha256: sha256(encrypted), encrypted: true });

		// 4. Restore into an empty profile.
		[context, page] = await openProfile(freshProfile);
		expect((await readLibrary(page)).drafts).toEqual([]);
		await openBackupSettings(page);
		await chooseBackupFile(page, 'restore', encrypted, PASSPHRASE);
		const choice = page.getByRole('dialog', { name: 'Restore the backup' });
		await choice.getByRole('button', { name: 'Replace', exact: true }).click();
		await expect(page.getByRole('status').filter({ hasText: 'Backup restored' })).toBeVisible();
		await page.keyboard.press('Escape');
		await page.reload();
		await waitForShell(page);

		// 5. Compare every portable row and every content hash.
		const after = await readLibrary(page);
		const hashes = { before: contentHashes(before), after: contentHashes(after) };
		await attachJson(info, 'content-hashes.json', hashes);
		expect(hashes.after).toEqual(hashes.before);
		expect(hashes.after.assets['drill-asset']).toBe(sha256(PIXEL));
		expect(portable(after)).toEqual(portable(before));
		// The backup keeps named versions and excludes regular ones. The report must say so.
		expect(after.versions).toEqual(before.versions!.filter((row) => row.label !== undefined));
		expect(after.versions).toHaveLength(1);
		expect(report.scope.excluded).toContain('regular-version-history');

		// 6. Open the restored workspace: its references give the note and the deck.
		const ids = new Set(after.drafts!.map((row) => row.id));
		for (const id of after.workspaces![0]!.fileIds as string[]) expect(ids.has(id)).toBe(true);
		await openWorkspace(page, 'Drill workspace');
		await expect(page.locator('input[aria-label^="File name"]')).toHaveValue('Target note');
		await expect(page.locator('.cm-content')).toContainText('exact bytes.');
		// The app stores the closed state of the other documents after the first paint.
		await expect
			.poll(async () =>
				(await readLibrary(page))
					.drafts!.filter((row) => row.open)
					.map((row) => row.id)
					.sort()
			)
			.toEqual(['drill-deck', 'drill-target']);
		await page.locator('aside button[data-file-id="drill-deck"]').click();
		const editor = await waitForPresentation(page);
		await expect(editor.getByTestId('slide-thumbnail')).toHaveCount(2);
		await expect(editor.getByTestId('slide-source-error')).toHaveCount(0);
		await expect(
			editor.getByTestId('slide-canvas').getByText('Released v2.4.0 title').first()
		).toBeVisible();
		await info.attach('restored-deck.png', {
			body: await page.screenshot(),
			contentType: 'image/png'
		});
		await context.close();
	} finally {
		await rm(sourceProfile, { recursive: true, force: true });
		await rm(freshProfile, { recursive: true, force: true });
	}
});

async function openWorkspace(page: Page, name: string): Promise<void> {
	await openPalette(page, 'Load a workspace');
	const dialog = page.getByRole('dialog', { name: 'Workspaces' });
	await dialog.getByRole('button', { name: new RegExp(`^Load .*${name}`) }).click();
	await expect(dialog).toBeHidden();
}

async function openPalette(page: Page, command: string): Promise<void> {
	await page.getByRole('button', { name: 'Command palette' }).click();
	await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
	await page.keyboard.type(command);
	await page.keyboard.press('Enter');
}

function status(page: Page) {
	return page.getByTestId('backup-status');
}

test('shows the backup age and the restore check in Settings, then saves a report', async ({
	page
}, info) => {
	await openEnglish(page);
	await seedCorpus(page, await backupCorpus());
	const remote: string[] = [];
	page.on('request', (request) => {
		const url = new URL(request.url());
		if (/^https?:$/.test(url.protocol) && url.hostname !== '127.0.0.1') remote.push(request.url());
	});
	await openBackupSettings(page);
	await expect(status(page)).toContainText('No successful restore check recorded on this device.');
	const backup = await exportWithGuide(page, PASSPHRASE);
	await expect(status(page)).toContainText('Backup age: 0 day(s)');
	await expect(status(page)).toContainText('The latest backup is not checked yet.');

	const libraryBefore = await readLibrary(page);
	await status(page).getByRole('button', { name: 'Check this backup file...' }).focus();
	await chooseBackupFile(page, 'check', backup, PASSPHRASE);
	const dialog = page.getByRole('dialog', {
		name: 'Backup checked. Your library has not changed.'
	});
	await expect(dialog).toBeVisible();
	await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
	await expect(status(page)).toContainText('Last successful restore check:');
	await expect(status(page)).not.toContainText('The latest backup is not checked yet.');
	await info.attach('settings-backup-status.png', {
		body: await page.screenshot(),
		contentType: 'image/png'
	});
	expect(await readLibrary(page)).toEqual(libraryBefore);

	const download = page.waitForEvent('download');
	await status(page).getByRole('button', { name: 'Save the verification report' }).click();
	const bytes = await downloadBytes(await download);
	await info.attach('verification-report.json', { body: bytes, contentType: 'application/json' });
	const text = bytes.toString('utf8');
	const report = JSON.parse(text) as Report;
	const { version } = JSON.parse(
		await readFile(new URL('../package.json', import.meta.url), 'utf8')
	) as { version: string };
	expect(report).toMatchObject({
		schema: 'deckmark-backup-verify/1',
		status: 'passed',
		application: { name: 'DeckMark', version, surface: 'web' },
		source: { sha256: sha256(backup), bytes: backup.byteLength, encrypted: true },
		backup: { schemaVersion: 2, integrity: 'verified' }
	});
	expect(report.platform.os).not.toBe('');
	expect(report.platform.runtime).not.toBe('');
	expect(report.scope.checks.map((check) => check.id)).toEqual([
		'file',
		'encryption',
		'schema',
		'hashes',
		'references',
		'links',
		'presentations'
	]);
	// A report can go to a public issue. It must not hold private text.
	for (const secret of [PASSPHRASE, 'Target note', 'Drill project', 'pixel.png', 'drill-'])
		expect(text).not.toContain(secret);

	// The status survives a reload, and no request leaves the origin.
	await page.reload();
	await waitForShell(page);
	await openBackupSettings(page);
	await expect(status(page)).toContainText('Last successful restore check:');
	expect(remote).toEqual([]);
});

test('names the damage in Settings and keeps the last successful check', async ({ page }, info) => {
	await openEnglish(page);
	await seedCorpus(page, await backupCorpus());
	await openBackupSettings(page);
	const backup = await exportFromSettings(page);

	// Record one successful check on the intact file.
	await chooseBackupFile(page, 'check', backup);
	const checked = page.getByRole('dialog', {
		name: 'Backup checked. Your library has not changed.'
	});
	await expect(checked).toBeVisible();
	await checked.getByRole('button', { name: 'Close', exact: true }).last().click();
	const success = status(page).locator('li').filter({ hasText: 'Last successful restore check:' });
	await expect(success).toBeVisible();
	const successText = await success.innerText();

	const damaged = Buffer.from(
		backup.toString('utf8').replace('exact bytes', 'wrong bytes'),
		'utf8'
	);
	await chooseBackupFile(page, 'check', damaged);
	await expect(status(page).getByRole('alert')).toContainText('The backup check failed');
	await expect(status(page).getByRole('alert')).toContainText('hash-mismatch');
	await expect(status(page)).not.toContainText(
		'No successful restore check recorded on this device.'
	);
	await expect(success).toHaveText(successText);
	const download = page.waitForEvent('download');
	await status(page).getByRole('button', { name: 'Save the verification report' }).click();
	const report = JSON.parse((await downloadBytes(await download)).toString('utf8')) as Report;
	await attachJson(info, 'damaged-report.json', report);
	expect(report.status).toBe('failed');
	expect(report.issues).toContainEqual(
		expect.objectContaining({ code: 'hash-mismatch', collection: 'drafts', position: 2 })
	);

	// A restore of the damaged file warns before the user decides.
	await chooseBackupFile(page, 'restore', damaged);
	const choice = page.getByRole('dialog', { name: 'Restore the backup' });
	await expect(choice).toContainText('The integrity check found damage');
	await choice.getByRole('button', { name: 'Cancel', exact: true }).click();

	await chooseBackupFile(page, 'check', await fixture('backup-v2-library.encrypted.json'), 'wrong');
	await expect(status(page).getByRole('alert')).toContainText('wrong-passphrase');
	await expect(success).toHaveText(successText);

	// The earlier success stays recorded after a reload.
	await page.reload();
	await waitForShell(page);
	await openBackupSettings(page);
	await expect(
		status(page).locator('li').filter({ hasText: 'Last successful restore check:' })
	).toHaveText(successText);
});

for (const [name, passphrase] of [
	['backup-v2-library.json', undefined],
	['backup-v2-library.encrypted.json', 'fixture-passphrase']
] as const) {
	test(`keeps the released backup ${name} readable without integrity data`, async ({
		page
	}, info) => {
		const bytes = await fixture(name);
		const verified = await verifyWithCli(bytes, passphrase);
		expect(verified.status, verified.stderr).toBe(0);
		const report = JSON.parse(verified.stdout) as Report;
		await attachJson(info, 'legacy-report.json', report);
		expect(report.status).toBe('passed-with-warnings');
		expect(report.backup?.integrity).toBe('absent');
		expect(report.issues.map((issue) => issue.code)).toEqual(['integrity-absent']);

		await openEnglish(page);
		await openBackupSettings(page);
		await chooseBackupFile(page, 'restore', bytes, passphrase);
		const choice = page.getByRole('dialog', { name: 'Restore the backup' });
		await expect(choice).not.toContainText('The integrity check found damage');
		await choice.getByRole('button', { name: 'Replace', exact: true }).click();
		await expect(page.getByRole('status').filter({ hasText: 'Backup restored' })).toBeVisible();
		const restored = portable(await readLibrary(page));
		const expected = portable(await backupCorpus());
		for (const store of ['drafts', 'projectAssets', 'workspaces', 'comments'])
			expect(restored[store]).toEqual(expected[store]);
	});
}
