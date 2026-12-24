// Slide deck import. The Projects panel loads this module only for an import.
import { IMPORT_LIMITS } from '../config';
import { ImportReadError, readUtf8File, validateMarkdownContent } from '../import-limits';
import type { ProjectInput } from '../project-archive';
import {
	draftBytes,
	draftPayloadBytes,
	PROJECT_ENTRY_RESERVE,
	PROJECT_SCALE_LIMITS,
	projectDocumentLimit
} from '../project-limits';
import { pathKey, projectPath } from '../project-paths';
import { isPresentation } from '../presentation/detect';
import { convertDeck, DeckTooLongError } from './convert';
import { detectDeck, mayBeDeck } from './detect';
import { prepareSettings } from './front-matter';
import type { DeckConversion, DeckFormat, DeckImportReport, DeckRefusalReason } from './types';

export type { DeckImportReport } from './types';

export interface DeckImportOptions {
	/** The user selected these files as decks, so a file without a tool sign converts too. */
	selected?: boolean;
	/** True for a DeckMark export. Its documents keep their exact content. */
	isDeckMarkExport?: () => Promise<boolean>;
}

const MANIFEST = '.mdsh/project.json';

/** Finds the project manifest in a ZIP without reading its documents. */
export async function isDeckMarkZip(file: File): Promise<boolean> {
	const { default: JSZip } = await import('jszip');
	return (await JSZip.loadAsync(await file.arrayBuffer())).file(MANIFEST) !== null;
}

export function isDeckMarkFolder(files: readonly File[]): boolean {
	return files.some((file) => file.webkitRelativePath.split('/').slice(1).join('/') === MANIFEST);
}

/** Reads selected deck files with the limits of the file import. */
export async function readDeckFiles(files: readonly File[]): Promise<ProjectInput> {
	if (files.length > IMPORT_LIMITS.maxFiles) throw new ImportReadError('file-count');
	const total = files.reduce((bytes, file) => bytes + file.size, 0);
	if (total > IMPORT_LIMITS.maxBatchBytes) throw new ImportReadError('batch-size');
	const documents: ProjectInput['documents'] = [];
	for (const file of files) {
		const content = await readUtf8File(file, IMPORT_LIMITS.maxFileBytes, undefined, true);
		try {
			validateMarkdownContent(content);
		} catch {
			throw new ImportReadError('binary', file.name);
		}
		documents.push({ relativePath: projectPath(file.name), content });
	}
	return {
		name: files[0]?.name.replace(/\.[^.]+$/, '') ?? '',
		documents,
		assets: []
	};
}

function originalPath(path: string, used: ReadonlySet<string>): string {
	const dot = path.lastIndexOf('.');
	for (let index = 1; ; index++) {
		const suffix = index === 1 ? '.original' : `.original-${index}`;
		const candidate = projectPath(path.slice(0, dot) + suffix + path.slice(dot));
		if (!used.has(pathKey(candidate))) return candidate;
	}
}

/**
 * Returns the path of the deck that a kept source belongs to, or null. It reads
 * the names that `originalPath` gives.
 */
function convertedPath(path: string): string | null {
	const match = /^(.+)\.original(?:-\d+)?(\.[^./]+)$/i.exec(path);
	return match ? match[1]! + match[2]! : null;
}

/**
 * Converts the slide decks of a project input. The deck takes the path of its
 * source, so links to it stay valid. The unchanged source stays beside it. A
 * deck that cannot convert, or that has no room for both files, stays a note.
 */
export async function convertProjectDecks(
	input: ProjectInput,
	options: DeckImportOptions = {}
): Promise<{ input: ProjectInput; report: DeckImportReport | null }> {
	const contents = new Map(
		input.documents.map((document) => [pathKey(document.relativePath), document.content])
	);
	// Safari does not list the hidden manifest of an extracted export. The
	// presentation beside a kept source shows that the source is converted.
	const isKeptSource = (path: string): boolean => {
		const converted = convertedPath(path);
		return converted !== null && isPresentation(contents.get(pathKey(converted)) ?? '');
	};
	const candidates: Array<{ index: number; source: string }> = [];
	input.documents.forEach((document, index) => {
		if (document.data || !/\.(?:md|markdown|mdx)$/i.test(document.relativePath)) return;
		const source = document.content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
		if (options.selected || (mayBeDeck(source) && !isKeptSource(document.relativePath)))
			candidates.push({ index, source });
	});
	if (!candidates.length) return { input, report: null };
	await prepareSettings();
	const found = new Map<number, { source: string; format: DeckFormat }>();
	for (const { index, source } of candidates) {
		const format =
			detectDeck(source) ?? (options.selected && !isPresentation(source) ? 'rules' : null);
		if (format) found.set(index, { source, format });
	}
	if (!found.size || (await options.isDeckMarkExport?.())) return { input, report: null };

	const report: DeckImportReport = { decks: [], refused: [] };
	const used = new Set([
		...input.documents.map((document) => pathKey(document.relativePath)),
		...input.assets.map((asset) => pathKey(asset.path))
	]);
	let bytes =
		input.documents.reduce((total, document) => total + draftPayloadBytes(document), 0) +
		input.assets.reduce((total, asset) => total + asset.data.byteLength, 0);
	let count = input.documents.length;
	const documents: ProjectInput['documents'] = [];
	for (const [index, document] of input.documents.entries()) {
		const deck = found.get(index);
		if (!deck) {
			documents.push(document);
			continue;
		}
		const path = document.relativePath;
		const refuse = (reason: DeckRefusalReason) => {
			report.refused.push({ path, reason });
			documents.push(document);
		};
		let conversion: DeckConversion;
		let original: string;
		try {
			conversion = convertDeck(deck.source, deck.format);
			original = originalPath(path, used);
		} catch (error) {
			refuse(error instanceof DeckTooLongError ? 'slides' : 'invalid');
			continue;
		}
		const added = draftBytes(conversion.markdown);
		if (
			added > IMPORT_LIMITS.maxFileBytes ||
			bytes + added > PROJECT_SCALE_LIMITS.maxBytes ||
			count + 1 > projectDocumentLimit() ||
			count + 1 + input.assets.length > PROJECT_SCALE_LIMITS.maxEntries - PROJECT_ENTRY_RESERVE
		) {
			refuse('capacity');
			continue;
		}
		bytes += added;
		count++;
		used.add(pathKey(original));
		documents.push(
			{ relativePath: path, content: conversion.markdown },
			{ ...document, relativePath: original }
		);
		const { markdown: _markdown, ...summary } = conversion;
		void _markdown;
		report.decks.push({ path, original, format: deck.format, ...summary });
	}
	return { input: { ...input, documents }, report };
}
