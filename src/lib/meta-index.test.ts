import { describe, it, expect, vi } from 'vitest';
import { MetaIndex } from './meta-index';
import { WikiLinkIndex } from './wiki-link-index';
import type { FileItem } from './types';
import { deriveMetadata, type MetadataSnapshot } from './metadata-derive';
import { updateMetadata } from './metadata-update';

function makeFile(partial: Partial<FileItem> & { id: string; name: string }): FileItem {
	return {
		content: '',
		createdAt: 0,
		updatedAt: 0,
		dirty: false,
		...partial
	};
}

function makeIndex(initial: FileItem[] = []) {
	const files: FileItem[] = [...initial];
	const index = new MetaIndex(() => files, undefined, WikiLinkIndex);
	return { index, files };
}

describe('Deferred metadata projection', () => {
	it('uses durable title, tags and targets before a closed body is hydrated', () => {
		const { index } = makeIndex([
			makeFile({
				id: 'closed',
				name: 'closed.md',
				content: '',
				contentDeferred: true,
				derivedMetadata: {
					id: 'closed',
					contentHash: 'hash',
					contentLength: 120,
					title: 'Durable title',
					documentTitle: 'Durable title',
					tags: ['alpha', 'beta'],
					targets: ['Visible'],
					hasBlocks: false,
					hasIncludes: false
				}
			}),
			makeFile({ id: 'visible', name: 'Visible.md', content: '# Visible\n' })
		]);
		expect(index.displayTitle('closed')).toBe('Durable title');
		expect(index.getTags('closed')).toEqual(['alpha', 'beta']);
		expect(index.allTags).toEqual(['alpha', 'beta']);
		expect(index.backlinks('visible').map((file) => file.id)).toEqual(['closed']);
	});
});

describe('Metadata worker derivation parity', () => {
	it('reuses plain body edits but fully parses structural edits', () => {
		const source = {
			name: 'note.md',
			isNote: true,
			content: '---\ntitle: Title\ntags: [one]\n---\n# Heading\n\nPlain body.\n[[Target]]\n'
		};
		const previous = deriveMetadata(source);
		const plain = { ...source, content: source.content.replace('Plain body.', 'Plain body text.') };
		const reused = updateMetadata(previous, plain, [
			{
				from: source.content.indexOf('Plain body.'),
				to: source.content.indexOf('Plain body.') + 11,
				insert: 'Plain body text.'
			}
		]);
		expect(reused.incremental).toBe(true);
		expect(reused.snapshot).toEqual(deriveMetadata(plain));
		for (const [before, after] of [
			['Title', 'Next'],
			['[one]', '[two]'],
			['Heading', 'Changed'],
			['Target', 'Other'],
			['Plain body.', '`[[Other]]`'],
			['Plain body.', '```\n[[Other]]']
		]) {
			const changed = { ...source, content: source.content.replace(before!, after!) };
			const from = source.content.indexOf(before!);
			const result = updateMetadata(previous, changed, [
				{ from, to: from + before!.length, insert: after! }
			]);
			expect(result.incremental).toBe(false);
			expect(result.snapshot).toEqual(deriveMetadata(changed));
		}
	});

	it('matches full recomputation through revision deltas at parser boundaries', () => {
		const fragments = [
			'Plain body.',
			'[[Target|alias]]',
			'`[[Hidden]]`',
			'```md\n[[Hidden]]\n```',
			'~~~\n[[Hidden]]\n~~~',
			'    [[Code]]',
			'- item\n    [[Target]]',
			'\\[[Escaped]]',
			'# Heading',
			'[[../Target#anchor]]',
			'---\ntitle: YAML\ntags: [one, two]\n---',
			'\uFEFF',
			'\r\n',
			'Accented text, with a dash - and an apostrophe.\n'
		];
		let seed = 911;
		let content = 'Plain body.\n';
		let previous: MetadataSnapshot | undefined;
		let incremental = 0;
		for (let step = 0; step < 600; step++) {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			const at = seed % (content.length + 1);
			const remove = Math.min(seed % 9, content.length - at);
			const fragment = fragments[(seed >>> 8) % fragments.length]!;
			const next = content.slice(0, at) + fragment + content.slice(at + remove);
			const source = { name: 'note.md', content: next, isNote: step % 17 !== 0 };
			const result = updateMetadata(previous, source, [
				{ from: at, to: at + remove, insert: fragment }
			]);
			expect(result.snapshot, `seed=${seed}, step=${step}`).toEqual(deriveMetadata(source));
			if (result.incremental) incremental += 1;
			previous = result.snapshot;
			content = next;
		}
		expect(incremental, 'the corpus must exercise the reuse path').toBeGreaterThan(0);
	});

	it('matches full recomputation through seeded edits at parser boundaries', () => {
		const fragments = [
			'Plain body.',
			'[[Target|alias]]',
			'`[[Hidden]]`',
			'```md\n[[Hidden]]\n```',
			'~~~\n[[Hidden]]\n~~~',
			'    [[Code]]',
			'- item\n    [[Target]]',
			'\\[[Escaped]]',
			'# Heading',
			'[[../Target#anchor]]',
			'---\ntitle: YAML\ntags: [one, two]\n---',
			'\uFEFF',
			'\r\n'
		];
		let seed = 307;
		let content = 'Plain body.\n';
		let previous: MetadataSnapshot | undefined;
		for (let step = 0; step < 600; step++) {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			const at = seed % (content.length + 1);
			const fragment = fragments[(seed >>> 8) % fragments.length]!;
			content = content.slice(0, at) + fragment + content.slice(at + (seed % 9));
			if (content.length > 4_000) content = content.slice(seed % 1_000);
			const source = { name: 'note.md', content, isNote: step % 17 !== 0 };
			const result = updateMetadata(previous, source);
			expect(result.snapshot, `seed=${seed}, step=${step}`).toEqual(deriveMetadata(source));
			previous = result.snapshot;
		}
	});
});

