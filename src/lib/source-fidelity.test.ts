import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { remark } from 'remark';
import remarkGfm from 'remark-gfm';
import { stripFrontmatter } from './frontmatter';
import { SourceFidelity } from './source-fidelity';
import { noteContent } from '../../scripts/benchmark-fixtures/corpus.mjs';

const processor = remark();
// One parse of a large note costs as much as the work under test. The routes
// below parse the same document text more than once, so keep the tree per text
// and hand each caller its own copy.
const trees = new Map<string, ReturnType<typeof processor.parse>>();
const parse = (value: string): ReturnType<typeof processor.parse> => {
	let tree = trees.get(value);
	if (tree === undefined) {
		tree = processor.parse(value);
		trees.set(value, tree);
	}
	return structuredClone(tree);
};
// Serializing one document costs a parse and a stringify, so keep its form.
const serialized = new Map<string, string>();
const normalize = (value: string): string => {
	let result = serialized.get(value);
	if (result === undefined) {
		result = String(processor.processSync(value));
		serialized.set(value, result);
	}
	return result;
};
let paths: string[] = [];
const observe = (event: Event) => paths.push((event as CustomEvent<string>).detail);

beforeEach(() => {
	paths = [];
	vi.stubEnv('VITE_SOURCE_FIDELITY_METRICS', '1');
	window.addEventListener('deckmark:source-fidelity', observe);
});

afterEach((context) => {
	window.removeEventListener('deckmark:source-fidelity', observe);
	vi.unstubAllEnvs();
	Object.assign(context.task.meta, {
		pathCounts: {
			fastPath: paths.filter((path) => path === 'fastPath').length,
			blockFallback: paths.filter((path) => path === 'blockFallback').length,
			fullSerializer: paths.filter((path) => path === 'fullSerializer').length
		}
	});
});

function editor(source: string, baseline?: string) {
	return new SourceFidelity(source, baseline ?? normalize(source), parse, normalize);
}

