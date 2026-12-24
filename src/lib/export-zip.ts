// Library ZIP export with cancellation.
//
// The module loads only when a user starts a ZIP export. A throwing JSZip
// update callback stops the stream and rejects the promise, so a cancel does
// not continue compression or publish a partial archive.

import type { FileItem } from '#lib/types.js';
import type { ProjectAssetRow } from './db';
import { IMPORT_LIMITS } from './config';
import { documentKindForFile, isBinaryDocument } from './document-kind';
import { detectVaultKind } from './import-vault';
import { checkAborted } from './abort';
import { binaryPayload, sanitizeFilename, triggerDownload } from './services/export';
import {
	archiveDocumentRole,
	buildProjectZip,
	PROJECT_MANIFEST_PATH,
	projectManifest
} from './project-archive';
import { PROJECT_SCALE_LIMITS } from './project-limits';
import type { ZipProgressReporter } from './project-archive';

/** A longer entry name exceeds the portable path limit of the reader. */
const MAX_ENTRY_NAME = 1000;

/** Test-only pause that makes the entry yield points observable. */
async function profilePause(): Promise<void> {
	const value = (globalThis as { __MDSH_EXPORT_PIPELINE_DELAY_MS__?: unknown })
		.__MDSH_EXPORT_PIPELINE_DELAY_MS__;
	if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return;
	await new Promise<void>((resolve) => setTimeout(resolve, Math.min(500, Math.round(value))));
}

/** Local phase measure for the export profile. */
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
			// A failed diagnostic must not change the export.
		}
	};
}

// ─── Library ZIP export ───────────────────────────────────────────────────────
// The document count and the total size follow the edition project budget:
// 300 documents and 64 MiB in Web Light, 3,000 documents and 256 MiB in Desktop.

export interface ExportArchiveOptions {
	signal?: AbortSignal | undefined;
	onProgress?: ZipProgressReporter | undefined;
}

