import Dexie, { type Table } from 'dexie';
import { t } from '#lib/i18n/index.js';
import type { DocumentKind } from './document-kind';
import { encodeDraftManifest } from './draft-manifest-key';
import { documentKind } from './document-kind';
import { notify } from './notify.svelte';
import { hashSnippetCode } from './snippet-hash';

export interface DraftRow {
	id: string;
	name: string;
	content: string;
	projectId?: string;
	relativePath?: string;
	createdAt: number;
	updatedAt: number;
	order: number;
	kind?: 'note' | 'presentation' | 'code' | 'image' | 'pdf';
	mime?: string;
	data?: string;
	origin?: 'created' | 'imported' | 'template';
	/** Linked original id for an explicit edit copy. */
	sourceFileId?: string;
	/** Whether the document is currently shown as an open tab. Missing means open for v4 data. */
	open?: boolean;
	/** Metadata index key maintained by the Dexie hooks. Do not write directly. */
	manifest?: string;
	/** Derived title, tags and targets index key. Maintained by the hooks. */
	metadata?: string;
}

/**
 * The ranges of one document that come from an agent (issue #1031). The row
 * stays on this device: no document, export or backup contains it. `hash`
 * names the exact text that the offsets belong to.
 */
export interface AgentMarksRow {
	draftId: string;
	hash: string;
	marks: {
		from: number;
		to: number;
		text: string;
		before: string;
		after: string;
	}[];
	updatedAt: number;
}

/**
 * Persists trash during the undo period. This prevents a close or crash from
 * leaving a draft row without a UI entry.
 */
export interface TrashedRow {
	id: string;
	file: DraftRow;
	order: number;
	trashedAt: number;
	/** Metadata-only startup projection. Do not write directly. */
	summary?: string;
}

/**
 * §6.8 - Workspaces / named sessions: saves a set of open files (and the active
 * tab) under a user-given name. Lets you juggle between distinct projects
 * ("Meeting notes", "Blog article", "Novel draft") without losing the context
 * of open tabs.
 *
 * `fileIds` is the order of the files as they appear in the sidebar at save
 * time. On restore, files open outside the workspace are closed (without trash
 * - straight close), and missing ones (deleted since) are silently ignored.
 */
export interface WorkspaceRow {
	id: string;
	name: string;
	fileIds: string[];
	activeId: string | null;
	createdAt: number;
	updatedAt: number;
}

/**
 * §2.4 - Local version history: timestamped snapshot of a draft's content.
 * Each version has its own ID. `draftId` finds a file's history.
 * `[draftId+createdAt]` sorts versions and supports purging old entries.
 */
export interface VersionRow {
	id: string;
	draftId: string;
	/** File name at snapshot time (the file may have been renamed since). */
	name: string;
	content: string;
	createdAt: number;
	/** Name that the user gave to this version. Absent for a regular version. */
	label?: string;
}

/**
 * §2.7 - Reusable document template. `builtin` distinguishes the provided
 * templates (meeting note, journal, todo) from user-created ones. Builtin
 * templates are (re)injected at boot and are not persisted twice - stable
 * `id` `builtin:<slug>` for idempotency.
 */
export interface TemplateRow {
	id: string;
	name: string;
	content: string;
	builtin: boolean;
	/** Intended document type. Absent in older backups; treat as a note. */
	kind?: DocumentKind;
	createdAt: number;
	updatedAt: number;
	/** Metadata index key maintained by the table hooks. Do not write directly. */
	manifest?: string;
	/** True while only the catalog metadata is resident. */
	contentDeferred?: boolean;
}

export interface CommentRow {
	id: string;
	draftId: string;
	quote: string;
	from: number;
	to: number;
	body: string;
	author: string;
	status: 'open' | 'resolved';
	createdAt: number;
	updatedAt: number;
}

/**
 * Reusable text or code snippet. The row stores the exact code bytes in
 * `code`. Search reads only the metadata fields.
 */
export interface SnippetRow {
	id: string;
	title: string;
	code: string;
	language: string;
	tags: string[];
	/** Optional free-form folder name. */
	folder?: string;
	/** Optional project scope. The project may be deleted later. */
	projectId?: string;
	favorite: boolean;
	createdAt: number;
	updatedAt: number;
	/** Duplicate-candidate index key. Do not write directly. */
	codeHash?: string;
	/** Metadata index key maintained by the table hooks. Do not write directly. */
	manifest?: string;
	/** True while only the catalog metadata is resident. */
	contentDeferred?: boolean;
}

