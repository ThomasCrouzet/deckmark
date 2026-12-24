// Read-only verification of a portable backup.
//
// The input is the exact bytes of a file. The module returns a report and never
// writes. A report can go to a public issue, so it holds no title, path, link
// target, row identifier or passphrase. An issue names a row by its collection
// and its position in the file.

import { IMPORT_LIMITS } from '../config';
import { decryptString, isEncryptedEnvelope } from '../crypto';
import { documentKindForFile } from '../document-kind';
import { projectDestinations } from '../project-links';
import { isExternalDestination, resolveProjectPath } from '../project-paths';
import type { FileItem } from '../types';
import { WikiLinkIndex } from '../wiki-link-index';
import { extractWikiLinkTargets } from '../wiki-links';
import {
	BackupParseError,
	validateBackupValue,
	type BackupErrorCode,
	type BackupFile,
	type BackupIntegrity
} from './backup-format';
import {
	BACKUP_COLLECTIONS,
	canHash,
	digestCollection,
	INTEGRITY_VERSION,
	integrityRoot,
	sha256Hex,
	type BackupCollection
} from './backup-integrity';

export const VERIFY_REPORT_SCHEMA = 'deckmark-backup-verify/1';

export type VerifyIssueCode =
	| BackupErrorCode
	| 'file-too-large'
	| 'invalid-encoding'
	| 'truncated'
	| 'invalid-envelope'
	| 'passphrase-required'
	| 'wrong-passphrase'
	| 'integrity-absent'
	| 'integrity-invalid'
	| 'integrity-unsupported'
	| 'hashing-unavailable'
	| 'count-mismatch'
	| 'hash-mismatch'
	| 'document-missing'
	| 'asset-missing'
	| 'workspace-reference-missing'
	| 'comment-reference-missing'
	| 'link-unresolved'
	| 'asset-unresolved'
	| 'presentation-invalid';

/** Stable English text for each code. The codes are the interface for scripts. */
const MESSAGES: Record<VerifyIssueCode, string> = {
	'file-too-large': 'The file is larger than the 64 MiB backup limit.',
	'invalid-encoding': 'The file is not UTF-8 text.',
	truncated: 'The file ends before its JSON text is complete.',
	'invalid-json': 'The file is not valid JSON.',
	'invalid-envelope': 'The encryption envelope is damaged or not supported.',
	'passphrase-required': 'The backup is encrypted. A passphrase is necessary.',
	'wrong-passphrase': 'The passphrase is wrong, or the encrypted data is damaged.',
	'not-a-backup': 'The file is not a DeckMark backup.',
	'invalid-schema': 'The schema version is missing or not valid.',
	'unsupported-schema': 'A newer version of DeckMark made this backup.',
	'invalid-rows': 'One or more stored rows are not valid.',
	'invalid-structure': 'The backup structure is not valid.',
	'limit-exceeded': 'The backup exceeds a restore limit.',
	'integrity-absent': 'The backup has no integrity data. An older version made it.',
	'integrity-invalid': 'The integrity data is damaged.',
	'integrity-unsupported': 'This version cannot read the integrity data.',
	'hashing-unavailable': 'This environment cannot calculate SHA-256 hashes.',
	'count-mismatch': 'The number of rows is different from the integrity data.',
	'hash-mismatch': 'The stored data is different from the exported data.',
	'document-missing': 'A document from the export is missing.',
	'asset-missing': 'A project asset from the export is missing.',
	'workspace-reference-missing': 'A workspace refers to a document that is not in the backup.',
	'comment-reference-missing': 'A comment refers to a document that is not in the backup.',
	'link-unresolved': 'A document link has no target in the backup.',
	'asset-unresolved': 'A project document shows an image that is not in the backup.',
	'presentation-invalid': 'A presentation cannot be opened as slides.'
};

export interface VerifyIssue {
	code: VerifyIssueCode;
	severity: 'error' | 'warning';
	message: string;
	collection?: BackupCollection;
	/** One-based position in the collection of the file or of the export. */
	position?: number;
	/** Number of occurrences when it is more than one. */
	count?: number;
}

export const VERIFY_CHECKS = [
	'file',
	'encryption',
	'schema',
	'hashes',
	'references',
	'links',
	'presentations'
] as const;
export type VerifyCheck = (typeof VERIFY_CHECKS)[number];
export type VerifyCheckResult = 'passed' | 'warning' | 'failed' | 'skipped';

export interface VerifyEnvironment {
	application: { name: 'DeckMark'; version: string; surface: 'cli' | 'web' | 'desktop' };
	platform: { os: string; runtime: string };
}

