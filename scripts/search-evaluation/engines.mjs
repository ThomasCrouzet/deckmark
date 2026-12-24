// Bundles the product search modules of the working tree or of a Git revision,
// and puts one ranking interface in front of them. Nothing here ships with the
// application.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build } from 'vite';

const root = resolve(import.meta.dirname, '..', '..');
const cache = resolve(root, 'node_modules/.cache/search-evaluation');
const stub = (name) => resolve(root, 'cli/stubs', name);

const ENTRY = `
export { matchInCorpus } from './src/lib/search-core';
export { buildCollection, filterRows } from './src/lib/collection';
export { documentKindForFile } from './src/lib/document-kind';
export {
	corpusRevision, cachedCooccurrenceEmbedder, featureModel, indexFiles, search
} from './src/lib/semantic-search';
`;

/** Resolves a revision name to its commit, or null for the working tree. */
export function resolveRevision(revision) {
	if (!revision) return null;
	return execFileSync('git', ['rev-parse', '--verify', `${revision}^{commit}`], {
		cwd: root,
		encoding: 'utf8'
	}).trim();
}

/** Loads the search modules. `commit` is null for the working tree. */
export async function loadModules(commit) {
	const label = commit ?? `worktree-${process.pid}`;
	const directory = resolve(cache, label);
	rmSync(directory, { recursive: true, force: true });
	mkdirSync(directory, { recursive: true });
	let source = root;
	if (commit) {
		source = resolve(directory, 'source');
		mkdirSync(source);
		const archive = execFileSync('git', ['archive', commit, 'src/lib', 'package.json'], {
			cwd: root,
			maxBuffer: 256 * 1024 * 1024
		});
		execFileSync('tar', ['-x', '-C', source], { input: archive });
	}
	const entry = '\0search-evaluation';
	const storage = '\0search-evaluation-storage';
	try {
		await build({
			configFile: false,
			root: source,
			logLevel: 'error',
			plugins: [
				// The search modules reach a rune module through the locale store.
				svelte({ configFile: false }),
				{
					name: 'search-evaluation-entry',
					enforce: 'pre',
					resolveId(id, importer) {
						if (id === 'search-evaluation') return entry;
						if (importer === entry) return this.resolve(resolve(source, id));
						if (id.endsWith('notify.svelte')) return stub('notify.ts');
						if (id === '$app/env') return stub('app-env.ts');
						if (id === './report' || id === '../report') return stub('report.ts');
						// Storage access. The evaluation holds every body and does not
						// persist a projection, so nothing reads this stub.
						if (id === './db' || id === './draft-access') return storage;
						return null;
					},
					load(id) {
						if (id === entry) return ENTRY;
						if (id === storage) return 'export const db = null, buildSearchCorpus = null;';
						return null;
					}
				}
			],
			build: {
				ssr: true,
				outDir: resolve(directory, 'out'),
				copyPublicDir: false,
				target: 'node22',
				minify: false,
				rollupOptions: {
					input: 'search-evaluation',
					output: { format: 'esm', entryFileNames: 'search.mjs', codeSplitting: false }
				}
			},
			ssr: { noExternal: true }
		});
		writeFileSync(resolve(directory, 'out/package.json'), '{"type":"module"}\n');
		return await import(pathToFileURL(resolve(directory, 'out/search.mjs')).href);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

/** The shape that the application store gives to the search modules. */
export function toFiles(documents) {
	return documents.map((document) => ({
		id: document.path,
		name: document.path.slice(document.path.lastIndexOf('/') + 1),
		relativePath: document.path,
		content: document.content,
		createdAt: 0,
		updatedAt: 0,
		dirty: false
	}));
}

/**
 * Builds the engines for one document set. Each engine returns document paths
 * in the order that the matching panel shows them.
 */
export async function createEngines(modules, documents) {
	const files = toFiles(documents);
	const local = (embedder) => {
		const started = performance.now();
		const model = embedder();
		const rows = modules.indexFiles(files, [], null, model);
		const buildMs = performance.now() - started;
		return {
			buildMs,
			rows: rows.length,
			run: (query) => modules.search(rows, query, model).map((hit) => hit.draftId)
		};
	};
	const collection = await modules.buildCollection(files, { persist: false });
	return {
		'exact-search': {
			run: (query) => [
				...new Set(
					modules
						.matchInCorpus(files, {
							query,
							caseSensitive: false,
							wholeWord: false,
							useRegex: false
						})
						.hits.map((hit) => hit.fileId)
				)
			]
		},
		'feature-hash-v1': local(() => modules.featureModel),
		'cooccurrence-v1': local(() =>
			modules.cachedCooccurrenceEmbedder(
				modules.corpusRevision('library', files),
				files.map((file) => file.content)
			)
		),
		'collection-filter': {
			// The filter field reads note properties only, so it answers only the
			// metadata queries.
			categories: ['metadata'],
			text: (query) => query.filter,
			run: (text) => modules.filterRows(collection, text).map((row) => row.id)
		}
	};
}
