// Portable backup format: types, limits and hostile-input validation.
//
// This module has no storage, DOM or store dependency. The application and the
// command-line interface use the same reader, so both refuse the same files.

import type {
	CommentRow,
	DraftRow,
	ProjectRow,
	SnippetRow,
	TemplateRow,
	VersionRow,
	WorkspaceRow
} from '../db';
import { BACKUP_LIMITS, IMPORT_LIMITS, MAX_IMAGE_BYTES } from '../config';
import { isEncryptedEnvelope } from '../crypto';
import { t, type MessageKey } from '#lib/i18n/index.js';
import { validateMarkdownContent } from '../import-limits';
import { imageMime, pathKey, projectPath } from '../project-paths';
import { MAX_SNIPPETS, normalizeSnippetRow, validSnippetRow } from '../snippets';
import { normalizeVersionLabel } from '../version-label';

export const BACKUP_FORMAT = 'mdsh-backup';
export const BACKUP_SCHEMA_VERSION = 2;

export const PROJECT_BACKUP_LIMITS = {
	maxProjects: IMPORT_LIMITS.maxFiles,
	maxAssets: 1300,
	maxAssetBytesTotal: IMPORT_LIMITS.maxBatchBytes
} as const;
export interface BackupFile {
	format: typeof BACKUP_FORMAT;
	schemaVersion: number;
	exportedAt: number;
	drafts: DraftRow[];
	workspaces: WorkspaceRow[];
	templates: TemplateRow[];
	/**
	 * Reusable snippets. Older files omit this optional collection. New files
	 * keep the schema 2 envelope so an older build can still restore the other
	 * collections.
	 */
	snippets?: SnippetRow[];
	/** Schema 2 portable projects. Schema 1 fixtures omit this collection. */
	projects?: BackupProject[];
	/** Schema 2 assets use bounded base64 instead of IndexedDB binary values. */
	projectAssets?: BackupProjectAsset[];
	/** Editorial comments. Older backups omit this collection. */
	comments?: CommentRow[];
	/**
	 * Named versions of the drafts in this file. The writer omits an empty
	 * collection. An older build ignores the collection and restores the rest.
	 */
	namedVersions?: VersionRow[];
	/** Hashes and counts of the collections. Older backups omit them. */
	integrity?: BackupIntegrity;
}

/**
 * Optional integrity data. An older build ignores it. It detects damage. It is
 * not a signature, so it does not prove who made the file.
 * `docs/FORMAT-COMPATIBILITY.md` gives the exact algorithm.
 */
export interface BackupIntegrity {
	version: 1;
	algorithm: 'SHA-256';
	collections: Record<string, { count: number; sha256: string }>;
	documents: Array<{ id: string; sha256: string }>;
	assets: Array<{ id: string; sha256: string }>;
	/** Hash of the header fields and of the integrity data above. */
	sha256: string;
}

export type BackupProject = Omit<ProjectRow, 'nativeRootId'>;

export interface BackupProjectAsset {
	id: string;
	projectId: string;
	path: string;
	mime: string;
	data: string;
}

/** Backups already validated by `parseBackupWithReport`, including large restores. */
export const validatedBackups = new WeakSet<object>();

/** Number of entries rejected per collection during the parse (corrupted rows filtered out). */
export interface BackupSkipped {
	drafts: number;
	workspaces: number;
	templates: number;
	snippets: number;
	projects: number;
	projectAssets: number;
	comments?: number;
	namedVersions?: number;
}

/** Result of `parseBackup`: the valid backup + the count of rejected rows. */
export interface ParsedBackup {
	backup: BackupFile;
	skipped: BackupSkipped;
}

export type BackupErrorCode =
	| 'invalid-json'
	| 'not-a-backup'
	| 'invalid-schema'
	| 'unsupported-schema'
	| 'invalid-rows'
	| 'invalid-structure'
	| 'limit-exceeded';

