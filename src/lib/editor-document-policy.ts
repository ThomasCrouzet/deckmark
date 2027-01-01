/**
 * Chooses WYSIWYG interaction and paint policies from the rendered document
 * rather than from the encoded length of an embedded image.
 *
 * The source string still bounds safety, memory warnings and import limits. It
 * must not decide paint containment or caret behaviour: one 500 KiB Base64
 * image and the same raster stored as a project asset render the same blocks and
 * need the same editor policy.
 */

/**
 * Interaction characters that select the long-document paint policy on their
 * own. The rendered structure adds a second condition in the editor.
 */
export const LONG_DOCUMENT_CHARS = 256 * 1024;

/**
 * Rendered top-level blocks that select the long-document paint policy.
 * A document under the character threshold can still build a very large
 * rendered tree, and each keystroke then pays a full layout pass.
 */
export const LONG_DOCUMENT_BLOCKS = 800;

/**
 * Rendered elements that select the long-document paint policy. The measured
 * keystroke gain is already complete at about 8,000 elements, so the gate uses
 * the rendered count and not the encoded size. 200 KB of prose stays at 611
 * elements; 200 KB of tables reaches 55,216.
 */
export const LONG_DOCUMENT_ELEMENTS = 4000;

/** Rendered structure of one mounted document. */
export interface RenderedStructure {
	/** Direct children of the ProseMirror root. */
	topLevelBlocks: number;
	/** Every descendant element of the ProseMirror root. */
	elements: number;
}

/** True when the rendered structure needs paint containment. */
export function structureNeedsContainment(structure: RenderedStructure): boolean {
	return (
		structure.topLevelBlocks >= LONG_DOCUMENT_BLOCKS || structure.elements >= LONG_DOCUMENT_ELEMENTS
	);
}

/** Structure of one document counted from its Markdown source, without layout. */
export interface SourceStructure {
	/** Top-level block runs in the source. */
	topLevelBlocks: number;
	/** Lower bound of the rendered elements. */
	elements: number;
}

/**
 * True when the scanned source structure needs paint containment. The
 * thresholds are the present ones, shared with the rendered gate: both gates
 * must move together.
 */
export function sourceNeedsContainment(structure: SourceStructure): boolean {
	return (
		structure.topLevelBlocks >= LONG_DOCUMENT_BLOCKS || structure.elements >= LONG_DOCUMENT_ELEMENTS
	);
}

/**
 * Counts the top-level block runs of a Markdown source in one linear pass.
 * The scan runs before the editor connects, so it reads the source text and
 * never the rendered tree. It lower-bounds the rendered structure: a table
 * counts as one block run plus its cells, a list item as one block plus one
 * item, and a code block as one block plus two elements. Fence content and
 * table delimiter rows add no block, and consecutive plain lines form one
 * paragraph run. A table row can omit the leading pipe: a line with a pipe
 * opens a table when the next line is a delimiter row with the same cell
 * count, and inside a table every line with a pipe counts as a row. The
 * limit: a table whose scanned cells stay under the element budget gets no
 * early class, and the rendered check after the mount adds it. The rendered
 * check stays the authority when the scan and the tree disagree.
 */
