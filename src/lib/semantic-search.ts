// Optional local search models. Both run in the browser, require no download
// and make no network request. The co-occurrence model is trained from the
// selected local corpus, so it captures related terms that appear together.

import type { SemanticIndexRow } from './db';
import type { Table } from 'dexie';
import { contentHash } from './ai/patches';
import { documentKindForFile } from './document-kind';
import type { FileItem } from './types';

export const FEATURE_DIMENSIONS = 384;
export const COOCCURRENCE_DIMENSIONS = 128;
const CHUNK_CHARS = 900;
const SECRET = /(^|\/)\.env(\.|$)|(^|\/)id_(rsa|ed25519)|\.(pem|key|p12)$/i;

export type SemanticModelId = 'feature-hash-v1' | 'cooccurrence-v1';
export interface SemanticModelOption {
	id: SemanticModelId;
	name: string;
	dims: number;
	description: string;
}

export const SEMANTIC_MODELS: readonly SemanticModelOption[] = [
	{
		id: 'feature-hash-v1',
		name: 'Feature hash v1',
		dims: FEATURE_DIMENSIONS,
		description: 'Word and character features. Works immediately on any corpus.'
	},
	{
		id: 'cooccurrence-v1',
		name: 'Local co-occurrence v1',
		dims: COOCCURRENCE_DIMENSIONS,
		description: 'Trained from the selected documents. Related terms move together.'
	}
];

export interface Embedder {
	modelId: SemanticModelId;
	/** Immutable identity of the trained coordinate space. */
	revision: string;
	dims: number;
	embed(text: string): number[];
}

export interface SemanticHit {
	draftId: string;
	path: string;
	line: number;
	score: number;
	text: string;
}

/** Lower case without accents. Query tokens and source text use the same form. */
function fold(text: string): string {
	return text
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '');
}

function words(text: string): string[] {
	return fold(text)
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => word.length > 1);
}

function features(text: string): string[] {
	const result = words(text);
	for (const word of [...result]) {
		if (word.length < 4) continue;
		for (let index = 0; index + 4 <= word.length; index++)
			result.push(`#${word.slice(index, index + 4)}`);
	}
	return result;
}

function hash(value: string, dims: number): number {
	let result = 0x811c9dc5;
	for (let index = 0; index < value.length; index++) {
		result ^= value.charCodeAt(index);
		result = Math.imul(result, 0x01000193) >>> 0;
	}
	return result % dims;
}

function normalize(vector: number[]): number[] {
	const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
	return vector.map((value) => value / norm);
}

export function embed(text: string): number[] {
	const vector = new Array<number>(FEATURE_DIMENSIONS).fill(0);
	for (const feature of features(text)) vector[hash(feature, FEATURE_DIMENSIONS)]! += 1;
	return normalize(vector);
}

export const featureModel: Embedder = {
	modelId: 'feature-hash-v1',
	revision: 'feature-hash-v1',
	dims: FEATURE_DIMENSIONS,
	embed
};