/** Parsing/validation error of a backup file (actionable FR message). */
export class BackupParseError extends Error {
	constructor(
		message: string,
		/** Stable cause for scripts and verification reports. */
		readonly code: BackupErrorCode = 'invalid-structure'
	) {
		super(message);
		this.name = 'BackupParseError';
	}
}

const MIB = 1024 * 1024;

/** Size in MiB with one decimal, for the limit messages. */
export function mib(bytes: number): string {
	return (bytes / MIB).toFixed(1);
}

/** The title of a stored row, when the row has one. */
export function rowTitle(row: unknown): string | null {
	if (typeof row !== 'object' || row === null) return null;
	const { name, title } = row as { name?: unknown; title?: unknown };
	const value = typeof name === 'string' ? name : typeof title === 'string' ? title : '';
	return value.length > 0 ? value : null;
}

function isObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function validTimestamp(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 8.64e15;
}

export function normalizeDraft(draft: DraftRow): DraftRow {
	return {
		id: draft.id,
		name: draft.name,
		content: draft.content,
		...(draft.projectId === undefined ? {} : { projectId: draft.projectId }),
		...(draft.relativePath === undefined ? {} : { relativePath: draft.relativePath }),
		...(draft.origin === undefined ? {} : { origin: draft.origin }),
		...(draft.kind === undefined ? {} : { kind: draft.kind }),
		...(draft.mime === undefined ? {} : { mime: draft.mime }),
		...(draft.data === undefined ? {} : { data: draft.data }),
		createdAt: draft.createdAt,
		updatedAt: draft.updatedAt,
		order: draft.order,
		...(draft.open === undefined ? {} : { open: draft.open })
	};
}

export function normalizeProject(project: ProjectRow): BackupProject {
	return {
		id: project.id,
		name: project.name,
		createdAt: project.createdAt,
		updatedAt: project.updatedAt
	};
}

export function base64ToBytes(value: string): Uint8Array {
	if (value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
		throw new BackupParseError(t('backup.notMdshBackup'));
	}
	let binary: string;
	try {
		binary = atob(value);
	} catch {
		throw new BackupParseError(t('backup.notMdshBackup'));
	}
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
	return bytes;
}

export function validDraft(v: unknown): v is DraftRow {
	if (!isObject(v)) return false;
	return (
		typeof v.id === 'string' &&
		v.id.length > 0 &&
		typeof v.name === 'string' &&
		typeof v.content === 'string' &&
		validTimestamp(v.createdAt) &&
		validTimestamp(v.updatedAt) &&
		typeof v.order === 'number' &&
		Number.isFinite(v.order) &&
		(v.open === undefined || typeof v.open === 'boolean') &&
		(v.projectId === undefined || (typeof v.projectId === 'string' && v.projectId.length > 0)) &&
		(v.relativePath === undefined ||
			(typeof v.relativePath === 'string' && v.relativePath.length > 0)) &&
		(v.origin === undefined ||
			v.origin === 'created' ||
			v.origin === 'imported' ||
			v.origin === 'template') &&
		(v.kind === undefined ||
			v.kind === 'note' ||
			v.kind === 'presentation' ||
			v.kind === 'code' ||
			v.kind === 'image' ||
			v.kind === 'pdf') &&
		(v.mime === undefined || typeof v.mime === 'string') &&
		(v.data === undefined || typeof v.data === 'string') &&
		(v.projectId === undefined) === (v.relativePath === undefined)
	);
}

export function validComment(v: unknown): v is CommentRow {
	if (!isObject(v)) return false;
	return (
		typeof v.id === 'string' &&
		v.id.length > 0 &&
		typeof v.draftId === 'string' &&
		v.draftId.length > 0 &&
		typeof v.quote === 'string' &&
		typeof v.body === 'string' &&
		typeof v.author === 'string' &&
		(v.status === 'open' || v.status === 'resolved') &&
		typeof v.from === 'number' &&
		Number.isFinite(v.from) &&
		typeof v.to === 'number' &&
		Number.isFinite(v.to) &&
		validTimestamp(v.createdAt) &&
		validTimestamp(v.updatedAt)
	);
}

