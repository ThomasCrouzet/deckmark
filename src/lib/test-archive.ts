// Shared arbitraries and browser stand-ins for the archive round-trip checks.
// `docs/testing/archive-round-trip.md` lists the failure modes and the rules.

import fc from 'fast-check';
import type { FileItem } from '#lib/types.js';
import type { ProjectAssetRow } from './db';
import {
	createDeck,
	createElement,
	createSlide,
	serializePresentation
} from './presentation/model';

export type StoredProject = {
	id: string;
	name: string;
	documents: FileItem[];
	assets: Pick<ProjectAssetRow, 'path' | 'mime' | 'data'>[];
};

/** jsdom has no `Blob.arrayBuffer`. A file reader returns the same bytes. */
export function installBlobReader(): void {
	Object.defineProperty(Blob.prototype, 'arrayBuffer', {
		configurable: true,
		value(this: Blob) {
			return readBlob(this);
		}
	});
}

export function readBlob(blob: Blob): Promise<ArrayBuffer> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result as ArrayBuffer);
		reader.onerror = () => reject(reader.error);
		reader.readAsArrayBuffer(blob);
	});
}

export function archiveFile(bytes: ArrayBuffer, name: string): File {
	return new File([bytes], name, { type: 'application/zip' });
}

export function dataUrl(mime: string, bytes: Uint8Array): string {
	return `data:${mime};base64,${btoa(String.fromCharCode(...bytes))}`;
}

// ─── Names ────────────────────────────────────────────────────────────────────

const HEX_ID = '0123456789abcdef0123456789abcdef';

/** Stems that every supported file system accepts. */
export const portableStem = fc.oneof(
	{
		weight: 3,
		arbitrary: fc
			.stringMatching(/^[a-z]{1,6}$/)
			.filter((stem) => !/^(?:con|prn|aux|nul)$/.test(stem))
	},
	{
		weight: 2,
		arbitrary: fc.constantFrom(
			'My Note',
			'v1.2 plan',
			'100% done',
			'a%20b',
			'(draft)',
			'Été',
			'E\u0301te\u0301',
			'日本語',
			'🚀 launch',
			'README',
			"it's",
			'x & y',
			'.hidden',
			'.mdsh',
			`Page ${HEX_ID}`,
			HEX_ID
		)
	}
);

/** Stems that a user can type, but that a portable archive must change. */
const wildStem = fc.oneof(
	fc.constantFrom(
		'Meeting: Q1',
		'a/b',
		'a\\b',
		'what?',
		'con',
		'NUL',
		'trailing ',
		'dots..',
		'del\u007f',
		'half\ud83d',
		' lead',
		'tab\there',
		'<x>',
		'...'
	),
	fc.string({ minLength: 1, maxLength: 8, unit: 'binary' })
);

export const anyStem = fc.oneof({ weight: 4, arbitrary: portableStem }, wildStem);

// ─── Text ─────────────────────────────────────────────────────────────────────

const textLine = fc.oneof(
	fc.string({ maxLength: 20 }),
	fc.string({ maxLength: 12, unit: 'binary' }).map((text) => text.replaceAll('\0', '')),
	fc.constantFrom(
		'# Heading',
		'- [ ] task #tag',
		'`[code](a.md)`',
		'```md',
		'```',
		'~~~',
		'    [[indented]]',
		'<!-- [[comment]] -->',
		'\\[[escaped]]',
		'[[]]',
		'[[missing]]',
		'[broken](',
		'[remote](https://example.com/a.md)',
		'[label][ref]',
		'[ref]: missing.md "Title"',
		'\u001b[31mred',
		'\u000c',
		'half \ud83d pair'
	)
);

const frontmatter = fc
	.record({
		title: fc.constantFrom('Plan', '"a: b"', "'x'", '2026-01-02'),
		tags: fc.constantFrom('[a, b]', '\n  - a\n  - b', 'one', '[]'),
		extra: fc.constantFrom('', '# comment\n', 'link: "[[missing]]"\n')
	})
	.map(({ title, tags, extra }) => `---\ntitle: ${title}\ntags: ${tags}\n${extra}---\n`);