/** Builds a deterministic co-occurrence model from the selected local text. */
export function trainCooccurrenceModel(
	texts: readonly string[],
	revision = 'cooccurrence-v1'
): Embedder {
	const counts = new Map<string, number>();
	for (const text of texts) {
		for (const word of words(text)) counts.set(word, (counts.get(word) ?? 0) + 1);
	}
	const vocabulary = [...counts.entries()]
		.sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
		.slice(0, 500)
		.map(([word]) => word);
	const index = new Map(vocabulary.map((word, position) => [word, position]));
	const random = vocabulary.map((word) => {
		const vector = new Array<number>(COOCCURRENCE_DIMENSIONS).fill(0);
		for (let salt = 0; salt < 3; salt++) {
			vector[hash(`${word}:${salt}`, COOCCURRENCE_DIMENSIONS)] = salt % 2 === 0 ? 1 : -1;
		}
		return normalize(vector);
	});
	const semantic = random.map((vector) => [...vector]);
	for (const text of texts) {
		const tokens = words(text)
			.map((word) => index.get(word))
			.filter((position): position is number => position !== undefined);
		for (let position = 0; position < tokens.length; position++) {
			for (let offset = -4; offset <= 4; offset++) {
				if (offset === 0) continue;
				const neighbor = tokens[position + offset];
				if (neighbor === undefined) continue;
				const source = semantic[tokens[position]!]!;
				const target = random[neighbor]!;
				for (let dimension = 0; dimension < COOCCURRENCE_DIMENSIONS; dimension++)
					source[dimension]! += target[dimension]! * 0.2;
			}
		}
	}
	const normalized = semantic.map(normalize);
	return {
		modelId: 'cooccurrence-v1',
		revision,
		dims: COOCCURRENCE_DIMENSIONS,
		embed(text: string): number[] {
			const tokens = words(text)
				.map((word) => index.get(word))
				.filter((position): position is number => position !== undefined);
			if (tokens.length === 0) return embed(text).slice(0, COOCCURRENCE_DIMENSIONS);
			const vector = new Array<number>(COOCCURRENCE_DIMENSIONS).fill(0);
			for (const token of tokens) {
				const source = normalized[token]!;
				for (let dimension = 0; dimension < COOCCURRENCE_DIMENSIONS; dimension++)
					vector[dimension]! += source[dimension]!;
			}
			return normalize(vector);
		}
	};
}

const REVISION_SEEDS = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35] as const;

/**
 * Wide deterministic source identity. Four independent 32-bit lanes make an
 * accidental alias far less likely than the shared 32-bit contentHash. A row
 * is reused only when this identity matches, so a digest collision cannot keep
 * an old vector, preview or trained coordinate space.
 */
export function revisionHash(text: string): string {
	const lanes = REVISION_SEEDS.map((seed) => {
		let hash = seed >>> 0;
		for (let index = 0; index < text.length; index++) {
			hash ^= text.charCodeAt(index);
			hash = Math.imul(hash, 0x01000193) >>> 0;
		}
		return hash.toString(16).padStart(8, '0');
	});
	return `${lanes.join('')}:${text.length.toString(36)}`;
}

/** Compact revision for one scope corpus, independent of file order. */
export function corpusRevision(
	scope: string,
	files: readonly { id: string; content: string }[]
): string {
	const entries = files
		.map((file) => `${file.id}\u0000${revisionHash(file.content)}`)
		.sort()
		.join('\u0000');
	return revisionHash(`${scope}\u0001${entries}`);
}

interface CachedModel {
	signature: string;
	embedder: Embedder;
}

const cooccurrenceModels = new Map<string, CachedModel>();

/** Reuses a trained local model only for the exact scope corpus revision. */
export function cachedCooccurrenceEmbedder(corpusKey: string, texts: readonly string[]): Embedder {
	const signature = revisionHash(
		texts.map((text, index) => `${index}\u0000${text}`).join('\u0001')
	);
	const identity = `${corpusKey}\u0001${signature}`;
	const cached = cooccurrenceModels.get(identity);
	if (cached) return cached.embedder;
	const trained = trainCooccurrenceModel(
		texts,
		`cooccurrence-v1:${revisionHash(`${corpusKey}\u0001${signature}`)}`
	);
	cooccurrenceModels.set(identity, { signature, embedder: trained });
	while (cooccurrenceModels.size > 3)
		cooccurrenceModels.delete(cooccurrenceModels.keys().next().value!);
	return trained;
}

interface PreparedChunk {
	text: string;
	vector: number[];
	/** Folded text for the token bonus. Built once, not once per query. */
	folded: string;
}

const preparedChunks = new Map<string, PreparedChunk>();

function chunkHash(text: string): string {
	let hash = 0x811c9dc5;
	for (let index = 0; index < text.length; index++) {
		hash ^= text.charCodeAt(index);
		hash = Math.imul(hash, 0x01000193);
	}
	return (hash >>> 0).toString(36);
}

function prepareChunk(embedder: Embedder, text: string): PreparedChunk {
	const key = `${embedder.modelId}:${embedder.revision}:${chunkHash(text)}`;
	const cached = preparedChunks.get(key);
	// An exact text guard keeps a 32-bit hash collision from aliasing a vector.
	if (cached?.text === text) return cached;
	const prepared = { text, vector: embedder.embed(text), folded: fold(text) };
	preparedChunks.set(key, prepared);
	while (preparedChunks.size > 5000) preparedChunks.delete(preparedChunks.keys().next().value!);
	return prepared;
}