export function validNamedVersion(v: unknown): v is VersionRow & { label: string } {
	if (!isObject(v)) return false;
	return (
		typeof v.id === 'string' &&
		v.id.length > 0 &&
		typeof v.draftId === 'string' &&
		v.draftId.length > 0 &&
		typeof v.name === 'string' &&
		typeof v.content === 'string' &&
		typeof v.label === 'string' &&
		normalizeVersionLabel(v.label) === v.label &&
		validTimestamp(v.createdAt)
	);
}

export function normalizeNamedVersion(row: VersionRow & { label: string }): VersionRow {
	return {
		id: row.id,
		draftId: row.draftId,
		name: row.name,
		content: row.content,
		createdAt: row.createdAt,
		label: row.label
	};
}

/** Names the document and the version, so a limit message identifies the row. */
export function namedVersionTitle(row: VersionRow): string {
	return `${row.name} (${row.label})`;
}

export function validProject(v: unknown): v is BackupProject {
	if (!isObject(v)) return false;
	return (
		typeof v.id === 'string' &&
		v.id.length > 0 &&
		typeof v.name === 'string' &&
		v.name.length > 0 &&
		validTimestamp(v.createdAt) &&
		validTimestamp(v.updatedAt)
	);
}

function validProjectAsset(v: unknown): v is BackupProjectAsset {
	if (!isObject(v)) return false;
	return (
		typeof v.id === 'string' &&
		v.id.length > 0 &&
		typeof v.projectId === 'string' &&
		v.projectId.length > 0 &&
		typeof v.path === 'string' &&
		v.path.length > 0 &&
		typeof v.mime === 'string' &&
		(v.mime.startsWith('image/') || v.mime === 'application/octet-stream') &&
		v.mime.length <= 128 &&
		typeof v.data === 'string'
	);
}

export function validWorkspace(v: unknown): v is WorkspaceRow {
	if (!isObject(v)) return false;
	return (
		typeof v.id === 'string' &&
		v.id.length > 0 &&
		typeof v.name === 'string' &&
		Array.isArray(v.fileIds) &&
		v.fileIds.length <= BACKUP_LIMITS.maxWorkspaceReferences &&
		v.fileIds.every((x) => typeof x === 'string' && x.length > 0) &&
		new Set(v.fileIds).size === v.fileIds.length &&
		(v.activeId === null || (typeof v.activeId === 'string' && v.fileIds.includes(v.activeId))) &&
		validTimestamp(v.createdAt) &&
		validTimestamp(v.updatedAt)
	);
}

export function validTemplate(v: unknown): v is TemplateRow {
	if (!isObject(v)) return false;
	return (
		typeof v.id === 'string' &&
		v.id.length > 0 &&
		typeof v.name === 'string' &&
		typeof v.content === 'string' &&
		typeof v.builtin === 'boolean' &&
		(v.kind === undefined || v.kind === 'note' || v.kind === 'presentation') &&
		validTimestamp(v.createdAt) &&
		validTimestamp(v.updatedAt)
	);
}

/**
 * Parses + validates a backup file and reports the rejected rows.
 * The envelope, every required collection and every row must be valid.
 * Invalid or duplicate rows reject the entire restore before any mutation.
 *
 * @throws {BackupParseError} invalid JSON, unexpected format, or future version.
 */
export function parseBackupWithReport(json: string): ParsedBackup {
	assertBackupTextSize(json);
	let raw: unknown;
	try {
		raw = JSON.parse(json);
	} catch {
		throw new BackupParseError(t('backup.invalidJson'), 'invalid-json');
	}
	return validateBackupValue(raw);
}

/** Validates a generated or imported backup value without a second JSON parse. */
export interface BackupValidationOptions {
	/**
	 * Exact byte lengths of Base64 payloads that this build produced. A value
	 * for an asset skips the decode that hostile imported input still needs.
	 */
	assetBytes?: ReadonlyMap<string, number>;
}

