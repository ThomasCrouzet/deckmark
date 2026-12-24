export const PRESENTATION_METADATA_MARKER = /^[ \t]*<!-- mdsh-presentation[ \t]*\r?$/;
export const PRESENTATION_SOURCE_ESCAPE_MARKER = /^[ \t]*<!-- mdsh-literal -->[ \t]*\r?$/;
const PRESENTATION_ELEMENT_MARKER =
	/^[ \t]*<!-- mdsh-element:([A-Za-z0-9][A-Za-z0-9._:-]{0,127}) -->[ \t]*\r?$/;
const PRESENTATION_ELEMENT_END_MARKER =
	/^[ \t]*<!-- mdsh-end-element:([A-Za-z0-9][A-Za-z0-9._:-]{0,127}) gap=[01](?: fence=[bt][0-9]+)? -->[ \t]*\r?$/;

/** Return the first content offset after the byte order mark and front matter. */
export function presentationContentStart(markdown: string): number {
	const prefix = markdown.startsWith('\uFEFF') ? 1 : 0;
	return (
		prefix +
		(/^(---\s*\r?\n[\s\S]*?\r?\n---(?:\r?\n|$))/.exec(markdown.slice(prefix))?.[0].length ?? 0)
	);
}

export function nextPresentationFence(line: string, fence: string): string {
	if (fence) {
		return new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*\\r?$`).test(line) ? '' : fence;
	}
	return /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? '';
}

export interface ElementEndFinder {
	/** Offset of the end marker line of an element, or -1 when it has none. */
	find(id: string, contentStart: number): number;
}

/**
 * Finds the end marker of each framed element. Element text can quote the end
 * marker of any element. The serializer escapes a quote outside a fence and
 * closes each open fence, so the first plain marker outside a fence is the end.
 * A source that was edited outside DeckMark can have an open fence. The last
 * marker is then the end. Returns undefined when the source has no end marker.
 */
export function elementEndFinder(source: string, from = 0): ElementEndFinder | undefined {
	if (!source.includes('<!-- mdsh-end-element:', from)) return undefined;
	const last = new Map<string, number>();
	forEachLine(source, from, source.length, (line, offset) => {
		const id = PRESENTATION_ELEMENT_END_MARKER.exec(line)?.[1];
		if (id) last.set(id, offset);
	});
	if (last.size === 0) return undefined;
	// Each scan stops at the last marker of its element. The budget keeps the
	// total linear when a hostile source quotes every marker again at its end.
	let budget = source.length * 8;
	return {
		find(id, contentStart) {
			const end = last.get(id);
			if (end === undefined || end < contentStart) return -1;
			let fence = '';
			let escapedLine = false;
			let found = end;
			forEachLine(source, contentStart, end, (line, offset) => {
				budget -= line.length + 1;
				if (budget < 0) return false;
				if (!fence && !escapedLine) {
					if (PRESENTATION_SOURCE_ESCAPE_MARKER.test(line)) {
						escapedLine = true;
						return true;
					}
					if (PRESENTATION_ELEMENT_END_MARKER.exec(line)?.[1] === id) {
						found = offset;
						return false;
					}
				}
				escapedLine = false;
				fence = nextPresentationFence(line, fence);
				return true;
			});
			return found;
		}
	};
}

/** Visits each line that starts before `to`. Return false to stop. */
function forEachLine(
	source: string,
	from: number,
	to: number,
	visit: (line: string, offset: number) => boolean | void
): void {
	let offset = from;
	while (offset < to) {
		const next = source.indexOf('\n', offset);
		if (visit(source.slice(offset, next === -1 ? source.length : next), offset) === false) return;
		if (next === -1) return;
		offset = next + 1;
	}
}

/** Detect the format without loading the presentation editor at startup. */
export function isPresentation(markdown: string): boolean {
	if (!markdown.includes('<!-- mdsh-presentation')) return false;
	const contentStart = presentationContentStart(markdown);
	const ends = elementEndFinder(markdown, contentStart);
	let fence = '';
	let offset = contentStart;
	let escapedLine = false;
	let framedElementId = '';
	let framedEnd = -1;
	while (offset < markdown.length) {
		const next = markdown.indexOf('\n', offset);
		const line = markdown.slice(offset, next === -1 ? markdown.length : next);
		if (framedElementId && framedEnd === offset) {
			framedElementId = '';
			fence = '';
			escapedLine = false;
		} else if (!fence && !escapedLine && PRESENTATION_SOURCE_ESCAPE_MARKER.test(line)) {
			escapedLine = true;
		} else {
			const id =
				!fence && !escapedLine && ends && !framedElementId && next !== -1
					? PRESENTATION_ELEMENT_MARKER.exec(line)?.[1]
					: undefined;
			if (id && ends) {
				// An element without an end does not hide the metadata block. The
				// parser then reports the damaged element.
				framedEnd = ends.find(id, next + 1);
				if (framedEnd !== -1) framedElementId = id;
			}
			if (!fence && !escapedLine && !framedElementId && PRESENTATION_METADATA_MARKER.test(line))
				return true;
			escapedLine = false;
		}
		fence = nextPresentationFence(line, fence);
		if (next === -1) break;
		offset = next + 1;
	}
	return false;
}
