// @vitest-environment jsdom
//
// Performance regression benchmark for mixed Markdown rendering.
// jsdom has no SVG geometry support. This test does not measure Mermaid layout.
//
// The gate compares two input sizes in one run. Wall-clock time follows the
// machine and the other jobs on it, so an absolute second limit fails on a busy
// host while the render is unchanged. The per-character cost of the large
// document against the per-character cost of a reference document at a quarter
// of the blocks is stable under load, and it detects a render cost that grows
// faster than the input. The measurement is process CPU time: a busy host adds
// wait, not work. The log line records the absolute times for the benchmark
// report.

import { describe, it, expect } from 'vitest';
import { renderMarkdown } from './markdown';
import { parseMarkdownSource } from './markdown-parser';

/** The document size that the release report quotes. */
const LARGE_CHARS = 50_000;
/** Sections of the reference document; a quarter of them carry a Mermaid fence. */
const REFERENCE_SECTIONS = 25;
const REFERENCE_CHARS = 12_500;
/** Rounds of paired samples. Each round measures both documents. */
const ROUNDS = 2;
/** Limit for the per-character cost of the large document over the reference. */
const PER_CHARACTER_LIMIT = 1.5;

function buildMarkdown(target: number, sectionCount = 50): string {
	// Include headings, paragraphs, lists, tables, code, math, and Mermaid source.
	const sections: string[] = [];
	const para =
		'Lorem ipsum dolor sit amet, consectetur adipiscing elit. ' +
		'Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. '.repeat(3);

	for (let i = 0; i < sectionCount; i++) {
		sections.push(`## Section ${i + 1}\n\n${para}\n`);
		if (i % 5 === 0) {
			sections.push(
				'```mermaid\nflowchart LR\n  A[Start] --> B{Decision}\n  B -->|Yes| C[OK]\n  B -->|No| D[KO]\n```\n\n'
			);
		}
		if (i % 3 === 0) {
			sections.push('```js\nconst x = 42;\nfunction f(y) { return y * 2; }\n```\n\n');
		}
		if (i % 4 === 0) {
			sections.push('| Col A | Col B |\n|---|---|\n| 1 | $a^2 + b^2 = c^2$ |\n| 2 | foo |\n\n');
		}
		sections.push('- item 1\n- item 2 with `inline` code\n- item 3\n\n');
	}

	// Add text until the document reaches the target length.
	const filler = '\n\nFiller sentence to reach target length. '.repeat(20);
	let current = sections.join('').length;
	while (current < target) {
		sections.push(filler);
		current += filler.length;
	}
	return sections.join('');
}

/** Render one document and return its process CPU time in milliseconds. */
async function cpuMilliseconds(markdown: string): Promise<number> {
	const before = process.cpuUsage();
	await renderMarkdown(markdown);
	const used = process.cpuUsage(before);
	return (used.user + used.system) / 1000;
}

describe('renderMarkdown - performance benchmark', () => {
	it(
		'renders 50,000 characters of mixed Markdown with a linear per-character cost',
		{ timeout: 30_000 },
		async () => {
			const large = buildMarkdown(LARGE_CHARS);
			const reference = buildMarkdown(REFERENCE_CHARS, REFERENCE_SECTIONS);
			expect(large.length).toBeGreaterThanOrEqual(LARGE_CHARS);
			expect(reference.length).toBeGreaterThanOrEqual(REFERENCE_CHARS);

			// The first round loads the renderer modules that a warm round does not
			// carry. The minimum below therefore keeps the warm pair.
			const largeSamples: number[] = [];
			const referenceSamples: number[] = [];
			for (let round = 0; round < ROUNDS; round++) {
				largeSamples.push(await cpuMilliseconds(large));
				referenceSamples.push(await cpuMilliseconds(reference));
			}
			const largeCpu = Math.min(...largeSamples);
			const referenceCpu = Math.min(...referenceSamples);
			const perCharacter = largeCpu / large.length / (referenceCpu / reference.length);
			console.log(
				`[bench] renderMarkdown 50k mixed: cpu=${largeCpu.toFixed(0)}ms reference=${referenceCpu.toFixed(0)}ms ` +
					`perCharacterRatio=${perCharacter.toFixed(2)} ` +
					`large=${largeSamples.map((value) => value.toFixed(0)).join('/')}ms ` +
					`reference=${referenceSamples.map((value) => value.toFixed(0)).join('/')}ms`
			);

			// Browser tests check the SVG output. This limit checks that the render
			// cost per character does not grow with the document.
			expect(perCharacter).toBeLessThan(PER_CHARACTER_LIMIT);
		}
	);
});

describe('parseMarkdownSource - image syntax without a destination', () => {
	// WR1-F2: the data image reader looked for `](` from every `![`. Text
	// dense with `![` and no `](` then scanned the rest of the document at each
	// opener, so the work grew with the square of the length. Marked itself
	// is not linear on this input, so a time ratio cannot isolate the reader.
	// The case counts the characters that the reader scans for `](` instead.
	// The count does not depend on the host speed.
	it('scans a bounded length for "](" at each "![" opener', async () => {
		const openers = 20_000;
		const content = '![x '.repeat(openers);
		const native = String.prototype.indexOf;
		let scanned = 0;
		String.prototype.indexOf = function (this: string, search: string, position?: number) {
			if (search === '](') scanned += this.length - (position ?? 0);
			return native.call(this, search, position);
		};
		try {
			await parseMarkdownSource({
				content,
				wikiLinks: false,
				headingPermalinks: false,
				codeLabel: 'Code',
				codeLanguageLabel: 'Language'
			});
		} finally {
			String.prototype.indexOf = native;
		}
		console.log(
			`[bench] image syntax without destination: scanned=${scanned} perOpener=${(scanned / openers).toFixed(0)}`
		);
		expect(scanned / openers).toBeLessThan(2_100);
	});
});