export function validateBackupValue(raw: unknown, trusted?: BackupValidationOptions): ParsedBackup {
	if (!isObject(raw) || raw.format !== BACKUP_FORMAT) {
		throw new BackupParseError(t('backup.notMdshBackup'), 'not-a-backup');
	}
	const schemaVersion = raw.schemaVersion;
	// Rejects missing, non-integer (3.5), null or negative versions
	// - symptoms of a corrupted or tampered-with file.
	if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion) || schemaVersion < 1) {
		throw new BackupParseError(t('backup.invalidSchema'), 'invalid-schema');
	}
	if (schemaVersion > BACKUP_SCHEMA_VERSION) {
		throw new BackupParseError(
			t('backup.futureVersion', { version: schemaVersion }),
			'unsupported-schema'
		);
	}
	if (
		!Array.isArray(raw.drafts) ||
		!Array.isArray(raw.workspaces) ||
		!Array.isArray(raw.templates) ||
		(raw.snippets !== undefined && !Array.isArray(raw.snippets)) ||
		(schemaVersion >= 2 && (!Array.isArray(raw.projects) || !Array.isArray(raw.projectAssets)))
	) {
		throw new BackupParseError(t('backup.notMdshBackup'));
	}
	if (!validTimestamp(raw.exportedAt)) {
		throw new BackupParseError(t('backup.notMdshBackup'));
	}
	if (
		raw.drafts.length + raw.templates.length > BACKUP_LIMITS.maxDocuments ||
		raw.workspaces.length > BACKUP_LIMITS.maxWorkspaces ||
		(Array.isArray(raw.snippets) && raw.snippets.length > MAX_SNIPPETS) ||
		(schemaVersion >= 2 &&
			(raw.projects as unknown[]).length > PROJECT_BACKUP_LIMITS.maxProjects) ||
		(schemaVersion >= 2 &&
			(raw.projectAssets as unknown[]).length > PROJECT_BACKUP_LIMITS.maxAssets)
	)
		throw new BackupParseError(t('backup.tooLarge'), 'limit-exceeded');
	const draftRows = raw.drafts.filter(validDraft);
	const workspaceRows = raw.workspaces.filter(validWorkspace);
	const templateRows = raw.templates.filter(validTemplate);
	const snippetRows = Array.isArray(raw.snippets) ? raw.snippets.filter(validSnippetRow) : [];
	const projectRows = schemaVersion >= 2 ? (raw.projects as unknown[]).filter(validProject) : [];
	const assetRows =
		schemaVersion >= 2 ? (raw.projectAssets as unknown[]).filter(validProjectAsset) : [];
	const commentRows =
		raw.comments === undefined
			? []
			: Array.isArray(raw.comments)
				? raw.comments.filter(validComment)
				: null;
	if (commentRows === null) throw new BackupParseError(t('backup.notMdshBackup'));
	if (raw.namedVersions !== undefined && !Array.isArray(raw.namedVersions))
		throw new BackupParseError(t('backup.notMdshBackup'));
	const rawNamed: unknown[] = raw.namedVersions ?? [];
	const namedVersions = rawNamed.filter(validNamedVersion).map(normalizeNamedVersion);
	const skipped = {
		drafts: raw.drafts.length - draftRows.length,
		workspaces: raw.workspaces.length - workspaceRows.length,
		templates: raw.templates.length - templateRows.length,
		snippets: Array.isArray(raw.snippets) ? raw.snippets.length - snippetRows.length : 0,
		projects: schemaVersion >= 2 ? (raw.projects as unknown[]).length - projectRows.length : 0,
		projectAssets:
			schemaVersion >= 2 ? (raw.projectAssets as unknown[]).length - assetRows.length : 0,
		comments:
			raw.comments === undefined ? 0 : (raw.comments as unknown[]).length - commentRows.length,
		namedVersions: rawNamed.length - namedVersions.length
	};
	const invalidCount =
		skipped.drafts +
		skipped.workspaces +
		skipped.templates +
		skipped.snippets +
		skipped.projects +
		skipped.projectAssets +
		(skipped.comments ?? 0) +
		skipped.namedVersions;
	if (invalidCount > 0) {
		// Name the count and the first invalid entry. The file is a backup with
		// damaged rows, not a file of an other type.
		// The message names the item kind in the user language and counts
		// positions from 1.
		const sections: Array<[MessageKey, unknown, (row: unknown) => boolean]> = [
			['backup.itemDocument', raw.drafts, validDraft],
			['backup.itemWorkspace', raw.workspaces, validWorkspace],
			['backup.itemTemplate', raw.templates, validTemplate],
			['backup.itemSnippet', raw.snippets, validSnippetRow],
			['backup.itemProject', schemaVersion >= 2 ? raw.projects : [], validProject],
			['backup.itemProjectAsset', schemaVersion >= 2 ? raw.projectAssets : [], validProjectAsset],
			['backup.itemComment', raw.comments, validComment],
			['backup.itemNamedVersion', rawNamed, validNamedVersion]
		];
		let entry = '';
		for (const [section, rows, valid] of sections) {
			if (!Array.isArray(rows)) continue;
			const index = rows.findIndex((row) => !valid(row));
			if (index === -1) continue;
			const title = rowTitle(rows[index]);
			const item = { kind: t(section), position: index + 1 };
			entry = title
				? t('backup.invalidItemTitled', { ...item, title })
				: t('backup.invalidItem', item);
			break;
		}
		throw new BackupParseError(
			t('backup.invalidRows', { count: invalidCount, entry }),
			'invalid-rows'
		);
	}
	const drafts = draftRows.map(normalizeDraft);
	const workspaces = workspaceRows.map((workspace) => ({
		id: workspace.id,
		name: workspace.name,
		fileIds: [...workspace.fileIds],
		activeId: workspace.activeId,
		createdAt: workspace.createdAt,
		updatedAt: workspace.updatedAt
	}));
	const templates = templateRows.map((template) => ({
		id: template.id,
		name: template.name,
		content: template.content,
		builtin: template.builtin,
		...(template.kind ? { kind: template.kind } : {}),
		createdAt: template.createdAt,
		updatedAt: template.updatedAt
	}));
	const snippets = snippetRows.map(normalizeSnippetRow);
	const projects = projectRows.map((project) => normalizeProject(project));
	const projectAssets = assetRows.map((asset) => ({
		id: asset.id,
		projectId: asset.projectId,
		path: asset.path,
		mime: asset.mime,
		data: asset.data
	}));
	if (
		workspaces.reduce((total, workspace) => total + workspace.fileIds.length, 0) >
		BACKUP_LIMITS.maxTotalWorkspaceReferences
	)
		throw new BackupParseError(t('backup.tooLarge'), 'limit-exceeded');
	let contentBytes = 0;
	const texts = [
		...drafts,
		...templates,
		...namedVersions.map((row) => ({ name: namedVersionTitle(row), content: row.content }))
	];
	for (const row of texts) {
		const size = new TextEncoder().encode(row.content).byteLength;
		contentBytes += size;
		if (size > IMPORT_LIMITS.maxFileBytes)
			throw new BackupParseError(
				t('backup.documentTooLarge', { title: row.name, size: mib(size) }),
				'limit-exceeded'
			);
		if (contentBytes > IMPORT_LIMITS.maxBatchBytes)
			throw new BackupParseError(
				t('backup.totalTooLarge', { title: row.name, size: mib(contentBytes) }),
				'limit-exceeded'
			);
		try {
			validateMarkdownContent(row.content);
		} catch {
			throw new BackupParseError(t('backup.binaryDocument', { title: row.name }));
		}
	}
	for (const snippet of snippets) {
		const size = new TextEncoder().encode(snippet.code).byteLength;
		contentBytes += size;
		if (size > IMPORT_LIMITS.maxFileBytes || contentBytes > IMPORT_LIMITS.maxBatchBytes)
			throw new BackupParseError(t('backup.tooLarge'), 'limit-exceeded');
	}
	for (const rows of [drafts, workspaces, templates, snippets, commentRows, namedVersions]) {
		if (new Set(rows.map((row) => row.id)).size !== rows.length) {
			throw new BackupParseError(t('backup.notMdshBackup'));
		}
	}
	const draftIds = new Set(drafts.map((draft) => draft.id));
	if (namedVersions.some((row) => !draftIds.has(row.draftId)))
		throw new BackupParseError(t('backup.notMdshBackup'));
	if (
		new Set(projects.map((project) => project.id)).size !== projects.length ||
		new Set(projectAssets.map((asset) => asset.id)).size !== projectAssets.length
	) {
		throw new BackupParseError(t('backup.notMdshBackup'));
	}
	const projectIds = new Set(projects.map((project) => project.id));
	const projectPaths = new Set<string>();
	for (const draft of drafts) {
		if (!draft.projectId || !draft.relativePath) continue;
		if (!projectIds.has(draft.projectId)) throw new BackupParseError(t('backup.notMdshBackup'));
		let normalized: string;
		try {
			normalized = projectPath(draft.relativePath);
		} catch {
			throw new BackupParseError(t('backup.notMdshBackup'));
		}
		if (normalized !== draft.relativePath) throw new BackupParseError(t('backup.notMdshBackup'));
		const key = `${draft.projectId}\0${pathKey(normalized)}`;
		if (projectPaths.has(key)) throw new BackupParseError(t('backup.notMdshBackup'));
		projectPaths.add(key);
	}
	let assetBytes = 0;
	for (const asset of projectAssets) {
		if (!projectIds.has(asset.projectId)) throw new BackupParseError(t('backup.notMdshBackup'));
		let normalized: string;
		try {
			normalized = projectPath(asset.path);
		} catch {
			throw new BackupParseError(t('backup.notMdshBackup'));
		}
		if (normalized !== asset.path) throw new BackupParseError(t('backup.notMdshBackup'));
		const key = `${asset.projectId}\0${pathKey(normalized)}`;
		if (projectPaths.has(key)) throw new BackupParseError(t('backup.notMdshBackup'));
		projectPaths.add(key);
		const maximum =
			asset.mime.startsWith('image/') || imageMime(asset.path)
				? MAX_IMAGE_BYTES
				: IMPORT_LIMITS.maxFileBytes;
		if (asset.data.length > Math.ceil(maximum / 3) * 4)
			throw new BackupParseError(t('backup.tooLarge'), 'limit-exceeded');
		const size = trusted?.assetBytes?.get(asset.id) ?? base64ToBytes(asset.data).byteLength;
		assetBytes += size;
		if (size > maximum || assetBytes > PROJECT_BACKUP_LIMITS.maxAssetBytesTotal) {
			throw new BackupParseError(t('backup.tooLarge'), 'limit-exceeded');
		}
	}
	const backup: BackupFile = {
		format: BACKUP_FORMAT,
		schemaVersion,
		exportedAt: raw.exportedAt,
		drafts,
		workspaces,
		templates,
		...(raw.snippets === undefined ? {} : { snippets }),
		projects,
		projectAssets,
		comments: commentRows,
		...(namedVersions.length ? { namedVersions } : {})
	};
	validatedBackups.add(backup);
	return { backup, skipped };
}

/**
 * Parses + validates a backup file (without the rejection count - cf.
 * `parseBackupWithReport` when the number of corrupted entries matters).
 *
 * @throws {BackupParseError} invalid JSON, unexpected format, or future version.
 */
export function parseBackup(json: string): BackupFile {
	return parseBackupWithReport(json).backup;
}

export function assertBackupTextSize(text: string): void {
	if (
		text.length > IMPORT_LIMITS.maxBatchBytes ||
		new TextEncoder().encode(text).byteLength > IMPORT_LIMITS.maxBatchBytes
	)
		throw new BackupParseError(t('backup.tooLarge'), 'limit-exceeded');
}

/** §2.8 - Detects whether a backup text is an encrypted envelope. */
export function isEncryptedBackup(text: string): boolean {
	assertBackupTextSize(text);
	try {
		return isEncryptedEnvelope(JSON.parse(text));
	} catch {
		return false;
	}
}
