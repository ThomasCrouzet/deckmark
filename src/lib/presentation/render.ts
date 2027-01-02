import { checkAborted } from '../abort';
import { escapeHTML } from '../file-utils';
import { i18n, t } from '../i18n';
import { projectImageSource, projectMediaEpoch, type ProjectContext } from '../project-media';
import { applyRemoteImagePolicy } from '../render/sanitize-html';
import type { PresentationDeck, PresentationElement, PresentationSlide } from './model';

export interface PresentationRenderOptions {
	fileId?: string;
	projectContext?: ProjectContext;
	allowRemoteImages?: boolean;
	hideTextId?: string;
	signal?: AbortSignal;
	/** Active slide work goes ahead of offscreen thumbnail work. */
	priority?: 'active' | 'background';
	/** Adds the presenter notes after the slides. Only the HTML export sets it. */
	includeNotes?: boolean;
}

export interface RenderedPresentation {
	html: string;
	source: string;
	/** True when `html` ends with the presenter notes panel. */
	hasNotes?: boolean;
}

interface ContentCacheEntry {
	html: string;
	bytes: number;
}

export interface PresentationContentCacheStats {
	entries: number;
	bytes: number;
	limitBytes: number;
	limitEntries: number;
	hits: number;
	misses: number;
	evictions: number;
	oversized: number;
	inFlight: number;
}

const contentCache = new Map<string, ContentCacheEntry>();
const inFlightContent = new Map<string, Promise<string>>();
const CONTENT_CACHE_LIMIT_BYTES = 8 * 1024 * 1024;
const CONTENT_CACHE_LIMIT_ENTRIES = 512;
const MAX_CACHED_CONTENT_CHARS = 512 * 1024;
let contentCacheBytes = 0;
let contentCacheEpoch = projectMediaEpoch();
let contentCacheHits = 0;
let contentCacheMisses = 0;
let contentCacheEvictions = 0;
let contentCacheOversized = 0;

/**
 * A project asset write advances the media epoch. Drop completed HTML from the
 * older epoch so no data URI or embedded image survives an asset replacement.
 */
function syncContentEpoch(): number {
	const epoch = projectMediaEpoch();
	if (epoch !== contentCacheEpoch) {
		contentCacheEpoch = epoch;
		contentCache.clear();
		contentCacheBytes = 0;
	}
	return epoch;
}

function estimatedContentBytes(key: string, source: string, html: string): number {
	return 2 * (key.length + source.length + html.length) + 128;
}

function evictContentCache(): void {
	while (
		contentCache.size > 0 &&
		(contentCacheBytes > CONTENT_CACHE_LIMIT_BYTES ||
			contentCache.size > CONTENT_CACHE_LIMIT_ENTRIES)
	) {
		const oldest = contentCache.keys().next().value;
		if (oldest === undefined) return;
		const entry = contentCache.get(oldest);
		contentCache.delete(oldest);
		if (entry) contentCacheBytes -= entry.bytes;
		contentCacheEvictions++;
	}
}

function cacheContent(key: string, source: string, html: string): void {
	const bytes = estimatedContentBytes(key, source, html);
	if (bytes > CONTENT_CACHE_LIMIT_BYTES) {
		contentCacheOversized++;
		return;
	}
	const previous = contentCache.get(key);
	if (previous) {
		contentCache.delete(key);
		contentCacheBytes -= previous.bytes;
	}
	contentCache.set(key, { html, bytes });
	contentCacheBytes += bytes;
	evictContentCache();
}

/** Returns local cache occupancy and reuse counters for tests and diagnostics. */
export function presentationContentCacheStats(): PresentationContentCacheStats {
	return {
		entries: contentCache.size,
		bytes: contentCacheBytes,
		limitBytes: CONTENT_CACHE_LIMIT_BYTES,
		limitEntries: CONTENT_CACHE_LIMIT_ENTRIES,
		hits: contentCacheHits,
		misses: contentCacheMisses,
		evictions: contentCacheEvictions,
		oversized: contentCacheOversized,
		inFlight: inFlightContent.size
	};
}