/** Markdown text. `links` supplies destinations that exist in the library. */
export function markdownText(links: fc.Arbitrary<string>): fc.Arbitrary<string> {
	return fc
		.record({
			bom: fc.boolean(),
			front: fc.option(frontmatter, { nil: '' }),
			lines: fc.array(fc.oneof(textLine, links), { maxLength: 6 }),
			eol: fc.constantFrom('\n', '\r\n'),
			end: fc.boolean()
		})
		.map(({ bom, front, lines, eol, end }) => {
			const body = (front + lines.join('\n') + (end ? '\n' : '')).replaceAll('\n', eol);
			return (bom ? '\uFEFF' : '') + body;
		});
}

export const deckText: fc.Arbitrary<string> = fc
	.record({
		front: fc.option(frontmatter, { nil: '' }),
		slides: fc.array(
			fc.record({ text: textLine, notes: fc.string({ maxLength: 12, unit: 'binary' }) }),
			{ minLength: 1, maxLength: 3 }
		)
	})
	.map(({ front, slides }) =>
		serializePresentation(
			createDeck({
				...(front ? { frontmatter: front } : {}),
				slides: slides.map(({ text, notes }, index) =>
					createSlide({
						id: `slide-${index}`,
						notes,
						elements: [createElement('text', { id: `text-${index}`, content: text })]
					})
				)
			})
		)
	);

export const payload = fc.uint8Array({ minLength: 1, maxLength: 24 });

// ─── Documents ────────────────────────────────────────────────────────────────

type DocumentShape = Pick<FileItem, 'content' | 'kind' | 'mime' | 'data'> & { extension: string };

export function documentShape(links: fc.Arbitrary<string>): fc.Arbitrary<DocumentShape> {
	return fc.oneof(
		{
			weight: 4,
			arbitrary: fc.record({
				extension: fc.constantFrom('.md', '.md', '.markdown', '.mdx', '.MD'),
				content: markdownText(links)
			})
		},
		{
			weight: 1,
			arbitrary: fc.record({ extension: fc.constant('.md'), content: deckText })
		},
		{
			weight: 2,
			arbitrary: fc
				.record({
					type: fc.constantFrom(
						['.txt', undefined],
						['.py', 'text/x-python'],
						['.json', 'application/json'],
						['.svg', undefined],
						['.html', 'text/html; charset=utf-8']
					),
					explicit: fc.boolean(),
					content: markdownText(links)
				})
				.map(({ type, explicit, content }) => ({
					extension: type[0]!,
					content,
					...(explicit || type[1] ? { kind: 'code' as const } : {}),
					...(type[1] ? { mime: type[1] } : {})
				}))
		},
		{
			weight: 1,
			arbitrary: fc
				.record({
					type: fc.constantFrom(
						['.png', 'image/png', 'image'],
						['.jpg', 'image/jpeg', 'image'],
						['.bmp', 'image/bmp', 'image'],
						['.pdf', 'application/pdf', 'pdf']
					),
					bytes: payload
				})
				.map(({ type, bytes }) => ({
					extension: type[0]!,
					content: '',
					kind: type[2] as 'image' | 'pdf',
					mime: type[1]!,
					data: dataUrl(type[1]!, bytes)
				}))
		}
	);
}

export function libraryFile(
	id: string,
	name: string,
	shape: DocumentShape,
	project?: { id: string; path: string }
): FileItem {
	const { extension: _extension, ...document } = shape;
	void _extension;
	return {
		id,
		name,
		createdAt: 1,
		updatedAt: 1,
		dirty: false,
		...document,
		...(project ? { projectId: project.id, relativePath: project.path } : {})
	};
}

export const looseLibrary: fc.Arbitrary<FileItem[]> = fc
	.array(
		fc.record({
			stem: anyStem,
			shape: documentShape(
				portableStem.chain((stem) =>
					fc.constantFrom(`[[${stem}]]`, `[[${stem}|alias]]`, `[x](${encodeURIComponent(stem)}.md)`)
				)
			)
		}),
		{ minLength: 1, maxLength: 5 }
	)
	.map((entries) =>
		entries.map(({ stem, shape }, index) =>
			libraryFile(`loose-${index}`, `${stem}${shape.extension}`, shape)
		)
	);

const folder = fc.constantFrom('', '', 'notes/', 'Notes/', 'a b/', 'notes/deep/', '100%/');

/** Folds a path as the archive reader does, for duplicate checks. */
export function foldPath(path: string): string {
	return path.normalize('NFC').toLowerCase();
}