/** Key of the library scope, or the exact project id. */
export function scopeKey(projectId: string | null): string {
	return projectId ?? 'library';
}

/** Stable index row id for one document in one scope. */
export function scopeRowId(projectId: string | null, draftId: string): string {
	return `${scopeKey(projectId)}:${draftId}`;
}

/**
 * Reads only the selected library or project scope. The project index is used
 * for a project. Library rows use the primary-key prefix because IndexedDB
 * does not index a null key.
 */
export function scopedRows(
	table: Table<SemanticIndexRow, string>,
	projectId: string | null
): Promise<SemanticIndexRow[]> {
	return projectId
		? table.where('projectId').equals(projectId).toArray()
		: table
				.where('id')
				.startsWith(`${scopeKey(projectId)}:`)
				.toArray();
}

/** Deletes only the selected scope and returns the deleted row count. */
export function clearScope(
	table: Table<SemanticIndexRow, string>,
	projectId: string | null
): Promise<number> {
	return projectId
		? table.where('projectId').equals(projectId).delete()
		: table
				.where('id')
				.startsWith(`${scopeKey(projectId)}:`)
				.delete();
}

export interface CompatibleIndexRows {
	rows: SemanticIndexRow[];
	/** Rows from another model revision. */
	incompatible: number;
	/** Rows whose current source changed or disappeared. */
	stale: number;
}

/**
 * Keeps only rows that share the query's trained coordinate space and whose
 * source bytes are still current. A stale row is counted, not scored.
 */
export function compatibleRows(
	rows: readonly SemanticIndexRow[],
	embedder: Embedder,
	isCurrentSource: (row: SemanticIndexRow) => boolean
): CompatibleIndexRows {
	const compatible: SemanticIndexRow[] = [];
	let stale = 0;
	let incompatible = 0;
	for (const row of rows) {
		if (row.modelId !== embedder.modelId || row.modelRevision !== embedder.revision) {
			incompatible++;
			continue;
		}
		if (!isCurrentSource(row)) {
			stale++;
			continue;
		}
		compatible.push(row);
	}
	return { rows: compatible, stale, incompatible };
}

export function cosine(left: readonly number[], right: readonly number[]): number {
	let dot = 0;
	for (let index = 0; index < Math.min(left.length, right.length); index++)
		dot += (left[index] ?? 0) * (right[index] ?? 0);
	return dot;
}

export function chunks(content: string): Array<{ line: number; text: string }> {
	const lines = content.split(/\r?\n/);
	const result: Array<{ line: number; text: string }> = [];
	let buffer: string[] = [];
	let pendingChars = 0;
	let line = 1;
	for (let index = 0; index < lines.length; index++) {
		const next = lines[index]!;
		buffer.push(next);
		pendingChars += next.length + (buffer.length > 1 ? 1 : 0);
		if (pendingChars >= CHUNK_CHARS) {
			result.push({ line, text: buffer.join('\n') });
			buffer = [];
			pendingChars = 0;
			line = index + 2;
		}
	}
	if (buffer.length) result.push({ line, text: buffer.join('\n') });
	return result;
}

/**
 * Text that the index can search. The layout metadata of a deck is the last
 * block of the file and escapes angle brackets, so the last marker starts it.
 * The slides before it keep their line numbers.
 */
function searchableText(file: FileItem): string | null {
	const kind = documentKindForFile(file);
	if (kind === 'note' || kind === 'code') return file.content;
	if (kind !== 'presentation') return null;
	const metadata = file.content.lastIndexOf('<!-- mdsh-presentation');
	return metadata === -1 ? file.content : file.content.slice(0, metadata);
}