export interface BackupVerifyReport extends VerifyEnvironment {
	schema: typeof VERIFY_REPORT_SCHEMA;
	verifiedAt: string;
	status: 'passed' | 'passed-with-warnings' | 'failed';
	source: { bytes: number; sha256: string | null; encrypted: boolean };
	backup: {
		format: string;
		schemaVersion: number;
		exportedAt: string;
		integrity: 'verified' | 'absent' | 'failed' | 'not-checked';
		counts: Record<BackupCollection, number>;
	} | null;
	scope: {
		checks: Array<{ id: VerifyCheck; result: VerifyCheckResult }>;
		/** Library data that a backup never contains. */
		excluded: string[];
	};
	summary: { errors: number; warnings: number; omittedIssues: number };
	issues: VerifyIssue[];
}

export interface VerifyOptions {
	environment: VerifyEnvironment;
	passphrase?: string | undefined;
	now?: number;
	/** Runs between bounded groups of rows. It can throw to stop the work. */
	pause?: () => Promise<void>;
}

const MAX_ISSUES = 200;
const EXCLUDED = ['version-history', 'trash', 'disk-permissions', 'api-keys', 'preferences'];

class Findings {
	readonly results = new Map<VerifyCheck, VerifyCheckResult>();
	private readonly issues: VerifyIssue[] = [];

	/** Marks a check as started. An issue can then lower its result. */
	start(check: VerifyCheck): void {
		if (!this.results.has(check)) this.results.set(check, 'passed');
	}

	add(
		check: VerifyCheck,
		severity: VerifyIssue['severity'],
		code: VerifyIssueCode,
		place: Pick<VerifyIssue, 'collection' | 'position' | 'count'> = {}
	): void {
		if (severity === 'error') this.results.set(check, 'failed');
		else if (this.results.get(check) !== 'failed') this.results.set(check, 'warning');
		this.issues.push({ code, severity, message: MESSAGES[code], ...place });
	}

	get failed(): boolean {
		return this.issues.some((issue) => issue.severity === 'error');
	}

	report(
		input: Pick<BackupVerifyReport, 'source' | 'backup'>,
		environment: VerifyEnvironment,
		now: number
	): BackupVerifyReport {
		const errors = this.issues.filter((issue) => issue.severity === 'error');
		const warnings = this.issues.filter((issue) => issue.severity === 'warning');
		return {
			schema: VERIFY_REPORT_SCHEMA,
			verifiedAt: new Date(now).toISOString(),
			status: errors.length ? 'failed' : warnings.length ? 'passed-with-warnings' : 'passed',
			application: environment.application,
			platform: environment.platform,
			...input,
			scope: {
				checks: VERIFY_CHECKS.map((id) => ({ id, result: this.results.get(id) ?? 'skipped' })),
				excluded: EXCLUDED
			},
			summary: {
				errors: errors.length,
				warnings: warnings.length,
				omittedIssues: Math.max(0, this.issues.length - MAX_ISSUES)
			},
			issues: [...errors, ...warnings].slice(0, MAX_ISSUES)
		};
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Decodes UTF-8. A cut in the last character is a truncation, not a bad encoding. */
function decodeText(bytes: Uint8Array): { text: string } | { code: VerifyIssueCode } {
	try {
		return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
	} catch {
		try {
			new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true });
			return { code: 'truncated' };
		} catch {
			return { code: 'invalid-encoding' };
		}
	}
}

/** True when the text stops inside a string, an object or an array. */
function endsEarly(text: string): boolean {
	let depth = 0;
	let quoted = false;
	let opened = false;
	for (let index = 0; index < text.length; index++) {
		const char = text[index];
		if (quoted) {
			if (char === '\\') index++;
			else if (char === '"') quoted = false;
		} else if (char === '"') quoted = true;
		else if (char === '{' || char === '[') {
			depth++;
			opened = true;
		} else if (char === '}' || char === ']') depth--;
	}
	return quoted || depth > 0 || (!opened && text.trim() === '');
}

function parseJson(text: string): { value: unknown } | { code: VerifyIssueCode } {
	try {
		return { value: JSON.parse(text) as unknown };
	} catch {
		return { code: endsEarly(text) ? 'truncated' : 'invalid-json' };
	}
}

function isHashList(value: unknown): value is BackupIntegrity['documents'] {
	return (
		Array.isArray(value) &&
		value.every(
			(entry) => isRecord(entry) && typeof entry.id === 'string' && typeof entry.sha256 === 'string'
		)
	);
}

function validIntegrity(value: Record<string, unknown>): boolean {
	const collections = value.collections;
	return (
		isRecord(collections) &&
		BACKUP_COLLECTIONS.every((name) => {
			const entry = collections[name];
			return isRecord(entry) && Number.isInteger(entry.count) && typeof entry.sha256 === 'string';
		}) &&
		isHashList(value.documents) &&
		isHashList(value.assets) &&
		typeof value.sha256 === 'string'
	);
}

