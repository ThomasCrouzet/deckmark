import { IMPORT_LIMITS, MAX_IMAGE_BYTES } from './config';
import { ImportReadError, validateMarkdownContent } from './import-limits';
import { imageMime, pathKey, projectPath, relativeDestination } from './project-paths';
import {
	projectDestinations,
	projectLinkReport,
	rewriteProjectDestinations
} from './project-links';
import { rewriteWikiLinkTargets } from './wiki-links';
import { documentKindForFile, imageMimeForName, isBinaryDocument } from './document-kind';
import { decodeBinaryDataBytes } from './data-url';
import type { ProjectAssetRow } from './db';
import { checkAborted } from './abort';
type JSZipObject = import('jszip').JSZipObject;

/** Checks a text document and names it when it looks like a binary file. */
function validateDocumentText(content: string, path: string): void {
	try {
		validateMarkdownContent(content);
	} catch (error) {
		if (error instanceof ImportReadError && error.reason === 'binary')
			throw new ImportReadError('binary', path);
		throw error;
	}
}

export type ProjectFormatErrorCode =
	| 'manifest-document-missing'
	| 'manifest-format-unknown'
	| 'manifest-invalid'
	| 'manifest-json-invalid'
	| 'manifest-type-mismatch'
	| 'manifest-version-unsupported'
	| 'path-duplicate'
	| 'path-not-portable'
	| 'path-reserved';

/** A project that does not follow the format. The code is stable for scripts. */
export class ProjectFormatError extends Error {
	constructor(
		readonly code: ProjectFormatErrorCode,
		message: string
	) {
		super(message);
		this.name = 'ProjectFormatError';
	}
}

/** Compression progress for a bounded archive. */
export interface ZipProgress {
	phase: 'compress';
	completed: number;
	total: number;
	percent: number;
}
export type ZipProgressReporter = (progress: ZipProgress) => void;

/** Test-only pause that makes the archive yield points observable. */
async function profilePause(): Promise<void> {
	const value = (globalThis as { __MDSH_EXPORT_PIPELINE_DELAY_MS__?: unknown })
		.__MDSH_EXPORT_PIPELINE_DELAY_MS__;
	if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return;
	await new Promise<void>((resolve) => setTimeout(resolve, Math.min(500, Math.round(value))));
}

/** Local phase measure for the archive profile. */
function profilePhase(kind: string, phase: string): () => void {
	const start = performance.now();
	return () => {
		try {
			performance.measure('mdsh:export-profile', {
				start,
				end: performance.now(),
				detail: { kind, phase }
			});
		} catch {
			// A failed diagnostic must not change the archive.
		}
	};
}

import { PROJECT_SCALE_LIMITS, projectDocumentLimit } from './project-limits';

export const PROJECT_LIMITS = PROJECT_SCALE_LIMITS;
export interface ProjectDocumentInput {
	id?: string;
	relativePath: string;
	content: string;
	kind?: 'note' | 'presentation' | 'code' | 'image' | 'pdf';
	/** MIME recorded for a typed document. */
	mime?: string;
	/** Base64 data URL for an image or PDF document. */
	data?: string;
}
export interface ProjectAssetInput {
	path: string;
	mime: string;
	data: Uint8Array;
}
export interface ProjectInput {
	name: string;
	documents: ProjectDocumentInput[];
	assets: ProjectAssetInput[];
	/** Raw folder paths excluded before portable path validation. */
	skipped?: string[];
	/** True when the archive has a DeckMark manifest. Its names are final. */
	manifest?: boolean;
}

type ProjectDocumentKind = NonNullable<ProjectDocumentInput['kind']>;

interface ProjectManifestRole {
	kind: ProjectDocumentKind;
	mime?: string;
}

interface ParsedProjectManifest {
	name: string;
	documents: Map<string, ProjectManifestRole>;
}