export function indexFile(
	file: FileItem,
	projectId: string | null,
	embedder: Embedder = featureModel,
	sourceRevision = revisionHash(file.content)
): SemanticIndexRow | null {
	const text = searchableText(file);
	if (text === null) return null;
	const path = file.relativePath ?? file.name;
	if (SECRET.test(path)) return null;
	return {
		id: scopeRowId(projectId, file.id),
		projectId,
		draftId: file.id,
		path,
		contentHash: contentHash(file.content),
		sourceRevision,
		modelId: embedder.modelId,
		modelRevision: embedder.revision,
		vector: embedder.embed(text),
		chunks: chunks(text),
		updatedAt: Date.now()
	};
}

/** Builds only rows whose exact source or model changed. */
export function indexFiles(
	files: readonly FileItem[],
	existing: readonly SemanticIndexRow[],
	projectId: string | null,
	embedder: Embedder = featureModel
): SemanticIndexRow[] {
	const byDraft = new Map(existing.map((row) => [row.draftId, row]));
	const rows: SemanticIndexRow[] = [];
	for (const file of files) {
		if (projectId && file.projectId !== projectId) continue;
		const revision = revisionHash(file.content);
		const previous = byDraft.get(file.id);
		// A 32-bit contentHash is only a hint. Reuse needs the wide source
		// revision, so a colliding digest still rebuilds the row and its chunks.
		// A rename keeps the source, so the stored path must match too.
		if (
			previous?.sourceRevision === revision &&
			previous.path === (file.relativePath ?? file.name) &&
			previous.modelId === embedder.modelId &&
			previous.modelRevision === embedder.revision
		) {
			rows.push(previous);
			continue;
		}
		const next = indexFile(file, projectId, embedder, revision);
		if (next) rows.push(next);
	}
	return rows;
}

/** Largest bonus, when a chunk contains every query token. */
const TOKEN_BONUS = 0.5;

/**
 * Splits the token bonus between the query tokens. A token that few chunks
 * contain gets the larger part, so a common word such as "the" or "les" does
 * not decide the order.
 */
function tokenWeights(tokens: number, matches: readonly (readonly boolean[])[]): number[] {
	const rarity = Array.from({ length: tokens }, (_, token) => {
		let found = 0;
		for (const chunk of matches) if (chunk[token]) found += 1;
		return Math.log(1 + matches.length / (found + 1));
	});
	const sum = rarity.reduce((total, value) => total + value, 0) || 1;
	return rarity.map((value) => (TOKEN_BONUS * value) / sum);
}

export function search(
	rows: readonly SemanticIndexRow[],
	query: string,
	embedder: Embedder = featureModel,
	limit = 20
): SemanticHit[] {
	if (!query.trim()) return [];
	const queryVector = embedder.embed(query);
	const queryTokens = [...new Set(words(query))];
	// A row from another model revision has a different coordinate space. A
	// cosine score across the two spaces looks plausible but ranks unrelated
	// text, so those rows are never scored.
	const scored = rows
		.filter((row) => row.modelId === embedder.modelId && row.modelRevision === embedder.revision)
		.map((row) => ({
			row,
			chunks: row.chunks.map((chunk) => {
				const prepared = prepareChunk(embedder, chunk.text);
				return {
					chunk,
					similarity: cosine(queryVector, prepared.vector),
					matches: queryTokens.map((token) => prepared.folded.includes(token))
				};
			})
		}));
	const weights = tokenWeights(
		queryTokens.length,
		scored.flatMap((entry) => entry.chunks.map((chunk) => chunk.matches))
	);
	return scored
		.map(({ row, chunks: candidates }) => {
			let best: { chunk: SemanticIndexRow['chunks'][number]; score: number } | undefined;
			for (const { chunk, similarity, matches } of candidates) {
				let total = similarity;
				for (let index = 0; index < weights.length; index++)
					if (matches[index]) total += weights[index]!;
				// Keep the first chunk on a tie, matching the stable sort order.
				if (!best || total > best.score) best = { chunk, score: total };
			}
			return {
				draftId: row.draftId,
				path: row.path,
				line: best?.chunk.line ?? 1,
				score: best?.score ?? 0,
				text: (best?.chunk.text ?? '').slice(0, 220)
			};
		})
		.filter((hit) => hit.score > 0)
		.sort((left, right) => right.score - left.score)
		.slice(0, limit);
}
