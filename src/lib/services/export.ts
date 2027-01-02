// Export service - pure functions that turn a FileItem (or a list) into a
// download (.md / .html) or a print dialog (native PDF).
//
// Design: no dependency on the store. The functions neither mutate nor read
// the application state (no access to `filesStore`, no modification of `dirty`,
// no save scheduling). The store wraps these functions with its own
// side-effects (reset dirty, scheduleSave, spinner toast).
//
// Lazy-loading preserved: the rendering libs (`marked`, `katex`, `highlight.js`,
// `mermaid`, `dompurify`) remain dynamically imported inside the async
// functions so they do not fall into the initial bundle.
//
// Environment guard: all DOM-dependent functions check
// `typeof document !== 'undefined'` - useful in unit tests where the
// calling store cannot guarantee the context (jsdom OK, SSR no).

import type { FileItem } from '#lib/types.js';
import { stripMdExtension, untitledBasename, untitledFilename } from '#lib/file-utils.js';
import { abortable, checkAborted } from '../abort';
import { IMPORT_LIMITS, MAX_IMAGE_BYTES } from '../config';
import { isPresentation } from '../presentation/detect';
import { documentKindForFile, isBinaryDocument } from '../document-kind';
import { activeProfile, applyExportProfile } from '../export-profiles';
import { t } from '#lib/i18n/index.js';

export interface MediaExportOptions {
	allowNetworkImages?: boolean;
	/** Exports without the images that fail, after the user accepts it. */
	omitFailedImages?: boolean;
	signal?: AbortSignal;
	onDialog?: () => void;
}

export interface HtmlExportOptions extends MediaExportOptions {
	/** Adds the presenter notes of a presentation. The default is off. */
	includeNotes?: boolean;
}

function presentationBasename(title: string, fallback: string): string {
	const basename = title
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 120);
	return basename || fallback;
}

function omittedText(options: MediaExportOptions): string | undefined {
	return options.omitFailedImages ? t('export.imageOmitted') : undefined;
}

async function exportPresentationHTML(
	file: FileItem,
	options: HtmlExportOptions
): Promise<boolean> {
	const [presentation, media, frontmatter, { i18n }] = await abortable(
		Promise.all([
			import('../presentation/entry'),
			import('../render/image-media'),
			import('../frontmatter'),
			import('#lib/i18n/index.js')
		]),
		options.signal
	);
	const fallback = stripMdExtension(file.name);
	const parsedFrontmatter = await frontmatter.parseFrontmatter(file.content);
	const docTitle = frontmatter.getTitle(
		parsedFrontmatter.data,
		parsedFrontmatter.content,
		fallback
	);
	const deck = presentation.parsePresentation(file.content);
	const rendered = await presentation.renderPresentationDeck(deck, {
		...(file.projectId && file.relativePath
			? { projectContext: { projectId: file.projectId, relativePath: file.relativePath } }
			: {}),
		allowRemoteImages: options.allowNetworkImages === true,
		includeNotes: options.includeNotes === true,
		...(options.signal ? { signal: options.signal } : {})
	});
	const htmlWithEmbeddedMedia = await media.prepareHtmlMediaOrThrow(rendered.html, {
		allowNetwork: options.allowNetworkImages === true,
		signal: options.signal,
		omitFailed: omittedText(options)
	});
	const html = await presentation.buildPresentationHtmlDocument(
		docTitle,
		deck,
		{ ...rendered, html: htmlWithEmbeddedMedia },
		i18n.locale,
		options.signal
	);
	checkAborted(options.signal);
	options.onDialog?.();
	return triggerDownload(
		new Blob([html], { type: 'text/html;charset=utf-8' }),
		sanitizeFilename(`${presentationBasename(fallback, fallback)}.html`)
	);
}

