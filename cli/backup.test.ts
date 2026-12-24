import { execFileSync, spawnSync } from 'node:child_process';
import { createCipheriv, createHash, pbkdf2Sync } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Runs the real command on damaged files. The integrity data comes from this
// file, not from the application code, so the two must agree on the documented
// algorithm. See docs/testing/backup-verification.md for the failure risks.

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin/deckmark.mjs');
const compat = join(root, 'e2e/fixtures/compat');
const PASSPHRASE = 'matrix passphrase 0815';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Backup = Record<string, any>;

let directory: string;
let library: string;

const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

function sealed(edit: (backup: Backup) => void = () => {}): Backup {
	const backup = JSON.parse(library) as Backup;
	edit(backup);
	const names = [
		'drafts',
		'workspaces',
		'templates',
		'snippets',
		'projects',
		'projectAssets',
		'comments',
		'namedVersions'
	];
	const payload = (name: string, value: string) =>
		sha(name === 'projectAssets' ? Buffer.from(value, 'base64') : value);
	const collections = Object.fromEntries(
		names.map((name) => [
			name,
			{
				count: (backup[name] ?? []).length,
				sha256: sha(
					(backup[name] ?? [])
						.map((row: Backup) =>
							JSON.stringify({
								...row,
								...Object.fromEntries(
									['content', 'code', 'data']
										.filter((key) => typeof row[key] === 'string')
										.map((key) => [key, payload(name, row[key])])
								)
							})
						)
						.join('\n')
				)
			}
		])
	);
	const documents = backup.drafts.map((row: Backup) => ({
		id: row.id,
		sha256: sha(row.data ?? row.content)
	}));
	const assets = backup.projectAssets.map((row: Backup) => ({
		id: row.id,
		sha256: sha(Buffer.from(row.data, 'base64'))
	}));
	backup.integrity = {
		version: 1,
		algorithm: 'SHA-256',
		collections,
		documents,
		assets,
		sha256: sha(
			JSON.stringify([
				backup.format,
				backup.schemaVersion,
				backup.exportedAt,
				collections,
				documents,
				assets
			])
		)
	};
	return backup;
}

function addNamedVersion(backup: Backup): void {
	const { id: draftId, name } = backup.drafts[0];
	backup.namedVersions = [
		{
			id: 'named',
			draftId,
			name,
			content: 'earlier',
			createdAt: 1_760_000_000_000,
			label: 'Draft 1'
		}
	];
}

function encrypt(plain: string, passphrase: string): Backup {
	const salt = Buffer.alloc(16, 7);
	const iv = Buffer.alloc(12, 9);
	const cipher = createCipheriv(
		'aes-256-gcm',
		pbkdf2Sync(passphrase, salt, 1000, 32, 'sha256'),
		iv
	);
	const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final(), cipher.getAuthTag()]);
	return {
		v: 1,
		alg: 'AES-GCM',
		kdf: 'PBKDF2-SHA256',
		iter: 1000,
		salt: salt.toString('base64'),
		iv: iv.toString('base64'),
		ct: body.toString('base64')
	};
}