describe('Deferred metadata snapshots', () => {
	it('keeps tags and backlinks coherent until the latest revision is published', async () => {
		const files = [
			makeFile({ id: 't', name: 'Target.md' }),
			makeFile({ id: 's', name: 'Source.md', content: '---\ntags: [old]\n---\n[[Target]]' })
		];
		let published = 0;
		// The deferred job publishes in its own task. Wait for that task instead of
		// polling with a budget that a loaded host can exceed.
		let notify: () => void = () => {};
		const publication = new Promise<void>((resolve) => (notify = resolve));
		const index = new MetaIndex(
			() => files,
			() => {
				published += 1;
				notify();
			},
			WikiLinkIndex
		);
		expect(index.allTags).toEqual(['old']);
		expect(index.backlinks('t').map((file) => file.id)).toEqual(['s']);
		files[1]!.content = '---\ntags: [obsolete]\n---\n';
		index.invalidateMeta('s');
		files[1]!.content = '---\ntags: [latest]\n---\n';
		index.invalidateMeta('s');
		expect(index.getTags('s')).toEqual(['old']);
		expect(index.allTags).toEqual(['old']);
		expect(index.backlinks('t').map((file) => file.id)).toEqual(['s']);
		await publication;
		expect(index.getTags('s')).toEqual(['latest']);
		expect(index.allTags).toEqual(['latest']);
		expect(index.backlinks('t')).toEqual([]);
		expect(published).toBe(1);
		index.dispose();
	});

	it('drops removed and disposed work without restoring its contributions', async () => {
		const files = [makeFile({ id: 's', name: 'Source.md', content: '---\ntags: [old]\n---\n' })];
		const index = new MetaIndex(
			() => files,
			() => {},
			WikiLinkIndex
		);
		expect(index.allTags).toEqual(['old']);
		files[0]!.content = '---\ntags: [obsolete]\n---\n';
		index.invalidateMeta('s');
		files.splice(0);
		index.invalidateMeta('s');
		await new Promise((resolve) => setTimeout(resolve, 30));
		expect(index.allTags).toEqual([]);
		expect(index.getTags('s')).toEqual([]);
		index.dispose();
	});
});

