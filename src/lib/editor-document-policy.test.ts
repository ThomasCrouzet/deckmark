import { describe, expect, it } from 'vitest';
import {
	LONG_DOCUMENT_CHARS,
	editorDocumentPolicy,
	estimateMeanHeightFromLengths,
	interactionCharacterCount,
	lengthSpreadSampleIndices
} from './editor-document-policy';

function embeddedNote(payloadLength: number, text = 'Short note.\n'): string {
	const source = `# Note\n\n${text}\n![Figure](data:image/png;base64,${'A'.repeat(payloadLength)})\n`;
	return source;
}

function embeddedNoteAtSize(bytes: number): string {
	const prefix = '# Note\n\nShort note.\n\n![Figure](data:image/png;base64,';
	const suffix = ')\n';
	return `${prefix}${'A'.repeat(bytes - prefix.length - suffix.length)}${suffix}`;
}

describe('editorDocumentPolicy', () => {
	it('gives an inline image and a project asset the same policy', () => {
		const inline = editorDocumentPolicy(embeddedNote(500 * 1024));
		const referenced = editorDocumentPolicy(
			'# Note\n\nShort note.\n\n![Figure](assets/figure.png)\n'
		);
		expect(inline.longDocument).toBe(false);
		expect(inline.virtualCursor).toBe(true);
		expect(referenced.longDocument).toBe(false);
		expect(referenced.virtualCursor).toBe(true);
		expect(inline.interactionChars).toBeLessThan(200);
	});

	it('keeps the long-document policy for a genuine text document', () => {
		for (const bytes of [255 * 1024, 256 * 1024, 257 * 1024]) {
			const policy = editorDocumentPolicy('x'.repeat(bytes));
			expect(policy.interactionChars).toBe(bytes);
			expect(policy.longDocument, `${bytes} text bytes`).toBe(bytes >= LONG_DOCUMENT_CHARS);
			expect(policy.virtualCursor).toBe(bytes < LONG_DOCUMENT_CHARS);
		}
	});

	it('keeps the short-document policy with an embedded payload at every byte boundary', () => {
		for (const bytes of [255 * 1024, 256 * 1024, 257 * 1024]) {
			const source = embeddedNoteAtSize(bytes);
			expect(source.length).toBe(bytes);
			const policy = editorDocumentPolicy(source);
			expect(policy.longDocument, `${bytes} source bytes`).toBe(false);
			expect(policy.virtualCursor).toBe(true);
			expect(policy.interactionChars).toBeLessThan(200);
		}
	});

	it('ignores a malformed or unterminated payload up to the line end', () => {
		const source = `Text.\n![Figure](data:image/png;base64,${'A'.repeat(400 * 1024)}\nMore text.`;
		expect(interactionCharacterCount(source)).toBeLessThan(200);
	});

	it('does not let a data URI in a code sample hide a large prose document', () => {
		const prose = 'Ordinary paragraph text. '.repeat(Math.ceil((300 * 1024) / 25));
		const policy = editorDocumentPolicy(
			`${prose}\n\n\`\`\`\n${'data:image/png;base64,AAAA'}\n\`\`\``
		);
		expect(policy.longDocument).toBe(true);
	});
});

describe('containment height estimate', () => {
	// These unit tests stay beside the end-to-end specs for one failure that
	// no end-to-end test can show: a note whose block pattern agrees with the
	// sample interval. The sample then reads the same phase of the pattern on
	// every rank and the fitted line misses the mean height of the kind, while
	// every rendered height still looks plausible. Only a deterministic length
	// model can build that note and check the estimate against the true mean.
	// A deterministic height model of one paragraph: a fixed padding plus one
	// line per started chunk of 88 characters, at least one line. The model
	// stands in for the layout the browser would do; the estimate under test
	// never sees it outside the sample.
	const heightOf = (length: number) => 22 + 17 * Math.max(1, Math.ceil(length / 88));
	const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

	// The estimate of the new selection, the full mean over every block, and
	// the mean of the old fixed-interval selection, all on the same note.
	const evaluate = (lengths: number[]) => {
		const heights = lengths.map(heightOf);
		const count = Math.min(16, lengths.length);
		const indices = lengthSpreadSampleIndices(lengths, 16);
		const sample = indices.map((index) => ({
			length: lengths[index]!,
			height: heights[index]!
		}));
		const estimate = estimateMeanHeightFromLengths(sample, mean(lengths));
		const fullMean = mean(heights);
		const oldIndices = Array.from({ length: count }, (_, index) =>
			Math.floor((index * lengths.length) / count)
		);
		const oldMean = mean(oldIndices.map((index) => heights[index]!));
		return { estimate, fullMean, oldMean };
	};
	const errorOf = (estimate: number, fullMean: number) => Math.abs(estimate - fullMean) / fullMean;

	it('stays within 2 percent on a note whose period agrees with the old interval', () => {
		// 1152 paragraphs and a period of 72: the old interval of 1152 / 16 is
		// exactly 72, so the old selection reads only the long paragraphs.
		const lengths = Array.from({ length: 1152 }, (_, index) =>
			index % 72 === 0 ? 400 + ((index * 13) % 41) - 20 : 160 + ((index * 37) % 61) - 30
		);
		const { estimate, fullMean, oldMean } = evaluate(lengths);
		expect(errorOf(estimate, fullMean)).toBeLessThanOrEqual(0.02);
		// The old selection must fail the same bound on this note.
		expect(errorOf(oldMean, fullMean)).toBeGreaterThan(0.02);
	});

	it('stays within 2 percent with one very long paragraph', () => {
		const lengths = Array.from({ length: 200 }, (_, index) =>
			index === 199 ? 20000 : 100 + ((index * 7) % 100)
		);
		const { estimate, fullMean } = evaluate(lengths);
		expect(errorOf(estimate, fullMean)).toBeLessThanOrEqual(0.02);
	});

	it('reads a single block of a kind exactly', () => {
		const { estimate, fullMean } = evaluate([170]);
		expect(estimate).toBe(fullMean);
		expect(errorOf(estimate, fullMean)).toBe(0);
	});

	it('stays within 2 percent with empty paragraphs', () => {
		const lengths = Array.from({ length: 1000 }, (_, index) =>
			index % 2 === 0 ? 0 : 140 + ((index * 11) % 60)
		);
		const { estimate, fullMean } = evaluate(lengths);
		expect(errorOf(estimate, fullMean)).toBeLessThanOrEqual(0.02);
	});

	it('reads a kind of empty paragraphs exactly', () => {
		const { estimate, fullMean } = evaluate(Array.from({ length: 300 }, () => 0));
		expect(estimate).toBe(fullMean);
	});

	it('gives the same sample for the same note twice', () => {
		const lengths = Array.from({ length: 500 }, (_, index) => (index * 37) % 220);
		expect(lengthSpreadSampleIndices(lengths, 16)).toEqual(lengthSpreadSampleIndices(lengths, 16));
	});

	it('takes every block when the count covers the kind', () => {
		expect(lengthSpreadSampleIndices([5, 1, 9], 16).sort()).toEqual([0, 1, 2]);
		expect(lengthSpreadSampleIndices([], 16)).toEqual([]);
	});
});
