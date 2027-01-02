// The place of source text in rendered text (issue #1031). The Edit view and
// the Read view show the text without its Markdown syntax. This module pairs
// each visible character with its source offset. It needs no parser: it hides
// the syntax, then follows both texts and finds the next certain match after
// a difference. Text without a certain match gets no offset and no mark.

import type { AgentMark } from './marks';

/** Syntax that the rendered text can still show, for example a literal `*`. */
const OPTIONAL = 1;
/** Text that the rendered text never shows, for example a link address. */
const HIDDEN = 2;
/** Equal characters that prove a new match after a difference. */
const GRAM = 6;
/** Limits of one search: rendered characters, then source characters. */
const MAX_SKIP = 4000;
const MAX_AHEAD = 50_000;

const FENCE = /^(?:[ \t]*(?:>|[-*+]|\d+[.)])[ \t]?)*[ \t]*(`{3,}|~{3,})/;
const LINE_PREFIX =
	/^(?:[ \t]*(?:>|(?:[-*+]|\d+[.)])(?=[ \t])(?:[ \t]+\[[ xX]\](?=[ \t]))?))*[ \t]*(?:#{1,6}(?=[ \t]))?/;
const RULE_LINE =
	/^[ \t>]*(?:(?:[-*_=][ \t]*){2,}|\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-*:?[ \t]*)*)$/;
const DEFINITION = /^ {0,3}\[[^\]]+\]:[ \t]*\S.*$/;
const FRONT_MATTER = /^---[ \t]*\n[\s\S]*?\n---(?:\n|$)/;
const ADDRESS =
	'\\((?:<[^>\\n]*>|[^()\\s]*(?:\\([^()\\s]*\\)[^()\\s]*)*)(?:\\s+(?:"[^"]*"|\'[^\']*\'))?\\s*\\)';
const INLINE = new RegExp(
	[
		'(?<escape>\\\\[!-/:-@[-`{-~])',
		'(?<code>(?<ticks>`+)(?:[\\s\\S]*?[^`])\\k<ticks>(?!`))',
		`(?<hidden>!\\[[^\\]]*\\]${ADDRESS}|<!--[\\s\\S]*?-->|</?[a-zA-Z][^<>]*>)`,
		`(?<link>\\]${ADDRESS}|\\]\\[[^\\]\\n]*\\])`,
		'(?<syntax>&(?:#\\d+|#[xX][\\da-fA-F]+|\\w+);|[*_~=`$|[\\]<>]+)'
	].join('|'),
	'g'
);

/** White space, with a fast path: this runs for each character of a note. */
export function isSpace(code: number): boolean {
	return code <= 32 || (code >= 160 && /\s/.test(String.fromCharCode(code)));
}

function syntaxMap(source: string): Uint8Array {
	const map = new Uint8Array(source.length);
	const hideInline = (from: number, to: number) => {
		for (const match of source.slice(from, to).matchAll(INLINE)) {
			const start = from + match.index;
			const end = start + match[0].length;
			const groups = match.groups!;
			if (groups.escape) map[start] = OPTIONAL;
			else if (groups.code) {
				const ticks = groups.ticks!.length;
				map.fill(OPTIONAL, start, start + ticks);
				map.fill(OPTIONAL, end - ticks, end);
			} else if (groups.hidden && /^<[a-z]+:/i.test(match[0])) {
				map[start] = OPTIONAL;
				map[end - 1] = OPTIONAL;
			} else map.fill(groups.syntax ? OPTIONAL : HIDDEN, start, end);
		}
	};
	let position = FRONT_MATTER.exec(source)?.[0].length ?? 0;
	map.fill(HIDDEN, 0, position);
	let fence = '';
	let textFrom = position;
	while (position < source.length) {
		const newline = source.indexOf('\n', position);
		const end = newline < 0 ? source.length : newline;
		const line = source.slice(position, end);
		const marker = FENCE.exec(line)?.[1];
		if (marker && (!fence || (marker[0] === fence[0] && marker.length >= fence.length))) {
			if (!fence) hideInline(textFrom, position);
			map.fill(HIDDEN, position, end);
			fence = fence ? '' : marker;
			textFrom = end;
		}
		position = end + 1;
	}
	if (!fence) hideInline(textFrom, source.length);
	// The line syntax comes last, because it has priority over inline syntax.
	fence = '';
	position = 0;
	for (const line of source.split('\n')) {
		const marker = FENCE.exec(line)?.[1];
		if (marker && (!fence || (marker[0] === fence[0] && marker.length >= fence.length)))
			fence = fence ? '' : marker;
		else if (!fence && map[position] !== HIDDEN) {
			if (RULE_LINE.test(line) || DEFINITION.test(line))
				map.fill(HIDDEN, position, position + line.length);
			else {
				const prefix = LINE_PREFIX.exec(line)?.[0].length ?? 0;
				map.fill(OPTIONAL, position, position + prefix);
			}
		}
		position += line.length + 1;
	}
	return map;
}