export const PROJECT_MANIFEST_PATH = '.mdsh/project.json';
const TEXT_DOCUMENT_PATH = /\.(md|markdown|mdx|txt)$/i;
const PROJECT_MANIFEST_FORMAT = 'mdsh-project';
const PROJECT_MANIFEST_VERSION = 2;
const PROJECT_NAME_LENGTH = 200;
const PROJECT_MANIFEST_BYTES = 1024 * 1024;
// Bound the raw folder scan separately from the admitted entry budget. Ignored
// trees do not consume the budget, but the browser work stays finite.
const PROJECT_RAW_ENTRY_LIMIT = 100_000;
// Internal trees that never become project files.
const IGNORED_FOLDER_SEGMENTS = new Set(['.git', 'node_modules']);
// Vault metadata trees stay visible to vault detection when their path is safe.
const VAULT_INTERNAL_SEGMENTS = new Set(['.obsidian', '.trash']);
const DOCUMENT_KINDS = new Set<ProjectDocumentKind>([
	'note',
	'presentation',
	'code',
	'image',
	'pdf'
]);
// Media type with optional parameters. Control characters and spaces outside a
// parameter separator are refused before the value reaches the manifest.
const PROJECT_MIME_PATTERN =
	/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*(?:\s*;\s*[a-z0-9!#$&^_.+-]+=[a-z0-9!#$&^_.+-]+)*$/i;

/** Validates a retained document MIME. An absent value keeps the default. */
function projectMime(value: unknown): string | undefined {
	if (value === undefined) return undefined;
	if (
		typeof value !== 'string' ||
		value.length === 0 ||
		value.length > 200 ||
		!PROJECT_MIME_PATTERN.test(value)
	)
		throw new Error('Invalid project document type');
	return value;
}

/**
 * MIME of a typed image document. A document can be a BMP or an ICO image. A
 * project asset with these extensions stays a file without an image type.
 */
function imageDocumentMime(path: string): string {
	return imageMime(path) ?? imageMimeForName(path);
}

/** Returns the manifest type that the reader accepts at this path. */
export function archiveDocumentRole(
	path: string,
	kind: ProjectDocumentKind,
	mime: string | undefined
): ProjectManifestRole | null {
	if (kind === 'image') return mime && imageDocumentMime(path) === mime ? { kind, mime } : null;
	if (kind === 'pdf')
		return mime === 'application/pdf' && /\.pdf$/i.test(path) ? { kind, mime } : null;
	if (kind !== 'code' && !TEXT_DOCUMENT_PATH.test(path)) return null;
	const valid = mime && mime.length <= 200 && PROJECT_MIME_PATTERN.test(mime);
	return { kind, ...(valid ? { mime } : {}) };
}

/** Serializes the archive manifest. Notes without a type use schema 1. */
export function projectManifest(
	name: string,
	documents: readonly (ProjectManifestRole & { path: string })[]
): string {
	// The reader refuses a longer or empty name, so the writer shortens it.
	const portableName = name.slice(0, PROJECT_NAME_LENGTH);
	const header = {
		format: PROJECT_MANIFEST_FORMAT,
		schemaVersion: 1,
		name: portableName.trim() ? portableName : 'Project'
	};
	return JSON.stringify(
		documents.length ? { ...header, schemaVersion: PROJECT_MANIFEST_VERSION, documents } : header,
		null,
		2
	);
}

function isBinaryKind(kind: ProjectDocumentKind): boolean {
	return kind === 'image' || kind === 'pdf';
}

function bytesToDataUrl(mime: string, bytes: Uint8Array): string {
	let binary = '';
	for (let offset = 0; offset < bytes.length; offset += 32_768) {
		binary += String.fromCharCode(...bytes.subarray(offset, offset + 32_768));
	}
	return `data:${mime};base64,${btoa(binary)}`;
}

/** Checks a path and gives a format error, with the message of `projectPath`. */
function portablePath(value: string): string {
	try {
		return projectPath(value);
	} catch {
		throw new ProjectFormatError('path-not-portable', 'Invalid project path');
	}
}

/**
 * Parses `.mdsh/project.json`. Unknown fields are ignored, so that a later writer can
 * add optional data. A later schema version is refused.
 */
export function parseProjectManifest(text: string): ParsedProjectManifest {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		throw new ProjectFormatError('manifest-json-invalid', 'Invalid project manifest');
	}
	if (!value || typeof value !== 'object' || Array.isArray(value))
		throw new ProjectFormatError('manifest-invalid', 'Invalid project manifest');
	const manifest = value as Record<string, unknown>;
	if (manifest.format !== PROJECT_MANIFEST_FORMAT)
		throw new ProjectFormatError('manifest-format-unknown', 'Unknown project format');
	const version = manifest.schemaVersion;
	if (version !== 1 && version !== PROJECT_MANIFEST_VERSION)
		throw new ProjectFormatError(
			'manifest-version-unsupported',
			'Unsupported project manifest version'
		);
	if (
		typeof manifest.name !== 'string' ||
		manifest.name.trim().length === 0 ||
		manifest.name.length > PROJECT_NAME_LENGTH
	)
		throw new ProjectFormatError('manifest-invalid', 'Invalid project name');
	const documents = new Map<string, ProjectManifestRole>();
	if (version === 2) {
		if (!Array.isArray(manifest.documents))
			throw new ProjectFormatError('manifest-invalid', 'Invalid project manifest documents');
		for (const value of manifest.documents) {
			if (!value || typeof value !== 'object')
				throw new ProjectFormatError('manifest-invalid', 'Invalid project document entry');
			const entry = value as Record<string, unknown>;
			if (typeof entry.path !== 'string')
				throw new ProjectFormatError('manifest-invalid', 'Invalid project document path');
			const path = portablePath(entry.path);
			if (path.startsWith('.mdsh/'))
				throw new ProjectFormatError('path-reserved', 'Reserved project path');
			const kind = entry.kind as ProjectDocumentKind;
			if (!DOCUMENT_KINDS.has(kind))
				throw new ProjectFormatError('manifest-invalid', 'Invalid project document kind');
			const mime = projectMime(entry.mime);
			const key = pathKey(path);
			if (documents.has(key))
				throw new ProjectFormatError('path-duplicate', 'Duplicate project document path');
			if (isBinaryKind(kind)) {
				if (!mime)
					throw new ProjectFormatError('manifest-invalid', 'Missing project document type');
				if (kind === 'pdf' && mime !== 'application/pdf')
					throw new ProjectFormatError('manifest-invalid', 'Project PDF type does not match');
				if (kind === 'image' && !mime.startsWith('image/'))
					throw new ProjectFormatError('manifest-invalid', 'Project image type does not match');
			}
			documents.set(key, {
				kind,
				...(mime ? { mime } : {})
			});
		}
	}
	return { name: manifest.name, documents };
}

/** Check central-directory limits before the ZIP library builds its entry map. */
function checkZipDirectory(bytes: Uint8Array): void {
	if (bytes.length > PROJECT_LIMITS.maxBytes || bytes.length < 22)
		throw new Error('Invalid archive size');
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let end = bytes.length - 22;
	const minimum = Math.max(0, bytes.length - 65557);
	while (end >= minimum && view.getUint32(end, true) !== 0x06054b50) end--;
	if (end < minimum || end + 22 + view.getUint16(end + 20, true) !== bytes.length)
		throw new Error('Invalid ZIP directory');
	const count = view.getUint16(end + 10, true);
	if (
		view.getUint16(end + 4, true) ||
		view.getUint16(end + 6, true) ||
		count !== view.getUint16(end + 8, true) ||
		count > PROJECT_LIMITS.maxEntries
	)
		throw new Error('Archive entry limit');
	let cursor = view.getUint32(end + 16, true);
	const directorySize = view.getUint32(end + 12, true);
	if (cursor + directorySize !== end) throw new Error('Unsupported ZIP directory');
	let expanded = 0;
	const files = new Set<string>();
	const folders = new Map<string, Set<string>>();
	for (let index = 0; index < count; index++) {
		if (cursor + 46 > end || view.getUint32(cursor, true) !== 0x02014b50)
			throw new Error('Invalid ZIP entry');
		const flags = view.getUint16(cursor + 8, true);
		const method = view.getUint16(cursor + 10, true);
		const size = view.getUint32(cursor + 24, true);
		const nameSize = view.getUint16(cursor + 28, true);
		const extraSize = view.getUint16(cursor + 30, true);
		const commentSize = view.getUint16(cursor + 32, true);
		const next = cursor + 46 + nameSize + extraSize + commentSize;
		if (next > end || flags & 1 || ![0, 8].includes(method) || size > IMPORT_LIMITS.maxFileBytes)
			throw new Error('Unsupported ZIP entry');
		const name = new TextDecoder('utf-8', { fatal: true }).decode(
			bytes.subarray(cursor + 46, cursor + 46 + nameSize)
		);
		const path = portablePath(name.endsWith('/') ? name.slice(0, -1) : name);
		const key = pathKey(path);
		// Two spellings of one folder merge on extraction and hold no data. A
		// second file, or a file at the path of a folder, would lose data.
		const spellings = folders.get(key);
		if (name.endsWith('/')) {
			if (files.has(key) || spellings?.has(name))
				throw new ProjectFormatError('path-duplicate', 'Duplicate archive path');
			if (spellings) spellings.add(name);
			else folders.set(key, new Set([name]));
		} else {
			if (files.has(key) || spellings)
				throw new ProjectFormatError('path-duplicate', 'Duplicate archive path');
			files.add(key);
		}
		const mode = view.getUint32(cursor + 38, true) >>> 16;
		if ((mode & 0xf000) === 0xa000) throw new Error('Archive symlinks are not supported');
		expanded += size;
		if (expanded > PROJECT_LIMITS.maxBytes) throw new Error('Expanded archive limit');
		cursor = next;
	}
	if (cursor !== end) throw new Error('Invalid ZIP directory length');
}

/** Stop decompression before a false ZIP size can allocate an oversized result. */
async function readZipEntry(entry: JSZipObject, maximum: number): Promise<Uint8Array> {
	return new Promise((resolve, reject) => {
		const chunks: Uint8Array[] = [];
		let size = 0;
		let failed = false;
		const stream = (
			entry as JSZipObject & {
				internalStream(type: 'uint8array'): {
					on(event: 'data', callback: (chunk: Uint8Array) => void): void;
					on(event: 'error', callback: (error: Error) => void): void;
					on(event: 'end', callback: () => void): void;
					pause(): void;
					resume(): void;
				};
			}
		).internalStream('uint8array');
		stream.on('data', (chunk: Uint8Array) => {
			if (failed) return;
			size += chunk.length;
			if (size > maximum) {
				failed = true;
				stream.pause();
				reject(new Error('Expanded archive limit'));
				return;
			}
			chunks.push(chunk);
		});
		stream.on('error', reject);
		stream.on('end', () => {
			if (failed) return;
			const result = new Uint8Array(size);
			let offset = 0;
			for (const chunk of chunks) {
				result.set(chunk, offset);
				offset += chunk.length;
			}
			resolve(result);
		});
		stream.resume();
	});
}

function appendEntry(
	input: ProjectInput,
	path: string,
	data: Uint8Array,
	roles: Map<string, ProjectManifestRole>
): void {
	if (path.startsWith('.mdsh/')) {
		if (path !== PROJECT_MANIFEST_PATH && path !== '.mdsh/link-report.json')
			throw new ProjectFormatError('path-reserved', 'Reserved project path');
		return;
	}
	if (pathKey(path).startsWith('.mdsh/'))
		throw new ProjectFormatError('path-reserved', 'Reserved project path');
	const role = roles.get(pathKey(path));
	if (role) {
		if (input.documents.length >= projectDocumentLimit()) throw new Error('Project document limit');
		if (isBinaryKind(role.kind)) {
			const mime = role.mime!;
			const maxBytes = role.kind === 'image' ? MAX_IMAGE_BYTES : IMPORT_LIMITS.maxFileBytes;
			if (data.length > maxBytes) throw new Error('Project document size limit');
			if (role.kind === 'image' && imageDocumentMime(path) !== mime)
				throw new ProjectFormatError(
					'manifest-type-mismatch',
					'Project image type does not match its path'
				);
			if (role.kind === 'pdf' && !/\.pdf$/i.test(path))
				throw new ProjectFormatError(
					'manifest-type-mismatch',
					'Project PDF type does not match its path'
				);
			input.documents.push({
				relativePath: path,
				content: '',
				kind: role.kind,
				mime,
				data: bytesToDataUrl(mime, data)
			});
			return;
		}
		if (TEXT_DOCUMENT_PATH.test(path) || role.kind === 'code') {
			const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
			validateDocumentText(content, path);
			input.documents.push({
				relativePath: path,
				content,
				kind: role.kind,
				...(role.mime ? { mime: role.mime } : {})
			});
			return;
		}
		throw new ProjectFormatError(
			'manifest-type-mismatch',
			'Project document type does not match its path'
		);
	}
	if (TEXT_DOCUMENT_PATH.test(path)) {
		if (input.documents.length >= projectDocumentLimit()) throw new Error('Project document limit');
		const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
		validateDocumentText(content, path);
		input.documents.push({ relativePath: path, content });
	} else {
		const mime = imageMime(path);
		if (mime && data.length > MAX_IMAGE_BYTES) throw new Error('Project image size limit');
		input.assets.push({ path, mime: mime ?? 'application/octet-stream', data });
	}
}

export async function readProjectZip(file: File): Promise<ProjectInput> {
	if (file.size > PROJECT_LIMITS.maxBytes) throw new Error('Archive size limit');
	const bytes = new Uint8Array(await file.arrayBuffer());
	checkZipDirectory(bytes);
	const { default: JSZip } = await import('jszip');
	const zip = await JSZip.loadAsync(bytes);
	const manifestEntry = zip.file(PROJECT_MANIFEST_PATH);
	const manifest = manifestEntry
		? parseProjectManifest(
				new TextDecoder('utf-8', { fatal: true }).decode(
					await readZipEntry(manifestEntry, PROJECT_MANIFEST_BYTES)
				)
			)
		: null;
	const roles = manifest?.documents ?? new Map<string, ProjectManifestRole>();
	const input: ProjectInput = {
		name: manifest?.name ?? file.name.replace(/\.zip$/i, ''),
		documents: [],
		assets: [],
		...(manifest ? { manifest: true } : {})
	};
	const seen = new Set<string>();
	let total = 0;
	for (const entry of Object.values(zip.files)) {
		if (entry.dir) continue;
		const original = (entry as JSZipObject & { unsafeOriginalName?: string }).unsafeOriginalName;
		const path = portablePath(original ?? entry.name);
		if (path !== entry.name.normalize('NFC'))
			throw new ProjectFormatError('path-not-portable', 'Unsafe archive path');
		const data = await readZipEntry(
			entry,
			Math.min(IMPORT_LIMITS.maxFileBytes, PROJECT_LIMITS.maxBytes - total)
		);
		total += data.length;
		appendEntry(input, path, data, roles);
		const key = pathKey(path);
		if (roles.has(key)) {
			if (seen.has(key))
				throw new ProjectFormatError('path-duplicate', 'Duplicate project document path');
			seen.add(key);
		}
	}
	for (const key of roles.keys())
		if (!seen.has(key))
			throw new ProjectFormatError('manifest-document-missing', 'Missing project document entry');
	if (!input.documents.length) throw new Error('The project contains no Markdown documents');
	return input;
}

/** Relative path of a folder selection entry without portable validation. */
function folderRelativePath(file: File): string {
	const relative = file.webkitRelativePath || file.name;
	return file.webkitRelativePath ? relative.split('/').slice(1).join('/') : relative;
}

/** True when a raw relative path contains one of the named tree segments. */
function hasTreeSegment(relative: string, segments: ReadonlySet<string>): boolean {
	return relative
		.replace(/\\/g, '/')
		.split('/')
		.some((part) => segments.has(part.toLowerCase()));
}

/**
 * Returns the portable path of an admitted folder entry. Ignored trees are
 * recognized from the raw path before validation. A vault metadata path that
 * fails validation is skipped. Every other unsafe path throws, and the folder
 * reader lists it in the report.
 */
function admittedFolderPath(file: File): string | null {
	const relative = folderRelativePath(file);
	if (hasTreeSegment(relative, IGNORED_FOLDER_SEGMENTS)) return null;
	try {
		return projectPath(relative);
	} catch (error) {
		if (hasTreeSegment(relative, VAULT_INTERNAL_SEGMENTS)) return null;
		throw error;
	}
}

export async function readProjectFolder(files: readonly File[]): Promise<ProjectInput> {
	if (!files.length) throw new Error('Project entry limit');
	if (files.length > PROJECT_RAW_ENTRY_LIMIT) throw new Error('Project entry limit');
	const first = files[0]!;
	const name = (first.webkitRelativePath || first.name).split('/')[0] || 'Project';
	const entries: Array<{ file: File; path: string }> = [];
	const skipped: string[] = [];
	const ignoredTrees = new Set<string>();
	for (const file of files) {
		let path: string | null;
		try {
			path = admittedFolderPath(file);
		} catch {
			// A name that a project cannot hold, such as "Meeting: Q1.md" or the
			// macOS "Icon\r" file, is named in the report. The import continues.
			skipped.push(folderRelativePath(file));
			continue;
		}
		if (path) entries.push({ file, path });
		else if (hasTreeSegment(folderRelativePath(file), VAULT_INTERNAL_SEGMENTS))
			skipped.push(folderRelativePath(file));
		else {
			// Report an ignored tree once, by its folder path, not file by file.
			const parts = folderRelativePath(file).replace(/\\/g, '/').split('/');
			const index = parts.findIndex((part) => IGNORED_FOLDER_SEGMENTS.has(part.toLowerCase()));
			if (index >= 0) ignoredTrees.add(`${parts.slice(0, index + 1).join('/')}/`);
		}
	}
	skipped.push(...ignoredTrees);
	if (entries.length > PROJECT_LIMITS.maxEntries) throw new Error('Project entry limit');
	const manifestEntry = entries.find((entry) => entry.path === PROJECT_MANIFEST_PATH);
	if (manifestEntry && manifestEntry.file.size > PROJECT_MANIFEST_BYTES)
		throw new Error('Project manifest size limit');
	const manifest = manifestEntry
		? parseProjectManifest(
				new TextDecoder('utf-8', { fatal: true }).decode(await manifestEntry.file.arrayBuffer())
			)
		: null;
	const roles = manifest?.documents ?? new Map<string, ProjectManifestRole>();
	const input: ProjectInput = {
		name: manifest?.name ?? name,
		documents: [],
		assets: [],
		...(skipped.length ? { skipped } : {}),
		...(manifest ? { manifest: true } : {})
	};
	const paths = new Set<string>();
	const seen = new Set<string>();
	let size = 0;
	for (const { file, path } of entries) {
		if (path === PROJECT_MANIFEST_PATH) continue;
		const key = pathKey(path);
		if (paths.has(key)) throw new ProjectFormatError('path-duplicate', 'Duplicate project path');
		paths.add(key);
		size += file.size;
		if (file.size > IMPORT_LIMITS.maxFileBytes || size > PROJECT_LIMITS.maxBytes)
			throw new Error('Project size limit');
		appendEntry(input, path, new Uint8Array(await file.arrayBuffer()), roles);
		if (roles.has(key)) seen.add(key);
	}
	for (const key of roles.keys())
		if (!seen.has(key))
			throw new ProjectFormatError('manifest-document-missing', 'Missing project document entry');
	if (!input.documents.length) throw new Error('The project contains no Markdown documents');
	return input;
}

export interface ProjectZipOptions {
	/** Fixed entry date for a reproducible archive. */
	date?: Date;
	/** Stops the build at the next entry or archive chunk. */
	signal?: AbortSignal | undefined;
	onProgress?: ZipProgressReporter | undefined;
}

export async function buildProjectZip(
	name: string,
	documents: readonly ProjectDocumentInput[],
	assets: readonly Pick<ProjectAssetRow, 'path' | 'data' | 'mime'>[],
	options: ProjectZipOptions = {}
): Promise<Blob> {
	checkAborted(options.signal);
	const planEnd = profilePhase('project-zip', 'plan');
	const { default: JSZip } = await import('jszip');
	const zip = new JSZip();
	const entryOptions = options.date ? { date: options.date } : undefined;
	if (documents.length > projectDocumentLimit()) throw new Error('Project document limit');
	const occupied = new Set<string>();
	const exportedAssets = new Map<string, Pick<ProjectAssetRow, 'path' | 'data' | 'mime'>>();
	for (const asset of assets) {
		const path = projectPath(asset.path);
		const key = pathKey(path);
		if (key.startsWith('.mdsh/')) throw new Error('Reserved project path');
		if (occupied.has(key)) throw new Error('Duplicate project path');
		if (asset.data.length > IMPORT_LIMITS.maxFileBytes) throw new Error('Project asset size limit');
		if (imageMime(path) && asset.data.length > MAX_IMAGE_BYTES)
			throw new Error('Project image size limit');
		occupied.add(key);
		exportedAssets.set(key, { ...asset, path });
	}
	const generatedAssetDirectory =
		[...exportedAssets.values()]
			.map((asset) => asset.path.split('/', 1)[0]!)
			.find((directory) => directory.toLowerCase() === 'assets') ?? 'assets';
	const exportProjectId = 'export-project';
	const wikiDocuments = documents.flatMap((document) =>
		document.id
			? [
					{
						id: document.id,
						projectId: exportProjectId,
						relativePath: projectPath(document.relativePath)
					}
				]
			: []
	);
	const wikiById = new Map<string, typeof wikiDocuments>();
	for (const candidate of wikiDocuments) {
		const matches = wikiById.get(candidate.id);
		if (matches) matches.push(candidate);
		else wikiById.set(candidate.id, [candidate]);
	}
	// The archive has no identifiers. The report must not resolve a link by one.
	const exportedDocuments: ProjectDocumentInput[] = [];
	const manifestDocuments: Array<{ path: string; kind: ProjectDocumentKind; mime?: string }> = [];
	// The same inline image data URL can occur in many documents. Decode and
	// hash it once per export, then reuse the generated asset path.
	const inlineImageCache = new Map<string, { path: string }>();
	for (const document of documents) {
		checkAborted(options.signal);
		await profilePause();
		const documentPath = projectPath(document.relativePath);
		const documentKey = pathKey(documentPath);
		if (documentKey.startsWith('.mdsh/')) throw new Error('Reserved project path');
		if (occupied.has(documentKey)) throw new Error('Duplicate project path');
		const documentMime = projectMime(document.mime);
		const typeInfo = { ...document, name: documentPath };
		const kind = documentKindForFile(typeInfo);
		if (isBinaryDocument(typeInfo)) {
			const { bytes, mime } = await decodeBinaryDataBytes(document.data, {
				expectedKind: kind === 'image' || kind === 'pdf' ? kind : undefined,
				expectedMime: document.mime,
				maxBytes: kind === 'image' ? MAX_IMAGE_BYTES : IMPORT_LIMITS.maxFileBytes
			});
			if (kind === 'image' && imageDocumentMime(documentPath) !== mime)
				throw new Error('Project image type does not match its path');
			if (kind === 'pdf' && !/\.pdf$/i.test(documentPath))
				throw new Error('Project PDF type does not match its path');
			occupied.add(documentKey);
			exportedDocuments.push({
				relativePath: documentPath,
				content: '',
				kind
			});
			manifestDocuments.push({ path: documentPath, kind, mime });
			zip.file(documentPath, bytes, entryOptions);
			continue;
		}
		const portableContent =
			kind !== 'note'
				? document.content
				: rewriteWikiLinkTargets(document.content, (target) => {
						const id = target.split('#', 1)[0]!;
						const matches = wikiById.get(id) ?? [];
						if (matches.length !== 1) return target;
						const suffix = target.slice(id.length);
						return relativeDestination(documentPath, matches[0]!.relativePath) + suffix;
					});
		validateDocumentText(portableContent, documentPath);
		// UTF-8 byte length is never smaller than the UTF-16 length. Use the
		// cheap bound here and encode the final rewritten text exactly once.
		if (portableContent.length > IMPORT_LIMITS.maxFileBytes)
			throw new Error('Project document size limit');
		occupied.add(documentKey);
		const replacements = new Map<string, string>();
		// Only Markdown has links. The text of a code document stays unchanged.
		for (const { source } of kind === 'code' ? [] : projectDestinations(portableContent)) {
			const cached = inlineImageCache.get(source);
			if (cached) {
				replacements.set(source, relativeDestination(documentPath, cached.path));
				continue;
			}
			const match =
				/^data:(image\/(?:png|jpeg|gif|webp|svg\+xml|avif));base64,([a-z\d+/=\s]+)$/i.exec(source);
			if (!match || source.length > MAX_IMAGE_BYTES * 1.5 + 1024) continue;
			let data: Uint8Array;
			try {
				data = Uint8Array.from(atob(match[2]!.replace(/\s/g, '')), (character) =>
					character.charCodeAt(0)
				);
			} catch {
				continue;
			}
			if (data.length > MAX_IMAGE_BYTES) continue;
			const hashInput = new Uint8Array(data).buffer;
			const hash = Array.from(
				new Uint8Array(await crypto.subtle.digest('SHA-256', hashInput)),
				(byte) => byte.toString(16).padStart(2, '0')
			).join('');
			const extension = match[1]!.split('/')[1]!.replace('svg+xml', 'svg').replace('jpeg', 'jpg');
			let path = `${generatedAssetDirectory}/image-${hash}.${extension}`;
			let suffix = 1;
			let key = pathKey(path);
			while (
				occupied.has(key) &&
				!equalBytes(exportedAssets.get(key)?.data ?? new Uint8Array(), data)
			) {
				path = `${generatedAssetDirectory}/image-${hash}-${suffix++}.${extension}`;
				key = pathKey(path);
			}
			const existing = exportedAssets.get(key);
			if (existing) path = existing.path;
			else {
				occupied.add(key);
				exportedAssets.set(key, { path, mime: match[1]!, data });
			}
			inlineImageCache.set(source, { path });
			replacements.set(source, relativeDestination(documentPath, path));
		}
		const content = replacements.size
			? rewriteProjectDestinations(
					portableContent,
					({ source }) => replacements.get(source) ?? null
				)
			: portableContent;
		validateDocumentText(content, documentPath);
		// JSZip encodes an unpaired surrogate as invalid UTF-8 in a browser, and
		// the reader then refuses the archive. The platform encoder replaces it.
		const encoded = new TextEncoder().encode(content);
		if (encoded.length > IMPORT_LIMITS.maxFileBytes) throw new Error('Project document size limit');
		exportedDocuments.push({
			relativePath: documentPath,
			content,
			kind
		});
		manifestDocuments.push({
			path: documentPath,
			kind,
			...(documentMime ? { mime: documentMime } : {})
		});
		zip.file(documentPath, encoded, entryOptions);
	}
	for (const asset of exportedAssets.values())
		zip.file(projectPath(asset.path), asset.data, entryOptions);
	zip.file(
		PROJECT_MANIFEST_PATH,
		projectManifest(
			name,
			manifestDocuments.some((document) => document.kind !== 'note' || document.mime)
				? manifestDocuments
				: []
		),
		entryOptions
	);
	zip.file(
		'.mdsh/link-report.json',
		JSON.stringify(
			{
				issues: projectLinkReport(
					exportedDocuments,
					[...exportedAssets.values()].map((asset) => asset.path)
				)
			},
			null,
			2
		),
		entryOptions
	);
	if (options.date) {
		// JSZip adds directory entries with the current time. A fixed date on
		// every entry keeps the archive reproducible.
		for (const entry of Object.values(zip.files)) entry.date = options.date;
	}
	// A throwing update callback stops the JSZip stream and rejects this
	// promise. The archive never reaches the caller after a cancel.
	planEnd();
	const compressEnd = profilePhase('project-zip', 'compress');
	const output = await zip.generateAsync(
		{
			type: 'arraybuffer',
			compression: 'DEFLATE',
			compressionOptions: { level: 6 }
		},
		(metadata) => {
			if (options.signal?.aborted) throw new DOMException('Operation cancelled', 'AbortError');
			const percent = Math.round(metadata.percent);
			options.onProgress?.({ phase: 'compress', completed: percent, total: 100, percent });
		}
	);
	compressEnd();
	checkAborted(options.signal);
	const bytes = new Uint8Array(output);
	checkZipDirectory(bytes);
	const writeEnd = profilePhase('project-zip', 'write');
	const blob = new Blob([bytes], { type: 'application/zip' });
	writeEnd();
	return blob;
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
	return left.length === right.length && left.every((byte, index) => byte === right[index]);
}