/** @returns `false` if the desktop save dialog was cancelled. */
export async function exportZip(
	files: FileItem[],
	filename = 'deckmark-export.zip',
	options: ExportArchiveOptions = {}
): Promise<boolean> {
	if (typeof window === 'undefined' || typeof document === 'undefined' || files.length === 0)
		return false;
	if (files.length > PROJECT_SCALE_LIMITS.maxDocuments)
		throw new Error('Library export document limit');
	checkAborted(options.signal);
	const planEnd = profilePhase('library-zip', 'plan');
	const encoder = new TextEncoder();
	const encoded = new Map<string, Uint8Array>();
	const binaryBytes = new Map<string, { bytes: Uint8Array; mime: string }>();
	let inputBytes = 0;
	let entries = files.length;
	for (const file of files) {
		checkAborted(options.signal);
		await profilePause();
		if (isBinaryDocument(file)) {
			// Decode once. The ZIP entry reuses these exact bytes instead of
			// decoding the same data URL a second time after the size preflight.
			const { bytes, mime } = await binaryPayload(file);
			binaryBytes.set(file.id, { bytes, mime });
			inputBytes += bytes.byteLength;
			if (
				bytes.byteLength > IMPORT_LIMITS.maxFileBytes ||
				inputBytes > PROJECT_SCALE_LIMITS.maxBytes
			)
				throw new Error('Library export size limit');
			continue;
		}
		const data = encoder.encode(file.content);
		encoded.set(file.id, data);
		inputBytes += data.byteLength;
		if (data.byteLength > IMPORT_LIMITS.maxFileBytes || inputBytes > PROJECT_SCALE_LIMITS.maxBytes)
			throw new Error('Library export size limit');
	}
	const projectIds = new Set(files.flatMap((file) => (file.projectId ? [file.projectId] : [])));
	const projectAssets = new Map<string, ProjectAssetRow[]>();
	if (projectIds.size) {
		const { db } = await import('./db');
		for (const projectId of projectIds) {
			const snapshot: ProjectAssetRow[] = [];
			projectAssets.set(projectId, snapshot);
			await db.projectAssets
				.where('projectId')
				.equals(projectId)
				.each((asset) => {
					inputBytes += asset.data.byteLength;
					entries++;
					if (
						entries > PROJECT_SCALE_LIMITS.maxEntries - 3 ||
						inputBytes > PROJECT_SCALE_LIMITS.maxBytes
					)
						throw new Error('Library export size limit');
					snapshot.push(asset);
				});
		}
	}
	const { default: JSZip } = await import('jszip');
	const zip = new JSZip();
	let archiveBytes = 0;
	// Nested project ZIPs exist as a Blob and as its transferred buffer while
	// the outer archive is assembled. Keep that transient peak bounded.
	let transientArchiveBytes = 0;
	// The reader folds letter case and Unicode form, so the writer uses the same
	// key. The metadata directory name is not available for a document.
	const foldName = (name: string) => name.normalize('NFC').toLowerCase();
	const used = new Set<string>(['.mdsh']);
	function archiveName(requested: string): string {
		// The project path rules also refuse U+007F. An unpaired surrogate has no
		// valid UTF-8 form.
		let name = sanitizeFilename(requested.replace(/\u007f|\p{Surrogate}/gu, '_'));
		const ext = name.match(/\.[^.]+$/)?.[0] ?? '';
		let base = ext ? name.slice(0, -ext.length) : name;
		if (name.length > MAX_ENTRY_NAME) {
			base = base.slice(0, MAX_ENTRY_NAME - ext.length).replace(/\p{Surrogate}$/u, '');
			name = `${base}${ext}`;
		}
		if (used.has(foldName(name))) {
			let i = 2;
			while (used.has(foldName(`${base}-${i}${ext}`))) i++;
			name = `${base}-${i}${ext}`;
		}
		used.add(foldName(name));
		return name;
	}
	const looseNames: string[] = [];
	const roles: Parameters<typeof projectManifest>[1][number][] = [];
	/** Records a type that the entry name alone does not give back. */
	function recordRole(path: string, file: FileItem, mime: string | undefined): void {
		looseNames.push(path);
		const kind = documentKindForFile(file);
		const derived = /\.(?:md|markdown|mdx|txt)$/i.test(path)
			? documentKindForFile({ name: path, content: file.content })
			: null;
		if (kind === derived && !mime) return;
		const role = archiveDocumentRole(path, kind, mime);
		if (role) roles.push({ path, ...role });
	}
	for (const file of files.filter((file) => !file.projectId)) {
		checkAborted(options.signal);
		if (isBinaryDocument(file)) {
			const { bytes, mime } = binaryBytes.get(file.id)!;
			archiveBytes += bytes.byteLength;
			const name = archiveName(file.name);
			recordRole(name, file, mime);
			zip.file(name, bytes);
		} else {
			const data = encoded.get(file.id) ?? encoder.encode(file.content);
			archiveBytes += data.byteLength;
			const name = archiveName(file.name);
			recordRole(name, file, file.mime);
			zip.file(name, data);
		}
	}
	// A library of plain notes needs no metadata. Other libraries carry the
	// project manifest, so an import returns the same names and types.
	if (roles.length || detectVaultKind(looseNames) !== 'generic')
		zip.file(PROJECT_MANIFEST_PATH, projectManifest(filename.replace(/\.zip$/i, ''), roles));
	if (projectIds.size) {
		const { db } = await import('./db');
		for (const projectId of projectIds) {
			checkAborted(options.signal);
			const project = await db.projects.get(projectId);
			if (!project) throw new Error('Export project no longer exists');
			const assets = projectAssets.get(projectId) ?? [];
			const documents = files
				.filter((file) => file.projectId === projectId)
				.map((file) => ({
					id: file.id,
					relativePath: file.relativePath!,
					content: file.content,
					...(file.kind ? { kind: file.kind } : {}),
					...(file.mime ? { mime: file.mime } : {}),
					...(file.data ? { data: file.data } : {})
				}));
			const nestedEnd = profilePhase('library-zip', 'compress');
			const archive = await buildProjectZip(project.name, documents, assets, {
				signal: options.signal,
				onProgress: options.onProgress
			});
			nestedEnd();
			archiveBytes += archive.size;
			transientArchiveBytes += archive.size * 2;
			if (
				archiveBytes > PROJECT_SCALE_LIMITS.maxBytes ||
				transientArchiveBytes > PROJECT_SCALE_LIMITS.maxBytes * 2
			)
				throw new Error('Library export size limit');
			zip.file(archiveName(`${project.name}.zip`), await archive.arrayBuffer());
		}
	}
	planEnd();
	const compressEnd = profilePhase('library-zip', 'compress');
	// A throwing update callback stops the JSZip stream and rejects this
	// promise. No archive reaches the caller after a cancel.
	const blob = await zip.generateAsync({ type: 'blob' }, (metadata) => {
		if (options.signal?.aborted) throw new DOMException('Operation cancelled', 'AbortError');
		const percent = Math.round(metadata.percent);
		options.onProgress?.({ phase: 'compress', completed: percent, total: 100, percent });
	});
	compressEnd();
	checkAborted(options.signal);
	if (blob.size > PROJECT_SCALE_LIMITS.maxBytes) throw new Error('Library export size limit');
	const writeEnd = profilePhase('library-zip', 'write');
	const saved = await triggerDownload(blob, filename);
	writeEnd();
	return saved;
}
