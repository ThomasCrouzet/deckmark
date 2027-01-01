// The text ranges that come from an agent (issue #1031). This module is pure:
// it computes ranges in one text and carries them to the next text.
//
// A range uses offsets in the document source with LF line ends. The ranges
// live beside the document and never enter its text.

export interface AgentMark {
	readonly from: number;
	readonly to: number;
}

/** One replaced span of the previous text, and the length of its replacement. */
export interface TextHunk {
	readonly from: number;
	readonly to: number;
	readonly insert: number;
}

/** A mark with its text and the text around it, as the local store holds it. */
export interface StoredMark extends AgentMark {
	readonly text: string;
	readonly before: string;
	readonly after: string;
}

/** Characters kept on each side of a mark to find it again. */
const CONTEXT = 24;
/** A shorter quote can occur by accident, so it needs its full context. */
const CERTAIN_LENGTH = 16;
const MAX_CELLS = 300_000;

export function lineFeeds(text: string): string {
	return text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text;
}

/** A short identity of one text. It selects a saved state, not a secret. */
export function textHash(text: string): string {
	let first = 0xdeadbeef;
	let second = 0x41c6ce57;
	for (let index = 0; index < text.length; index += 1) {
		const code = text.charCodeAt(index);
		first = Math.imul(first ^ code, 2654435761);
		second = Math.imul(second ^ code, 1597334677);
	}
	return `${text.length}.${(first >>> 0).toString(36)}.${(second >>> 0).toString(36)}`;
}

/** Sorts the marks, joins the ones that touch, and trims white space. */
export function cleanMarks(marks: readonly AgentMark[], text: string): AgentMark[] {
	const sorted = marks
		.filter((mark) => mark.to > mark.from)
		.toSorted((left, right) => left.from - right.from);
	const joined: { from: number; to: number }[] = [];
	for (const mark of sorted) {
		const last = joined.at(-1);
		if (last && mark.from <= last.to) last.to = Math.max(last.to, mark.to);
		else joined.push({ from: mark.from, to: mark.to });
	}
	return joined
		.map((mark) => {
			const value = text.slice(mark.from, mark.to);
			return {
				from: mark.from + (value.length - value.trimStart().length),
				to: mark.to - (value.length - value.trimEnd().length)
			};
		})
		.filter((mark) => mark.to > mark.from);
}

/**
 * Carries marks through a set of hunks. Inserted text gets no mark, so a mark
 * around it splits. With `inherit`, text that replaces or extends the inside
 * of a mark keeps the mark.
 */
export function mapMarks(
	marks: readonly AgentMark[],
	hunks: readonly TextHunk[],
	inherit = false
): AgentMark[] {
	const result: { from: number; to: number }[] = [];
	const push = (from: number, to: number) => {
		if (to <= from) return;
		const last = result.at(-1);
		if (last && last.to === from) last.to = to;
		else result.push({ from, to });
	};
	for (const mark of marks) {
		let cursor = mark.from;
		let delta = 0;
		for (const hunk of hunks) {
			if (hunk.from >= mark.to) break;
			if (hunk.to > cursor || (hunk.to === hunk.from && hunk.from > cursor)) {
				push(cursor + delta, Math.max(cursor, hunk.from) + delta);
				if (inherit && hunk.to > mark.from)
					push(hunk.from + delta, hunk.from + delta + hunk.insert);
				cursor = Math.max(cursor, hunk.to);
			}
			delta += hunk.insert - (hunk.to - hunk.from);
		}
		push(cursor + delta, mark.to + delta);
	}
	return result;
}

interface Span {
	from: number;
	to: number;
	newFrom: number;
	newTo: number;
}

/** Aligns two token lists and returns the spans that differ. */
function tokenSpans(
	allBefore: readonly string[],
	allAfter: readonly string[],
	from: number,
	newFrom: number
): Span[] {
	// Equal tokens at both ends need no comparison. A small change in a long
	// document then stays below the cell limit.
	const shared = Math.min(allBefore.length, allAfter.length);
	let head = 0;
	while (head < shared && allBefore[head] === allAfter[head]) {
		from += allBefore[head]!.length;
		newFrom += allBefore[head]!.length;
		head += 1;
	}
	let tail = 0;
	while (tail < shared - head && allBefore.at(-1 - tail) === allAfter.at(-1 - tail)) tail += 1;
	const before = allBefore.slice(head, allBefore.length - tail);
	const after = allAfter.slice(head, allAfter.length - tail);
	const width = after.length + 1;
	const ends = (tokens: readonly string[], start: number) => {
		let end = start;
		return tokens.map((token) => (end += token.length));
	};
	const oldEnds = ends(before, from);
	const newEnds = ends(after, newFrom);
	if ((before.length + 1) * width > MAX_CELLS)
		return [{ from, to: oldEnds.at(-1) ?? from, newFrom, newTo: newEnds.at(-1) ?? newFrom }];
	const matrix = new Uint32Array((before.length + 1) * width);
	for (let a = before.length - 1; a >= 0; a -= 1)
		for (let b = after.length - 1; b >= 0; b -= 1)
			matrix[a * width + b] =
				before[a] === after[b]
					? matrix[(a + 1) * width + b + 1]! + 1
					: Math.max(matrix[(a + 1) * width + b]!, matrix[a * width + b + 1]!);
	const spans: Span[] = [];
	let a = 0;
	let b = 0;
	let open: Span | null = null;
	while (a < before.length || b < after.length) {
		const oldAt = a ? oldEnds[a - 1]! : from;
		const newAt = b ? newEnds[b - 1]! : newFrom;
		if (a < before.length && b < after.length && before[a] === after[b]) {
			if (open) spans.push({ ...open, to: oldAt, newTo: newAt });
			open = null;
			a += 1;
			b += 1;
			continue;
		}
		open ??= { from: oldAt, to: oldAt, newFrom: newAt, newTo: newAt };
		if (
			b < after.length &&
			(a === before.length || matrix[a * width + b + 1]! >= matrix[(a + 1) * width + b]!)
		)
			b += 1;
		else a += 1;
	}
	if (open) spans.push({ ...open, to: oldEnds.at(-1) ?? from, newTo: newEnds.at(-1) ?? newFrom });
	return spans;
}