describe('source span preservation', () => {
	it('ignores a hint whose span does not match the length change', () => {
		// The image round trip can lengthen the text after the editor computed
		// the hint, so the hint can end before the new text ends.
		const fidelity = editor('', '');
		const image = '![1.00](data:image/jpeg;base64,AAAA//2Q==)';
		const hint = { previousFrom: 0, previousTo: 0, nextFrom: 0, nextTo: image.length - 6 };
		expect(fidelity.restore(image, true, hint)).toBe(image);
	});

	it('changes one word and keeps nearby syntax', () => {
		const fidelity = editor('Heading\n=======\n\nA small bird. Keep &amp; this.\n');
		expect(fidelity.restore('# Heading\n\nA bright bird. Keep & this.\n')).toBe(
			'Heading\n=======\n\nA bright bird. Keep &amp; this.\n'
		);
	});

	it('replaces text across inline marks', () => {
		const fidelity = editor('Keep _this_.\n\nThe __small__ bird sings.\n');
		expect(fidelity.restore('Keep *this*.\n\nThe bright bird sings.\n')).toBe(
			'Keep _this_.\n\nThe bright bird sings.\n'
		);
	});

	it('targets the second identical sentence in one leaf', () => {
		const fidelity = editor('A small bird. Keep &amp; this. A small bird.\n');
		expect(fidelity.restore('A small bird. Keep & this. A bright bird.\n')).toBe(
			'A small bird. Keep &amp; this. A bright bird.\n'
		);
	});

	it('targets the second identical block', () => {
		const fidelity = editor('* A small bird.\n\nA small bird.\n\nA small bird.\n');
		expect(fidelity.restore('* A small bird.\n\nA bright bird.\n\nA small bird.\n')).toBe(
			'* A small bird.\n\nA bright bird.\n\nA small bird.\n'
		);
	});

	it('splits a block and keeps its neighbors', () => {
		const fidelity = editor('Heading\n=======\n\nFirst. Second.\n\n_Keep_.\n');
		expect(fidelity.restore('# Heading\n\nFirst.\n\nSecond.\n\n*Keep*.\n')).toBe(
			'Heading\n=======\n\nFirst.\n\nSecond.\n\n_Keep_.\n'
		);
	});

	it('joins blocks and keeps its neighbors', () => {
		const fidelity = editor('Heading\n=======\n\nFirst.\n\nSecond.\n\n_Keep_.\n');
		expect(fidelity.restore('# Heading\n\nFirst. Second.\n\n*Keep*.\n')).toBe(
			'Heading\n=======\n\nFirst. Second.\n\n_Keep_.\n'
		);
	});

	it('appends new blocks at the last block end, before the file newline', () => {
		// A publication without an edit hint keeps the whole-document route. The
		// appended block owns the separator only, so the file keeps its own
		// newline and the previous block does not gain a blank line.
		const fidelity = editor('First.\n\nThe last paragraph stays.\n');
		expect(
			fidelity.restore(
				'First.\n\nThe last paragraph stays.\n\nAdded alpha.\n\nAdded bravo.\n\nAdded charlie.\n'
			)
		).toBe(
			'First.\n\nThe last paragraph stays.\n\nAdded alpha.\n\nAdded bravo.\n\nAdded charlie.\n'
		);
	});

	it('removes appended blocks and keeps the file newline', () => {
		// Undo of an append runs the whole-document route again. The removed run
		// takes its own separator with it, so no blank line and no second final
		// newline stay behind.
		const source = 'First.\n\nThe last paragraph stays.\n';
		const fidelity = editor(source);
		expect(
			fidelity.restore(
				'First.\n\nThe last paragraph stays.\n\nAdded alpha.\n\nAdded bravo.\n\nAdded charlie.\n'
			)
		).toBe(
			'First.\n\nThe last paragraph stays.\n\nAdded alpha.\n\nAdded bravo.\n\nAdded charlie.\n'
		);
		expect(fidelity.restore(source)).toBe(source);
	});

	it('adds delimiters for a new mark', () => {
		const fidelity = editor('Keep _this_.\n\nA small bird.\n');
		expect(fidelity.restore('Keep *this*.\n\nA **small** bird.\n')).toBe(
			'Keep _this_.\n\nA **small** bird.\n'
		);
	});

	it('removes delimiters with a removed mark', () => {
		const fidelity = editor('Keep _this_.\n\nA __small__ bird.\n');
		expect(fidelity.restore('Keep *this*.\n\nA small bird.\n')).toBe(
			'Keep _this_.\n\nA small bird.\n'
		);
	});

	it('keeps CRLF when text and blocks change', () => {
		const fidelity = editor('Heading\r\n=======\r\n\r\nA small bird.\r\n');
		expect(fidelity.restore('# Heading\n\nA bright bird.\n\nAnother bird.\n')).toBe(
			'Heading\r\n=======\r\n\r\nA bright bird.\r\n\r\nAnother bird.\r\n'
		);
	});

	it('keeps the BOM prefix through the editor source boundary', () => {
		const source = '\uFEFF---\r\ntitle: Bird\r\n---\r\n\r\nA small bird.\r\n';
		const { raw, content } = stripFrontmatter(source);
		expect(raw + editor(content).restore('A bright bird.\n')).toBe(
			'\uFEFF---\r\ntitle: Bird\r\n---\r\n\r\nA bright bird.\r\n'
		);
	});

	it('keeps a document without a final newline', () => {
		expect(editor('A small bird.').restore('A bright bird.\n')).toBe('A bright bird.');
	});

	it('keeps empty input and inserts its first block', () => {
		const fidelity = editor('');
		expect(fidelity.restore('')).toBe('');
		expect(fidelity.restore('A bird.\n')).toBe('A bird.');
	});

	it('rejects an unsafe code delimiter patch and serializes the changed block', () => {
		const fidelity = editor('Heading\n=======\n\n`bird`\n');
		expect(fidelity.restore('# Heading\n\n``bi`rd``\n')).toBe('Heading\n=======\n\n``bi`rd``\n');
		expect(paths).toEqual(['blockFallback']);
	});

	it('uses the full serializer when both candidates fail the semantic check', () => {
		// This parser retains definitions. Neither candidate can match an inline link.
		const fidelity = editor('[bird][ref]\n\n[ref]: /bird\n', '[bird](/bird)\n');
		expect(fidelity.restore('[bright bird](/bird)\n')).toBe('[bright bird](/bird)\n');
		expect(paths).toEqual(['fullSerializer']);
	});

	it('returns the exact source on undo after a cached edit', () => {
		const fidelity = editor('A __small__ bird.');
		expect(fidelity.restore('A **bright** bird.\n')).toBe('A __bright__ bird.');
		expect(fidelity.restore('A **bright** bird.\n')).toBe('A __bright__ bird.');
		expect(fidelity.restore('A **small** bird.\n')).toBe('A __small__ bird.');
		// Both the accepted edit and the undo stay on the scoped path.
		expect(paths).toEqual(['fastPath', 'fastPath']);
	});
});

