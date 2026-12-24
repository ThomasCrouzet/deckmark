import {
	createDeck,
	createElement,
	createSlide,
	parsePresentation,
	serializePresentation,
	type PresentationElement,
	type PresentationSlide
} from '../presentation/model';
import { parseSettings, readFrontMatter, text, type Settings } from './front-matter';
import { LossLog } from './losses';
import { rewriteBlock, scanLines, sliceBlock, trimBlankLines, type SourceBlock } from './scan';
import { splitSlides, type SourceSlide } from './split';
import type { DeckConversion, DeckFormat } from './types';

/** The presentation parser rejects a longer deck. */
export const MAX_DECK_SLIDES = 1000;

const HEIGHT = 720;
const MARGIN = 64;
const TOP = 48;
const DARK_TEXT = '#111827';
const LIGHT_TEXT = '#f9fafb';

/** Settings that describe the file. They stay in the front matter. */
const DESCRIPTIVE = new Set(
	(
		'marp title author description keywords lang url image date tags info titleTemplate mdc ' +
		'math exportFilename download favicon seoMeta level hideInToc routeAlias headingDivider ' +
		'separator verticalSeparator'
	).split(' ')
);
const ANIMATION = new Set(['transition', 'clicks', 'clickAnimation', 'clicksStart']);
/** Marp directives. Another key makes the comment a presenter note. */
const MARP_DIRECTIVES = new Set(
	(
		'marp theme style headingDivider size math title author description keywords url image lang ' +
		'paginate header footer class backgroundColor backgroundImage backgroundPosition ' +
		'backgroundRepeat backgroundSize color transition'
	).split(' ')
);

/** Directives that apply to a slide and to each slide after it. */
const INHERITED = new Set(
	(
		'paginate header footer class backgroundColor backgroundImage backgroundPosition ' +
		'backgroundRepeat backgroundSize color transition'
	).split(' ')
);

interface SlideDraft {
	texts: string[];
	notes: string[];
	background: string;
	color: string;
	header: string;
	footer: string;
	/** Images behind the text, each with its horizontal range. */
	images: Array<{ source: string; x: number; width: number }>;
	/** Horizontal range that stays free for the text. */
	from: number;
	to: number;
}

function hexColor(value: string): string {
	if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) return value;
	return { white: '#ffffff', black: '#000000' }[value.toLowerCase()] ?? '';
}

function readableColor(background: string): string {
	const short = background.length < 7;
	const channel = (index: number) => {
		const part = short
			? background[index + 1]!.repeat(2)
			: background.slice(index * 2 + 1, index * 2 + 3);
		return Number.parseInt(part, 16);
	};
	const light = channel(0) * 0.299 + channel(1) * 0.587 + channel(2) * 0.114;
	return light < 140 ? LIGHT_TEXT : DARK_TEXT;
}

function cssUrl(value: string): string {
	const inner = /^url\(([^)]*)\)$/i.exec(value)?.[1]?.trim() ?? '';
	return inner.replace(/^["']|["']$/g, '');
}

/** Selects the largest text size at which the estimated content fits the box. */
function fitText(content: string, width: number, height: number): { size: number; fits: boolean } {
	const lines = content.split('\n');
	for (const size of [32, 28, 24, 20, 18, 16]) {
		let total = 16;
		for (const line of lines) {
			if (!line.trim()) {
				total += size * 0.5;
				continue;
			}
			const level = /^ {0,3}(#{1,4})[ \t]/.exec(line)?.[1]?.length;
			const scale = level ? [2, 1.55, 1.3, 1.12][level - 1]! : 1;
			// A data URL or a long link does not use its source length on the slide.
			const length = line.slice(0, 4000).replace(/\]\([^)]*\)/g, ']').length;
			total += Math.ceil((length * size * scale * 0.5) / width || 1) * size * scale * 1.3;
		}
		if (total <= height) return { size, fits: true };
	}
	return { size: 16, fits: false };
}

