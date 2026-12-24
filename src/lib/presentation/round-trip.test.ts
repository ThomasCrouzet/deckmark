// Property checks for the presentation format (#995).
//
// `docs/testing/format-conformance.md` lists the failure modes. A browser suite
// cannot examine the text combinations that imitate the framing markers.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isPresentation } from './detect';
import {
	createDeck,
	createElement,
	createSlide,
	parsePresentation,
	PresentationFormatError,
	serializePresentation,
	type PresentationDeck,
	type PresentationElement,
	type PresentationSlide
} from './model';

const SEEDS = process.env.ROUND_TRIP_SEEDS?.split(',').map(Number) ?? [995, 20261224, 1469598103];
const RUNS = 400;

function check<T>(arbitrary: fc.Arbitrary<T>, property: (value: T) => void): void {
	for (const seed of SEEDS) fc.assert(fc.property(arbitrary, property), { seed, numRuns: RUNS });
}

/** Lines that imitate each marker of the format, and lines around them. */
const line = fc.oneof(
	fc.constantFrom(
		'',
		' ',
		'# Title',
		'text',
		'---',
		'-----  ',
		'***',
		'```',
		'````md',
		'~~~',
		'$$',
		'$$ x $$',
		'-->',
		'--!>',
		'<!-- mdsh-literal -->',
		'<!-- mdsh-presentation',
		'{"version":1}',
		'<!-- mdsh-slide:s0 -->',
		'<!-- mdsh-slide:other -->',
		'  <!-- mdsh-element:s0-e0 -->',
		'![a](b.png)',
		'[[Note]]',
		'\uFEFF'
	),
	fc
		.tuple(
			fc.nat({ max: 2 }),
			fc.nat({ max: 2 }),
			fc.constantFrom('0', '1', '1 fence=b3', '0 fence=t4')
		)
		.map(([slide, element, gap]) => `<!-- mdsh-end-element:s${slide}-e${element} gap=${gap} -->`),
	fc.string({ maxLength: 10 }).filter((text) => !/[\r\n]/.test(text))
);

const text = fc
	.record({
		lines: fc.array(line, { maxLength: 7 }),
		eol: fc.constantFrom('\n', '\n', '\r\n')
	})
	.chain(({ lines, eol }) =>
		fc.constantFrom('', '\r').map((suffix) => `${lines.join(eol)}${suffix}`)
	);

const imageSource = fc.oneof(
	fc.constantFrom(
		'',
		'assets/a b.png',
		'a(1).png',
		'data:image/png;base64,AAAA',
		'a\\b',
		'x)',
		'<x>'
	),
	fc.string({ maxLength: 12 }).filter((value) => !/[\r\n\0]/.test(value))
);

const notes = fc.oneof(text, fc.string({ maxLength: 20, unit: 'binary' }));

type Part = { type: PresentationElement['type']; content: string; x: number; rotation: number };

const part: fc.Arbitrary<Part> = fc.oneof(
	fc.record({
		type: fc.constant('text' as const),
		content: text,
		x: fc.integer({ min: 0, max: 300 }),
		rotation: fc.constantFrom(0, -45.5, 360)
	}),
	fc.record({
		type: fc.constant('image' as const),
		content: imageSource,
		x: fc.constant(0),
		rotation: fc.constant(0)
	}),
	fc.record({
		type: fc.constantFrom(
			'rectangle' as const,
			'ellipse' as const,
			'line' as const,
			'arrow' as const
		),
		content: fc.constantFrom('', '<b>', '-->', 'label\n---\n'),
		x: fc.integer({ min: 0, max: 300 }),
		rotation: fc.constant(0)
	})
);

const frontmatter = fc.constantFrom(
	undefined,
	'---\ntitle: Deck\n---\n',
	'\uFEFF---\r\ntitle: "a" # keep\r\nunknown: [1, 2]\r\n---\r\n',
	'---\n# <!-- mdsh-presentation\nx: 1\n---\n',
	'\uFEFF'
);

const deck: fc.Arbitrary<PresentationDeck> = fc
	.record({
		frontmatter,
		width: fc.constantFrom(1280, 960, 7680),
		theme: fc.constantFrom('light', 'dark', 'custom.theme-1'),
		durationMinutes: fc.constantFrom(undefined, 1, 20, 600),
		slides: fc.array(
			fc.record({
				background: fc.constantFrom('#ffffff', 'transparent', '#123'),
				notes,
				parts: fc.array(part, { maxLength: 3 })
			}),
			{ minLength: 1, maxLength: 3 }
		)
	})
	.map(({ frontmatter, width, theme, durationMinutes, slides }) =>
		createDeck({
			...(frontmatter === undefined ? {} : { frontmatter }),
			...(durationMinutes === undefined ? {} : { durationMinutes }),
			width,
			height: 720,
			theme,
			slides: slides.map(({ background, notes, parts }, slide) =>
				createSlide({
					id: `s${slide}`,
					background,
					notes,
					elements: parts.map(({ type, ...values }, index) =>
						createElement(type, {
							...values,
							id: `s${slide}-e${index}`,
							...(type === 'line' && index > 0 ? { startId: `s${slide}-e0` } : {}),
							...(index > 0 ? { groupId: 'g' } : {})
						})
					)
				})
			)
		})
	);

function content(value: PresentationDeck): PresentationSlide[] {
	return value.slides;
}

describe('presentation source round trip', () => {
	it('returns the same deck from its serialized source', () => {
		check(deck, (input) => {
			const source = serializePresentation(input);
			expect(isPresentation(source)).toBe(true);
			const parsed = parsePresentation(source);
			expect(content(parsed)).toEqual(content(input));
			expect(parsed).toEqual(input);
		});
	});

	it('writes the same bytes for a source that did not change', () => {
		check(deck, (input) => {
			const source = serializePresentation(input);
			expect(serializePresentation(parsePresentation(source))).toBe(source);
		});
	});

	it('returns the exact text of a document without metadata', () => {
		check(text, (source) => {
			if (!isPresentation(source))
				expect(serializePresentation(parsePresentation(source))).toBe(source);
		});
	});

	it('keeps a trailing lone carriage return in text content', () => {
		for (const value of ['x\r', 'x\r\r', 'x\r\n', '\r', 'x\n\r', '```\r\nx\r']) {
			const input = createDeck({
				slides: [
					createSlide({
						id: 's0',
						elements: [createElement('text', { id: 's0-e0', content: value })]
					})
				]
			});
			const output = parsePresentation(serializePresentation(input));
			expect(output.slides[0]!.elements[0]!.content).toBe(value);
		}
	});

	it('refuses a damaged source with a format error only', () => {
		const damaged = fc
			.record({
				input: deck,
				at: fc.double({ min: 0, max: 1, noNaN: true }),
				remove: fc.nat({ max: 60 }),
				insert: line
			})
			.map(({ input, at, remove, insert }) => {
				const source = serializePresentation(input);
				const start = Math.floor(source.length * at);
				return source.slice(0, start) + insert + source.slice(start + remove);
			});
		check(damaged, (source) => {
			try {
				parsePresentation(source);
			} catch (error) {
				expect(error).toBeInstanceOf(PresentationFormatError);
			}
		});
	});
});
