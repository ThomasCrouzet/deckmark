// Mermaid live-preview for Milkdown Crepe.
//
// Use Crepe's CodeMirror `renderPreview` hook to show a WYSIWYG preview.
// See node_modules/@milkdown/components/src/code-block/config.ts. Latex uses
// the same pattern. Return `null` for other languages. Render Mermaid through
// `applyPreview` asynchronously.
//
// Load the Mermaid module only when the first Mermaid block renders. This keeps
// approximately 3 MB of minified code out of the editor bundle until needed.

import { browser } from '$app/env';
import { escapeHTML } from './file-utils';
import { mermaidThemeFromDataTheme } from './theme';
import { t } from '#lib/i18n/index.js';
import { sanitizeMermaidPreviewHtml } from './render/sanitize-html';
import { renderMermaidDiagram } from './render/mermaid-cache';

// Global counter to generate unique IDs on the Mermaid side. Mermaid stores
// internal references by ID in the produced SVG; two SVGs coexisting in the DOM
// with the same ID would corrupt the arrows (internal linkages).
let counter = 0;

/**
 * Builds a stable signature of (language, code) to discard stale renders.
 * `renderPreview` is called on every keystroke when the user edits a block -
 * without invalidation we would accumulate concurrent mermaid renders.
 */
function makeToken(language: string, content: string): string {
	return `${language}::${content}`;
}

/**
 * Renders a Mermaid block asynchronously and inserts its SVG in the preview.
 * Creates a token on each keystroke and ignores stale render promises.
 *
 * Stores one token per `applyPreview` callback in a WeakMap. This prevents an
 * edit in one block from canceling another block's render.
 *
 * Return values follow the `CodeBlockConfig.renderPreview` contract:
 * - `null`: no preview for this language (Milkdown hides the panel)
 * - `undefined` (implicit): async preview; we call `applyPreview()` later
 * - `string` / `HTMLElement`: synchronous preview (not used here)
 */
type ApplyPreview = (value: null | string | HTMLElement) => void;
// The preview callback from the code block changes on each update. While the
// caret is in a block, that block element gives a stable debounce identity.
const lastTokens = new WeakMap<object, string>();
const previewControllers = new WeakMap<object, AbortController>();
const previewTimers = new WeakMap<object, ReturnType<typeof setTimeout>>();
const MERMAID_PREVIEW_DEBOUNCE_MS = 350;

export function renderMermaidPreview(
	language: string,
	content: string,
	applyPreview: ApplyPreview
): void | null {
	if (language.toLowerCase() !== 'mermaid') return null;
	const trimmed = content.trim();
	if (trimmed.length === 0) return null;

	if (!browser) return null;

	const activeElement = document.activeElement;
	const activeBlock =
		activeElement instanceof Element ? activeElement.closest('.milkdown-code-block') : null;
	const key: object = activeBlock ?? applyPreview;
	const token = makeToken(language, content) + document.documentElement.getAttribute('data-theme');
	lastTokens.set(key, token);
	// Cancel the previous preview for this block before it starts SVG work.
	previewControllers.get(key)?.abort();
	const pending = previewTimers.get(key);
	if (pending !== undefined) clearTimeout(pending);
	const timer = setTimeout(() => {
		previewTimers.delete(key);
		if (lastTokens.get(key) !== token) return;
		const controller = new AbortController();
		previewControllers.set(key, controller);
		void renderToSvg(trimmed, controller.signal)
			.then((html) => {
				if (lastTokens.get(key) !== token) return;
				applyPreview(html);
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted || lastTokens.get(key) !== token) return;
				const msg = err instanceof Error ? err.message : String(err);
				applyPreview(buildErrorBlock(msg, trimmed));
			});
	}, MERMAID_PREVIEW_DEBOUNCE_MS);
	previewTimers.set(key, timer);

	// Returning `undefined` = async preview (Milkdown will show previewLoading
	// while the promise resolves).
	return undefined;
}

/** Re-export so tests drive the same function the preview uses. */
export { sanitizeMermaidPreviewHtml as sanitizePreviewHtml } from './render/sanitize-html';

async function renderToSvg(code: string, signal: AbortSignal): Promise<string> {
	try {
		const id = `mdsh-wysiwyg-mermaid-${++counter}`;
		const theme = mermaidThemeFromDataTheme(document.documentElement.getAttribute('data-theme'));
		const svg = await renderMermaidDiagram(code, theme, id, signal, 'active');
		if (signal.aborted) throw new DOMException('Operation cancelled', 'AbortError');
		// We wrap the SVG in a container so we can style it and ensure an
		// auto overflow on wide diagrams.
		const wrapped = `<div class="mdsh-mermaid-svg">${svg}</div>`;
		return await sanitizeMermaidPreviewHtml(wrapped);
	} catch (err) {
		if (signal.aborted) throw err;
		const msg = err instanceof Error ? err.message : String(err);
		return buildErrorBlock(msg, code);
	}
}

function buildErrorBlock(message: string, code: string): string {
	return `<div class="mdsh-mermaid-preview-error" role="alert"><strong>${escapeHTML(t('read.mermaidError'))}</strong><pre>${escapeHTML(message)}</pre><pre class="mdsh-mermaid-preview-error-source">${escapeHTML(code)}</pre></div>`;
}