describe('MetaIndex - displayTitle', () => {
	it('returns the file name without .md when front matter is absent', () => {
		const { index, files } = makeIndex();
		const f = makeFile({ id: '3', name: 'note.md', content: '# Premier Titre\n\nbody' });
		files.push(f);
		expect(index.displayTitle('3')).toBe('note');
		expect(index.documentTitle('3')).toBe('Premier Titre');
	});

	it('returns the H1 when front matter has no title', () => {
		const { index, files } = makeIndex();
		const f = makeFile({
			id: '3b',
			name: 'note.md',
			content: '---\ntags: [foo]\n---\n# Mon Titre H1\n\nbody'
		});
		files.push(f);
		expect(index.displayTitle('3b')).toBe('Mon Titre H1');
	});

	it('uses YAML title before H1 and file name', () => {
		const { index, files } = makeIndex();
		const f = makeFile({
			id: '4',
			name: 'doc.md',
			content: '---\ntitle: YAML gagne\n---\n# H1 perd\n\nbody'
		});
		files.push(f);
		expect(index.displayTitle('4')).toBe('YAML gagne');
	});

	it('supports single quotes in a YAML title', () => {
		const { index, files } = makeIndex();
		const f = makeFile({ id: '5', name: 'q.md', content: "---\ntitle: 'Mon titre'\n---\n" });
		files.push(f);
		expect(index.displayTitle('5')).toBe('Mon titre');
	});
});

describe('MetaIndex - per-id tag lookup', () => {
	it('reuses the id map instead of scanning the whole library for every lookup', () => {
		const files = Array.from({ length: 200 }, (_, i) =>
			makeFile({ id: `f-${i}`, name: `note-${i}.md`, content: `---\ntags: [tag-${i % 7}]\n---\n` })
		);
		let reads = 0;
		const counted = new Proxy(files, {
			get(target, key, receiver) {
				if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1;
				return Reflect.get(target, key, receiver);
			}
		});
		const index = new MetaIndex(() => counted, undefined, WikiLinkIndex);
		for (const file of files) index.getTags(file.id);
		reads = 0;
		for (const file of files)
			expect(index.getTags(file.id)).toEqual([`tag-${Number(file.id.slice(2)) % 7}`]);
		expect(reads).toBe(0);
	});
});

describe('MetaIndex - allTags', () => {
	it('lists all unique tags in alphabetical order', () => {
		const { index, files } = makeIndex();
		files.push(makeFile({ id: 'x', name: 'x.md', content: '---\ntags: [svelte, dev]\n---\n' }));
		files.push(makeFile({ id: 'y', name: 'y.md', content: '---\ntags: [dev, typescript]\n---\n' }));
		expect(index.allTags).toEqual(['dev', 'svelte', 'typescript']);
	});
});

describe('MetaIndex - backlinks', () => {
	it('excludes self-links', () => {
		const { index, files } = makeIndex();
		const self = makeFile({ id: 's', name: 'Self.md', content: '[[Self]]' });
		files.push(self);
		expect(index.backlinks('s')).toEqual([]);
	});

	it('finds names without case sensitivity', () => {
		const { index, files } = makeIndex();
		const target = makeFile({ id: 'ci', name: 'CasseSens.md', content: '' });
		const linker = makeFile({ id: 'li', name: 'Linker.md', content: '[[cassesens]]' });
		files.push(target, linker);
		const bl = index.backlinks('ci');
		expect(bl.map((f) => f.id)).toContain('li');
	});
});

describe('MetaIndex - resolveWikiLink', () => {
	it('uses an exact ID first', () => {
		const { index, files } = makeIndex();
		files.push(makeFile({ id: 'abc-123', name: 'note.md', content: '' }));
		expect(index.resolveWikiLink('abc-123')).toBe('abc-123');
	});

	it('finds a name without its extension or case sensitivity', () => {
		const { index, files } = makeIndex();
		files.push(makeFile({ id: 'n1', name: 'Mon Document.md', content: '' }));
		expect(index.resolveWikiLink('mon document')).toBe('n1');
	});
});

