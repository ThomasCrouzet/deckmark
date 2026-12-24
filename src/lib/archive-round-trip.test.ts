// Property checks for ZIP export and import (#946).
//
// `docs/testing/archive-round-trip.md` lists the failure modes, the equality
// rules, and the reason why a browser suite cannot cover the same space.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileItem } from '#lib/types.js';
import { db } from './db';
import { documentKindForFile } from './document-kind';
import { exportZip } from './export-zip';
import { filesStore } from './files.svelte';
import { normalizeImportedProject } from './import-vault';
import { projectDestinations, projectLinkReport } from './project-links';
import { projectWikiCandidates, relativeDestination, resolveProjectPath } from './project-paths';
import { readProjectZip } from './project-archive';
import { importProject } from './projects';
import { sanitizeFilename } from './services/export';
import {
	archiveFile,
	dataUrl,
	foldPath,
	installBlobReader,
	looseLibrary,
	readBlob,
	storedProject,
	vaultCase,
	type StoredProject,
	type VaultCase,
	type VaultLink
} from './test-archive';
import { wikiLinkOccurrences } from './wiki-links';

const { default: JSZip } = await import('jszip');

const saved = vi.hoisted(() => ({ blob: undefined as Blob | undefined }));

vi.mock('./services/export', async (importOriginal) => ({
	...(await importOriginal<typeof import('./services/export')>()),
	triggerDownload: async (blob: Blob) => {
		saved.blob = blob;
		return true;
	}
}));

const corpus = JSON.parse(
	readFileSync(
		join(import.meta.dirname, '../../e2e/fixtures/archive-round-trip/corpus.json'),
		'utf8'
	)
) as {
	seeds: number[];
	runsPerSeed: number;
	counterexamples: {
		id: string;
		property: 'library' | 'project' | 'vault';
		defect: string;
		value: unknown;
	}[];
};

/** Bytes are stored as arrays of numbers in the JSON corpus. */
function recorded<T>(property: string): [string, T][] {
	return corpus.counterexamples
		.filter((entry) => entry.property === property)
		.map((entry) => [`${entry.id}: ${entry.defect}`, entry.value as T]);
}

/** One property runs hundreds of complete archive cycles. */
const PROPERTY_TIMEOUT = 60_000;

async function check<T>(arbitrary: fc.Arbitrary<T>, property: (value: T) => Promise<void>) {
	const seeds = process.env.ROUND_TRIP_SEEDS?.split(',').map(Number) ?? corpus.seeds;
	for (const seed of seeds)
		await fc.assert(fc.asyncProperty(arbitrary, property), {
			seed,
			numRuns: corpus.runsPerSeed
		});
}

async function clearStorage() {
	filesStore.closedFiles = [];
	await Promise.all([db.projects.clear(), db.projectAssets.clear(), db.drafts.clear()]);
}

async function exported(files: FileItem[]): Promise<ArrayBuffer> {
	saved.blob = undefined;
	expect(await exportZip(files, 'library.zip')).toBe(true);
	return readBlob(saved.blob!);
}

/** The production path behind "Import ZIP" in the Projects panel. */
async function importArchive(bytes: ArrayBuffer, name = 'library.zip') {
	const migrated = normalizeImportedProject(await readProjectZip(archiveFile(bytes, name)));
	const project = await importProject(migrated.input);
	const documents = (await db.drafts.where('projectId').equals(project.id).toArray()).sort(
		(left, right) => left.order - right.order
	);
	const assets = await db.projectAssets.where('projectId').equals(project.id).toArray();
	return { project, documents, assets, report: migrated.report };
}

/** The document data that a round trip must keep. */
function portable(file: Pick<FileItem, 'name' | 'content' | 'kind' | 'mime' | 'data'>) {
	return {
		content: file.content.toWellFormed(),
		kind: documentKindForFile(file),
		mime: file.mime,
		data: file.data
	};
}

function byPath<T extends { path: string }>(entries: T[]): T[] {
	return entries.toSorted((left, right) => (left.path < right.path ? -1 : 1));
}