export function scanSourceStructure(markdown: string): SourceStructure {
	let topLevelBlocks = 0;
	let cells = 0;
	let items = 0;
	let codeBlocks = 0;
	let fenceChar = '';
	let fenceLength = 0;
	let inTable = false;
	let inParagraph = false;
	const lines = markdown.split('\n');
	for (let index = 0; index < lines.length; index += 1) {
		const line = lines[index]!.trim();
		if (fenceChar) {
			// A closing fence is the same character repeated at least as often as
			// the opening fence, with nothing else on the line.
			let run = 0;
			while (run < line.length && line.charAt(run) === fenceChar) run += 1;
			if (run >= fenceLength && line.slice(run).trim() === '') fenceChar = '';
			continue;
		}
		if (line === '') {
			inTable = false;
			inParagraph = false;
			continue;
		}
		const fence = /^(`{3,}|~{3,})/.exec(line);
		if (fence) {
			// invariant: the regex guarantees a non-empty capture group.
			fenceChar = fence[1]!.charAt(0);
			fenceLength = fence[1]!.length;
			codeBlocks += 1;
			topLevelBlocks += 1;
			inTable = false;
			inParagraph = false;
			continue;
		}
		if (line.startsWith('|')) {
			if (!inTable) {
				topLevelBlocks += 1;
				inTable = true;
			}
			inParagraph = false;
			if (!isDelimiterRow(line)) cells += countTableCells(line);
			continue;
		}
		// A row without a leading pipe: the next line must be a delimiter row
		// with the same cell count, and the line must not start a list or a
		// heading. Inside a table, every line with a pipe is a row.
		const next = index + 1 < lines.length ? lines[index + 1]!.trim() : '';
		const opensTable =
			!inTable &&
			line.includes('|') &&
			!/^([-*+]|\d{1,9}[.)])\s+/.test(line) &&
			!/^#{1,6}(\s|$)/.test(line) &&
			isDelimiterRow(next) &&
			countTableCells(line) === countTableCells(next);
		if (line.includes('|') && (inTable || opensTable)) {
			if (!inTable) {
				topLevelBlocks += 1;
				inTable = true;
			}
			inParagraph = false;
			if (!isDelimiterRow(line)) cells += countTableCells(line);
			continue;
		}
		inTable = false;
		if (/^([-*+]|\d{1,9}[.)])\s+/.test(line)) {
			items += 1;
			topLevelBlocks += 1;
			inParagraph = false;
			continue;
		}
		if (/^#{1,6}(\s|$)/.test(line)) {
			topLevelBlocks += 1;
			inParagraph = false;
			continue;
		}
		if (!inParagraph) {
			topLevelBlocks += 1;
			inParagraph = true;
		}
	}
	return {
		topLevelBlocks,
		elements: topLevelBlocks + cells + items + 2 * codeBlocks
	};
}

/** Cells of one table row, without the empty parts outside the outer pipes. */
function countTableCells(line: string): number {
	const parts = line.split('|');
	const start = line.startsWith('|') ? 1 : 0;
	const end = line.endsWith('|') ? parts.length - 1 : parts.length;
	return Math.max(0, end - start);
}

/** True when every cell of the row is a delimiter cell such as `---` or `:--:`. */
function isDelimiterRow(line: string): boolean {
	const parts = line.split('|');
	const start = line.startsWith('|') ? 1 : 0;
	const end = line.endsWith('|') ? parts.length - 1 : parts.length;
	if (end - start === 0) return false;
	for (let index = start; index < end; index += 1) {
		// invariant: index stays inside the parts array.
		if (!/^:?-{3,}:?$/.test(parts[index]!.trim())) return false;
	}
	return true;
}

/**
 * Indices of a deterministic sample spread over the blocks sorted by text
 * length. The sample takes the shortest block, the longest block and evenly
 * spaced ranks between them, so the estimate does not depend on the order of
 * the blocks in the note. The same note always gives the same sample. One
 * requested block gives the shortest block; a count over the population gives
 * every block.
 */
export function lengthSpreadSampleIndices(lengths: ReadonlyArray<number>, count: number): number[] {
	const total = lengths.length;
	if (total === 0 || count <= 0) return [];
	// Stable sort by length, then by document order for equal lengths.
	const order = Array.from({ length: total }, (_, index) => index).sort(
		(a, b) => lengths[a]! - lengths[b]! || a - b
	);
	if (count === 1) return [order[0]!];
	if (count >= total) return order;
	const indices: number[] = [];
	for (let rank = 0; rank < count; rank += 1) {
		// invariant: rank stays below count, so the position stays below total.
		const position = Math.round((rank * (total - 1)) / (count - 1));
		indices.push(order[position]!);
	}
	return indices;
}

/**
 * Mean height of one block kind from a bounded sample. The estimate fits the
 * least squares line height = a + b * length over the sample and applies it
 * to the mean length of every block of the kind, which the caller reads
 * without a layout. The estimate is exact when the sample is the whole kind
 * and when the height is linear in the length, and it corrects a sample whose
 * mean length differs from the population. The slope never goes below zero,
 * because a longer block is never shorter. An empty sample gives 0 and the
 * caller skips the kind.
 */
export function estimateMeanHeightFromLengths(
	sample: ReadonlyArray<{ length: number; height: number }>,
	populationMeanLength: number
): number {
	if (sample.length === 0) return 0;
	let sumLength = 0;
	let sumHeight = 0;
	for (const point of sample) {
		sumLength += point.length;
		sumHeight += point.height;
	}
	const meanLength = sumLength / sample.length;
	const meanHeight = sumHeight / sample.length;
	let covariance = 0;
	let variance = 0;
	for (const point of sample) {
		covariance += (point.length - meanLength) * (point.height - meanHeight);
		variance += (point.length - meanLength) ** 2;
	}
	const slope = variance > 0 ? Math.max(0, covariance / variance) : 0;
	const intercept = meanHeight - slope * meanLength;
	return intercept + slope * populationMeanLength;
}

const DATA_IMAGE_PREFIX = 'data:image/';

/**
 * Length of every embedded image payload, ignoring the surrounding Markdown.
 * A payload ends at whitespace, a closing parenthesis or a Markdown delimiter.
 * The scan is linear and stops at the first delimiter, so it never decodes or
 * copies the image bytes.
 */
function embeddedImagePayloadLength(markdown: string): number {
	let skipped = 0;
	let index = 0;
	while ((index = markdown.indexOf(DATA_IMAGE_PREFIX, index)) !== -1) {
		let end = index + DATA_IMAGE_PREFIX.length;
		while (end < markdown.length) {
			const code = markdown.charCodeAt(end);
			// Whitespace, `)`, quote characters and angle brackets end the URI.
			if (
				code <= 0x20 ||
				code === 0x29 ||
				code === 0x22 ||
				code === 0x27 ||
				code === 0x3c ||
				code === 0x3e
			)
				break;
			end += 1;
		}
		skipped += end - index;
		index = end;
	}
	return skipped;
}

let cachedMarkdown: string | null = null;
let cachedInteractionChars = 0;

/** Source characters that remain once embedded image payloads are removed. */
export function interactionCharacterCount(markdown: string): number {
	if (markdown === cachedMarkdown) return cachedInteractionChars;
	cachedInteractionChars = Math.max(0, markdown.length - embeddedImagePayloadLength(markdown));
	cachedMarkdown = markdown;
	return cachedInteractionChars;
}

export interface EditorDocumentPolicy {
	/** Characters after embedded image payload removal. */
	interactionChars: number;
	/** True when the visual editor applies large-document paint containment. */
	longDocument: boolean;
	/** True when the caret refinement plugin stays active. */
	virtualCursor: boolean;
}

/**
 * The paint and caret policies share one threshold. The caret plugin is a
 * compatibility refinement, not a rendering virtualizer, so an embedded image
 * must not switch it off for an otherwise short note. A genuinely long text
 * document keeps the previous reduced-interaction setting.
 */
export function editorDocumentPolicy(markdown: string): EditorDocumentPolicy {
	const interactionChars = interactionCharacterCount(markdown);
	const longDocument = interactionChars >= LONG_DOCUMENT_CHARS;
	return { interactionChars, longDocument, virtualCursor: !longDocument };
}