describe('MetaIndex - invalidateMeta cache updates', () => {
	it('invalidates the backlinks index until the next access', () => {
		const { index, files } = makeIndex();
		const target = makeFile({ id: 't', name: 'Target.md', content: '' });
		const src = makeFile({ id: 's', name: 'Src.md', content: '[[Target]]' });
		files.push(target, src);
		expect(index.backlinks('t').map((f) => f.id)).toContain('s');
		files[1]!.content = 'plus de lien';
		index.invalidateMeta('s');
		expect(index.backlinks('t')).toEqual([]);
	});
});

describe('MetaIndex - content-only edit', () => {
	it('keeps wiki buckets and backlink caches for an unchanged location and target set', () => {
		const { index, files } = makeIndex();
		files.push(
			makeFile({ id: 'target', name: 'Target.md', content: '# Target\n' }),
			makeFile({ id: 'source', name: 'Source.md', content: '[[Target]]\n' })
		);
		index.backlinks('target');
		const detach = vi.spyOn(
			WikiLinkIndex.prototype as unknown as { detach: (id: string) => void },
			'detach'
		);
		files[1]!.content = '[[Target]] and plain text\n';
		index.invalidateMeta('source');
		expect(index.backlinks('target').map((file) => file.id)).toEqual(['source']);
		expect(detach).not.toHaveBeenCalled();
		detach.mockRestore();
	});
});

describe('MetaIndex - getMeta', () => {
	it('recalculates after content changes', () => {
		const { index, files } = makeIndex();
		const f = makeFile({ id: 'c2', name: 'doc.md', content: '---\ntitle: Ancien\n---\n' });
		files.push(f);
		const before = index.getMeta(f);
		f.content = '---\ntitle: Nouveau\n---\n';
		index.invalidateMeta('c2');
		const after = index.getMeta(f);
		expect(after.title).toBe('Nouveau');
		expect(before).not.toBe(after);
	});
});

describe('MetaIndex - front-matter fast path (supported subset)', () => {
	it('title quoted and unquoted match', () => {
		const { index, files } = makeIndex();
		files.push(makeFile({ id: 't1', name: 'a.md', content: '---\ntitle: Hello\n---\n# body\n' }));
		files.push(
			makeFile({ id: 't2', name: 'b.md', content: '---\ntitle: "Hello quoted"\n---\n# body\n' })
		);
		expect(index.displayTitle('t1')).toBe('Hello');
		expect(index.displayTitle('t2')).toBe('Hello quoted');
	});

	it('tags flow sequence and CSV single-line', () => {
		const { index, files } = makeIndex();
		files.push(makeFile({ id: 'g1', name: 'g1.md', content: '---\ntags: [alpha, beta]\n---\n' }));
		files.push(makeFile({ id: 'g2', name: 'g2.md', content: '---\ntags: gamma, delta\n---\n' }));
		expect(index.getTags('g1').sort()).toEqual(['alpha', 'beta']);
		expect(index.getTags('g2').sort()).toEqual(['delta', 'gamma']);
	});

	it('reads multiline tags blocks and block-scalar titles', () => {
		const { index, files } = makeIndex();
		files.push(
			makeFile({
				id: 'ml',
				name: 'ml.md',
				content: '---\ntags:\n  - one\n  - two\ntitle: Multi\n---\n'
			})
		);
		expect(index.displayTitle('ml')).toBe('Multi');
		expect(index.getTags('ml')).toEqual(['one', 'two']);
	});

	it('reads literal and folded title scalars and quoted tags', () => {
		const { index, files } = makeIndex();
		files.push(
			makeFile({
				id: 'literal',
				name: 'literal.md',
				content: '---\ntitle: |\n  Line one\n  Line two\n---\n'
			})
		);
		files.push(
			makeFile({
				id: 'folded',
				name: 'folded.md',
				content: '---\ntitle: >-\n  Folded\n  title\n---\n'
			})
		);
		files.push(
			makeFile({
				id: 'block',
				name: 'block.md',
				content: '---\ntags:\n  - \'alpha beta\' # comment\n  - "gamma"\n---\n'
			})
		);
		expect(index.displayTitle('literal')).toBe('Line one\nLine two');
		expect(index.displayTitle('folded')).toBe('Folded title');
		expect(index.getTags('block')).toEqual(['alpha beta', 'gamma']);
	});
});