export function storedProject(id: string): fc.Arbitrary<StoredProject> {
	const target = fc.nat({ max: 5 });
	return fc
		.record({
			name: fc.oneof(
				anyStem,
				fc.constant('A long project name '.repeat(12).trim()),
				fc.constantFrom('Plan.zip', '2026')
			),
			documents: fc.array(
				fc.record({
					folder,
					stem: portableStem,
					shape: documentShape(
						fc.oneof(
							target.map((index) => `[[${id}-doc-${index}#part|by id]]`),
							portableStem.map((stem) => `[[${stem}]]`),
							payload.map((bytes) => `![inline](${dataUrl('image/png', bytes)})`)
						)
					)
				}),
				{ minLength: 1, maxLength: 5 }
			),
			assets: fc.array(
				fc.record({
					folder,
					name: fc.constantFrom('Logo.PNG', 'photo.jpeg', 'data.bin', 'Board.canvas', 'x.zip'),
					bytes: payload
				}),
				{ maxLength: 3 }
			)
		})
		.map(({ name, documents, assets }) => {
			const used = new Set<string>();
			const claim = (path: string) => {
				const key = foldPath(path);
				if (used.has(key)) return false;
				used.add(key);
				return true;
			};
			return {
				id,
				// Every stored project has a name, and its paths are in Unicode NFC.
				name: name.trim() ? name : 'Project',
				documents: documents.flatMap(({ folder, stem, shape }, index) => {
					const path = `${folder}${stem}${shape.extension}`.normalize('NFC');
					if (!claim(path)) return [];
					return [libraryFile(`${id}-doc-${index}`, path.split('/').pop()!, shape, { id, path })];
				}),
				assets: assets.flatMap(({ folder, name, bytes }) => {
					const path = `${folder}${name}`;
					if (!claim(path)) return [];
					const mime = /\.png$/i.test(name)
						? 'image/png'
						: /\.jpeg$/.test(name)
							? 'image/jpeg'
							: 'application/octet-stream';
					return [{ path, mime, data: bytes }];
				})
			};
		});
}

// ─── Obsidian vault ───────────────────────────────────────────────────────────

export interface VaultLink {
	target: number;
	style: 'wiki-stem' | 'wiki-path' | 'wiki-relative' | 'markdown' | 'angle' | 'image' | 'missing';
	suffix: string;
}
export interface VaultCase {
	root: string;
	documents: { path: string; lines: (string | VaultLink)[] }[];
	assets: { path: string; bytes: Uint8Array }[];
}

const vaultStem = fc.constantFrom(
	'Home',
	'My Note',
	'v1.2 plan',
	'100% done',
	'a%20b',
	'(draft)',
	'Été',
	"it's",
	'x.txt',
	'Daily'
);

export const vaultCase: fc.Arbitrary<VaultCase> = fc
	.record({
		root: fc.constantFrom('', 'My Vault/'),
		documents: fc.uniqueArray(
			fc.record({
				folder: fc.constantFrom('', 'notes/', 'a b/', 'notes/deep/'),
				stem: vaultStem,
				extension: fc.constantFrom('.md', '.md', '.md', '.txt', '.markdown'),
				lines: fc.array(
					fc.oneof(
						fc.constantFrom(
							'plain text',
							'```md\n[[Home]] [x](Home.md)\n```',
							'`[[Home]]`',
							'# Heading',
							'caf\u00e9 \\[[x]]'
						),
						fc.record({
							target: fc.nat({ max: 7 }),
							style: fc.constantFrom<VaultLink['style'][]>(
								'wiki-stem',
								'wiki-path',
								'wiki-relative',
								'markdown',
								'angle',
								'image',
								'missing'
							),
							suffix: fc.constantFrom('', '#Heading')
						})
					),
					{ maxLength: 5 }
				)
			}),
			// Unique stems keep every basename link unambiguous.
			{ minLength: 1, maxLength: 5, selector: (entry) => entry.stem }
		),
		assets: fc.uniqueArray(
			fc.record({
				path: fc.constantFrom('assets/Logo.png', 'notes/My Image.PNG', 'Board.canvas', 'a.pdf'),
				bytes: payload
			}),
			{ maxLength: 3, selector: (entry) => entry.path }
		)
	})
	.map(({ root, documents, assets }) => ({
		root,
		documents: documents.map(({ folder, stem, extension, lines }) => ({
			path: `${folder}${stem}${extension}`,
			lines
		})),
		assets
	}));
