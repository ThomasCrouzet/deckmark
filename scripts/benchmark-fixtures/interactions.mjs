// Versioned corpus for the interaction report. Increase the version when a
// generator, a document count or a document body changes. Two reports are
// comparable only when `version` and `sha256` are equal.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { largeNote, libraryRows, projectRows } from './corpus.mjs';
import { modeFixture } from './modes.mjs';

export const INTERACTION_CORPUS_VERSION = 1;
const EPOCH = 1_700_000_000_000;

/** @param {string} id @param {string} content @param {number} order */
function note(id, content, order) {
	return { id, name: `${id}.md`, content, createdAt: EPOCH, updatedAt: EPOCH, order, open: true };
}

/**
 * Recompute the feature list from the document bodies. The descriptor claims
 * these features, so a generator change that drops one must fail closed here,
 * the same rule as the mixed fixture self-checks in `loadFixtures`. The list
 * keeps the same strings and order, so a report that issue #945 reads keeps
 * its shape. The corpus version changes only when a body or a count changes.
 * @param {Array<{ content?: string }>} documents
 */
function verifiedFeatures(documents) {
	const bodies = documents.map((row) => row.content ?? '');
	const checks = {
		'large-library': documents.length >= 900,
		'long-documents': bodies.some((body) => body.length >= 200_000),
		tables: bodies.some((body) => /^\|\s*:?-{3,}/m.test(body)),
		images: bodies.some((body) => /!\[[^\]]*\]\(data:image\//.test(body)),
		mermaid: bodies.some((body) => /^```mermaid\s*$/m.test(body)),
		katex: bodies.some((body) => /\$[^$\n]*[\\_^][^$\n]*\$/.test(body))
	};
	const missing = Object.keys(checks).filter((name) => !checks[name]);
	if (missing.length)
		throw new Error(`Interaction corpus lost its features: ${missing.join(', ')}`);
	return Object.keys(checks);
}

/**
 * `library-900` holds 300 open library notes, one project with 600 documents,
 * and three long notes. `open-900` holds 900 open library notes and the same
 * long notes, without a project. Together the notes contain tables, images,
 * Mermaid diagrams and KaTeX formulas.
 * @param {'library-900' | 'open-900'} id
 */
export async function interactionCorpus(id = 'library-900') {
	if (id !== 'library-900' && id !== 'open-900')
		throw new Error(`Unknown interaction corpus: ${id}`);
	const mixed = await readFile(join(import.meta.dirname, 'note-200k-mixed.md'), 'utf8');
	const long = [
		note('bench-large', largeNote(), -3),
		note('bench-rich', modeFixture('read-rich-30').content, -2),
		note('bench-mixed', mixed, -1)
	];
	const project = id === 'library-900' ? projectRows() : null;
	const documents = [
		...long,
		...libraryRows(id === 'library-900' ? 300 : 900),
		...(project?.documents ?? [])
	];
	const serialized = JSON.stringify({ documents, project: project?.project ?? null });
	return {
		documents,
		project: project?.project ?? null,
		descriptor: {
			id,
			version: INTERACTION_CORPUS_VERSION,
			documents: documents.length,
			openDocuments: documents.filter((row) => row.open).length,
			bytes: Buffer.byteLength(serialized),
			sha256: createHash('sha256').update(serialized).digest('hex'),
			features: verifiedFeatures(documents)
		}
	};
}
