import { slideSettings } from './detect';
import { parseSettings, text, type Settings } from './front-matter';
import type { LossLog } from './losses';
import { sliceBlock, type SourceBlock } from './scan';
import type { DeckFormat } from './types';

export interface SourceSlide {
	block: SourceBlock;
	settings: Settings;
}

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]|$)/;
const NOT_A_PARAGRAPH = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|>|[-*+][ \t]|\d{1,9}[.)][ \t]|<|\|)/;

function headingLevels(value: unknown): Set<number> {
	if (Array.isArray(value)) return new Set(value.map(Number));
	const level = Number(value);
	return new Set([1, 2, 3, 4, 5, 6].filter((candidate) => candidate <= level));
}

/**
 * Marp starts a slide at each thematic break. A dash line below a paragraph is
 * a heading underline there. `headingDivider` also starts a slide at a heading.
 */
function splitMarp(block: SourceBlock, front: Settings): SourceSlide[] {
	const directive = block.lines
		.filter((_line, index) => block.kinds[index] === 'text')
		.map((line) => /^\s*<!--\s*headingDivider:\s*(\[[\d, ]*\]|\d)\s*-->/.exec(line))
		.find(Boolean);
	const levels = headingLevels(
		directive
			? parseSettings(`headingDivider: ${directive[1]}`)?.headingDivider
			: front.headingDivider
	);
	const slides: SourceSlide[] = [];
	let start = 0;
	let filled = false;
	let paragraph: boolean | null = null;
	const push = (end: number) => {
		slides.push({ block: sliceBlock(block, start, end), settings: {} });
		filled = false;
		paragraph = null;
	};
	for (let index = 0; index < block.lines.length; index++) {
		const line = block.lines[index]!;
		if (block.kinds[index] !== 'text') {
			paragraph = null;
			if (block.kinds[index] !== 'comment') filled = true;
			continue;
		}
		// A comment on its own line ends at that line, so it opens no paragraph.
		if (!line.trim() || /^\s*<!--.*-->\s*$/.test(line)) {
			paragraph = null;
			continue;
		}
		if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) {
			if (paragraph && /^ {0,3}-+[ \t]*$/.test(line)) {
				paragraph = null;
				continue;
			}
			push(index);
			start = index + 1;
			continue;
		}
		const heading = HEADING.exec(line);
		if (heading && filled && levels.has(heading[1]!.length)) {
			push(index);
			start = index;
		}
		filled = true;
		if (heading) paragraph = null;
		else paragraph ??= !NOT_A_PARAGRAPH.test(line);
	}
	push(block.lines.length);
	return slides;
}

/**
 * Reads a reveal-md separator setting. It is a regular expression, but the
 * import never runs an expression from a file. Only a literal line is accepted.
 */
function literalSeparator(value: unknown): string | null {
	const line = text(value)
		.replace(/^\^/, '')
		.replace(/\$$/, '')
		.replace(/(?:\\r\?)?\\n|\r?\n/g, '')
		.trim();
	return line && !/[\\^$.*+?()[\]{}|]/.test(line) ? line : null;
}

function splitReveal(block: SourceBlock, front: Settings, losses: LossLog): SourceSlide[] {
	const separator = (key: string): string | null => {
		if (front[key] === undefined) return null;
		const literal = literalSeparator(front[key]);
		if (!literal) losses.add('separator', String(front[key]));
		return literal;
	};
	const horizontal = separator('separator') ?? '---';
	const vertical = separator('verticalSeparator');
	const slides: SourceSlide[] = [];
	let start = 0;
	const blank = (index: number) => !block.lines[index]?.trim();
	block.lines.forEach((raw, index) => {
		if (block.kinds[index] !== 'text') return;
		const line = raw.trimEnd();
		const down = vertical
			? line === vertical
			: line === '----' || (line === '--' && blank(index - 1) && blank(index + 1));
		if (!down && line !== horizontal) return;
		if (down) losses.add('vertical');
		slides.push({ block: sliceBlock(block, start, index), settings: {} });
		start = index + 1;
	});
	slides.push({ block: sliceBlock(block, start), settings: {} });
	return slides;
}

/** Slidev puts an optional header between a separator and the slide content. */
function splitSlidev(block: SourceBlock, front: Settings): SourceSlide[] {
	const slides: SourceSlide[] = [];
	let start = 0;
	let settings = front;
	const push = (end?: number) => {
		const slide = sliceBlock(block, start, end);
		// Slidev also reads the header from a YAML code block at the slide start.
		const first = slide.lines.findIndex((line) => line.trim());
		if (settings !== front && !Object.keys(settings).length && first >= 0) {
			const close = slide.lines.findIndex(
				(line, index) => index > first && line.trimEnd() === '```'
			);
			if (/^```ya?ml[ \t]*$/.test(slide.lines[first]!) && close > 0) {
				const data = parseSettings(slide.lines.slice(first + 1, close).join('\n'));
				if (data) {
					slides.push({ block: sliceBlock(slide, close + 1), settings: data });
					return;
				}
			}
		}
		slides.push({ block: slide, settings });
	};
	for (let index = 0; index < block.lines.length; index++) {
		if (block.kinds[index] !== 'text' || !/^-{3,}[ \t]*$/.test(block.lines[index]!)) continue;
		push(index);
		const header = slideSettings(block, index);
		settings = header?.data ?? {};
		index = header?.end ?? index;
		start = index + 1;
	}
	push();
	return slides;
}

/** Uses the separator rule of the presentation format, so `Title` + `---` is a heading. */
function splitRules(block: SourceBlock): SourceSlide[] {
	const slides: SourceSlide[] = [];
	let start = 0;
	block.lines.forEach((line, index) => {
		if (block.kinds[index] !== 'text' || !/^-{3,}[ \t]*$/.test(line)) return;
		if (index > 0 && block.lines[index - 1]!.trim()) return;
		slides.push({ block: sliceBlock(block, start, index), settings: {} });
		start = index + 1;
	});
	slides.push({ block: sliceBlock(block, start), settings: {} });
	return slides;
}

export function splitSlides(
	format: DeckFormat,
	block: SourceBlock,
	front: Settings,
	losses: LossLog
): SourceSlide[] {
	if (format === 'marp') return splitMarp(block, front);
	if (format === 'reveal') return splitReveal(block, front, losses);
	if (format === 'slidev') return splitSlidev(block, front);
	return splitRules(block);
}