type IntegrityResult = NonNullable<BackupVerifyReport['backup']>['integrity'];

/** Compares the rows of the file with the integrity data of the export. */
async function checkIntegrity(
	raw: Record<string, unknown>,
	findings: Findings,
	pause: VerifyOptions['pause']
): Promise<IntegrityResult> {
	const stored = raw.integrity;
	if (stored === undefined) {
		findings.add('hashes', 'warning', 'integrity-absent');
		return 'absent';
	}
	if (
		isRecord(stored) &&
		typeof stored.version === 'number' &&
		(stored.version > INTEGRITY_VERSION ||
			(stored.version === INTEGRITY_VERSION &&
				typeof stored.algorithm === 'string' &&
				stored.algorithm !== 'SHA-256'))
	) {
		findings.add('hashes', 'warning', 'integrity-unsupported');
		return 'not-checked';
	}
	if (!isRecord(stored) || stored.version !== INTEGRITY_VERSION || !validIntegrity(stored)) {
		findings.add('hashes', 'error', 'integrity-invalid');
		return 'failed';
	}
	if (!canHash()) {
		findings.add('hashes', 'warning', 'hashing-unavailable');
		return 'not-checked';
	}
	findings.start('hashes');
	const integrity = stored as unknown as BackupIntegrity;
	let damaged = false;
	const damage = (code: VerifyIssueCode, collection?: BackupCollection, position?: number) => {
		damaged = true;
		findings.add('hashes', 'error', code, {
			...(collection ? { collection } : {}),
			...(position ? { position } : {})
		});
	};
	for (const name of BACKUP_COLLECTIONS) {
		const rows = Array.isArray(raw[name]) ? (raw[name] as unknown[]) : [];
		const expected = integrity.collections[name]!;
		const actual = await digestCollection(name, rows, { pause });
		if (actual.count === expected.count && actual.sha256 === expected.sha256) continue;
		let named = false;
		const entries =
			name === 'drafts'
				? integrity.documents
				: name === 'projectAssets'
					? integrity.assets
					: undefined;
		if (entries) {
			const positions = new Map(
				rows.map((row, index) => [isRecord(row) ? row.id : undefined, index])
			);
			entries.forEach((entry, index) => {
				const position = positions.get(entry.id);
				if (position === undefined) {
					damage(name === 'drafts' ? 'document-missing' : 'asset-missing', name, index + 1);
				} else if (actual.payloads[position] !== entry.sha256) {
					damage('hash-mismatch', name, position + 1);
				} else return;
				named = true;
			});
		}
		if (actual.count !== expected.count) damage('count-mismatch', name);
		else if (!named) damage('hash-mismatch', name);
	}
	if (!damaged && (await integrityRoot(raw, integrity)) !== integrity.sha256)
		damage('hash-mismatch');
	return damaged ? 'failed' : 'verified';
}

function checkReferences(backup: BackupFile, findings: Findings): void {
	findings.start('references');
	const ids = new Set(backup.drafts.map((draft) => draft.id));
	backup.workspaces.forEach((workspace, index) => {
		const count = workspace.fileIds.filter((id) => !ids.has(id)).length;
		if (count)
			findings.add('references', 'warning', 'workspace-reference-missing', {
				collection: 'workspaces',
				position: index + 1,
				...(count > 1 ? { count } : {})
			});
	});
	(backup.comments ?? []).forEach((comment, index) => {
		if (!ids.has(comment.draftId))
			findings.add('references', 'warning', 'comment-reference-missing', {
				collection: 'comments',
				position: index + 1
			});
	});
}

/**
 * Resolves wiki links with the index of the application, and project links with
 * the paths of the same project. A standalone note has no folder, so its
 * relative links have no target to compare.
 */