async function exportPresentationPDF(
	file: FileItem,
	options: MediaExportOptions
): Promise<boolean> {
	const [presentation, media, print, frontmatter, { i18n }] = await abortable(
		Promise.all([
			import('../presentation/entry'),
			import('../render/image-media'),
			import('../render/print'),
			import('../frontmatter'),
			import('#lib/i18n/index.js')
		]),
		options.signal
	);
	const fallback = stripMdExtension(file.name);
	const parsedFrontmatter = await frontmatter.parseFrontmatter(file.content);
	const docTitle = frontmatter.getTitle(
		parsedFrontmatter.data,
		parsedFrontmatter.content,
		fallback
	);
	const deck = presentation.parsePresentation(file.content);
	const rendered = await presentation.renderPresentationDeck(deck, {
		...(file.projectId && file.relativePath
			? { projectContext: { projectId: file.projectId, relativePath: file.relativePath } }
			: {}),
		allowRemoteImages: options.allowNetworkImages === true,
		...(options.signal ? { signal: options.signal } : {})
	});
	const htmlWithEmbeddedMedia = await media.prepareHtmlMediaOrThrow(rendered.html, {
		allowNetwork: options.allowNetworkImages === true,
		signal: options.signal,
		omitFailed: omittedText(options)
	});
	const html = presentation.buildPresentationPrintDocument(
		docTitle,
		deck,
		{ ...rendered, html: htmlWithEmbeddedMedia },
		i18n.locale
	);
	return print.printInIframe(html, {
		...options,
		pageSize: { widthPx: deck.width, heightPx: deck.height }
	});
}

/**
 * Sanitizes a filename for export: replaces characters forbidden on common
 * filesystems (`/ \ : * ? " < > |`) with `_`, to avoid a name like `a/b.md`
 * creating an unintended sub-tree in the ZIP or a broken `download` attribute
 * depending on the OS. Control characters are also neutralized. The file's
 * stored name is never modified - sanitization only happens at export time.
 *
 * Empty case (or containing only forbidden characters): fallback to the
 * live-locale untitled name (`files.untitledFilename`), preserving a possible
 * `.md` extension. An already valid name is returned as is (no regression).
 */