if (typeof window !== 'undefined' && import.meta.env.VITE_SOURCE_FIDELITY_METRICS === '1') {
	(
		window as unknown as { __MDSH_PRESENTATION_CACHE__?: () => PresentationContentCacheStats }
	).__MDSH_PRESENTATION_CACHE__ = presentationContentCacheStats;
}

function finite(value: number, fallback = 0): number {
	return Number.isFinite(value) ? value : fallback;
}

/**
 * Whitelists an alignment for the inline style text. The parser rejects other
 * values, but this render-time check does not depend on that model check.
 */
function textAlign(value: string): string {
	return value === 'center' || value === 'right' || value === 'justify' ? value : 'left';
}

/** The authoring placeholder is never slide content. */
function isPlaceholderText(element: PresentationElement): boolean {
	return element.type === 'text' && element.content.trim() === t('slides.newText');
}

function color(value: string, fallback: string): string {
	const candidate = value.trim();
	if (candidate.toLowerCase() === 'none') return 'transparent';
	if (
		/^(?:#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([\d.%+\-\s,]+\)|transparent|currentcolor)$/i.test(candidate)
	)
		return candidate;
	return fallback;
}

function contextKey(options: PresentationRenderOptions): string {
	const context = options.projectContext;
	return `${context?.projectId ?? ''}\u0000${context?.relativePath ?? ''}\u0000${options.fileId ?? ''}\u0000${options.allowRemoteImages === true ? '1' : '0'}`;
}

/** Completed HTML belongs to one media epoch, one language and one render context. */
function contentKey(
	element: PresentationElement,
	options: PresentationRenderOptions,
	epoch: number
): string {
	const hidden = element.id === options.hideTextId ? 'hidden' : 'shown';
	return `${i18n.locale}\u0000${element.type}\u0000${element.content}\u0000${hidden}\u0000${contextKey(options)}\u0000${epoch}`;
}

async function resolveProjectContext(
	options: PresentationRenderOptions
): Promise<ProjectContext | undefined> {
	if (options.projectContext) return options.projectContext;
	if (!options.fileId) return undefined;
	const { projectContextFor } = await import('../project-media');
	return projectContextFor(options.fileId);
}

/** The one Markdown and sanitizer path for slide text and presenter notes. */
async function renderPresentationMarkdown(
	source: string,
	options: PresentationRenderOptions
): Promise<string> {
	const { renderMarkdown } = await import('../render/markdown');
	const projectContext = await resolveProjectContext(options);
	checkAborted(options.signal);
	return renderMarkdown(source, {
		...(projectContext ? { projectContext } : {}),
		showFrontmatter: false,
		wikiLinks: false,
		allowRemoteImages: options.allowRemoteImages === true,
		priority: options.priority ?? 'background'
	});
}

/** Renders only the content that depends on an element's text or image source. */
export async function renderPresentationElementContent(
	element: PresentationElement,
	options: PresentationRenderOptions = {}
): Promise<string> {
	checkAborted(options.signal);
	if (element.type !== 'image' && element.type !== 'line' && element.type !== 'arrow') {
		if (options.hideTextId === element.id) return '';
		return renderPresentationMarkdown(element.content, options);
	}
	if (element.type !== 'image') return '';

	const source = element.content.trim();
	if (!source) return '';
	const projectContext = await resolveProjectContext(options);
	const projectSource = await projectImageSource(source, projectContext);
	checkAborted(options.signal);
	const resolved = projectSource ?? source;
	const image = `<img src="${escapeHTML(resolved)}" alt="" draggable="false">`;
	return applyRemoteImagePolicy(image, options.allowRemoteImages === true);
}

/** Reuses expensive Markdown, Mermaid, math, and project-image rendering. */
export function renderPresentationElementContentCached(
	element: PresentationElement,
	options: PresentationRenderOptions = {}
): Promise<string> {
	const epoch = syncContentEpoch();
	const key = contentKey(element, options, epoch);
	const existing = contentCache.get(key);
	if (existing) {
		contentCacheHits++;
		contentCache.delete(key);
		contentCache.set(key, existing);
		return Promise.resolve(existing.html);
	}
	if (element.content.length > MAX_CACHED_CONTENT_CHARS) {
		contentCacheOversized++;
		return renderPresentationElementContent(element, options);
	}
	// A cancellable render keeps its own promise. Sharing it would let one
	// thumbnail abort an active-slide render that did not abort.
	const active = options.signal ? undefined : inFlightContent.get(key);
	if (active) {
		contentCacheHits++;
		return active;
	}
	contentCacheMisses++;
	const owner: { promise: Promise<string> | null } = { promise: null };
	const rendered = (async () => {
		let html = await renderPresentationElementContent(element, options);
		if (projectMediaEpoch() !== epoch) {
			// An asset write finished during this render. Never publish HTML from
			// the old epoch into the current cache.
			const nextEpoch = syncContentEpoch();
			html = await renderPresentationElementContent(element, options);
			if (projectMediaEpoch() === nextEpoch)
				cacheContent(contentKey(element, options, nextEpoch), element.content, html);
			return html;
		}
		cacheContent(key, element.content, html);
		return html;
	})().then(
		(html) => {
			// Only the task that owns this map entry may remove it, so a stale
			// completion cannot erase a newer pending render for the same key.
			if (inFlightContent.get(key) === owner.promise) inFlightContent.delete(key);
			return html;
		},
		(error: unknown) => {
			if (inFlightContent.get(key) === owner.promise) inFlightContent.delete(key);
			throw error;
		}
	);
	owner.promise = rendered;
	// A caller-owned cancellable promise must never enter the shared map: an
	// unrelated unsignaled export or view could adopt and then lose it.
	if (!options.signal) inFlightContent.set(key, rendered);
	return rendered;
}

function elementCenter(element: PresentationElement): { x: number; y: number } {
	return {
		x: finite(element.x) + finite(element.width) / 2,
		y: finite(element.y) + finite(element.height) / 2
	};
}

export interface PresentationElementBox {
	left: number;
	top: number;
	width: number;
	height: number;
}

/** Maps element ids to their element objects for one slide render pass. */
export type PresentationElementIndex = ReadonlyMap<string, PresentationElement>;

/**
 * Builds the endpoint index once for a slide revision. The first element with
 * an id wins, which keeps the lookup order of a linear scan.
 */
export function indexPresentationElements(
	elements: readonly PresentationElement[]
): PresentationElementIndex {
	const index = new Map<string, PresentationElement>();
	for (const element of elements) {
		const id = element.id;
		if (!index.has(id)) index.set(id, element);
	}
	return index;
}

function connectorGeometry(
	element: PresentationElement,
	slide: PresentationSlide,
	index?: PresentationElementIndex
): {
	left: number;
	top: number;
	width: number;
	height: number;
	x1: number;
	y1: number;
	x2: number;
	y2: number;
} {
	// A caller that walks a slide builds one index and passes it to every
	// element. The fallback keeps single lookups correct without a second map.
	const endpoints = index ?? indexPresentationElements(slide.elements);
	const startTarget = element.startId ? endpoints.get(element.startId) : undefined;
	const endTarget = element.endId ? endpoints.get(element.endId) : undefined;
	const start = startTarget ? elementCenter(startTarget) : { x: element.x, y: element.y };
	const end = endTarget
		? elementCenter(endTarget)
		: { x: element.x + element.width, y: element.y + element.height };
	const left = Math.min(start.x, end.x);
	const top = Math.min(start.y, end.y);
	const width = Math.max(Math.abs(end.x - start.x), 1);
	const height = Math.max(Math.abs(end.y - start.y), 1);
	return {
		left,
		top,
		width,
		height,
		x1: start.x - left,
		y1: start.y - top,
		x2: end.x - left,
		y2: end.y - top
	};
}

/** Returns normalized visible bounds for shapes and signed connectors. */
export function presentationElementBox(
	element: PresentationElement,
	slide: PresentationSlide,
	index?: PresentationElementIndex
): PresentationElementBox {
	if (element.type === 'line' || element.type === 'arrow')
		return connectorGeometry(element, slide, index);
	return {
		left: finite(element.x),
		top: finite(element.y),
		width: Math.max(0, finite(element.width)),
		height: Math.max(0, finite(element.height))
	};
}

function presentationStyle(element: PresentationElement, box: PresentationElementBox): string {
	return `left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px;transform:rotate(${finite(element.rotation)}deg)`;
}

export function presentationElementStyle(
	element: PresentationElement,
	slide: PresentationSlide,
	index?: PresentationElementIndex
): string {
	return presentationStyle(element, presentationElementBox(element, slide, index));
}

export function presentationElementClass(element: PresentationElement): string {
	const richText =
		element.type === 'image' || element.type === 'line' || element.type === 'arrow'
			? ''
			: ' mdsh-slide-element-rich';
	return `mdsh-slide-element mdsh-slide-element-${element.type}${richText}`;
}

export function presentationElementAppearance(element: PresentationElement): string {
	const fill = color(element.fill, 'transparent');
	const stroke = color(element.stroke, 'transparent');
	const textColor = color(element.color, '#0f172a');
	return `--element-fill:${fill};--element-stroke:${stroke};--element-stroke-width:${Math.max(0, finite(element.strokeWidth))}px;--element-color:${textColor};--element-font-size:${Math.max(1, finite(element.fontSize, 24))}px;--element-text-align:${textAlign(element.textAlign)}`;
}

function presentationConnectorSvg(
	element: PresentationElement,
	slide: PresentationSlide,
	box: ReturnType<typeof connectorGeometry>
): string {
	const stroke = color(element.stroke, '#334155');
	const strokeWidth = Math.max(1, finite(element.strokeWidth, 2));
	const markerId = `mdsh-arrow-${slide.id.replace(/[^a-z0-9_-]/gi, '_')}-${element.id.replace(/[^a-z0-9_-]/gi, '_')}`;
	const marker =
		element.type === 'arrow'
			? `<defs><marker id="${escapeHTML(markerId)}" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto" markerUnits="strokeWidth"><path d="M 0 0 L 10 5 L 0 10 z" fill="${escapeHTML(stroke)}"></path></marker></defs>`
			: '';
	const markerEnd = element.type === 'arrow' ? ` marker-end="url(#${escapeHTML(markerId)})"` : '';
	return `<svg class="mdsh-slide-connector" viewBox="0 0 ${box.width} ${box.height}" preserveAspectRatio="none" aria-hidden="true">${marker}<line x1="${box.x1}" y1="${box.y1}" x2="${box.x2}" y2="${box.y2}" stroke="${escapeHTML(stroke)}" stroke-width="${strokeWidth}" vector-effect="non-scaling-stroke"${markerEnd}></line></svg>`;
}

export interface PresentationElementRender {
	style: string;
	/** Connector SVG markup. Empty for a text, image, or shape element. */
	connector: string;
}

/**
 * Resolves one element for a render pass. A connector box is computed once and
 * shared by its position style and its SVG line.
 */
export function presentationElementRender(
	element: PresentationElement,
	slide: PresentationSlide,
	index?: PresentationElementIndex
): PresentationElementRender {
	if (element.type === 'line' || element.type === 'arrow') {
		const box = connectorGeometry(element, slide, index);
		return {
			style: presentationStyle(element, box),
			connector: presentationConnectorSvg(element, slide, box)
		};
	}
	return {
		style: presentationStyle(element, presentationElementBox(element, slide, index)),
		connector: ''
	};
}

function renderElement(
	element: PresentationElement,
	slide: PresentationSlide,
	index: PresentationElementIndex,
	content: string
): string {
	const rendered = presentationElementRender(element, slide, index);
	const className = presentationElementClass(element);
	if (element.type === 'line' || element.type === 'arrow') {
		return `<div class="${className}" data-element-id="${escapeHTML(element.id)}" style="${rendered.style}">${rendered.connector}</div>`;
	}
	const appearance = presentationElementAppearance(element);
	return `<div class="${className}" data-element-id="${escapeHTML(element.id)}" style="${rendered.style};${appearance}"><div class="mdsh-slide-element-content">${content}</div></div>`;
}

/** Equal text shares one cached render, so the ids of its footnotes need a place. */
function placeFootnotes(html: string, slide: number, element: number): string {
	return html.replace(
		/( id="| href="#)mdsh-render-\d+-(?=mdsh-fn)/g,
		`$1slide-${slide}-${element}-`
	);
}

export async function renderPresentationSlide(
	deck: PresentationDeck,
	slide: PresentationSlide,
	index: number,
	options: PresentationRenderOptions = {}
): Promise<string> {
	const content = await Promise.all(
		slide.elements.map((element) => renderPresentationElementContentCached(element, options))
	);
	checkAborted(options.signal);
	const endpoints = indexPresentationElements(slide.elements);
	const elements = slide.elements
		.map((element, elementIndex) =>
			renderElement(
				element,
				slide,
				endpoints,
				isPlaceholderText(element)
					? ''
					: placeFootnotes(content[elementIndex] ?? '', index, elementIndex)
			)
		)
		.join('');
	return `<section class="mdsh-slide" data-slide-index="${index}" data-slide-id="${escapeHTML(slide.id)}" aria-label="${escapeHTML(t('slides.slide', { n: index + 1 }))}" style="width:${deck.width}px;height:${deck.height}px;--slide-background:${color(slide.background, '#ffffff')}">${elements}</section>`;
}

/**
 * Renders the presenter notes as one panel with a section for each slide. The
 * notes use the Markdown renderer and the sanitizer of the slide text.
 */
async function renderPresentationNotes(
	deck: PresentationDeck,
	options: PresentationRenderOptions
): Promise<string> {
	const label = escapeHTML(t('slides.notes'));
	const sections: string[] = [];
	for (const [index, slide] of deck.slides.entries()) {
		const content = slide.notes.trim()
			? await renderPresentationMarkdown(slide.notes, options)
			: `<p class="mdsh-notes-empty">${escapeHTML(t('slides.notesEmpty'))}</p>`;
		checkAborted(options.signal);
		sections.push(
			`<section data-notes-index="${index}" aria-label="${label}, ${escapeHTML(t('slides.slide', { n: index + 1 }))}">${content}</section>`
		);
	}
	return `<details class="mdsh-notes"><summary>${label}</summary><div class="mdsh-notes-body" role="group" aria-label="${label}" tabindex="0">${sections.join('')}</div></details>`;
}

export async function renderPresentationDeck(
	deck: PresentationDeck,
	options: PresentationRenderOptions = {}
): Promise<RenderedPresentation> {
	const slides: string[] = [];
	for (let index = 0; index < deck.slides.length; index++) {
		const slide = deck.slides[index];
		if (!slide) continue;
		slides.push(await renderPresentationSlide(deck, slide, index, options));
		checkAborted(options.signal);
	}
	const hasNotes =
		options.includeNotes === true && deck.slides.some((slide) => slide.notes.trim() !== '');
	const notes = hasNotes ? await renderPresentationNotes(deck, options) : '';
	return {
		...(hasNotes ? { hasNotes } : {}),
		html: `<main class="mdsh-presentation" data-slide-width="${deck.width}" data-slide-height="${deck.height}" data-theme="${escapeHTML(deck.theme)}">${slides.join('')}</main>${notes}`,
		source: deck.slides
			.flatMap((slide) => slide.elements)
			.filter(
				(element) =>
					element.type !== 'image' &&
					element.type !== 'line' &&
					element.type !== 'arrow' &&
					!isPlaceholderText(element)
			)
			.map((element) => element.content)
			.concat(hasNotes ? deck.slides.map((slide) => slide.notes) : [])
			.join('\n\n')
	};
}