async function checkLinks(
	backup: BackupFile,
	findings: Findings,
	pause: VerifyOptions['pause']
): Promise<void> {
	findings.start('links');
	const files = backup.drafts.map((draft): FileItem => ({ ...draft, dirty: false }));
	const index = new WikiLinkIndex(
		() => files,
		() => []
	);
	const paths = new Map<string, Set<string>>();
	const addPath = (projectId: string | undefined, path: string | undefined) => {
		if (!projectId || !path) return;
		const known = paths.get(projectId);
		if (known) known.add(path);
		else paths.set(projectId, new Set([path]));
	};
	for (const draft of backup.drafts) addPath(draft.projectId, draft.relativePath);
	for (const asset of backup.projectAssets ?? []) addPath(asset.projectId, asset.path);

	for (let position = 0; position < files.length; position++) {
		if (position > 0 && position % 32 === 0) await pause?.();
		const file = files[position]!;
		const kind = documentKindForFile(file);
		if (kind !== 'note' && kind !== 'presentation') continue;
		let links = 0;
		let images = 0;
		if (kind === 'note')
			for (const target of extractWikiLinkTargets(file.content))
				if (index.candidates(target, file.id).length === 0) links++;
		if (file.projectId && file.relativePath) {
			const known = paths.get(file.projectId)!;
			for (const { source, image } of projectDestinations(file.content)) {
				if (source.startsWith('#') || source.startsWith('data:') || isExternalDestination(source))
					continue;
				const target = resolveProjectPath(file.relativePath, source);
				if (target && known.has(target)) continue;
				if (image) images++;
				else links++;
			}
		}
		for (const [code, count] of [
			['link-unresolved', links],
			['asset-unresolved', images]
		] as const)
			if (count)
				findings.add('links', 'warning', code, {
					collection: 'drafts',
					position: position + 1,
					...(count > 1 ? { count } : {})
				});
	}
}

async function checkPresentations(
	backup: BackupFile,
	findings: Findings,
	pause: VerifyOptions['pause']
): Promise<void> {
	findings.start('presentations');
	const decks = backup.drafts.flatMap((draft, index) =>
		documentKindForFile(draft) === 'presentation' ? [{ content: draft.content, index }] : []
	);
	if (!decks.length) return;
	const { parsePresentation } = await import('../presentation/model');
	for (const { content, index } of decks) {
		await pause?.();
		try {
			parsePresentation(content);
		} catch {
			findings.add('presentations', 'warning', 'presentation-invalid', {
				collection: 'drafts',
				position: index + 1
			});
		}
	}
}

/** Verifies the bytes of one backup file. The bytes are not changed. */
export async function verifyBackup(
	bytes: Uint8Array,
	options: VerifyOptions
): Promise<BackupVerifyReport> {
	const findings = new Findings();
	const source: BackupVerifyReport['source'] = {
		bytes: bytes.byteLength,
		sha256: canHash() ? await sha256Hex(bytes) : null,
		encrypted: false
	};
	const finish = (backup: BackupVerifyReport['backup'] = null) =>
		findings.report({ source, backup }, options.environment, options.now ?? Date.now());
	const stop = (check: VerifyCheck, code: VerifyIssueCode) => {
		findings.add(check, 'error', code);
		return finish();
	};

	if (bytes.byteLength > IMPORT_LIMITS.maxBatchBytes) return stop('file', 'file-too-large');
	const decoded = decodeText(bytes);
	if ('code' in decoded) return stop('file', decoded.code);
	const outer = parseJson(decoded.text);
	if ('code' in outer) return stop('file', outer.code);
	findings.start('file');

	let raw = outer.value;
	if (isRecord(raw) && raw.format === undefined && 'ct' in raw && 'kdf' in raw) {
		source.encrypted = true;
		if (!isEncryptedEnvelope(raw)) return stop('encryption', 'invalid-envelope');
		if (!options.passphrase) return stop('encryption', 'passphrase-required');
		let text: string;
		try {
			text = await decryptString(raw, options.passphrase);
		} catch (error) {
			return stop(
				'encryption',
				error instanceof Error && 'code' in error && error.code === 'wrong-passphrase'
					? 'wrong-passphrase'
					: 'invalid-envelope'
			);
		}
		findings.start('encryption');
		const inner = parseJson(text);
		if ('code' in inner) return stop('schema', inner.code);
		raw = inner.value;
	}

	let backup: BackupFile;
	try {
		backup = validateBackupValue(raw).backup;
		findings.start('schema');
	} catch (error) {
		if (!(error instanceof BackupParseError)) throw error;
		findings.add('schema', 'error', error.code);
		// The integrity data can still name the damaged rows.
		if (isRecord(raw) && (error.code === 'invalid-rows' || error.code === 'invalid-structure'))
			await checkIntegrity(raw, findings, options.pause);
		return finish();
	}
	const integrity = await checkIntegrity(raw as Record<string, unknown>, findings, options.pause);
	checkReferences(backup, findings);
	await checkLinks(backup, findings, options.pause);
	await checkPresentations(backup, findings, options.pause);
	return finish({
		format: backup.format,
		schemaVersion: backup.schemaVersion,
		exportedAt: new Date(backup.exportedAt).toISOString(),
		integrity,
		counts: Object.fromEntries(
			BACKUP_COLLECTIONS.map((name) => [name, backup[name]?.length ?? 0])
		) as Record<BackupCollection, number>
	});
}