function textElement(
	id: string,
	content: string,
	color: string,
	box: { x: number; y: number; width: number; height: number },
	fontSize: number
): PresentationElement {
	return createElement('text', { id, content, color, ...box, fontSize });
}

function buildSlide(draft: SlideDraft, number: number, width: number, losses: LossLog) {
	const elements: PresentationElement[] = [];
	const id = (name: string) => `slide-${number}-${name}`;
	draft.images.forEach((image, index) => {
		if (/[\r\n\0]/.test(image.source)) return;
		elements.push(
			createElement('image', {
				id: id(`image-${index + 1}`),
				content: image.source,
				x: image.x,
				y: 0,
				width: image.width,
				height: HEIGHT
			})
		);
	});
	const color = draft.color || readableColor(draft.background);
	const range = draft.to - draft.from;
	const margin = Math.min(MARGIN, range / 8);
	const column = (range - margin * (draft.texts.length + 1)) / draft.texts.length;
	const height = HEIGHT - 2 * TOP;
	const boxes: PresentationElement[] = [];
	draft.texts.forEach((content, index) => {
		if (!content) return;
		const fit = fitText(content, column - 16, height);
		if (!fit.fits) losses.add('overflow', `#${number}`);
		const x = Math.round(draft.from + margin + index * (column + margin));
		const box = { x, y: TOP, width: Math.floor(column), height };
		boxes.push(textElement(id(`text-${index + 1}`), content, color, box, fit.size));
	});
	const line = { x: MARGIN, width: width - 2 * MARGIN, height: 44 };
	if (draft.header)
		boxes.push(textElement(id('header'), draft.header, color, { ...line, y: 2 }, 18));
	if (draft.footer)
		boxes.push(textElement(id('footer'), draft.footer, color, { ...line, y: HEIGHT - 46 }, 18));
	return createSlide({
		id: `slide-${number}`,
		background: draft.background,
		notes: draft.notes.join('\n\n'),
		elements: [...elements, ...boxes]
	});
}

/** Converts the slides of one deck. Global Marp directives pass from slide to slide. */
class DeckConverter {
	private readonly inherited: Settings = {};

	constructor(
		private readonly format: DeckFormat,
		private readonly width: number,
		private readonly losses: LossLog
	) {}

	front(data: Settings): void {
		const { losses, format } = this;
		for (const [key, value] of Object.entries(data)) {
			// An empty Marp directive clears the inherited value.
			if (format === 'marp' && INHERITED.has(key)) {
				this.inherited[key] = value;
				continue;
			}
			if (value === null || value === '' || DESCRIPTIVE.has(key)) continue;
			if (key === 'theme') {
				if (text(value) !== 'default') losses.add('theme', text(value));
			} else if (key === 'style' || key === 'css') losses.add('style', key);
			else if (ANIMATION.has(key)) losses.add('animation', key);
			else if (key === 'size' || key === 'aspectRatio') {
				if (!/^(?:16[:/]9|4[:/]3)$/.test(text(value)))
					losses.add('config', `${key}: ${text(value)}`);
			} else if (
				format !== 'slidev' ||
				!/^(?:layout|class|background|image|src|hide|disabled)$/.test(key)
			)
				losses.add('config', key);
		}
	}

	slide(source: SourceSlide): SlideDraft {
		const draft: SlideDraft = {
			texts: [],
			notes: [],
			background: '#ffffff',
			color: '',
			header: '',
			footer: '',
			images: [],
			from: 0,
			to: this.width
		};
		const block = this.plainFences(source.block);
		if (this.format === 'marp') this.marp(block, draft);
		else if (this.format === 'slidev') this.slidev(block, source.settings, draft);
		else this.reveal(block, draft);
		return draft;
	}