export interface SemanticIndexRow {
	id: string;
	projectId: string | null;
	draftId: string;
	path: string;
	contentHash: string;
	/** Wide source identity. Reuse requires this exact revision, not contentHash alone. */
	sourceRevision?: string;
	modelId: string;
	/** Immutable identity of the training corpus or feature model version. */
	modelRevision?: string;
	vector: number[];
	chunks: Array<{ line: number; text: string }>;
	updatedAt: number;
}

export interface MetadataRow {
	key: string;
	value: string;
}

export interface ProjectRow {
	id: string;
	name: string;
	createdAt: number;
	updatedAt: number;
	/** A native registry identifier, never a grant supplied by imported data. */
	nativeRootId?: string;
}

export interface ProjectAssetRow {
	id: string;
	projectId: string;
	path: string;
	mime: string;
	data: Uint8Array;
	/** Durable byte length maintained by the table hooks. Do not write directly. */
	bytes?: number;
}

export const DISK_LINK_EPOCH_KEY = 'disk-link-epoch';
export const LEGACY_DISK_LINK_EPOCH = 'legacy';

function encodeTemplateManifest(row: TemplateRow): string {
	return JSON.stringify([
		1,
		row.id,
		row.name,
		row.builtin ? 1 : 0,
		row.kind ?? 'note',
		row.createdAt,
		row.updatedAt,
		row.content.length
	]);
}

function encodeSnippetManifest(row: SnippetRow): string {
	return JSON.stringify([
		1,
		row.id,
		row.title,
		row.language,
		row.tags,
		row.folder ?? '',
		row.projectId ?? '',
		row.favorite ? 1 : 0,
		row.createdAt,
		row.updatedAt,
		row.codeHash ?? ''
	]);
}

class MdshDB extends Dexie {
	drafts!: Table<DraftRow, string>;
	trashed!: Table<TrashedRow, string>;
	workspaces!: Table<WorkspaceRow, string>;
	versions!: Table<VersionRow, string>;
	templates!: Table<TemplateRow, string>;
	snippets!: Table<SnippetRow, string>;
	metadata!: Table<MetadataRow, string>;
	projects!: Table<ProjectRow, string>;
	projectAssets!: Table<ProjectAssetRow, string>;
	comments!: Table<CommentRow, string>;
	semanticIndex!: Table<SemanticIndexRow, string>;
	agentMarks!: Table<AgentMarksRow, string>;

