import { browser } from '$app/env';
import { escapeHTML } from '../file-utils';
import { abortable, checkAborted } from '../abort';
import { RenderCache } from './render-cache';
import { createRenderInstanceId } from './render-identity';
import { t } from '#lib/i18n/index.js';
import { renderMermaidSvg } from './sanitize-html';

export type MermaidTheme = 'default' | 'dark' | 'neutral' | 'forest';

// Shared by the reading view, split view and WYSIWYG preview. The key is
// [code, theme], so identical diagrams render once per theme.
export const diagramCache = new RenderCache(8 * 1024 * 1024, 256);

function instanceSvg(svg: string, namespace: string): string {
	const template = document.createElement('template');
	template.innerHTML = svg;
	const ids = new Map<string, string>();
	for (const node of template.content.querySelectorAll('[id]')) {
		const id = node.getAttribute('id')!;
		const replacement = `${namespace}-${ids.size}`;
		ids.set(id, replacement);
		node.setAttribute('id', replacement);
	}
	for (const node of template.content.querySelectorAll('*')) {
		for (const attribute of Array.from(node.attributes)) {
			if (attribute.name === 'id') continue;
			let value = attribute.value.replace(
				/url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/g,
				(match, quote: string, id: string) =>
					ids.has(id) ? `url(${quote}#${ids.get(id)}${quote})` : match
			);
			if (attribute.name === 'href' || attribute.name === 'xlink:href') {
				const id = value.startsWith('#') ? ids.get(value.slice(1)) : undefined;
				if (id) value = `#${id}`;
			} else if (attribute.name === 'aria-labelledby' || attribute.name === 'aria-describedby') {
				value = value
					.split(/\s+/)
					.map((id) => ids.get(id) ?? id)
					.join(' ');
			}
			if (value !== attribute.value) node.setAttribute(attribute.name, value);
		}
	}
	return template.innerHTML;
}

const inFlightDiagrams = new Map<
	string,
	{ promise: Promise<string>; controller: AbortController; waiters: number; settled: boolean }
>();

export async function renderMermaidDiagram(
	code: string,
	theme: MermaidTheme,
	namespace: string,
	signal?: AbortSignal,
	priority: 'active' | 'background' = 'background'
): Promise<string> {
	if (!browser) {
		return `<pre class="mermaid-source"><code>${escapeHTML(code)}</code></pre>`;
	}
	try {
		checkAborted(signal);
		const key = JSON.stringify([code, theme]);
		let svg = diagramCache.get(key);
		if (svg === undefined) {
			let entry = inFlightDiagrams.get(key);
			if (!entry) {
				const controller = new AbortController();
				const holder: {
					entry?: {
						promise: Promise<string>;
						controller: AbortController;
						waiters: number;
						settled: boolean;
					};
				} = {};
				const promise = renderMermaidSvg(
					createRenderInstanceId(),
					code,
					theme,
					controller.signal,
					priority
				).finally(() => {
					if (!holder.entry) return;
					holder.entry.settled = true;
					if (inFlightDiagrams.get(key) === holder.entry) inFlightDiagrams.delete(key);
				});
				// A departing waiter must not surface an unhandled rejection.
				promise.catch(() => {});
				entry = { promise, controller, waiters: 0, settled: false };
				holder.entry = entry;
				inFlightDiagrams.set(key, entry);
			}
			entry.waiters++;
			try {
				svg = await abortable(entry.promise, signal);
			} finally {
				entry.waiters--;
				// Cancel shared work only after every interested render has left.
				if (entry.waiters === 0 && !entry.settled) {
					entry.controller.abort();
					if (inFlightDiagrams.get(key) === entry) inFlightDiagrams.delete(key);
				}
			}
			checkAborted(signal);
			diagramCache.set(key, svg);
		}
		return instanceSvg(svg, namespace);
	} catch (err) {
		checkAborted(signal);
		const msg = err instanceof Error ? err.message : String(err);
		return `<div class="mermaid-error" role="alert">
<strong>${escapeHTML(t('read.mermaidError'))}</strong>
<pre><code>${escapeHTML(msg)}</code></pre>
<pre class="mermaid-source-fallback"><code>${escapeHTML(code)}</code></pre>
</div>`;
	}
}