/**
 * The source offset of each character of `rendered`, or -1. Both texts ignore
 * white space: `rendered` contains none.
 */
export function alignRendered(source: string, rendered: string): Int32Array {
	const map = syntaxMap(source);
	const offsets: number[] = [];
	const shown: string[] = [];
	for (let index = 0; index < source.length; index += 1) {
		if (map[index] || isSpace(source.charCodeAt(index))) continue;
		offsets.push(index);
		shown.push(source[index]!);
	}
	const end = '\0'.repeat(GRAM);
	const visible = shown.join('') + end;
	const target = rendered + end;
	const result = new Int32Array(rendered.length).fill(-1);
	let at = 0;
	let place = 0;
	let last = -1;
	while (at < rendered.length) {
		if (place < offsets.length && target[at] === visible[place]) {
			last = offsets[place]!;
			result[at] = last;
			at += 1;
			place += 1;
			continue;
		}
		// A literal character can look like syntax.
		const limit = offsets[place] ?? source.length;
		let literal = last + 1;
		while (literal < limit && !(map[literal] === OPTIONAL && source[literal] === target[at]))
			literal += 1;
		if (literal < limit) {
			last = literal;
			result[at] = literal;
			at += 1;
			continue;
		}
		const ahead = visible.slice(place, place + MAX_AHEAD);
		let best = Infinity;
		let bestAt = -1;
		let bestPlace = -1;
		for (let skip = 0; skip < Math.min(best, MAX_SKIP); skip += 1) {
			if (at + skip > rendered.length) break;
			const found = ahead.indexOf(target.slice(at + skip, at + skip + GRAM));
			if (found < 0 || skip + found >= best) continue;
			best = skip + found;
			bestAt = at + skip;
			bestPlace = place + found;
		}
		if (bestAt < 0) break;
		// A decoded entity is one or two characters with source text below it.
		const from = offsets[bestPlace - 1] ?? -1;
		if (bestAt - at <= 2 && last >= 0 && from <= last && (offsets[bestPlace] ?? 0) > last + 1)
			result.fill(last + 1, at, bestAt);
		at = bestAt;
		place = bestPlace;
		last = Math.max(last, from);
	}
	return result;
}

/** The runs of rendered characters that belong to the marks. */
export function renderedRuns(
	offsets: Int32Array,
	marks: readonly AgentMark[]
): { from: number; to: number; mark: number }[] {
	const runs: { from: number; to: number; mark: number }[] = [];
	let mark = 0;
	for (let index = 0; index < offsets.length; index += 1) {
		const offset = offsets[index]!;
		if (offset < 0) continue;
		while (mark < marks.length && marks[mark]!.to <= offset) mark += 1;
		if (mark === marks.length) break;
		if (offset < marks[mark]!.from) continue;
		const open = runs.at(-1);
		if (open && open.mark === mark && open.to === index) open.to = index + 1;
		else runs.push({ from: index, to: index + 1, mark });
	}
	return runs;
}
