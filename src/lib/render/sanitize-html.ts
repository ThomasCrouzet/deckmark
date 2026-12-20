import { t } from '#lib/i18n/index.js';
import { abortable, checkAborted } from '../abort';
import { recordEditorCounter } from '../editor-perf';
import { warmOfflineExtras } from '../ui/offline-extras';
import { mermaidThemeOptions } from '../theme';

// Shared DOMPurify helpers for markdown HTML (reading / export / print)
// and the WYSIWYG Mermaid preview. Both paths must neutralize remote
// `style="... url(https://...)"` beacons (SECURITY.md).

export interface SanitizeNode {
	tagName?: string;
	hasAttribute?: (name: string) => boolean;
	getAttribute?: (name: string) => string | null;
	setAttribute?: (name: string, value: string) => void;
	removeAttribute?: (name: string) => void;
}

function normalizeCssForInspection(style: string): string | null {
	if (/\/\*[\s\S]*$/.test(style.replace(/\/\*[\s\S]*?\*\//g, ''))) return null;
	const withoutComments = style
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/\\(?:\r\n|\r|\n|\f)/g, '');
	const decoded = withoutComments.replace(
		/\\([0-9a-f]{1,6})(?:\s)?|\\([^\r\n\f])/gi,
		(_match, hex, escaped) => {
			if (hex) {
				const codePoint = Number.parseInt(hex, 16);
				return codePoint === 0 || codePoint > 0x10ffff ? '\uFFFD' : String.fromCodePoint(codePoint);
			}
			return escaped ?? '';
		}
	);
	return [...decoded]
		.filter((character) => {
			const codePoint = character.codePointAt(0) ?? 0;
			return codePoint > 0x1f && codePoint !== 0x7f;
		})
		.join('')
		.toLowerCase();
}

function hasOnlyFragmentUrls(style: string): boolean {
	const normalized = normalizeCssForInspection(style);
	if (normalized === null) return false;
	if (/(?:^|[^a-z-])(?:-webkit-)?image-set\s*\(|(?:^|[^a-z-])(?:image|src)\s*\(/.test(normalized)) {
		return false;
	}
	let cursor = 0;
	while (cursor < normalized.length) {
		const start = normalized.indexOf('url', cursor);
		if (start === -1) return true;
		let open = start + 3;
		while (/\s/.test(normalized[open] ?? '')) open++;
		if (normalized[open] !== '(') {
			cursor = open;
			continue;
		}
		const close = normalized.indexOf(')', open + 1);
		if (close === -1) return false;
		let value = normalized.slice(open + 1, close).trim();
		if (
			(value.startsWith('"') && value.endsWith('"')) ||
			(value.startsWith("'") && value.endsWith("'"))
		) {
			value = value.slice(1, -1).trim();
		}
		if (!/^#[a-z_][a-z0-9_.:-]*$/i.test(value)) return false;
		cursor = close + 1;
	}
	return true;
}

/** Keeps CSS `url()` values only when every value is a local fragment. */
export function stripRemoteStyleUrls(style: string): string {
	return hasOnlyFragmentUrls(style) ? style : '';
}

/** Neutralizes remote `url()` beacons on a node's leftover `style` attribute. */
export function neutralizeRemoteStyleUrls(node: SanitizeNode): void {
	if (typeof node.getAttribute !== 'function' || !node.hasAttribute?.('style')) return;
	const style = node.getAttribute('style') ?? '';
	const cleaned = stripRemoteStyleUrls(style);
	if (cleaned === '') node.removeAttribute?.('style');
}

function isSvgElement(node: SanitizeNode): boolean {
	return (node as { namespaceURI?: string | null }).namespaceURI === 'http://www.w3.org/2000/svg';
}

/** SVG paint servers and use-elements may also fetch URLs outside img/src. */
export function neutralizeRemoteSvgReferences(node: SanitizeNode): void {
	if (typeof node.getAttribute !== 'function') return;
	for (const attribute of [
		'fill',
		'stroke',
		'filter',
		'clip-path',
		'mask',
		'marker-start',
		'marker-mid',
		'marker-end'
	]) {
		const value = node.getAttribute(attribute);
		if (value && stripRemoteStyleUrls(value) === '') node.removeAttribute?.(attribute);
	}
	// Gradients, patterns, text paths and `use` can load an external document
	// through a reference. Keep local fragments only. SVG links and images
	// follow the link and the media policies.
	const tag = node.tagName?.toLowerCase();
	if (!tag || tag === 'a' || tag === 'image' || (tag !== 'use' && !isSvgElement(node))) return;
	for (const attribute of ['href', 'xlink:href']) {
		const value = node.getAttribute(attribute);
		if (value && !/^#[a-z_][a-z0-9_.:-]*$/i.test(value.trim())) node.removeAttribute?.(attribute);
	}
}

function isNetworkImageSource(value: string): boolean {
	const source = value.trim();
	return source !== '' && !/^(?:data:|blob:|#)/i.test(source);
}

/** Blocks remote images without consent and keeps unsupported media sources inert. */
export function applyRemoteImagePolicy(html: string, allowRemoteImages: boolean): string {
	if (typeof document === 'undefined') return html;
	const template = document.createElement('template');
	template.innerHTML = html;

	for (const image of template.content.querySelectorAll('img')) {
		image.setAttribute('referrerpolicy', 'no-referrer');
		image.setAttribute('crossorigin', 'anonymous');
		const src = image.getAttribute('src');
		if (!allowRemoteImages && src && isNetworkImageSource(src)) {
			image.setAttribute('data-mdsh-remote-src', src);
			image.removeAttribute('src');
			image.classList.add('mdsh-remote-image-blocked');
		}
	}
	// Image consent does not authorize browser-selected candidates or other media.
	// Keep the source markers so export can report unsupported content.
	for (const image of template.content.querySelectorAll('img[srcset], source[srcset]')) {
		image.setAttribute('data-mdsh-remote-srcset', image.getAttribute('srcset') ?? '');
		image.removeAttribute('srcset');
		image.classList.add('mdsh-remote-image-blocked');
	}
	for (const media of template.content.querySelectorAll(
		'audio, video, source, track, input[type="image"]'
	)) {
		for (const attribute of ['src', 'poster']) {
			const source = media.getAttribute(attribute);
			if (source && isNetworkImageSource(source)) {
				media.setAttribute(`data-mdsh-remote-${attribute}`, source);
				media.removeAttribute(attribute);
			}
		}
	}

	for (const image of template.content.querySelectorAll('svg image')) {
		for (const attribute of ['href', 'xlink:href']) {
			const source = image.getAttribute(attribute);
			if (!allowRemoteImages && source && isNetworkImageSource(source)) {
				image.setAttribute(`data-mdsh-remote-${attribute.replace(':', '-')}`, source);
				image.removeAttribute(attribute);
				image.classList.add('mdsh-remote-image-blocked');
			}
		}
	}

	return template.innerHTML;
}

/**
 * Forces `target=_blank` + `rel=noopener noreferrer` on external links: any
 * scheme other than `mailto:` and `tel:`, and protocol-relative URLs. A
 * browser reads `//host`, `\\host` and `/\host` as another origin.
 */
export function hardenExternalLink(node: SanitizeNode): void {
	if (node.tagName?.toLowerCase() !== 'a') return;
	// An SVG link can carry its target in xlink:href only.
	const raw = node.getAttribute?.('href') ?? node.getAttribute?.('xlink:href');
	if (raw === null || raw === undefined) return;
	// The URL parser removes leading C0 controls and spaces, and every tab and
	// newline, before it reads the scheme. Do the same, so a control prefix
	// cannot hide a link to another site.
	const href = raw
		.replace(/[\t\n\r]/g, '')
		// eslint-disable-next-line no-control-regex
		.replace(/^[\u0000-\u0020]+/, '');
	if (/^(?:[a-z][a-z0-9+.-]*:|[\\/]{2})/i.test(href) && !/^(?:mailto|tel):/i.test(href)) {
		node.setAttribute?.('target', '_blank');
		node.setAttribute?.('rel', 'noopener noreferrer');
	}
}

let hookRegistered = false;

/** Registers the shared afterSanitizeAttributes hook once per DOMPurify instance. */
export function registerMdshDomPurifyHooks(purify: {
	addHook: (
		entryPoint: 'afterSanitizeAttributes',
		hookFunction: (node: SanitizeNode) => void
	) => void;
}): void {
	if (hookRegistered) return;
	purify.addHook('afterSanitizeAttributes', (node) => {
		// Legacy background URLs bypass image consent.
		node.removeAttribute?.('background');
		hardenExternalLink(node);
		neutralizeRemoteStyleUrls(node);
		neutralizeRemoteSvgReferences(node);
	});
	hookRegistered = true;
}

export interface SanitizeHtmlConfig {
	USE_PROFILES?: { html?: boolean; svg?: boolean; svgFilters?: boolean; mathMl?: boolean };
	ADD_ATTR?: string[];
	ADD_TAGS?: string[];
	FORBID_TAGS?: string[];
	FORBID_ATTR?: string[];
}

// Copy only local paint and text properties from the generated SVG.
const MERMAID_PAINT_PROPERTIES = new Set([
	'fill',
	'fill-opacity',
	'fill-rule',
	'stroke',
	'stroke-width',
	'stroke-opacity',
	'stroke-dasharray',
	'stroke-dashoffset',
	'stroke-linecap',
	'stroke-linejoin',
	'opacity',
	'color',
	'font-family',
	'font-size',
	'font-weight',
	'font-style',
	'text-anchor',
	'dominant-baseline',
	'alignment-baseline',
	'text-decoration',
	'paint-order',
	'marker-start',
	'marker-mid',
	'marker-end',
	'visibility',
	'display'
]);

/** Converts only generated SVG CSS. Never applies it to the page. */
export function inlineMermaidStyles(html: string): string {
	const isolated = document.implementation.createHTMLDocument('');
	const template = isolated.createElement('template');
	template.innerHTML = html;
	for (const svg of template.content.querySelectorAll('svg')) {
		const original = new Map<Element, Set<string>>();
		const ranks = new Map<Element, Map<string, number>>();
		for (const node of [svg, ...svg.querySelectorAll<SVGElement>('*')]) {
			original.set(node, new Set(Array.from(node.style ?? [])));
		}
		for (const source of Array.from(svg.querySelectorAll('style'))) {
			const style = isolated.createElement('style');
			style.textContent = source.textContent;
			isolated.head.append(style);
			// The detached document has no navigation context or network loader.
			for (const rule of Array.from(style.sheet?.cssRules ?? [])) {
				if (rule.type !== 1) continue; // Ignore @import, @font-face, and nested rules.
				const css = rule as CSSStyleRule;
				for (const selector of css.selectorText.split(',')) {
					// Mermaid selectors are simple. Ignore complex pseudo-classes to prevent
					// an incorrect specificity value.
					if (!/^[\w\s.#>+~*-]+$/.test(selector)) continue;
					const specificity =
						(selector.match(/#/g)?.length ?? 0) * 10_000 +
						(selector.match(/\./g)?.length ?? 0) * 100 +
						(selector.match(/(?:^|[\s>+~])\w/g)?.length ?? 0);
					let nodes: Element[];
					try {
						nodes = [...(svg.matches(selector) ? [svg] : []), ...svg.querySelectorAll(selector)];
					} catch {
						continue;
					}
					for (const property of Array.from(css.style)) {
						if (!MERMAID_PAINT_PROPERTIES.has(property)) continue;
						const value = css.style.getPropertyValue(property);
						if (!stripRemoteStyleUrls(value)) continue;
						const priority = css.style.getPropertyPriority(property);
						const rank = specificity + (priority === 'important' ? 1_000_000 : 0);
						for (const node of nodes) {
							if (!(node instanceof SVGElement)) continue;
							// Explicit diagram styles have priority over the theme.
							if (original.get(node)?.has(property)) continue;
							const applied = ranks.get(node) ?? new Map<string, number>();
							if ((applied.get(property) ?? -1) > rank) continue;
							node.style.setProperty(property, value, priority);
							applied.set(property, rank);
							ranks.set(node, applied);
						}
					}
				}
			}
			style.remove();
			source.remove();
		}
	}
	return template.innerHTML;
}

/** Rejects media before Mermaid creates connected temporary nodes. */
export async function assertMermaidMediaSafe(code: string): Promise<void> {
	const reject = () => {
		throw new Error(t('read.mermaidUnsafeMedia'));
	};
	const source = code.replace(/^[ \t]*%%(?!\{)[^\n]*/gm, '');
	if (code.length > 50_000 || stripRemoteStyleUrls(source) === '') reject();
	for (const match of source.matchAll(/@\s*\{/g)) {
		const start = match.index + match[0].length;
		let depth = 1;
		let quote = '';
		let end = start;
		for (; end < source.length; end++) {
			const character = source[end];
			if (quote) {
				if (character === '\\' && quote === '"') {
					end++;
					continue;
				}
				if (character === quote) {
					if (quote === "'" && source[end + 1] === "'") {
						end++;
						continue;
					}
					quote = '';
				}
				continue;
			}
			if (character === '"' || character === "'") {
				let previous = end - 1;
				while (previous >= start && /[ \t]/.test(source[previous] ?? '')) previous--;
				if (previous < start || /[:{,[\n]/.test(source[previous] ?? '')) quote = character;
			} else if (character === '{') depth++;
			else if (character === '}' && --depth === 0) break;
		}
		if (depth !== 0) reject();
		const { load, JSON_SCHEMA } = await import('js-yaml');
		const metadata = source.slice(start, end);
		// Use the same schema and wrapper as Mermaid FlowDB.addVertex.
		const parsed: unknown = load(metadata.includes('\n') ? metadata + '\n' : '{' + metadata + '}', {
			schema: JSON_SCHEMA
		});
		if (parsed && typeof parsed === 'object' && 'img' in parsed) reject();
	}
}

// Both consumers share this queue and reset the singleton together. This prevents
// a light export from changing a concurrent dark preview.
export type MermaidPriority = 'active' | 'background';

interface MermaidJob {
	run: () => Promise<string>;
	resolve: (value: string) => void;
	reject: (error: unknown) => void;
	signal: AbortSignal | undefined;
	priority: MermaidPriority;
	onAbort: () => void;
}

const mermaidJobs: MermaidJob[] = [];
let mermaidActive = false;

function pumpMermaid(): void {
	if (mermaidActive) return;
	for (;;) {
		const index = mermaidJobs.findIndex((job) => job.priority === 'active');
		const job = mermaidJobs.splice(index >= 0 ? index : 0, 1)[0];
		if (!job) return;
		job.signal?.removeEventListener('abort', job.onAbort);
		if (job.signal?.aborted) {
			recordEditorCounter('mermaid.cancel');
			job.reject(new DOMException('Operation cancelled', 'AbortError'));
			continue;
		}
		mermaidActive = true;
		recordEditorCounter('mermaid.start');
		void job
			.run()
			.then(job.resolve, job.reject)
			.finally(() => {
				mermaidActive = false;
				if (job.signal?.aborted) recordEditorCounter('mermaid.cancel');
				recordEditorCounter('mermaid.done');
				pumpMermaid();
			});
		return;
	}
}

export function renderMermaidSvg(
	id: string,
	code: string,
	theme: 'default' | 'dark' | 'neutral' | 'forest',
	signal?: AbortSignal,
	priority: MermaidPriority = 'background'
): Promise<string> {
	const rendering = new Promise<string>((resolve, reject) => {
		const job: MermaidJob = {
			resolve,
			reject,
			signal,
			priority,
			onAbort: () => {
				const index = mermaidJobs.indexOf(job);
				if (index >= 0) mermaidJobs.splice(index, 1);
				recordEditorCounter('mermaid.abort');
				reject(new DOMException('Operation cancelled', 'AbortError'));
			},
			run: async () => {
				checkAborted(signal);
				await assertMermaidMediaSafe(code);
				checkAborted(signal);
				const { default: mermaid } = await import('mermaid');
				if (typeof window !== 'undefined' && 'caches' in globalThis) void warmOfflineExtras();
				checkAborted(signal);
				mermaid.initialize({
					startOnLoad: false,
					securityLevel: 'strict',
					// The app themes map to the Mermaid base theme with the app tokens.
					...mermaidThemeOptions(theme),
					// Keep the offline-supported Dagre layout and the classic appearance.
					// Secure layout and flowchart so document settings cannot load ELK.
					layout: 'dagre',
					look: 'classic',
					htmlLabels: false,
					flowchart: { htmlLabels: false },
					secure: [
						'securityLevel',
						'startOnLoad',
						'maxTextSize',
						'maxEdges',
						'htmlLabels',
						'layout',
						'flowchart',
						'themeCSS',
						'themeVariables',
						'fontFamily',
						'altFontFamily'
					],
					fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
				});
				const { svg } = await mermaid.render(id, code);
				checkAborted(signal);
				return inlineMermaidStyles(svg);
			}
		};
		recordEditorCounter('mermaid.queue');
		if (priority === 'active') {
			const firstBackground = mermaidJobs.findIndex((entry) => entry.priority === 'background');
			if (firstBackground < 0) mermaidJobs.push(job);
			else mermaidJobs.splice(firstBackground, 0, job);
		} else mermaidJobs.push(job);
		signal?.addEventListener('abort', job.onAbort, { once: true });
		pumpMermaid();
	});
	return abortable(rendering, signal);
}

/** DOMPurify config for the WYSIWYG Mermaid preview (native SVG labels). */
export const MERMAID_PREVIEW_PURIFY: SanitizeHtmlConfig = {
	USE_PROFILES: { html: true, svg: true, svgFilters: true },
	ADD_ATTR: ['target'],
	FORBID_TAGS: [
		'style',
		'foreignObject',
		'feImage',
		'animate',
		'set',
		'animateMotion',
		'animateTransform',
		'mpath'
	]
};

/** DOMPurify config for marked → HTML (reading / export). */
export const MARKDOWN_PURIFY: SanitizeHtmlConfig = {
	USE_PROFILES: { html: true, svg: true, svgFilters: true, mathMl: true },
	ADD_ATTR: [
		'target',
		'data-mdsh-wiki',
		'data-mdsh-remote-src',
		'data-mdsh-remote-srcset',
		'data-mdsh-remote-poster',
		'data-mdsh-remote-href',
		'data-mdsh-remote-xlink-href',
		'data-mdsh-image-ratio',
		'data-mdsh-media-src'
	],
	FORBID_TAGS: [
		'style',
		'form',
		'feImage',
		'animate',
		'set',
		'animateMotion',
		'animateTransform',
		'mpath'
	],
	FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur']
};

export async function sanitizeHtml(html: string, config: SanitizeHtmlConfig): Promise<string> {
	const { default: DOMPurify } = await import('dompurify');
	registerMdshDomPurifyHooks(DOMPurify);
	return DOMPurify.sanitize(html, config) as string;
}

/** Sanitizer used by the WYSIWYG Mermaid preview (same remote url() hook as read). */
export async function sanitizeMermaidPreviewHtml(html: string): Promise<string> {
	return applyRemoteImagePolicy(await sanitizeHtml(html, MERMAID_PREVIEW_PURIFY), false);
}