installBlobReader();
// Use the text encoder that JSZip uses in a browser, not the Node encoder.
JSZip.support.nodebuffer = false;
beforeEach(clearStorage);
afterAll(clearStorage);

describe('library ZIP', () => {
	async function libraryRoundTrip(files: FileItem[]) {
		await clearStorage();
		const { documents, assets } = await importArchive(await exported(files));
		expect(assets.map((asset) => asset.path)).toEqual([]);
		expect(documents.map(portable)).toEqual(files.map(portable));
		const names = files.map((file) =>
			sanitizeFilename(file.name.toWellFormed().replace(/[\u007f\ufffd]/g, '_')).normalize('NFC')
		);
		const count = (name: string) =>
			names.filter((other) => foldPath(other) === foldPath(name)).length;
		documents.forEach((document, index) => {
			// The library name rules can add a number to a repeated name only.
			if (count(names[index]!) === 1 && names[index] !== '.mdsh')
				expect(document.relativePath).toBe(names[index]);
		});
	}

	it.each(recorded<FileItem[]>('library'))('keeps %s', (_name, files) => libraryRoundTrip(files));

	it(
		'returns every loose document with its text, type, bytes and order',
		() => check(looseLibrary, libraryRoundTrip),
		PROPERTY_TIMEOUT
	);
});