function run(args: string[], input = '', env: Record<string, string> = {}) {
	const result = spawnSync(process.execPath, [cli, 'backup', ...args], {
		cwd: directory,
		encoding: 'utf8',
		input,
		timeout: 60_000,
		env: { ...process.env, ...env }
	});
	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Verifies a file and proves that its bytes and times stay the same. */
async function verify(content: string | Buffer | Backup, args: string[] = [], input = '') {
	const path = join(directory, 'input.json');
	const bytes = Buffer.isBuffer(content)
		? content
		: Buffer.from(typeof content === 'string' ? content : JSON.stringify(content));
	await writeFile(path, bytes);
	const before = await stat(path);
	const result = run(['verify', 'input.json', '--json', ...args], input);
	const after = await stat(path);
	expect(sha(await readFile(path))).toBe(sha(bytes));
	expect([after.mtimeMs, after.ino, after.size]).toEqual([before.mtimeMs, before.ino, before.size]);
	expect(result.stdout + result.stderr).not.toContain(PASSPHRASE);
	const report = result.stdout ? JSON.parse(result.stdout) : null;
	return {
		...result,
		report,
		codes: (report?.issues ?? []).map((issue: { code: string }) => issue.code) as string[]
	};
}

beforeAll(async () => {
	execFileSync(process.execPath, [join(root, 'scripts/build-cli.mjs')], {
		cwd: root,
		stdio: 'pipe'
	});
	directory = await mkdtemp(join(tmpdir(), 'deckmark-backup-cli-'));
	library = await readFile(join(compat, 'backup-v2-library.json'), 'utf8');
}, 120_000);

afterAll(async () => {
	await rm(directory, { recursive: true, force: true });
});

describe('deckmark backup verify', () => {
	it('accepts an intact backup and reports its identity and scope', async () => {
		const backup = sealed();
		const { status, report, codes } = await verify(backup, ['--strict']);
		expect(codes).toEqual([]);
		expect(status).toBe(0);
		const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
		expect(report).toMatchObject({
			schema: 'deckmark-backup-verify/1',
			status: 'passed',
			application: { name: 'DeckMark', version, surface: 'cli' },
			platform: { os: `${process.platform}-${process.arch}`, runtime: `node ${process.version}` },
			source: { sha256: sha(JSON.stringify(backup)), encrypted: false },
			backup: {
				format: 'mdsh-backup',
				schemaVersion: 2,
				integrity: 'verified',
				counts: { drafts: 6, projectAssets: 1, workspaces: 1 }
			},
			summary: { errors: 0, warnings: 0 }
		});
		expect(report.scope.excluded).toContain('regular-version-history');
	});

	it.each<[string, string, () => string | Buffer | Backup]>([
		['a truncated file', 'truncated', () => JSON.stringify(sealed()).slice(0, -400)],
		[
			'a file cut inside a character',
			'truncated',
			() => {
				const bytes = Buffer.from(JSON.stringify(sealed()));
				return bytes.subarray(0, bytes.indexOf(Buffer.from('\u{1F600}')) + 2);
			}
		],
		['an empty file', 'truncated', () => ''],
		[
			'a truncated encrypted file',
			'truncated',
			() => JSON.stringify(encrypt(library, PASSPHRASE)).slice(0, -20)
		],
		['text that is not JSON', 'invalid-json', () => '{"format": nope}'],
		['bytes that are not UTF-8', 'invalid-encoding', () => Buffer.from([0x7b, 0xff, 0xfe, 0x7d])],
		['another JSON file', 'not-a-backup', () => ({ format: 'other' })],
		['a newer schema', 'unsupported-schema', () => sealed((backup) => (backup.schemaVersion = 3))],
		['a missing schema', 'invalid-schema', () => sealed((backup) => delete backup.schemaVersion)],
		[
			'a damaged row',
			'invalid-rows',
			() => sealed((backup) => (backup.drafts[1].createdAt = 'yesterday'))
		],
		[
			'an unsupported encryption envelope',
			'invalid-envelope',
			() => ({ ...encrypt(library, PASSPHRASE), v: 2 })
		],
		[
			'changed document text',
			'hash-mismatch',
			() => {
				const backup = sealed();
				backup.drafts[1].content += 'x';
				return backup;
			}
		],
		[
			'changed asset bytes',
			'hash-mismatch',
			() => {
				const backup = sealed();
				backup.projectAssets[0].data = Buffer.from('other').toString('base64');
				return backup;
			}
		],
		[
			'a changed workspace name',
			'hash-mismatch',
			() => {
				const backup = sealed();
				backup.workspaces[0].name = 'Other';
				return backup;
			}
		],
		[
			'a changed export date',
			'hash-mismatch',
			() => ({ ...sealed(), exportedAt: 1_700_000_000_000 })
		],
		[
			'a removed asset',
			'asset-missing',
			() => {
				const backup = sealed();
				backup.projectAssets = [];
				return backup;
			}
		],
		[
			'a removed document',
			'document-missing',
			() => {
				const backup = sealed();
				backup.drafts.pop();
				return backup;
			}
		],
		[
			'an added comment',
			'count-mismatch',
			() => {
				const backup = sealed();
				backup.comments.push({ ...backup.comments[0], id: 'other' });
				return backup;
			}
		],
		[
			'changed text of a named version',
			'hash-mismatch',
			() => {
				const backup = sealed(addNamedVersion);
				backup.namedVersions[0].content += 'x';
				return backup;
			}
		],
		[
			'removed named versions',
			'count-mismatch',
			() => {
				const backup = sealed(addNamedVersion);
				delete backup.namedVersions;
				return backup;
			}
		],
		[
			'a named version without its document',
			'invalid-structure',
			() =>
				sealed((backup) => {
					addNamedVersion(backup);
					backup.namedVersions[0].draftId = 'gone';
				})
		],
		[
			'damaged integrity data',
			'integrity-invalid',
			() => ({ ...sealed(), integrity: { version: 1 } })
		]
	])('rejects %s with %s', async (_name, code, make) => {
		const { status, report, codes } = await verify(make(), ['--passphrase-stdin'], PASSPHRASE);
		expect(codes).toContain(code);
		expect(status).toBe(5);
		expect(report.status).toBe('failed');
	});

	it('verifies the named versions of a document', async () => {
		const backup = sealed(addNamedVersion);
		const { status, report } = await verify(backup);
		expect(status).toBe(0);
		expect(report).toMatchObject({
			status: 'passed',
			backup: { integrity: 'verified', counts: { namedVersions: 1 } }
		});
		await writeFile(join(directory, 'named.json'), JSON.stringify(backup));
		const text = run(['verify', 'named.json']);
		expect(text.status, text.stderr).toBe(0);
		expect(text.stdout).toMatch(/^Contents: .*1 named versions/m);
	});

	it('warns about references and links that do not resolve', async () => {
		const backup = sealed((value) => {
			value.projectAssets = [];
			value.workspaces[0].fileIds.push('gone');
			value.comments[0].draftId = 'gone';
			value.drafts[0].content = '[[No such note]]';
			value.drafts[2].content = value.drafts[2].content.replace('"version"', '"version');
		});
		const { status, codes, report } = await verify(backup);
		expect(codes.sort()).toEqual([
			'asset-unresolved',
			'comment-reference-missing',
			'link-unresolved',
			'presentation-invalid',
			'workspace-reference-missing'
		]);
		expect(status).toBe(0);
		expect(report.status).toBe('passed-with-warnings');
		expect((await verify(backup, ['--strict'])).status).toBe(5);
	});

	it('keeps the passphrase out of the arguments, the output and the report', async () => {
		const encrypted = encrypt(JSON.stringify(sealed()), PASSPHRASE);
		const good = await verify(encrypted, ['--passphrase-stdin'], `${PASSPHRASE}\n`);
		expect(good.report).toMatchObject({ status: 'passed', source: { encrypted: true } });
		const wrong = await verify(encrypted, ['--passphrase-stdin'], 'not the passphrase');
		expect(wrong.codes).toEqual(['wrong-passphrase']);
		expect(wrong.status).toBe(5);
		expect(wrong.stdout + wrong.stderr).not.toContain('not the passphrase');

		const missing = run(['verify', 'input.json', '--json']);
		expect(missing.status).toBe(2);
		expect(JSON.parse(missing.stderr).code).toBe('passphrase-required');
		const environment = run(['verify', 'input.json'], '', {
			DECKMARK_BACKUP_PASSPHRASE: PASSPHRASE
		});
		expect(environment.status).toBe(0);
		expect(environment.stdout).toContain('Backup passed');
		for (const argument of [`--passphrase=${PASSPHRASE}`, '--passphrase'])
			expect(run(['verify', 'input.json', argument, PASSPHRASE]).stderr).not.toContain(PASSPHRASE);
	});

	it('writes a report without private text and never over the source', async () => {
		await writeFile(join(directory, 'source.json'), JSON.stringify(sealed()));
		const saved = run(['verify', 'source.json', '--out', 'report.json']);
		expect(saved.status, saved.stderr).toBe(0);
		const text = await readFile(join(directory, 'report.json'), 'utf8');
		expect(JSON.parse(text).status).toBe('passed');
		for (const secret of ['Target note', 'drill-', 'pixel.png', directory, 'source.json'])
			expect(text).not.toContain(secret);
		const before = sha(await readFile(join(directory, 'source.json')));
		const refused = run(['verify', 'source.json', '--out', 'source.json', '--json']);
		expect(refused.status).toBe(4);
		expect(JSON.parse(refused.stderr).code).toBe('unsafe-output');
		expect(sha(await readFile(join(directory, 'source.json')))).toBe(before);
		const absent = run(['verify', 'none.json', '--json']);
		expect(absent.status).toBe(3);
		expect(JSON.parse(absent.stderr).code).toBe('input-not-found');
		expect(run(['restore', 'source.json']).status).toBe(2);
	});

	it('reads the released encrypted backup', async () => {
		const bytes = await readFile(join(compat, 'backup-v2-library.encrypted.json'));
		const { report, codes } = await verify(bytes, ['--passphrase-stdin'], 'fixture-passphrase');
		expect(codes).toEqual(['integrity-absent']);
		expect(report.backup.integrity).toBe('absent');
	});
});