	constructor() {
		super('mdsh');
		this.version(1).stores({
			drafts: 'id, updatedAt, order'
		});
		// v2: adds the `trashed` table - indexed by trashedAt to scan expired
		// entries at startup.
		this.version(2).stores({
			drafts: 'id, updatedAt, order',
			trashed: 'id, trashedAt'
		});
		// v3 (§6.8): adds the `workspaces` table - indexed by updatedAt
		// to sort sessions by recency on the UI side. No data migration needed
		// (new table).
		this.version(3).stores({
			drafts: 'id, updatedAt, order',
			trashed: 'id, trashedAt',
			workspaces: 'id, updatedAt'
		});
		// v4 (§2.4 / §2.7): `versions` (local history) and `templates`
		// (document templates) tables. New tables → no data migration.
		// `versions`: composite index `[draftId+createdAt]` to list/purge a
		// file's history by recency without a full scan.
		this.version(4).stores({
			drafts: 'id, updatedAt, order',
			trashed: 'id, trashedAt',
			workspaces: 'id, updatedAt',
			versions: 'id, draftId, createdAt, [draftId+createdAt]',
			templates: 'id, updatedAt'
		});
		// v5: stores the disk-link epoch in the main database. A replacement
		// restore rotates this value in the same transaction as the draft rows.
		// Records in the separate mdsh-fs database are usable only for this epoch.
		this.version(5).stores({
			drafts: 'id, updatedAt, order',
			trashed: 'id, trashedAt',
			workspaces: 'id, updatedAt',
			versions: 'id, draftId, createdAt, [draftId+createdAt]',
			templates: 'id, updatedAt',
			metadata: 'key'
		});
		this.version(6).stores({
			drafts: 'id, updatedAt, order, projectId, &[projectId+relativePath]',
			projects: 'id, updatedAt',
			projectAssets: 'id, projectId, &[projectId+path]'
		});
		// v7: editorial comments and reusable snippets. Both new tables need no
		// data migration. Snippet metadata supports search and duplicate checks.
		this.version(7).stores({
			comments: 'id, draftId, status, createdAt',
			snippets: 'id, updatedAt, favorite, projectId, folder, language'
		});
		// v8: optional local semantic index. Nothing is indexed until the user opts in.
		this.version(8).stores({
			semanticIndex: 'id, projectId, draftId'
		});
		// v9: metadata projection for the library. The index key holds metadata
		// only, so startup can read every draft row without its body. The upgrade
		// writes the key once for existing rows; later writes maintain it in the
		// same transaction through the hooks below.
		this.version(9)
			.stores({
				drafts: 'id, updatedAt, order, projectId, &[projectId+relativePath], manifest'
			})
			.upgrade((transaction) =>
				transaction
					.table<DraftRow>('drafts')
					.toCollection()
					.modify((row) => {
						row.manifest = encodeDraftManifest(row);
					})
			);
		// v10: derived title, tags and wiki targets for deferred closed bodies.
		// A second index keeps the compact manifest key small. The draft hook
		// updates both projections in the same write transaction.
		this.version(10)
			.stores({
				drafts: 'id, updatedAt, order, projectId, &[projectId+relativePath], manifest, metadata'
			})
			.upgrade((transaction) =>
				transaction
					.table<DraftRow>('drafts')
					.toCollection()
					.modify(() => {})
			);

		// v12: snippet duplicate candidates by code hash.
		this.version(12)
			.stores({
				snippets: 'id, updatedAt, favorite, projectId, folder, language, codeHash'
			})
			.upgrade((transaction) =>
				transaction
					.table<SnippetRow>('snippets')
					.toCollection()
					.modify((row) => {
						row.codeHash = hashSnippetCode(row.code);
					})
			);

		// v13: metadata-only trash startup and bounded expired-entry checks.
		this.version(13).stores({
			trashed: 'id, trashedAt, summary'
		});
		// v14: asset byte lengths live in the index so Settings can sum them
		// without reading every binary body.
		this.version(14)
			.stores({
				projectAssets: 'id, projectId, bytes, &[projectId+path]'
			})
			.upgrade((transaction) =>
				transaction
					.table<ProjectAssetRow>('projectAssets')
					.toCollection()
					.modify((row) => {
						row.bytes = row.data.byteLength;
					})
			);
		// v15: the template catalog reads a compact manifest. Legacy rows get
		// their kind and manifest key once, without a later stale rewrite.
		this.version(15)
			.stores({
				templates: 'id, updatedAt, manifest'
			})
			.upgrade((transaction) =>
				transaction
					.table<TemplateRow>('templates')
					.toCollection()
					.modify((row) => {
						row.kind ??= documentKind(row.content);
						row.manifest = encodeTemplateManifest(row);
					})
			);
		// v16: the snippet panel lists compact metadata and reads a code body
		// only for the selected item.
		this.version(16)
			.stores({
				snippets: 'id, updatedAt, favorite, projectId, folder, language, codeHash, manifest'
			})
			.upgrade((transaction) =>
				transaction
					.table<SnippetRow>('snippets')
					.toCollection()
					.modify((row) => {
						row.manifest = encodeSnippetManifest(row);
					})
			);
		// v17: project quota checks read indexed byte lengths instead of every
		// document body and binary asset row.
		this.version(17)
			.stores({
				projectAssets: 'id, projectId, bytes, [projectId+bytes], &[projectId+path]'
			})
			.upgrade((transaction) =>
				transaction
					.table<ProjectAssetRow>('projectAssets')
					.toCollection()
					.modify((row) => {
						row.bytes = row.data.byteLength;
					})
			);

		// v18: the manifest projection stores the decoded byte length of a typed
		// binary payload. A project capacity check can then count binary
		// documents with metadata only. The upgrade rewrites every key once.
		this.version(18)
			.stores({
				drafts: 'id, updatedAt, order, projectId, &[projectId+relativePath], manifest, metadata'
			})
			.upgrade((transaction) =>
				transaction
					.table<DraftRow>('drafts')
					.toCollection()
					.modify((row) => {
						row.manifest = encodeDraftManifest(row);
					})
			);

		// v19: a standalone draft with a binary payload, such as an edited copy
		// of a project image, now reports its payload length in the manifest.
		// The upgrade rewrites the keys of those rows only.
		this.version(19)
			.stores({
				drafts: 'id, updatedAt, order, projectId, &[projectId+relativePath], manifest, metadata'
			})
			.upgrade((transaction) =>
				transaction
					.table<DraftRow>('drafts')
					.filter((row) => Boolean(row.data) && !row.projectId)
					.modify((row) => {
						row.manifest = encodeDraftManifest(row);
					})
			);

		// v20: named versions. IndexedDB leaves a row without `label` out of the
		// compound index, so the index holds named rows only. The history list and
		// the pruning pass read names without a version body. Existing rows have no
		// name and need no rewrite.
		this.version(20).stores({
			versions: 'id, draftId, createdAt, [draftId+createdAt], [draftId+createdAt+label]'
		});
		// Agent marks live in their own table (issue #1031). Existing rows do not
		// change, and a document without agent text has no row.
		this.version(21).stores({ agentMarks: 'draftId' });

		this.projectAssets.hook('creating', (_primaryKey, row) => {
			row.bytes = row.data.byteLength;
		});
		this.projectAssets.hook('updating', (modifications, _primaryKey, row) => {
			const merged = { ...row, ...modifications } as ProjectAssetRow;
			return merged.data ? { bytes: merged.data.byteLength } : {};
		});
		this.templates.hook('creating', (_primaryKey, row) => {
			row.kind ??= documentKind(row.content);
			row.manifest = encodeTemplateManifest(row);
		});
		this.templates.hook('updating', (modifications, _primaryKey, row) => {
			const merged = { ...row, ...modifications } as TemplateRow;
			merged.kind ??= documentKind(merged.content);
			return { kind: merged.kind, manifest: encodeTemplateManifest(merged) };
		});

		// Dexie calls this one time in the life of a database, in its creation
		// transaction. An upgrade, a deletion or a restore does not repeat it.
		this.on('populate', () => {
			this.createdHere = true;
		});
		// A newer tab holds an upgraded schema. Keep this connection open until
		// pending drafts flush, then close it and ask the user to reload. Return
		// false to stop the Dexie default handler that closes before the flush.
		this.on('versionchange', () => {
			void this.handleVersionChange();
			return false;
		});
		// This tab opened a newer schema while another tab still holds the old
		// connection. Explain why the upgrade waits.
		this.on('blocked', () => {
			notify.error(t('storage.upgradeBlocked'), { key: 'db-upgrade-blocked' });
			return false;
		});
	}