describe('project ZIP', () => {
	async function store(project: StoredProject) {
		await db.projects.put({ id: project.id, name: project.name, createdAt: 1, updatedAt: 1 });
		await db.projectAssets.bulkPut(
			project.assets.map((asset, index) => ({
				...asset,
				id: `${project.id}-asset-${index}`,
				projectId: project.id
			}))
		);
	}

	/** Extracts the nested archive, as a user does before an import. */
	async function nested(files: FileItem[]) {
		const outer = await JSZip.loadAsync(await exported(files));
		const entries = Object.values(outer.files).filter((entry) => !entry.dir);
		expect(entries).toHaveLength(1);
		return entries[0]!.async('arraybuffer');
	}

	/** Checks the two documented rewrites and requires all other text unchanged. */
	function expectSameText(
		project: StoredProject,
		before: FileItem,
		after: string,
		assets: Map<string, Uint8Array>
	) {
		const source = before.content.toWellFormed();
		if (documentKindForFile(before) === 'code') {
			expect(after).toBe(source);
			return;
		}
		const path = before.relativePath!;
		const oldLinks = projectDestinations(source);
		const newLinks = projectDestinations(after);
		expect(newLinks).toHaveLength(oldLinks.length);
		oldLinks.forEach((link, index) => {
			const next = newLinks[index]!.source;
			// A wiki link can be inside an open Markdown destination.
			if (!link.source.startsWith('data:image/'))
				return expect(link.source.includes('[[') || next === link.source).toBe(true);
			const bytes = assets.get(resolveProjectPath(path, next) ?? '');
			expect(bytes && dataUrl('image/png', bytes)).toBe(link.source);
		});
		const oldWiki = wikiLinkOccurrences(source);
		const newWiki = wikiLinkOccurrences(after);
		expect(newWiki).toHaveLength(oldWiki.length);
		oldWiki.forEach((link, index) => {
			const next = newWiki[index]!.target;
			const id = link.target.split('#')[0]!;
			const target = project.documents.find((document) => document.id === id);
			if (!target || documentKindForFile(before) !== 'note') return expect(next).toBe(link.target);
			const found = projectWikiCandidates(
				{ projectId: project.id, relativePath: path },
				next,
				project.documents.map((document) => ({ ...document, id: `new-${document.id}` }))
			);
			expect(found.map((document) => document.relativePath)).toEqual([target.relativePath]);
		});
		const mask = (text: string) =>
			text
				.replace(
					/data:image\/png;base64,[^)]*|(?:\.\.\/)*assets\/image-[0-9a-f]{64}\.png/gi,
					'<image>'
				)
				.replace(/\[\[[^\]|]*#part\|by id\]\]/g, '<wiki>');
		expect(mask(after)).toBe(mask(source));
	}

	async function projectRoundTrip(project: StoredProject) {
		await clearStorage();
		// A project without a document has no library entry. See the open risks.
		if (!project.documents.length) return;
		await store(project);
		const archive = await nested(project.documents);
		const first = await importArchive(archive, 'renamed.zip');
		// The reader accepts 200 characters, so the writer shortens a longer name.
		expect(first.project.name).toBe(project.name.slice(0, 200));
		expect(first.report.renamed).toEqual([]);
		expect(first.documents.map((document) => document.relativePath)).toEqual(
			project.documents.map((document) => document.relativePath)
		);
		const assets = new Map(first.assets.map((asset) => [asset.path, asset.data]));
		first.documents.forEach((document, index) => {
			const before = project.documents[index]!;
			const { content: _before, ...metadata } = portable(before);
			void _before;
			expect(portable(document)).toMatchObject(metadata);
			expectSameText(project, before, document.content, assets);
		});
		const plain = (entries: StoredProject['assets']) =>
			byPath(entries.map(({ path, mime, data }) => ({ path, mime, data: [...data] })));
		expect(
			plain(first.assets.filter((asset) => !/^assets\/image-[0-9a-f]{64}/.test(asset.path)))
		).toEqual(plain(project.assets));

		// The report of an archive agrees with the check of the imported project.
		const report = JSON.parse(
			await (await JSZip.loadAsync(archive)).file('.mdsh/link-report.json')!.async('string')
		) as { issues: unknown[] };
		expect(report.issues).toEqual(
			projectLinkReport(
				first.documents.map((document) => ({
					relativePath: document.relativePath!,
					content: document.content
				})),
				first.assets.map((asset) => asset.path)
			)
		);

		// A second generation is a fixed point.
		const second = await importArchive(
			await nested(first.documents.map((document) => ({ ...document, dirty: false }) as FileItem))
		);
		expect(
			second.documents.map(({ relativePath, content }) => ({ relativePath, content }))
		).toEqual(first.documents.map(({ relativePath, content }) => ({ relativePath, content })));
		expect(plain(second.assets)).toEqual(plain(first.assets));
	}

	it.each(recorded<StoredProject>('project'))('keeps %s', (_name, project) =>
		projectRoundTrip({
			...project,
			assets: project.assets.map((asset) => ({ ...asset, data: Uint8Array.from(asset.data) }))
		})
	);

	it(
		'returns every document, asset, type and link target',
		() => check(storedProject('project-a'), projectRoundTrip),
		PROPERTY_TIMEOUT
	);
});

describe('Obsidian vault', () => {
	const TEXT = /\.(?:md|markdown|txt)$/;

	function authored(
		vault: VaultCase,
		from: string,
		link: VaultLink
	): { text: string; to?: string } {
		const { style, suffix } = link;
		if (style === 'missing') return { text: `[x](absent.md${suffix})` };
		const list = style === 'image' ? vault.assets : vault.documents;
		if (!list.length) return { text: 'no target' };
		const to = list[link.target % list.length]!.path;
		const base = to.split('/').pop()!;
		const relative = relativeDestination(from, to);
		switch (style) {
			case 'wiki-stem': {
				const stem = base.replace(TEXT, '');
				// `x.txt` is a stem and also looks like a file name.
				return { text: `[[${TEXT.test(stem) ? base : stem}${suffix}|x]]`, to };
			}
			case 'wiki-path':
				return { text: `[[${to}${suffix}]]`, to };
			case 'wiki-relative':
				return { text: `[[${relative}${suffix}|x]]`, to };
			case 'angle':
				return { text: `[x](<${relative.replaceAll('%20', ' ')}${suffix}>)`, to };
			case 'image':
				return { text: `![x](${relative})`, to };
			default:
				return { text: `[x](${relative}${suffix} "title")`, to };
		}
	}

	async function vaultImport(vault: VaultCase) {
		await clearStorage();
		const zip = new JSZip();
		const expected = vault.documents.map((document) => ({
			path: document.path.normalize('NFC'),
			lines: document.lines.map((line) =>
				typeof line === 'string'
					? { text: line, link: undefined }
					: { ...authored(vault, document.path, line), link: line }
			)
		}));
		zip.file(`${vault.root}.obsidian/app.json`, '{}');
		zip.file(`${vault.root}.obsidian/plugins/x/main.js`, '1');
		for (const document of expected)
			zip.file(`${vault.root}${document.path}`, document.lines.map((line) => line.text).join('\n'));
		for (const asset of vault.assets) zip.file(`${vault.root}${asset.path}`, asset.bytes);
		// One file at the vault root shows that no folder inside the vault is a wrapper.
		zip.file(`${vault.root}Root.md`, 'root');
		const result = await importArchive(await zip.generateAsync({ type: 'arraybuffer' }));

		expect(result.report.kind).toBe('obsidian');
		expect(result.report.skipped).toHaveLength(2);
		expect(result.documents.map((document) => document.relativePath).toSorted()).toEqual(
			[...expected.map((document) => document.path), 'Root.md'].toSorted()
		);
		expect(byPath(result.assets.map(({ path, data }) => ({ path, bytes: [...data] })))).toEqual(
			byPath(vault.assets.map(({ path, bytes }) => ({ path, bytes: [...bytes] })))
		);

		const missing: string[] = [];
		for (const document of expected) {
			const row = result.documents.find((entry) => entry.relativePath === document.path)!;
			const lines = row.content.split('\n');
			const source = document.lines.flatMap((line) =>
				line.text.split('\n').map((text) => ({ ...line, text }))
			);
			expect(lines).toHaveLength(Math.max(1, source.length));
			source.forEach((line, index) => {
				const text = lines[index]!;
				if (!line.link || line.to === undefined) {
					expect(text).toBe(line.text);
					if (line.link?.style === 'missing') missing.push(`${document.path}: ${line.text}`);
					return;
				}
				const parts = line.link.style.startsWith('wiki')
					? /^(\[\[)([^\]|]*)(\|x\]\]|\]\])$/
					: /^(!?\[x\]\(<?)([^>)"]*?)(>?\)| "title"\))$/;
				const before = parts.exec(line.text)!;
				const after = parts.exec(text)!;
				expect(after, `${line.text} became ${text}`).not.toBeNull();
				expect([after[1], after[3]]).toEqual([before[1], before[3]]);
				if (line.link.style !== 'image')
					expect(after[2]!.endsWith(line.link.suffix), text).toBe(true);
				const target = line.link.style.startsWith('wiki')
					? projectWikiCandidates(row, after[2]!, result.documents).map(
							(entry) => entry.relativePath
						)
					: [resolveProjectPath(document.path, after[2]!)];
				expect(target, `${document.path}: ${line.text} became ${text}`).toEqual([line.to]);
			});
		}
		expect(result.report.links.map((link) => link.document).toSorted()).toEqual(
			missing.map((entry) => entry.split(': ')[0]).toSorted()
		);

		// The imported vault then has the same guarantee as any other project.
		const files = result.documents.map((document) => ({ ...document, dirty: false }) as FileItem);
		const outer = await JSZip.loadAsync(await exported(files));
		const archive = await Object.values(outer.files)[0]!.async('arraybuffer');
		const again = await importArchive(archive);
		expect(again.documents.map(({ relativePath, content }) => ({ relativePath, content }))).toEqual(
			result.documents.map(({ relativePath, content }) => ({ relativePath, content }))
		);
	}

	it.each(recorded<VaultCase>('vault'))('keeps %s', (_name, vault) =>
		vaultImport({
			...vault,
			assets: vault.assets.map((asset) => ({ ...asset, bytes: Uint8Array.from(asset.bytes) }))
		})
	);

	it(
		'keeps every file, all text and each link target',
		() => check(vaultCase, vaultImport),
		PROPERTY_TIMEOUT
	);
});