	/** Keeps the language of a code block and drops its line and step ranges. */
	private plainFences(block: SourceBlock): SourceBlock {
		const lines = block.lines.map((line, index) => {
			if (block.kinds[index] !== 'fence' || block.kinds[index - 1] === 'fence') return line;
			const match = /^( {0,3}(?:`{3,}|~{3,})[ \t]*[\w+#-]*)[ \t]*([[{].*)$/.exec(line);
			if (!match) return line;
			this.losses.add('code-highlight', match[2]!);
			return match[1]!;
		});
		return { lines, kinds: block.kinds };
	}

	private element = (name: string, attributes: string, inner: string, draft: SlideDraft) => {
		if (name === 'style') this.losses.add('style', '<style>');
		else if (name === 'script') this.losses.add('script', '<script>');
		else if (/\bclass\s*=\s*["']?[^"'>]*\bnotes\b/.test(attributes)) {
			if (inner.trim()) draft.notes.push(trimBlankLines(inner));
		} else return null;
		return '';
	};

	private setBackground(value: string, draft: SlideDraft): void {
		const color = hexColor(value);
		if (color) draft.background = color;
		else if (value) this.losses.add('background', value);
	}

	private marp(block: SourceBlock, draft: SlideDraft): void {
		const local: Settings = {};
		let background = '';
		const images: Array<{ source: string; side: string; part: number }> = [];
		const content = rewriteBlock(block, {
			comment: (inner) => {
				if (/^\s*fit\s*$/.test(inner)) {
					this.losses.add('layout', 'fit');
					return '';
				}
				// Marp CLI does not take tool comments as notes.
				if (/^\s*(?:prettier-ignore|markdownlint-)/.test(inner)) return null;
				const data = parseSettings(inner);
				const known = Object.entries(data ?? {}).filter(([key]) =>
					MARP_DIRECTIVES.has(key.replace(/^_/, ''))
				);
				if (!known.length) {
					if (inner.trim()) draft.notes.push(inner.trim());
					return '';
				}
				for (const [key, value] of known) {
					if (key.startsWith('_')) local[key.slice(1)] = value;
					else if (key === 'size') this.losses.add('config', `size: ${text(value)}`);
					else this.front({ [key]: value });
				}
				return '';
			},
			element: (name, attributes, inner) => this.element(name, attributes, inner, draft),
			image: (alt, source) => {
				const words = alt.split(/\s+/);
				const color = source.startsWith('#') ? hexColor(source) : '';
				if (!words.includes('bg')) {
					if (color) {
						draft.color = color;
						return '';
					}
					const options = words.filter((word) =>
						/^(?:w|h|width|height|blur|brightness|contrast|drop-shadow|grayscale|hue-rotate|invert|opacity|saturate|sepia)(?::|$)/.test(
							word
						)
					);
					if (options.length) this.losses.add('image', options.join(' '));
					return null;
				}
				if (color) {
					background = color;
					return '';
				}
				const side = /(?:^|\s)(left|right)(?::(\d{1,2})(?:\.\d+)?%)?(?=\s|$)/.exec(alt);
				const extra = words.filter(
					(word) => word && !/^(?:bg|fit|contain|left|right)\b/.test(word)
				);
				if (extra.length) this.losses.add('image', extra.join(' '));
				images.push({ source, side: side?.[1] ?? '', part: Number(side?.[2] ?? 50) / 100 });
				return '';
			}
		});
		const settings = { ...this.inherited, ...local };
		this.setBackground(background || text(settings.backgroundColor), draft);
		const image = text(settings.backgroundImage);
		if (cssUrl(image)) images.unshift({ source: cssUrl(image), side: '', part: 1 });
		else if (image && image !== 'none') this.losses.add('background', image);
		const color = text(settings.color);
		draft.color ||= hexColor(color);
		if (color && !hexColor(color)) this.losses.add('background', `color: ${color}`);
		const names = Array.isArray(settings.class) ? settings.class.join(' ') : text(settings.class);
		if (names) this.losses.add('class', names);
		if (settings.paginate && settings.paginate !== 'skip') this.losses.add('paginate');
		if (settings.transition) this.losses.add('animation', 'transition');
		draft.header = text(settings.header);
		draft.footer = text(settings.footer);
		draft.texts.push(content);

		const side = images.find((entry) => entry.side);
		const area = side
			? Math.round(this.width * Math.min(0.9, Math.max(0.1, side.part)))
			: this.width;
		const start = side?.side === 'right' ? this.width - area : 0;
		if (side?.side === 'left') draft.from = area;
		if (side?.side === 'right') draft.to = start;
		const share = Math.floor(area / images.length);
		images.forEach((entry, index) =>
			draft.images.push({ source: entry.source, x: start + index * share, width: share })
		);
	}

	private revealAttributes(target: string, source: string, draft: SlideDraft): void {
		for (const match of source.matchAll(/([\w-]{1,64})\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
			const name = match[1]!;
			const value = (match[2] ?? match[3] ?? '').trim();
			if (target === 'slide' && /^data-background(?:-color|-image)?$/.test(name)) {
				if (hexColor(value)) draft.background = hexColor(value);
				else if (/\.(?:png|jpe?g|gif|webp|avif|svg)$/i.test(value) && !/[\s,]/.test(value))
					draft.images = [{ source: value, x: 0, width: this.width }];
				else this.losses.add('background', value);
			} else if (/^data-(?:transition|auto-animate|fragment)/.test(name))
				this.losses.add('animation', name);
			else if (name === 'class' && /\bfragment\b/.test(value)) this.losses.add('animation', value);
			else if (name === 'class') this.losses.add('class', value);
			else this.losses.add('attributes', name);
		}
	}

	private reveal(block: SourceBlock, draft: SlideDraft): void {
		const visitor = {
			comment: (inner: string) => {
				const match = /^\s*\.(slide|element):?/.exec(inner);
				if (!match) return null;
				this.revealAttributes(match[1]!, inner.slice(match[0].length), draft);
				return '';
			},
			element: (name: string, attributes: string, inner: string) =>
				this.element(name, attributes, inner, draft)
		};
		// reveal.js reads notes only when the slide holds one `Note:` line.
		const starts = block.lines.flatMap((line, index) =>
			block.kinds[index] === 'text' && /^\s*notes?:/i.test(line) ? [index] : []
		);
		if (starts.length !== 1) {
			draft.texts.push(rewriteBlock(block, visitor));
			return;
		}
		const at = starts[0]!;
		draft.texts.push(rewriteBlock(sliceBlock(block, 0, at), visitor));
		const notes = sliceBlock(block, at);
		notes.lines[0] = notes.lines[0]!.replace(/^\s*notes?:[ \t]*/i, '');
		const value = rewriteBlock(notes, visitor);
		if (value) draft.notes.push(value);
	}

	private slidev(block: SourceBlock, settings: Settings, draft: SlideDraft): void {
		const { losses } = this;
		const asset = (source: string) => {
			// Slidev serves `/name` from its `public` folder.
			if (/^\/(?!\/)/.test(source)) losses.add('asset-path', source);
			return source;
		};
		const layout = text(settings.layout);
		const image = text(settings.image);
		const half = Math.round(this.width / 2);
		if (/^image(?:-left|-right)?$/.test(layout) && image) {
			const x = layout === 'image-right' ? half : 0;
			const width = layout === 'image' ? this.width : half;
			draft.images.push({ source: asset(image), x, width });
			if (layout === 'image-left') draft.from = half;
			if (layout === 'image-right') draft.to = half;
		} else if (layout && !/^(?:default|two-cols)$/.test(layout)) losses.add('layout', layout);
		const background = text(settings.background);
		if (hexColor(background)) draft.background = hexColor(background);
		else if (/^(?:[a-z-]+\(|[a-z]+$)/i.test(background)) losses.add('background', background);
		else if (background)
			draft.images.unshift({ source: asset(background), x: 0, width: this.width });
		const names = Array.isArray(settings.class) ? settings.class.join(' ') : text(settings.class);
		if (names) losses.add('class', names);
		if (settings.hide === true || settings.disabled === true) losses.add('hidden');

		const parts: SourceBlock[] = [{ lines: [], kinds: [] }];
		block.lines.forEach((line, index) => {
			const kind = block.kinds[index]!;
			const slot = kind === 'text' ? /^::([\w-]+)::[ \t]*$/.exec(line)?.[1] : undefined;
			if (slot === 'right' && layout === 'two-cols') parts.push({ lines: [], kinds: [] });
			else if (slot) {
				if (layout !== 'two-cols') losses.add('layout', `::${slot}::`);
			} else {
				if (kind === 'text' && /^<<<\s/.test(line)) losses.add('include', line.slice(3));
				parts.at(-1)!.lines.push(line);
				parts.at(-1)!.kinds.push(kind);
			}
		});
		if (parts.length > 2) parts.splice(1, parts.length - 1, joinBlocks(parts.slice(1)));
		draft.texts = parts.map((part) =>
			rewriteBlock(part, {
				element: (name, attributes, inner) => this.element(name, attributes, inner, draft),
				component: (name) => {
					if (!name.startsWith('v-')) {
						losses.add('component', name);
						return null;
					}
					losses.add('animation', name);
					return '';
				},
				image: (_alt, source) => {
					asset(source);
					return null;
				}
			})
		);
		// The last comment holds the notes when nothing follows it.
		const last = draft.texts.at(-1)!;
		const open = last.lastIndexOf('<!--');
		const lastKind = block.kinds[block.lines.findLastIndex((line) => line.trim())];
		if (open >= 0 && last.endsWith('-->') && lastKind !== 'fence') {
			const inner = last.slice(open + 4, -3);
			if (!inner.includes('-->')) {
				if (inner.trim()) draft.notes.push(inner.trim());
				draft.texts[draft.texts.length - 1] = last.slice(0, open).trimEnd();
			}
		}
		const include = text(settings.src);
		if (include) {
			losses.add('include', include);
			if (draft.texts.every((value) => !value)) draft.texts = [`[${include}](${include})`];
		}
	}
}

function joinBlocks(blocks: SourceBlock[]): SourceBlock {
	return {
		lines: blocks.flatMap((block) => block.lines),
		kinds: blocks.flatMap((block) => block.kinds)
	};
}

export class DeckTooLongError extends Error {}

/** Converts normalized deck source into one version 1 presentation. */
export function convertDeck(source: string, format: DeckFormat): DeckConversion {
	const losses = new LossLog();
	const { raw, data, body } = readFrontMatter(source);
	const slides = splitSlides(format, scanLines(body), data, losses);
	if (slides.length > MAX_DECK_SLIDES) throw new DeckTooLongError();
	const ratio = text(data.size) || text(data.aspectRatio);
	const width = /^4[:/]3$/.test(ratio) ? 960 : 1280;
	const converter = new DeckConverter(format, width, losses);
	converter.front(data);
	const converted: PresentationSlide[] = slides.map((slide, index) => {
		if (index > 0) converter.front(slide.settings);
		return buildSlide(converter.slide(slide), index + 1, width, losses);
	});
	const deck = createDeck({
		width,
		height: HEIGHT,
		slides: converted,
		...(raw ? { frontmatter: raw.endsWith('\n') ? raw : `${raw}\n` } : {})
	});
	const markdown = serializePresentation(deck);
	// The app must be able to open each converted deck. An error keeps the note.
	parsePresentation(markdown);
	return {
		markdown,
		slides: converted.length,
		notes: converted.filter((slide) => slide.notes).length,
		losses: losses.list()
	};
}
