import { isPresentation } from '../presentation/detect';
import { isSettings, parseSettings, readFrontMatter, text, type Settings } from './front-matter';
import { rewriteBlock, scanLines, type SourceBlock } from './scan';
import type { DeckFormat } from './types';

/**
 * Built-in Slidev layouts that blog generators do not use. `default`, `post` and
 * `page` are common in ordinary notes, so they prove nothing.
 */
const SLIDEV_LAYOUTS = new Set([
	'two-cols',
	'two-cols-header',
	'image-left',
	'image-right',
	'iframe-left',
	'iframe-right',
	'section',
	'statement',
	'fact',
	'cover',
	'intro',
	'center',
	'end'
]);

/** Settings that only Slidev reads, each with a value that Slidev accepts. */
function hasSlidevSettings(data: Settings): boolean {
	return (
		/^(?:seriph|apple-basic|@slidev\/.+|slidev-theme-.+)$/.test(text(data.theme)) ||
		typeof data.mdc === 'boolean' ||
		typeof data.twoslash === 'boolean' ||
		typeof data.canvasWidth === 'number' ||
		/^(?:history|hash)$/.test(text(data.routerMode)) ||
		/^(?:auto|light|dark|all)$/.test(text(data.colorSchema)) ||
		/^(?:shiki|prism)$/.test(text(data.highlighter)) ||
		/^\d+\/\d+$/.test(text(data.aspectRatio)) ||
		isSettings(data.themeConfig) ||
		isSettings(data.drawings)
	);
}

/**
 * Finds a line that each detected deck contains. Most notes stop here, so they
 * need no YAML parser and no line scan.
 */
export function mayBeDeck(source: string): boolean {
	return /^(?:marp|revealOptions|theme|mdc|twoslash|canvasWidth|routerMode|colorSchema|highlighter|aspectRatio|themeConfig|drawings|layout)[ \t]*:|<!--\s*\.(?:slide|element):/m.test(
		source
	);
}

function isRule(block: SourceBlock, index: number): boolean {
	return block.kinds[index] === 'text' && /^-{3,}[ \t]*$/.test(block.lines[index]!);
}

/** Reads a slide header that starts on the line after a separator. */
export function slideSettings(
	block: SourceBlock,
	separator: number
): { data: Settings; end: number } | null {
	if (!/^---[ \t]*$/.test(block.lines[separator]!)) return null;
	if (!block.lines[separator + 1]?.trim()) return null;
	for (let end = separator + 1; end < block.lines.length; end++) {
		if (block.lines[end]!.trimEnd() !== '---') continue;
		const data = parseSettings(block.lines.slice(separator + 1, end).join('\n'));
		return data ? { data, end } : null;
	}
	return null;
}

function hasSlidevSlide(block: SourceBlock): boolean {
	for (let index = 0; index < block.lines.length; index++) {
		if (!isRule(block, index)) continue;
		const header = slideSettings(block, index);
		if (!header) continue;
		if (SLIDEV_LAYOUTS.has(text(header.data.layout))) return true;
		index = header.end;
	}
	return false;
}

function hasRevealComment(block: SourceBlock): boolean {
	let found = false;
	rewriteBlock(block, {
		comment: (inner) => {
			if (/^\s*\.(?:slide|element):/.test(inner)) found = true;
			return null;
		}
	});
	return found;
}

/**
 * Names the slide tool of a Markdown file. A horizontal rule, a `Note:` line or
 * a theme name can occur in any note, so none of them is a sufficient sign.
 */
export function detectDeck(source: string): DeckFormat | null {
	if (isPresentation(source)) return null;
	const { data, body } = readFrontMatter(source);
	if (data.marp === true) return 'marp';
	if (isSettings(data.revealOptions)) return 'reveal';
	if (!body.includes('---')) return null;
	const block = scanLines(body);
	if (!block.lines.some((_line, index) => isRule(block, index))) return null;
	if (/<!--\s*\.(?:slide|element):/.test(body) && hasRevealComment(block)) return 'reveal';
	if (hasSlidevSettings(data) || hasSlidevSlide(block)) return 'slidev';
	return null;
}