	/** True when this page created the database. No earlier visit left a library here. */
	createdHere = false;
	private versionChangePending = false;

	private async handleVersionChange(): Promise<void> {
		if (this.versionChangePending) return;
		this.versionChangePending = true;
		try {
			if (flushBeforeVersionChange) await flushBeforeVersionChange();
		} catch {
			// A failed flush must not block the upgrade forever.
		}
		this.close({ disableAutoOpen: true });
		notify.actionable(t('storage.newerVersion'), {
			label: t('pwa.reload'),
			run: () => window.location.reload()
		});
	}
}

export const db = new MdshDB();

type VersionChangeFlush = () => Promise<void>;
let flushBeforeVersionChange: VersionChangeFlush | null = null;

/** Registers the durability barrier that runs before a versionchange closes. */
export function setVersionChangeFlush(handler: VersionChangeFlush): void {
	flushBeforeVersionChange = handler;
}

export function newId(): string {
	// `crypto.randomUUID()` is available in all target browsers (Chrome 92+,
	// Firefox 95+, Safari 15.4+) and guarantees uniqueness - unlike a
	// `Date.now()+Math.random()` which can collide under heavy concurrent
	// creation (multi-file from launchQueue, share_target, multi-file drop).
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return crypto.randomUUID();
	}
	// Fallback for an old test environment / SSR - unlikely but keeps the contract.
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Returns the current epoch for records in the separate disk-link database. */
export async function getDiskLinkEpoch(): Promise<string> {
	return db.transaction('rw', db.metadata, async () => {
		const current = await db.metadata.get(DISK_LINK_EPOCH_KEY);
		if (current) return current.value;
		await db.metadata.put({ key: DISK_LINK_EPOCH_KEY, value: LEGACY_DISK_LINK_EPOCH });
		return LEGACY_DISK_LINK_EPOCH;
	});
}
