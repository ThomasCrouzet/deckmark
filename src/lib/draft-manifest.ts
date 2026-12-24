// Reads the draft metadata projection without loading document bodies.

import { db, type DraftRow } from './db';
import { DRAFT_CONTENT } from './config';
import { DOCUMENT_MEMORY, utf16Bytes } from './document-memory';
import type { FileItem } from './types';
import { DRAFT_MANIFEST_VERSION, type DraftManifest } from './draft-manifest-key';
import { decodeDraftMetadata, type DraftMetadata } from './draft-metadata';

/**
 * Returns one metadata row per draft, or `null` when the projection is not
 * complete. A caller that receives `null` must use the full-row load path.
 *
 * The index key cursor returns index keys and primary keys only. It never
 * reads `content` or binary `data` from the record.
 */
export async function readDraftManifests(): Promise<DraftManifest[] | null> {
	try {
		const expected = await db.drafts.count();
		const idb = db.backendDB();
		const manifests = await new Promise<DraftManifest[]>((resolve, reject) => {
			let transaction: IDBTransaction;
			try {
				transaction = idb.transaction('drafts', 'readonly');
			} catch (error) {
				reject(error);
				return;
			}
			const values: DraftManifest[] = [];
			const request = transaction.objectStore('drafts').index('manifest').openKeyCursor();
			request.onerror = () => reject(request.error);
			request.onsuccess = () => {
				const cursor = request.result;
				if (!cursor) return;
				const manifest = decodeDraftManifest(cursor.key);
				if (manifest) values.push(manifest);
				cursor.continue();
			};
			transaction.oncomplete = () => resolve(values);
			transaction.onerror = () => reject(transaction.error);
			transaction.onabort = () => reject(transaction.error);
		});
		return manifests.length === expected ? manifests : null;
	} catch {
		return null;
	}
}

/**
 * Reads the derived metadata projection without loading document bodies.
 * Returns null when the projection is incomplete; the caller then parses the
 * bodies it loads normally.
 */
export async function readDraftMetadata(): Promise<Map<string, DraftMetadata> | null> {
	try {
		const expected = await db.drafts.count();
		const idb = db.backendDB();
		const metadata = await new Promise<Map<string, DraftMetadata>>((resolve, reject) => {
			let transaction: IDBTransaction;
			try {
				transaction = idb.transaction('drafts', 'readonly');
			} catch (error) {
				reject(error);
				return;
			}
			const values = new Map<string, DraftMetadata>();
			const request = transaction.objectStore('drafts').index('metadata').openKeyCursor();
			request.onerror = () => reject(request.error);
			request.onsuccess = () => {
				const cursor = request.result;
				if (!cursor) return;
				const decoded = decodeDraftMetadata(cursor.key);
				if (decoded) values.set(decoded.id, decoded);
				cursor.continue();
			};
			transaction.oncomplete = () => resolve(values);
			transaction.onerror = () => reject(transaction.error);
			transaction.onabort = () => reject(transaction.error);
		});
		return metadata.size === expected ? metadata : null;
	} catch {
		return null;
	}
}

/** Parses an index key. Returns null for an unknown or damaged value. */
export function decodeDraftManifest(key: unknown): DraftManifest | null {
	if (typeof key !== 'string') return null;
	let value: unknown;
	try {
		value = JSON.parse(key);
	} catch {
		return null;
	}
	if (!Array.isArray(value) || (value.length !== 15 && value.length !== 16 && value.length !== 17))
		return null;
	const [
		version,
		id,
		name,
		projectId,
		relativePath,
		createdAt,
		updatedAt,
		order,
		kind,
		mime,
		origin,
		sourceFileId,
		open,
		contentLength,
		hasData
	] = value;
	const contentBytes = typeof value[15] === 'number' ? value[15] : contentLength;
	const binaryBytes = typeof value[16] === 'number' ? value[16] : 0;
	if (version !== 1 && version !== DRAFT_MANIFEST_VERSION) return null;
	if (
		typeof id !== 'string' ||
		typeof name !== 'string' ||
		typeof projectId !== 'string' ||
		typeof relativePath !== 'string' ||
		typeof createdAt !== 'number' ||
		typeof updatedAt !== 'number' ||
		typeof order !== 'number' ||
		typeof kind !== 'string' ||
		typeof mime !== 'string' ||
		typeof origin !== 'string' ||
		typeof sourceFileId !== 'string' ||
		(open !== 0 && open !== 1) ||
		typeof contentLength !== 'number' ||
		(hasData !== 0 && hasData !== 1)
	)
		return null;

	return {
		id,
		name,
		...(projectId ? { projectId } : {}),
		...(relativePath ? { relativePath } : {}),
		createdAt,
		updatedAt,
		order,
		...(kind ? { kind: kind as NonNullable<DraftRow['kind']> } : {}),
		...(mime ? { mime } : {}),
		...(origin ? { origin: origin as NonNullable<DraftRow['origin']> } : {}),
		...(sourceFileId ? { sourceFileId } : {}),
		open: open === 1,
		contentLength,
		contentBytes,
		binaryBytes,
		hasData: hasData === 1
	};
}