export function sanitizeFilename(name: string): string {
	// eslint-disable-next-line no-control-regex
	const cleaned = name.replace(/[/\\:*?"<>|\x00-\x1f]/g, '_');
	// Windows drops trailing dots and spaces, and refuses a device name as a
	// base name, with or without an extension.
	const trimmed = cleaned.trim().replace(/[. ]+$/, '');
	if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(trimmed)) return `_${trimmed}`;
	if (trimmed) return trimmed;
	// Empty name after sanitization: preserve the `.md` extension if present.
	return name.toLowerCase().endsWith('.md') ? untitledFilename() : untitledBasename();
}

/**
 * A browser reads the object URL after the click task returns. WebKit fails
 * the download when the URL is revoked in that same task (WebKit bug 211234).
 * Keep the URL reachable for a bounded time, then release it.
 */
const DOWNLOAD_URL_LIFETIME_MS = 5_000;

const pendingDownloadUrls = new Set<string>();
let downloadUrlCleanupInstalled = false;

function releaseDownloadUrl(url: string): void {
	if (!pendingDownloadUrls.delete(url)) return;
	URL.revokeObjectURL(url);
}

/** Releases every retained URL when the page leaves the active lifecycle. */
function releaseAllDownloadUrls(): void {
	for (const url of [...pendingDownloadUrls]) releaseDownloadUrl(url);
}

function installDownloadUrlCleanup(): void {
	if (downloadUrlCleanupInstalled || typeof window === 'undefined') return;
	downloadUrlCleanupInstalled = true;
	window.addEventListener('pagehide', releaseAllDownloadUrls);
}

function retainDownloadUrl(url: string): void {
	pendingDownloadUrls.add(url);
	installDownloadUrlCleanup();
	setTimeout(() => releaseDownloadUrl(url), DOWNLOAD_URL_LIFETIME_MS);
}

/**
 * Triggers a file save. On the Tauri desktop shell, uses a native save dialog +
 * Rust write (WebView `<a download>` is unreliable across OS webviews). In the
 * browser, falls back to a blob + `<a download>` click.
 *
 * The returned `true` means a browser download started or a native write
 * completed. It is not proof that the browser stored the file on disk.
 *
 * @returns `true` when a download/save was initiated; `false` when the user
 * cancelled the desktop save dialog (callers must NOT clear dirty or toast success).
 */
export async function triggerDownload(blob: Blob, filename: string): Promise<boolean> {
	const { isDesktop } = await import('../desktop');
	if (isDesktop()) {
		const { tauriSaveExportBlob } = await import('../disk-tauri');
		// A native cancellation or I/O error must never turn into a web download.
		return tauriSaveExportBlob(blob, filename);
	}
	const url = URL.createObjectURL(blob);
	let clicked = false;
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	try {
		a.click();
		clicked = true;
	} finally {
		a.remove();
		// A failed click cannot start a download. Release the URL now. A
		// successful click keeps it until the browser has consumed it.
		if (clicked) retainDownloadUrl(url);
		else URL.revokeObjectURL(url);
	}
	return true;
}

/** Decodes a binary document and rejects a missing or malformed payload. */
export async function binaryPayload(
	file: FileItem
): Promise<{ bytes: Uint8Array<ArrayBuffer>; mime: string }> {
	const { decodeBinaryDataBytes } = await import('../data-url');
	const kind = documentKindForFile(file);
	return decodeBinaryDataBytes(file.data, {
		expectedKind: kind === 'image' || kind === 'pdf' ? kind : undefined,
		expectedMime: file.mime,
		maxBytes: kind === 'image' ? MAX_IMAGE_BYTES : IMPORT_LIMITS.maxFileBytes
	});
}

async function binaryBlob(file: FileItem): Promise<Blob> {
	const { bytes, mime } = await binaryPayload(file);
	return new Blob([bytes], { type: mime });
}

/**
 * Downloads a document without conversion. Notes and presentations download
 * Markdown, code downloads its original text, and binary documents download their
 * original binary bytes.
 */
export async function exportMarkdown(file: FileItem): Promise<boolean> {
	if (typeof document === 'undefined') return false;
	const kind = documentKindForFile(file);
	const blob = isBinaryDocument(file)
		? await binaryBlob(file)
		: kind === 'code'
			? new Blob([file.content], {
					type: file.mime || 'text/plain;charset=utf-8'
				})
			: new Blob([file.content], { type: 'text/markdown;charset=utf-8' });
	// Sanitization at export time only: a name containing `/`, `:`, etc. would
	// break the `download` attribute or create a sub-tree.
	return triggerDownload(blob, sanitizeFilename(file.name));
}

/**
 * Downloads a standalone HTML document rendered from the markdown.
 * Async because the renderer (marked + KaTeX + highlight.js + DOMPurify) is lazy-loaded.
 *
 * The HTML / window title uses the front-matter `title` if present (otherwise
 * the filename) - consistent with the sidebar UI and the PDF export.
 */
/** @returns `false` if the desktop save dialog was cancelled. */
export async function exportHTML(
	file: FileItem,
	options: HtmlExportOptions = {}
): Promise<boolean> {
	if (typeof document === 'undefined') return false;
	const kind = documentKindForFile(file);
	if (isBinaryDocument(file) || kind === 'code') return false;
	if (isPresentation(file.content)) return exportPresentationHTML(file, options);
	const [
		{ renderMarkdownDetailed },
		{ buildStandaloneHtmlDocument },
		{ prepareHtmlMediaOrThrow },
		{ keepTableWords },
		{ i18n }
	] = await abortable(
		Promise.all([
			import('../render/markdown'),
			import('../render/print'),
			import('../render/image-media'),
			import('../render/print-tables'),
			import('#lib/i18n/index.js')
		]),
		options.signal
	);
	const fallback = stripMdExtension(file.name);
	checkAborted(options.signal);
	const { html: renderedHtml, title } = await abortable(
		renderMarkdownDetailed(file.content, {
			...(file.projectId && file.relativePath
				? { projectContext: { projectId: file.projectId, relativePath: file.relativePath } }
				: {}),
			allowRemoteImages: options.allowNetworkImages === true,
			idPrefix: '',
			...(options.signal ? { signal: options.signal } : {})
		}),
		options.signal
	);
	const bodyHtml = await prepareHtmlMediaOrThrow(renderedHtml, {
		allowNetwork: options.allowNetworkImages === true,
		signal: options.signal,
		omitFailed: omittedText(options)
	});
	const docTitle = title || fallback;
	const profile = activeProfile();
	const builtHtml = await buildStandaloneHtmlDocument(
		docTitle,
		keepTableWords(bodyHtml, profile),
		file.content,
		i18n.locale,
		options.signal
	);
	const html = profile ? applyExportProfile(builtHtml, profile, docTitle) : builtHtml;
	checkAborted(options.signal);
	options.onDialog?.();
	const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
	// Same sanitization as markdown/ZIP exports - path-like names break download.
	return triggerDownload(blob, sanitizeFilename(fallback + '.html'));
}

/**
 * Builds a print-ready document and opens the native print dialog
 * (the user picks "Save as PDF").
 * Async because the renderer and the print iframe are lazy-loaded.
 *
 * The filename-derived title is metadata only. The printable body contains
 * exactly the rendered Markdown content, without generated branding, title,
 * filename or front matter.
 */
export async function exportPDF(
	file: FileItem,
	options: MediaExportOptions = {}
): Promise<boolean> {
	if (typeof document === 'undefined') return false;
	const kind = documentKindForFile(file);
	if (isBinaryDocument(file) || kind === 'code') return false;
	if (isPresentation(file.content)) return exportPresentationPDF(file, options);
	const [
		{ renderMarkdownDetailed },
		{ buildPrintDocument, printInIframe },
		{ prepareHtmlMediaOrThrow },
		{ keepTableWords },
		{ i18n }
	] = await abortable(
		Promise.all([
			import('../render/markdown'),
			import('../render/print'),
			import('../render/image-media'),
			import('../render/print-tables'),
			import('#lib/i18n/index.js')
		]),
		options.signal
	);
	const fallback = stripMdExtension(file.name);
	checkAborted(options.signal);
	const { html: renderedHtml, title } = await abortable(
		renderMarkdownDetailed(file.content, {
			...(file.projectId && file.relativePath
				? { projectContext: { projectId: file.projectId, relativePath: file.relativePath } }
				: {}),
			showFrontmatter: false,
			allowRemoteImages: options.allowNetworkImages === true,
			idPrefix: '',
			...(options.signal ? { signal: options.signal } : {})
		}),
		options.signal
	);
	const bodyHtml = await prepareHtmlMediaOrThrow(renderedHtml, {
		allowNetwork: options.allowNetworkImages === true,
		signal: options.signal,
		omitFailed: omittedText(options)
	});
	const docTitle = title || fallback;
	const profile = activeProfile();
	const builtPrint = buildPrintDocument({
		title: docTitle,
		bodyHtml: keepTableWords(bodyHtml, profile),
		source: file.content,
		lang: i18n.locale
	});
	return printInIframe(
		profile ? applyExportProfile(builtPrint, profile, docTitle) : builtPrint,
		options
	);
}

/**
 * Creates and downloads a ZIP containing all the files passed as arguments.
 *
 * A single download avoids the Chrome, Edge, and Safari prompt when N >= 2:
 * "This site wants to download multiple files".
 * It also removes the 120 ms setTimeout delay between separate downloads.
 *
 * `jszip` is lazy-loaded via `await import(...)` inside the function - it never
 * falls into the initial bundle, only when the user exports everything.
 * Cost: ~30 KB gzipped.
 *
 * Guarantees name uniqueness within the zip: two files named "Untitled.md"
 * would otherwise collide (JSZip silently overwrites the first entry). We
 * suffix `-2`, `-3`, … while preserving the extension.
 */