describe('bounded paragraph reconciliation', () => {
	function observed(source: string) {
		const parsed: number[] = [];
		const normalized: number[] = [];
		const baseline = normalize(source);
		const fidelity = new SourceFidelity(
			source,
			baseline,
			(value) => {
				parsed.push(value.length);
				return parse(value);
			},
			(value) => {
				normalized.push(value.length);
				return normalize(value);
			}
		);
		parsed.length = 0;
		return { fidelity, baseline, parsed, normalized };
	}

	it(
		'keeps rich note bytes without full-note parses for text edits at each position',
		{ timeout: 20_000 },
		() => {
			const source = noteContent(777, 96_000);
			const { fidelity, baseline, parsed, normalized } = observed(source);
			const anchor = 'Local benchmark text keeps the same words in every run.';
			const rawOffsets = [...source.matchAll(new RegExp(anchor, 'g'))].map((match) => match.index);
			const offsets = [...baseline.matchAll(new RegExp(anchor, 'g'))].map((match) => match.index);
			for (const index of [0, Math.floor(offsets.length / 2), offsets.length - 1]) {
				const at = offsets[index]! + 10;
				const rawAt = rawOffsets[index]! + 10;
				expect(fidelity.restore(baseline.slice(0, at) + 'X' + baseline.slice(at), false)).toBe(
					source.slice(0, rawAt) + 'X' + source.slice(rawAt)
				);
			}
			expect(parsed.length).toBeGreaterThan(0);
			expect(
				Math.max(...parsed),
				'eligible text edits must parse only a bounded region'
			).toBeLessThan(64 * 1024);
			expect(Math.max(0, ...normalized), 'normalization must also stay local').toBeLessThan(
				64 * 1024
			);
		}
	);

	it('keeps entities, mixed EOL and separate edits without accepting a rejected snapshot', () => {
		const source =
			'Heading\r\n=======\r\n\r\nA small bird. Keep &amp; this. A small bird.\n\n_Keep_.\r\n';
		const { fidelity, baseline, parsed } = observed(source);
		const accepted = baseline.replace('A small bird.', 'A bright bird.');
		const rejected = accepted.replace('Keep & this.', 'Discard this.');
		expect(fidelity.restore(accepted)).toBe(source.replace('A small bird.', 'A bright bird.'));
		expect(fidelity.restore(rejected, false)).toBe(
			source.replace('A small bird.', 'A bright bird.').replace('Keep &amp; this.', 'Discard this.')
		);
		expect(fidelity.restore(accepted)).toBe(source.replace('A small bird.', 'A bright bird.'));
		const next = accepted.replace('bird.\n', 'wren.\n');
		expect(fidelity.restore(next)).toBe(
			source.replace('A small bird.', 'A bright bird.').replace('bird.\n', 'wren.\n')
		);
		expect(fidelity.restore(baseline)).toBe(source);
		expect(Math.max(...parsed)).toBeLessThan(64 * 1024);
	});

	it('keeps consecutive plain-text edits in separate paragraphs scoped', () => {
		const source = `First paragraph.\n\n${'Pad text '.repeat(12_000)}\n\nThird paragraph.\n`;
		const { fidelity, baseline, parsed } = observed(source);
		const first = baseline.replace('First paragraph.', 'Bright paragraph.');
		expect(fidelity.restore(first)).toBe(source.replace('First paragraph.', 'Bright paragraph.'));
		const second = first.replace('Third paragraph.', 'Last paragraph.');
		expect(fidelity.restore(second)).toBe(
			source
				.replace('First paragraph.', 'Bright paragraph.')
				.replace('Third paragraph.', 'Last paragraph.')
		);
		expect(paths).toEqual(['fastPath', 'fastPath']);
		expect(
			Math.max(...parsed),
			'consecutive text edits must parse only a bounded region'
		).toBeLessThan(64 * 1024);
	});

	it('rebases after a whole-document fallback so the next text edit stays scoped', () => {
		const source = `First paragraph.\n\n${'Pad text '.repeat(12_000)}\n\nThird paragraph.\n`;
		const { fidelity, baseline, parsed } = observed(source);
		const changed = baseline
			.replace('First paragraph.', 'Bright paragraph.')
			.replace('Third paragraph.', 'Last paragraph.');
		expect(fidelity.restore(changed)).toBe(
			source
				.replace('First paragraph.', 'Bright paragraph.')
				.replace('Third paragraph.', 'Last paragraph.')
		);
		expect(
			Math.max(...parsed),
			'the multi-block edit needs the whole-document check'
		).toBeGreaterThan(64 * 1024);
		parsed.length = 0;
		const next = changed.replace('Bright paragraph.', 'Brisk paragraph.');
		expect(fidelity.restore(next)).toBe(
			source
				.replace('First paragraph.', 'Brisk paragraph.')
				.replace('Third paragraph.', 'Last paragraph.')
		);
		expect(Math.max(...parsed), 'a later text edit must reuse the accepted baseline').toBeLessThan(
			64 * 1024
		);
	});

	it('keeps a whole-document fallback for changed block structure and multiple blocks', () => {
		const source = 'First paragraph.\n\nSecond paragraph.\n\nThird paragraph.\n';
		const { fidelity, baseline, parsed } = observed(source);
		const next = baseline.replace('First', 'Bright').replace('Third', 'Last');
		expect(fidelity.restore(next, false)).toBe(
			source.replace('First', 'Bright').replace('Third', 'Last')
		);
		expect(parsed).toContain(next.length);
		parsed.length = 0;
		const split = baseline.replace('Second paragraph.', 'Second.\n\nNew paragraph.');
		expect(fidelity.restore(split, false)).toBe(
			source.replace('Second paragraph.', 'Second.\n\nNew paragraph.')
		);
		expect(parsed).toContain(split.length);
	});

	it('uses a transaction block hint without comparing the whole note', () => {
		const paragraphs = Array.from(
			{ length: 2_000 },
			(_, index) => `Paragraph ${index} keeps a stable sentence.`
		);
		const source = `${paragraphs.join('\n\n')}\n`;
		const { fidelity, baseline, parsed } = observed(source);
		const tree = parse(baseline);
		const block = tree.children?.[tree.children.length - 1];
		const blockFrom = block?.position?.start.offset;
		const blockTo = block?.position?.end.offset;
		expect(blockFrom).toBeTypeOf('number');
		const at = blockFrom! + 10;
		const next = `${baseline.slice(0, at)}X${baseline.slice(at)}`;
		const delta = next.length - baseline.length;
		const counters: string[] = [];
		const observeCounter = (event: Event) => {
			const detail = (event as CustomEvent<{ kind: string; name: string }>).detail;
			if (detail.kind === 'counter') counters.push(detail.name);
		};
		window.addEventListener('deckmark:editor-perf', observeCounter);
		try {
			expect(
				fidelity.restore(next, true, {
					previousFrom: blockFrom!,
					previousTo: blockTo!,
					nextFrom: blockFrom!,
					nextTo: blockTo! + delta
				})
			).toBe(`${source.slice(0, at)}X${source.slice(at)}`);
		} finally {
			window.removeEventListener('deckmark:editor-perf', observeCounter);
		}
		expect(counters).toContain('sourceFidelityScopedHint');
		expect(Math.max(...parsed), 'the hint must keep parser input local').toBeLessThan(64 * 1024);
	});

	it('keeps a trailing whitespace insertion on the scoped path', () => {
		const source = 'First.\n\n![Figure](data:image/png;base64,AAAA)\n';
		const { fidelity, baseline } = observed(source);
		const point = baseline.length - 1;
		const next = `${baseline.slice(0, point)}\n\n${baseline.slice(point)}`;
		const counters: string[] = [];
		const observeCounter = (event: Event) => {
			const detail = (event as CustomEvent<{ kind: string; name: string }>).detail;
			if (detail.kind === 'counter') counters.push(detail.name);
		};
		window.addEventListener('deckmark:editor-perf', observeCounter);
		try {
			expect(
				fidelity.restore(next, true, {
					previousFrom: point,
					previousTo: point,
					nextFrom: point,
					nextTo: point + 2
				})
			).toBe(`${source.slice(0, point)}\n\n${source.slice(point)}`);
		} finally {
			window.removeEventListener('deckmark:editor-perf', observeCounter);
		}
		expect(counters).toContain('sourceFidelityScopedHint');
		expect(counters).not.toContain('sourceFidelityFull');
	});

	it('ignores a hint that does not align with the accepted baseline', () => {
		const source = 'First paragraph.\n\nSecond paragraph.\n\nThird paragraph.\n';
		const { fidelity, baseline } = observed(source);
		const next = baseline.replace('Third paragraph.', 'Last paragraph.');
		expect(
			fidelity.restore(next, true, {
				previousFrom: 1,
				previousTo: 16,
				nextFrom: 1,
				nextTo: 16
			})
		).toBe(source.replace('Third paragraph.', 'Last paragraph.'));
	});

	it('keeps a long paragraph edit bounded to the changed block', () => {
		const source = `Before.\n\n${'long word '.repeat(7_000)}\n\nAfter.\n`;
		const { fidelity, baseline, parsed } = observed(source);
		const next = baseline.replace('long word', 'long term');
		expect(fidelity.restore(next, false)).toBe(source.replace('long word', 'long term'));
		expect(paths).toEqual(['fastPath']);
		expect(Math.max(...parsed), 'a 70 KB block edit must parse only that block').toBeLessThan(
			256 * 1024
		);
	});

	it('keeps the whole-document route above the bounded block parse', () => {
		// The changed paragraph sits just above the 256 KiB block limit that the
		// scoped route accepts (BOUNDED_BLOCK_CHARS in source-fidelity.ts).
		const paragraph = 'long word '.repeat(26_300);
		expect(paragraph.length).toBeGreaterThan(256 * 1024);
		const source = `Before.\n\n${paragraph}\n\nAfter.\n`;
		const { fidelity, baseline, parsed } = observed(source);
		const next = baseline.replace('long word', 'long term');
		expect(fidelity.restore(next, false)).toBe(source.replace('long word', 'long term'));
		expect(parsed).toContain(next.length);
	});

	it('keeps a fenced code body edit on the scoped route', () => {
		const filler = `${'Filler prose keeps a stable sentence. '.repeat(1_500)}\n\n`;
		const source = `${filler}\`\`\`\`ts\nconst first = 1;\nconst second = 2;\nconst third = 3;\n\`\`\`\`\n\nTail paragraph.\n`;
		const { fidelity, baseline, parsed } = observed(source);
		const tree = parse(baseline);
		const block = (tree.children ?? []).find((node) => node.type === 'code')!;
		const from = block.position?.start.offset;
		const to = block.position?.end.offset;
		expect(from, 'the fence must carry offsets').toBeTypeOf('number');
		const anchor = baseline.indexOf('const second = 2;') + 'const second = 2'.length;
		const next = `${baseline.slice(0, anchor)}0${baseline.slice(anchor)}`;
		const counters: string[] = [];
		const observeCounter = (event: Event) => {
			const detail = (event as CustomEvent<{ kind: string; name: string }>).detail;
			if (detail.kind === 'counter') counters.push(detail.name);
		};
		window.addEventListener('deckmark:editor-perf', observeCounter);
		try {
			expect(
				fidelity.restore(next, true, {
					previousFrom: from!,
					previousTo: to!,
					nextFrom: from!,
					nextTo: to! + 1
				})
			).toBe(source.replace('const second = 2;', 'const second = 20;'));
		} finally {
			window.removeEventListener('deckmark:editor-perf', observeCounter);
		}
		expect(paths.at(-1), 'the fence edit must stay local').toBe('fastPath');
		expect(counters).toContain('sourceFidelityScopedFence');
		expect(counters, 'the fence edit must not parse the whole note').not.toContain(
			'sourceFidelityFull'
		);
		expect(Math.max(...parsed), 'the fence route must parse only the changed fence').toBeLessThan(
			64 * 1024
		);
	});

	it('keeps a container route when the source container is not in serializer form', () => {
		const gfm = remark().use(remarkGfm);
		const gfmParse = (value: string) => gfm.parse(value);
		const gfmNormalize = (value: string) => String(gfm.processSync(value));
		const source = [
			'Wide table',
			'',
			'| key                  | value                               | note                     |',
			'| :------------------- | :---------------------------------- | :----------------------- |',
			'| row 1                | stable cell target words            | padded source cell       |',
			'| row 2                | other cell                          | second row               |',
			'',
			'Tail paragraph.',
			''
		].join('\n');
		// The editor serializer re-pads the table and drops the alignment
		// colons. The source is not in serializer form, so the route must use
		// the changed container position, not source equality.
		const baseline = [
			'Wide table',
			'',
			'| key | value | note |',
			'| --- | --- | --- |',
			'| row 1 | stable cell target words | padded source cell |',
			'| row 2 | other cell | second row |',
			'',
			'Tail paragraph.',
			''
		].join('\n');
		const parsed: number[] = [];
		const fidelity = new SourceFidelity(
			source,
			baseline,
			(value) => {
				parsed.push(value.length);
				return gfmParse(value);
			},
			gfmNormalize
		);
		const tree = gfmParse(baseline);
		const block = (tree.children ?? []).find((node) => node.type === 'table')!;
		const from = block.position?.start.offset;
		const to = block.position?.end.offset;
		const at = baseline.indexOf('stable cell target words') + 'stable cell target words'.length;
		const next = `${baseline.slice(0, at)}X${baseline.slice(at)}`;
		const atSource = source.indexOf('stable cell target words') + 'stable cell target words'.length;
		expect(
			fidelity.restore(next, true, {
				previousFrom: from!,
				previousTo: to!,
				nextFrom: from!,
				nextTo: to! + 1
			}),
			'the source table bytes must stay exact'
		).toBe(`${source.slice(0, atSource)}X${source.slice(atSource)}`);
		expect(paths.at(-1), 'a changed table cell must stay local').toBe('fastPath');
		expect(
			Math.max(...parsed),
			'the table route must parse only the changed container'
		).toBeLessThan(64 * 1024);
	});

	it('keeps a prose line after a padded table when the editor widens its row', () => {
		// A prose line directly after a padded table, with no blank separator,
		// is a one-cell table row for the GFM parser. The source keeps that
		// line as plain text, and the serializer now keeps the short row, so
		// the mount form matches the source. The first table transaction adds
		// the four missing empty cells, as prosemirror-tables repairs a short
		// row. The route must not turn the prose line into padded cells.
		const gfm = remark().use(remarkGfm);
		const gfmParse = (value: string) => gfm.parse(value);
		const gfmNormalize = (value: string) => String(gfm.processSync(value));
		const header = ['Key', 'Owner', 'Recorded value', 'Note', 'State'];
		const cell = (row: string[]) => `| ${row.join(' | ')} |`;
		const rows = [
			cell(header),
			cell(header.map((name) => '-'.repeat(name.length))),
			cell(['1', 'team 1', '1.4', 'stable cell target words', 'open']),
			cell(['2', 'team 2', '2.4', 'row 2 detail 14', 'done'])
		];
		const prose = 'Values in the table above come from the same review pass.';
		const source = ['Wide table', '', ...rows, prose, '', 'Tail paragraph.', ''].join('\n');
		const baseline = gfmNormalize(source);
		expect(baseline, 'the mount form keeps the short row').toContain(`${prose} |`);
		const widened = [
			`| ${prose.padEnd(prose.length)} |        |                |                            |       |`
		].join('');
		const nextTable = baseline
			.replace(`| ${prose} |`, widened)
			.replace('stable cell target words', 'stable cell target wordsA');
		expect(nextTable, 'the repaired row holds five cells').not.toBe(baseline);
		const fidelity = new SourceFidelity(source, baseline, gfmParse, gfmNormalize);
		const tree = gfmParse(baseline);
		const block = (tree.children ?? []).find((node) => node.type === 'table')!;
		const from = block.position!.start.offset!;
		const to = block.position!.end.offset!;
		const delta = nextTable.length - baseline.length;
		expect(
			fidelity.restore(nextTable, true, {
				previousFrom: from,
				previousTo: to,
				nextFrom: from,
				nextTo: to + delta
			}),
			'the prose line must keep its source bytes'
		).toBe(source.replace('stable cell target words', 'stable cell target wordsA'));
		expect(paths.at(-1), 'a changed table cell must stay local').toBe('fastPath');
	});

	it('names the changed block when a distant container rejects the change', () => {
		// The changed paragraph sits just above the 256 KiB block limit, so the
		// scoped route refuses it. The table stays distant and unchanged.
		const filler = `${'Filler prose keeps a stable sentence. '.repeat(20)}\n\n`;
		const table = ['| key | value |', '| --- | --- |', '| row 1 | stable cell |', ''].join('\n');
		const paragraph = 'Long block words keep a stable sentence. '.repeat(6_600);
		expect(paragraph.length).toBeGreaterThan(256 * 1024);
		const source = `${filler}${table}\n\n${paragraph}\n`;
		const { fidelity, baseline } = observed(source);
		const at = baseline.indexOf('Long block words');
		const next = baseline.slice(0, at) + 'X' + baseline.slice(at);
		const counters: string[] = [];
		const observeCounter = (event: Event) => {
			const detail = (event as CustomEvent<{ kind: string; name: string }>).detail;
			if (detail.kind === 'counter') counters.push(detail.name);
		};
		window.addEventListener('deckmark:editor-perf', observeCounter);
		try {
			fidelity.restore(next, false);
		} finally {
			window.removeEventListener('deckmark:editor-perf', observeCounter);
		}
		expect(
			counters.filter((name) => name.startsWith('sourceFidelityFullReason:')),
			'a container outside the changed span must not name the reason'
		).toHaveLength(1);
		expect(
			counters.some((name) => name.includes('container-')),
			'a distant container must not name the fallback'
		).toBe(false);
	});

	it('keeps unresolved reference text on the whole-document semantic route', () => {
		const source = 'A [bird] sings.\n\n[bright]: /bird\n';
		const fidelity = new SourceFidelity(source, 'A \\[bird] sings.\n', parse, normalize);
		const target = 'A \\[bright] sings.\n';
		expect(fidelity.restore(target)).toBe(target);
		expect(paths).toEqual(['fullSerializer']);
	});

	function expectContainerEdit(variant: {
		base: string;
		target: string;
		parse: typeof parse;
		normalize: typeof normalize;
		id: 'list' | 'table';
	}) {
		// The filler keeps the note above the 64 KiB bounded parse, so a whole
		// note parse would show in the recorded parse sizes.
		const filler = `${'Filler prose keeps a stable sentence. '.repeat(2_000)}\n\n`;
		const source = `${filler}${variant.base}\n`;
		const parsed: number[] = [];
		const normalized: number[] = [];
		const baseline = variant.normalize(source);
		const fidelity = new SourceFidelity(
			source,
			baseline,
			(value) => {
				parsed.push(value.length);
				return variant.parse(value);
			},
			(value) => {
				normalized.push(value.length);
				return variant.normalize(value);
			}
		);
		parsed.length = 0;
		normalized.length = 0;
		const tree = variant.parse(baseline);
		const block = (tree.children ?? []).find((node) =>
			variant.id === 'list' ? node.type === 'list' : node.type === 'table'
		)!;
		const from = block.position?.start.offset;
		const to = block.position?.end.offset;
		expect(from, `${variant.id}: the container must carry offsets`).toBeTypeOf('number');
		const at = baseline.indexOf(variant.target) + variant.target.length;
		const atSource = source.indexOf(variant.target) + variant.target.length;
		const next = `${baseline.slice(0, at)}X${baseline.slice(at)}`;
		const result = fidelity.restore(next, true, {
			previousFrom: from!,
			previousTo: to!,
			nextFrom: from!,
			nextTo: to! + 1
		});
		expect(result, `${variant.id}: the source bytes must stay exact`).toBe(
			`${source.slice(0, atSource)}X${source.slice(atSource)}`
		);
		expect(paths.at(-1), `${variant.id}: the container route must accept`).toBe('fastPath');
		expect(
			Math.max(...parsed),
			`${variant.id}: the container parse must stay below the block`
		).toBeLessThan(64 * 1024);
		expect(
			Math.max(0, ...normalized),
			`${variant.id}: the normalization must stay below the block`
		).toBeLessThan(64 * 1024);
	}

	it('keeps a list item edit bounded to the changed list container', { timeout: 20_000 }, () => {
		const list = Array.from(
			{ length: 1_000 },
			(_, index) => `- List item ${index} keeps stable container words.`
		).join('\n');
		expectContainerEdit({
			base: list,
			target: 'List item 700 keeps',
			parse,
			normalize,
			id: 'list'
		});
	});

	it('keeps a table cell edit bounded to the changed table container', { timeout: 20_000 }, () => {
		const gfm = remark().use(remarkGfm);
		const gfmParse = (value: string) => gfm.parse(value);
		const gfmNormalize = (value: string) => String(gfm.processSync(value));
		const table = [
			'| key | value |',
			'| --- | --- |',
			...Array.from({ length: 600 }, (_, index) => `| row ${index} | stable cell ${index} words |`)
		].join('\n');
		expectContainerEdit({
			base: table,
			target: 'stable cell 400 words',
			parse: gfmParse,
			normalize: gfmNormalize,
			id: 'table'
		});
	});

	it('does not discard a changed paragraph gap as an unchanged text leaf', () => {
		const source = 'First paragraph.\n\nLast paragraph.\n';
		const { fidelity, baseline, parsed } = observed(source);
		const next = baseline.replace('First paragraph.\n', 'First paragraph.\n\n');
		expect(fidelity.restore(next, false)).toBe(
			source.replace('First paragraph.\n', 'First paragraph.\n\n')
		);
		expect(parsed).toContain(next.length);
	});
});