export function draftItemFromRow(row: DraftRow, linkedToDisk: boolean): FileItem {
	return {
		id: row.id,
		name: row.name,
		content: row.content,
		...(row.projectId ? { projectId: row.projectId, relativePath: row.relativePath } : {}),
		...(row.origin ? { origin: row.origin } : {}),
		...(row.sourceFileId ? { sourceFileId: row.sourceFileId } : {}),
		...(row.kind ? { kind: row.kind } : {}),
		...(row.mime ? { mime: row.mime } : {}),
		...(row.data ? { data: row.data } : {}),
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		dirty: false,
		linkedToDisk
	};
}

export function draftItemFromManifest(
	manifest: DraftManifest,
	linkedToDisk: boolean,
	derivedMetadata?: DraftMetadata
): FileItem {
	return {
		id: manifest.id,
		name: manifest.name,
		content: '',
		...(manifest.projectId
			? { projectId: manifest.projectId, relativePath: manifest.relativePath }
			: {}),
		...(manifest.origin ? { origin: manifest.origin } : {}),
		...(manifest.sourceFileId ? { sourceFileId: manifest.sourceFileId } : {}),
		...(manifest.kind ? { kind: manifest.kind } : {}),
		...(manifest.mime ? { mime: manifest.mime } : {}),
		createdAt: manifest.createdAt,
		updatedAt: manifest.updatedAt,
		dirty: false,
		linkedToDisk,
		...(derivedMetadata ? { derivedMetadata } : {}),
		contentDeferred: true
	};
}

/** Chooses the active open tab before any body is read. */
export function selectActiveManifestId(
	manifests: readonly DraftManifest[],
	preferredActiveId: string | null,
	fallbackActiveId: string | null
): string | null {
	const openIds = manifests
		.filter((manifest) => manifest.open)
		.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
		.map((manifest) => manifest.id);
	if (preferredActiveId && openIds.includes(preferredActiveId)) return preferredActiveId;
	if (fallbackActiveId && openIds.includes(fallbackActiveId)) return fallbackActiveId;
	return openIds[0] ?? null;
}

/**
 * Keeps the startup body budget bounded while preserving tab order. Only the
 * active open tab is read eagerly. Other open tabs stay deferred until the
 * user activates them. Closed bodies share the memory budget that the store
 * applies after the load, so startup never reads a body that it drops at once.
 */
export function selectInlineContentIds(
	manifests: readonly DraftManifest[],
	activeId: string | null = null
): Set<string> {
	const ids = new Set<string>();
	const active = activeId && manifests.find((manifest) => manifest.id === activeId);
	let used = 0;
	if (active) {
		ids.add(active.id);
		used = manifestBodyChars(active);
	}
	for (const manifest of [...manifests].sort(
		(a, b) => a.order - b.order || a.id.localeCompare(b.id)
	)) {
		if (manifest.open || manifest.id === activeId) continue;
		if (manifest.hasData) continue;
		if (manifest.contentLength > DRAFT_CONTENT.maxInlineChars) continue;
		if (utf16Bytes(used + manifest.contentLength) > DOCUMENT_MEMORY.closedBodyBytes) continue;
		ids.add(manifest.id);
		used += manifest.contentLength;
	}
	return ids;
}

/** Logical characters of the body that `bodyChars` counts for a loaded row. */
function manifestBodyChars(manifest: DraftManifest): number {
	if (!manifest.hasData) return manifest.contentLength;
	const mime = manifest.mime ?? 'application/octet-stream';
	const payload = Math.ceil(manifest.binaryBytes / 3) * 4;
	return manifest.contentLength + `data:${mime};base64,`.length + payload;
}
