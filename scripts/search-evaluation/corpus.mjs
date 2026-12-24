// Loads and validates the versioned bilingual search corpus. The browser test
// and the evaluation command share this module, so both use the same bytes.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

const corpusRoot = resolve(import.meta.dirname, 'corpus');
const queriesPath = resolve(import.meta.dirname, 'queries.json');

export const LANGUAGES = ['en', 'fr'];
export const CATEGORIES = [
	'keyword',
	'accent',
	'case',
	'stemming',
	'typo',
	'synonym',
	'phrase',
	'metadata',
	'code',
	'json',
	'slide'
];

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

/**
 * Reads the documents in a stable order that does not follow the alphabet. An
 * unranked result list must not profit from the file names.
 */
export function loadDocuments() {
	return readdirSync(corpusRoot, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => {
			const file = resolve(entry.parentPath, entry.name);
			return {
				path: relative(corpusRoot, file).split(sep).join('/'),
				content: readFileSync(file, 'utf8')
			};
		})
		.map((document) => ({ order: sha256(document.path), document }))
		.sort((left, right) => (left.order < right.order ? -1 : 1))
		.map(({ document }) => document);
}

/** Reads the queries and rejects a query that the corpus cannot answer. */
export function loadQueries(documents) {
	const { version, queries } = JSON.parse(readFileSync(queriesPath, 'utf8'));
	if (version !== 1) throw new Error(`Unsupported query file version: ${version}`);
	const paths = new Set(documents.map((document) => document.path));
	const ids = new Set();
	for (const query of queries) {
		const fail = (reason) => {
			throw new Error(`Invalid query ${query.id}: ${reason}`);
		};
		if (ids.has(query.id)) fail('duplicate id');
		ids.add(query.id);
		if (!LANGUAGES.includes(query.language)) fail('unknown language');
		if (!CATEGORIES.includes(query.category)) fail('unknown category');
		if (!['tune', 'holdout'].includes(query.split)) fail('unknown split');
		if (!query.query?.trim()) fail('empty query');
		if (!query.relevant?.length) fail('no relevant document');
		if (query.category === 'metadata' && !query.filter) fail('no filter text');
		for (const path of query.relevant) if (!paths.has(path)) fail(`missing document ${path}`);
	}
	for (const language of LANGUAGES)
		for (const category of CATEGORIES)
			for (const split of ['tune', 'holdout'])
				if (
					!queries.some(
						(query) =>
							query.language === language && query.category === category && query.split === split
					)
				)
					throw new Error(`No ${split} query for ${language} ${category}`);
	return queries;
}

/** Identity of the corpus and the expected results. A report is comparable only when it matches. */
export function corpusDigest(documents, queries) {
	const files = documents
		.map((document) => `${document.path}\0${sha256(document.content)}`)
		.sort()
		.join('\n');
	return sha256(`${files}\n${JSON.stringify(queries)}`);
}