const words = (text: string): string[] => text.match(/\s+|[\p{L}\p{N}_]+|[^\s]/gu) ?? [];
const lines = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

function trimSpan(before: string, after: string, span: Span): Span {
	let { from, to, newFrom, newTo } = span;
	while (from < to && newFrom < newTo && before[from] === after[newFrom]) {
		from += 1;
		newFrom += 1;
	}
	while (to > from && newTo > newFrom && before[to - 1] === after[newTo - 1]) {
		to -= 1;
		newTo -= 1;
	}
	return { from, to, newFrom, newTo };
}

/**
 * The hunks between two texts. An insertion can have several equal places,
 * for example a letter typed beside the same letter. It then takes the place
 * nearest to the first one that is outside each mark.
 */
export function textHunks(
	before: string,
	after: string,
	marks: readonly AgentMark[] = []
): TextHunk[] {
	const whole = trimSpan(before, after, {
		from: 0,
		to: before.length,
		newFrom: 0,
		newTo: after.length
	});
	if (whole.from === whole.to && whole.newFrom === whole.newTo) return [];
	const spans =
		whole.from === whole.to || whole.newFrom === whole.newTo
			? [whole]
			: tokenSpans(
					words(before.slice(whole.from, whole.to)),
					words(after.slice(whole.newFrom, whole.newTo)),
					whole.from,
					whole.newFrom
				).map((span) => trimSpan(before, after, span));
	return spans.map((span, index) => {
		const insert = span.newTo - span.newFrom;
		if (span.from !== span.to || !insert) return { from: span.from, to: span.to, insert };
		const inside = (place: number) => marks.some((mark) => mark.from < place && place < mark.to);
		if (!inside(span.from)) return { from: span.from, to: span.to, insert };
		const first = spans[index - 1]?.to ?? 0;
		const last = spans[index + 1]?.from ?? before.length;
		let left = span.from;
		let right = span.from;
		for (let step = 1; step <= insert + CONTEXT; step += 1) {
			if (left > first && before[left - 1] === after[span.newTo - (span.from - left) - 1]) {
				left -= 1;
				if (!inside(left)) return { from: left, to: left, insert };
			} else left = first;
			if (right < last && before[right] === after[span.newFrom + (right - span.from)]) {
				right += 1;
				if (!inside(right)) return { from: right, to: right, insert };
			} else right = last;
		}
		return { from: span.from, to: span.to, insert };
	});
}

/**
 * The ranges of `after` that the agent changed. Equal lines are not agent
 * text. In a changed line, the equal words at the start and at the end are
 * not agent text either.
 */
export function agentRanges(before: string, after: string): AgentMark[] {
	return tokenSpans(lines(before), lines(after), 0, 0)
		.filter((span) => span.newTo > span.newFrom)
		.map((span) => {
			const old = words(before.slice(span.from, span.to));
			const next = words(after.slice(span.newFrom, span.newTo));
			const shared = Math.min(old.length, next.length);
			const text = (tokens: string[]) => (/[\p{L}\p{N}]/u.test(tokens.join('')) ? tokens : []);
			let head = 0;
			while (head < shared && old[head] === next[head]) head += 1;
			let tail = 0;
			while (tail < shared - head && old.at(-1 - tail) === next.at(-1 - tail)) tail += 1;
			// Equal punctuation alone is not kept text.
			const start = text(next.slice(0, head)).join('').length;
			const end = text(tail ? next.slice(-tail) : []).join('').length;
			return { from: span.newFrom + start, to: span.newTo - end };
		});
}

export function storeMarks(marks: readonly AgentMark[], text: string): StoredMark[] {
	return marks.map(({ from, to }) => ({
		from,
		to,
		text: text.slice(from, to),
		before: text.slice(Math.max(0, from - CONTEXT), from),
		after: text.slice(to, to + CONTEXT)
	}));
}

/** The only place of `quote` in `text`, or -1. */
function onlyPlace(text: string, quote: string): number {
	const place = text.indexOf(quote);
	return place >= 0 && text.indexOf(quote, place + 1) < 0 ? place : -1;
}

/**
 * Finds marks again after another program changed the text. A mark stays only
 * when its text has one possible place. A wrong mark is worse than no mark.
 */
export function findMarks(marks: readonly StoredMark[], text: string): AgentMark[] {
	const found: AgentMark[] = [];
	for (const mark of marks) {
		const quotes: [string, string][] = [
			[mark.before, mark.after],
			[mark.before, ''],
			['', mark.after],
			['', '']
		];
		for (const [index, [before, after]] of quotes.entries()) {
			const quote = before + mark.text + after;
			if (index > 0 && quote.length < CERTAIN_LENGTH) continue;
			const place = onlyPlace(text, quote);
			if (place < 0) continue;
			const from = place + before.length;
			found.push({ from, to: from + mark.text.length });
			break;
		}
	}
	return cleanMarks(found, text);
}
