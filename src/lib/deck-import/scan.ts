import { nextPresentationFence } from '../presentation/detect';

export type LineKind = 'text' | 'fence' | 'fence-open' | 'math' | 'comment';

export interface SourceBlock {
	lines: string[];
	kinds: LineKind[];
}

/**
 * Marks the lines that cannot hold a slide separator: fenced code, display math
 * and multiline comments. A comment or math block without an end is plain text,
 * so it cannot hide the rest of the deck.
 */
export function scanLines(source: string): SourceBlock {
	const lines = source.split('\n');
	const kinds: LineKind[] = [];
	const lastCommentEnd = lines.findLastIndex((line) => line.includes('-->'));
	const lastMath = lines.findLastIndex((line) => line.includes('$$'));
	let fence = '';
	let math = false;
	let comment = false;
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index]!;
		if (comment) {
			kinds.push('comment');
			if (line.includes('-->')) comment = false;
			continue;
		}
		if (math) {
			kinds.push('math');
			if (line.includes('$$')) math = false;
			continue;
		}
		const next = nextPresentationFence(line, fence);
		if (fence || next) {
			kinds.push(fence ? 'fence' : 'fence-open');
			fence = next;
			continue;
		}
		if (/^ {0,3}\$\$/.test(line) && line.indexOf('$$') === line.lastIndexOf('$$')) {
			math = lastMath > index;
			kinds.push(math ? 'math' : 'text');
			continue;
		}
		const prose = line.replace(/`[^`]*`/g, '');
		const open = prose.lastIndexOf('<!--');
		comment = open >= 0 && !prose.includes('-->', open + 4) && lastCommentEnd > index;
		kinds.push(comment ? 'comment' : 'text');
	}
	return { lines, kinds };
}

export function sliceBlock(block: SourceBlock, start: number, end?: number): SourceBlock {
	return { lines: block.lines.slice(start, end), kinds: block.kinds.slice(start, end) };
}

/** Each callback returns the replacement text, or null to keep the source. */
export interface ProseVisitor {
	comment?: (inner: string) => string | null;
	/** A `style`, `script` or `aside` element with its end tag. */
	element?: (name: string, attributes: string, inner: string) => string | null;
	/** One start or end tag of a component. */
	component?: (name: string) => string | null;
	image?: (alt: string, source: string) => string | null;
}

const PROSE_TOKEN =
	/`+|<!--|<(style|script|aside)\b([^>]{0,500})>|<\/?(v-[a-z]+|[A-Z][A-Za-z0-9]*)\b[^>\n]{0,500}>|!\[/g;

/**
 * Replaces comments, elements and images outside inline code. The scan moves
 * forward only, and it stops the search for an end that does not exist, so a
 * hostile file cannot cause quadratic work.
 */
function rewriteProse(text: string, visitor: ProseVisitor): string {
	const token = new RegExp(PROSE_TOKEN);
	const missing = new Set<string>();
	const backticks = closingBackticks(text);
	let output = '';
	let cursor = 0;
	const replace = (start: number, end: number, value: string | null) => {
		output += text.slice(cursor, start);
		if (value === null) output += text.slice(start, end);
		else {
			// A removed comment at the end of a line takes its separating spaces.
			if (!value && (end === text.length || text[end] === '\n')) output = trimSpaces(output);
			output += value;
		}
		cursor = end;
		token.lastIndex = end;
	};
	for (let match = token.exec(text); match; match = token.exec(text)) {
		const start = match.index;
		const after = token.lastIndex;
		if (match[0].startsWith('`')) {
			token.lastIndex = backticks.get(start) ?? after;
		} else if (match[0] === '<!--') {
			const end = missing.has('-->') ? -1 : text.indexOf('-->', after);
			if (end < 0) missing.add('-->');
			else replace(start, end + 3, visitor.comment?.(text.slice(after, end)) ?? null);
		} else if (match[1]) {
			const name = match[1];
			const close = `</${name}>`;
			const end = missing.has(close) ? -1 : text.indexOf(close, after);
			if (end < 0) {
				missing.add(close);
				continue;
			}
			const value = visitor.element?.(name, match[2] ?? '', text.slice(after, end)) ?? null;
			replace(start, end + close.length, value);
		} else if (match[3]) {
			replace(start, after, visitor.component?.(match[3]) ?? null);
		} else {
			const middle = text.slice(after, after + 500).search(/\]\(|\n/);
			if (middle < 0 || text[after + middle] === '\n') continue;
			const from = after + middle + 2;
			const end = missing.has(')') ? -1 : text.indexOf(')', from);
			if (end < 0) {
				missing.add(')');
				continue;
			}
			// A title can follow the destination. Any other space is not an image.
			const [source = '', title = '"'] = text.slice(from, end).trim().split(/\s+/, 2);
			if (!/^["']/.test(title)) continue;
			replace(start, end + 1, visitor.image?.(text.slice(after, after + middle), source) ?? null);
		}
	}
	return output + text.slice(cursor);
}

function trimSpaces(value: string): string {
	let end = value.length;
	while (end > 0 && (value[end - 1] === ' ' || value[end - 1] === '\t')) end--;
	return value.slice(0, end);
}

/** Maps each inline code start to the offset after its end in the same paragraph. */
function closingBackticks(text: string): Map<number, number> {
	const result = new Map<number, number>();
	const open = new Map<number, number>();
	for (const match of text.matchAll(/`+|\n[ \t]*\n/g)) {
		if (match[0][0] === '\n') {
			open.clear();
			continue;
		}
		const length = match[0].length;
		const start = open.get(length);
		if (start === undefined) open.set(length, match.index);
		else {
			result.set(start, match.index + length);
			open.clear();
		}
	}
	return result;
}

/** Applies a visitor to the prose of a block. Code and math keep their bytes. */
export function rewriteBlock(block: SourceBlock, visitor: ProseVisitor): string {
	const parts: string[] = [];
	let start = 0;
	const verbatim = (kind: LineKind) => kind === 'fence' || kind === 'fence-open' || kind === 'math';
	while (start < block.lines.length) {
		let end = start + 1;
		const code = verbatim(block.kinds[start]!);
		while (end < block.lines.length && verbatim(block.kinds[end]!) === code) end++;
		const text = block.lines.slice(start, end).join('\n');
		if (code) parts.push(text);
		else {
			const next = rewriteProse(text, visitor);
			parts.push(next === text ? text : next.replace(/\n(?:[ \t]*\n){2,}/g, '\n\n'));
		}
		start = end;
	}
	return trimBlankLines(parts.join('\n'));
}

/** Removes blank lines at both ends. The indentation of the first line stays. */
export function trimBlankLines(value: string): string {
	return value.replace(/^(?:[ \t]*\n)+/, '').trimEnd();
}
