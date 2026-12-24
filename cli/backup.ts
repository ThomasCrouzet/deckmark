import { basename, dirname, resolve } from 'node:path';
import { realpath } from 'node:fs/promises';
import { IMPORT_LIMITS } from '../src/lib/config';
import {
	verifyBackup,
	type BackupVerifyReport,
	type VerifyIssue
} from '../src/lib/services/backup-verify';
import { CliError, EXIT } from './exit';
import { Deadline, displayPath, readBytes, requireFile, resolveOutput, writeOutput } from './paths';

export const PASSPHRASE_VARIABLE = 'DECKMARK_BACKUP_PASSPHRASE';
const MAX_PASSPHRASE_BYTES = 64 * 1024;

export interface BackupVerifyInput {
	input: string;
	json: boolean;
	strict: boolean;
	passphraseStdin: boolean;
	timeoutMs: number;
	out?: string;
}

/** Reads the passphrase without its final line break. */
async function readPassphrase(fromStdin: boolean): Promise<string | undefined> {
	if (!fromStdin) return process.env[PASSPHRASE_VARIABLE] || undefined;
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of process.stdin) {
		const bytes = Buffer.from(chunk as Uint8Array);
		size += bytes.byteLength;
		if (size > MAX_PASSPHRASE_BYTES)
			throw new CliError(EXIT.INPUT, 'passphrase-too-long', 'The passphrase input is too long');
		chunks.push(bytes);
	}
	return (
		Buffer.concat(chunks)
			.toString('utf8')
			.replace(/\r?\n$/, '') || undefined
	);
}

function issueLine(issue: VerifyIssue): string {
	const place = issue.collection
		? ` [${issue.collection}${issue.position ? ` ${issue.position}` : ''}]`
		: '';
	const count = issue.count ? ` (${issue.count} times)` : '';
	return `${issue.severity} ${issue.code}${place}: ${issue.message}${count}`;
}

function humanReport(path: string, report: BackupVerifyReport): string {
	const lines = [`File: ${path}`, `SHA-256: ${report.source.sha256 ?? 'not available'}`];
	if (report.backup) {
		const { counts } = report.backup;
		lines.push(
			`Backup: schema ${report.backup.schemaVersion}, exported ${report.backup.exportedAt}, ` +
				`${report.source.encrypted ? 'encrypted' : 'not encrypted'}`,
			`Contents: ${counts.drafts} documents, ${counts.projects} projects, ` +
				`${counts.projectAssets} project assets, ${counts.workspaces} workspaces, ` +
				`${counts.templates} templates, ${counts.snippets} snippets, ` +
				`${counts.comments} comments, ${counts.namedVersions} named versions`,
			`Integrity data: ${report.backup.integrity}`
		);
	}
	lines.push(...report.issues.map(issueLine));
	if (report.summary.omittedIssues)
		lines.push(`${report.summary.omittedIssues} more issues are not shown.`);
	lines.push(
		`Not in a backup: ${report.scope.excluded.join(', ')}`,
		`Backup ${report.status}: ${report.summary.errors} errors, ${report.summary.warnings} warnings.`
	);
	return `${lines.join('\n')}\n`;
}

/** Verifies one backup file. The command opens the file for reading only. */
export async function runBackupVerify(input: BackupVerifyInput): Promise<number> {
	const file = await requireFile(resolve(input.input));
	let target: string | undefined;
	if (input.out !== undefined) {
		target = await resolveOutput(input.out, 'json');
		const existing = await realpath(target).catch(() => target);
		if (existing === file)
			throw new CliError(
				EXIT.UNSAFE_PATH,
				'unsafe-output',
				'The report cannot replace the backup file'
			);
	}
	const deadline = new Deadline(input.timeoutMs);
	const bytes = await readBytes(dirname(file), basename(file), {
		deadline,
		maxBytes: IMPORT_LIMITS.maxBatchBytes
	});
	const report = await verifyBackup(bytes, {
		environment: {
			application: { name: 'DeckMark', version: __DECKMARK_VERSION__, surface: 'cli' },
			platform: {
				os: `${process.platform}-${process.arch}`,
				runtime: `node ${process.version}`
			}
		},
		passphrase: await readPassphrase(input.passphraseStdin),
		pause: async () => deadline.check()
	});
	deadline.check();
	if (report.issues.some((issue) => issue.code === 'passphrase-required'))
		throw new CliError(
			EXIT.USAGE,
			'passphrase-required',
			`The backup is encrypted. Use --passphrase-stdin or the ${PASSPHRASE_VARIABLE} variable`
		);
	const json = `${JSON.stringify(report, null, 2)}\n`;
	if (target) await writeOutput(target, json);
	if (input.json) process.stdout.write(json);
	else {
		process.stdout.write(humanReport(displayPath(file), report));
		if (target) process.stdout.write(`Report: ${displayPath(target)}\n`);
	}
	return report.status === 'failed' || (input.strict && report.status !== 'passed')
		? EXIT.CHECK_FAILED
		: EXIT.OK;
}
