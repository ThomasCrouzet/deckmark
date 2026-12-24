// SHA-256 integrity data of a portable backup.
//
// The data detects damage between an export and a restore. It is not a
// signature. A row hash uses the JSON text of the row, with each large payload
// replaced by the hash of that payload. A payload is thus hashed once, and a
// change of the JSON indentation does not change a hash.
// `docs/FORMAT-COMPATIBILITY.md` gives the algorithm for other readers.

import type { BackupFile, BackupIntegrity } from './backup-format';

export const INTEGRITY_VERSION = 1;

export const BACKUP_COLLECTIONS = [
	'drafts',
	'workspaces',
	'templates',
	'snippets',
	'projects',
	'projectAssets',
	'comments',
	'namedVersions'
] as const;

export type BackupCollection = (typeof BACKUP_COLLECTIONS)[number];

const PAYLOAD_FIELDS = ['content', 'code', 'data'] as const;
/** Rows hashed before the caller gets a turn on the main thread. */
const ROWS_PER_TURN = 32;

/** WebCrypto is absent on an insecure origin. A backup must still work there. */
export function canHash(): boolean {
	return typeof globalThis.crypto?.subtle?.digest === 'function';
}

export async function sha256Hex(value: string | Uint8Array): Promise<string> {
	const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
	const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function decodeBase64(value: string): Uint8Array | null {
	try {
		const binary = atob(value);
		const bytes = new Uint8Array(binary.length);
		for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
		return bytes;
	} catch {
		return null;
	}
}

export interface CollectionDigest {
	count: number;
	sha256: string;
	/** Payload hash of each row, in file order. Empty for rows without a payload. */
	payloads: string[];
}

export interface IntegrityOptions {
	/** Asset hashes that the caller took from the exact stored bytes. */
	assetHashes?: ReadonlyMap<string, string> | undefined;
	/** Runs between bounded groups of rows. It can throw to stop the work. */
	pause?: (() => Promise<void>) | undefined;
}

/** Hashes one collection. Damaged rows are accepted, so a check can name them. */
export async function digestCollection(
	name: BackupCollection,
	rows: readonly unknown[],
	options: IntegrityOptions = {}
): Promise<CollectionDigest> {
	const lines: string[] = [];
	const payloads: string[] = [];
	for (let index = 0; index < rows.length; index++) {
		if (index > 0 && index % ROWS_PER_TURN === 0) await options.pause?.();
		const row = rows[index];
		if (typeof row !== 'object' || row === null) {
			lines.push(JSON.stringify(row));
			payloads.push('');
			continue;
		}
		const copy: Record<string, unknown> = { ...row };
		let payload = '';
		for (const field of PAYLOAD_FIELDS) {
			const value = copy[field];
			if (typeof value !== 'string') continue;
			if (name === 'projectAssets') {
				payload =
					options.assetHashes?.get(String(copy.id)) ??
					(await sha256Hex(decodeBase64(value) ?? value));
			} else payload = await sha256Hex(value);
			copy[field] = payload;
		}
		lines.push(JSON.stringify(copy));
		payloads.push(payload);
	}
	return { count: rows.length, sha256: await sha256Hex(lines.join('\n')), payloads };
}

/** Hash that binds the header fields to the integrity data. */
export function integrityRoot(
	backup: { format?: unknown; schemaVersion?: unknown; exportedAt?: unknown },
	integrity: Pick<BackupIntegrity, 'collections' | 'documents' | 'assets'>
): Promise<string> {
	return sha256Hex(
		JSON.stringify([
			backup.format,
			backup.schemaVersion,
			backup.exportedAt,
			integrity.collections,
			integrity.documents,
			integrity.assets
		])
	);
}

export async function buildBackupIntegrity(
	backup: BackupFile,
	options: IntegrityOptions = {}
): Promise<BackupIntegrity> {
	const collections: BackupIntegrity['collections'] = {};
	const digests = new Map<BackupCollection, CollectionDigest>();
	for (const name of BACKUP_COLLECTIONS) {
		const digest = await digestCollection(name, backup[name] ?? [], options);
		digests.set(name, digest);
		collections[name] = { count: digest.count, sha256: digest.sha256 };
	}
	const entries = (name: 'drafts' | 'projectAssets') =>
		(backup[name] ?? []).map((row, index) => ({
			id: row.id,
			sha256: digests.get(name)!.payloads[index]!
		}));
	const data = { collections, documents: entries('drafts'), assets: entries('projectAssets') };
	return {
		version: INTEGRITY_VERSION,
		algorithm: 'SHA-256',
		...data,
		sha256: await integrityRoot(backup, data)
	};
}
