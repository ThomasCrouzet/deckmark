// §P2.8+ - Export operations with spinner (toast) handling.
//
// Consolidates the store's exportAll / exportHTML / exportPDF / exportSelectedZip
// wrappers: each function shows the spinner, delegates to the service, then
// resets `dirty = false` and schedules a save.
//
// No Svelte runes - directly testable (mockable services).
// The store keeps only one-liner delegations.

import { browser } from '$app/env';
import { exportHTML as exportHTMLService, exportPDF as exportPDFService } from './services/export';
import { spinnerStore } from './spinner.svelte';
import { t } from '#lib/i18n/index.js';
import { notify } from './notify.svelte';
import { reportError } from './report';
import type { FileItem } from './types';
import { promptStore } from './prompt.svelte';
import type { MediaExportOptions } from './services/export';
import { checkAborted } from './abort';

/** Asks before a network request and before an export without failed images. */
async function withMediaConsent<T>(
	operation: (options?: MediaExportOptions) => Promise<T>,
	options: MediaExportOptions = {}
): Promise<T | null> {
	try {
		return await operation(options);
	} catch (error) {
		checkAborted(options.signal);
		const { MediaPreparationError } = await import('./render/image-media');
		if (!(error instanceof MediaPreparationError)) throw error;
		checkAborted(options.signal);
		if (error.needsNetworkConsent && !options.allowNetworkImages) {
			const allowed = await promptStore.confirm({
				title: t('export.remoteImagesTitle'),
				message: t('export.remoteImagesPrompt', {
					n: error.issues.filter((issue) => issue.reason === 'blocked').length
				}),
				confirmLabel: t('export.remoteImagesConfirm')
			});
			if (!allowed) return null;
			checkAborted(options.signal);
			return withMediaConsent(operation, { ...options, allowNetworkImages: true });
		}
		if (options.omitFailedImages || !error.canOmitImages) throw error;
		const proceed = await promptStore.confirm({
			title: t('export.failedImagesTitle'),
			message: t('export.failedImagesPrompt', {
				n: error.issues.length,
				sources: error.issues
					.map((issue) => issue.source)
					.slice(0, 3)
					.join(', ')
			}),
			confirmLabel: t('export.failedImagesConfirm')
		});
		if (!proceed) return null;
		checkAborted(options.signal);
		return withMediaConsent(operation, { ...options, omitFailedImages: true });
	}
}

async function reportMediaFailure(error: unknown, fallback: string): Promise<void> {
	const { MediaPreparationError } = await import('./render/image-media');
	if (error instanceof MediaPreparationError) {
		const sources = error.issues
			.map((issue) => issue.source)
			.slice(0, 3)
			.join(', ');
		notify.error(t('export.mediaFailed', { n: error.issues.length, sources }));
		return;
	}
	reportError('export media', error, { notifyUser: fallback });
}

/** Callbacks injected by FilesStore. */
export interface ExportDeps {
	getFiles: () => readonly FileItem[];
	scheduleSave: (id: string) => void;
	/** True when a file on disk holds the document. */
	hasDiskFile?: (file: FileItem) => boolean;
}

/**
 * `written` is a durable native disk write. `initiated` is a browser download
 * that the page cannot observe to completion. Callers must not describe an
 * initiated download as a disk write.
 */
export type ExportOutcome = 'written' | 'initiated' | 'cancelled' | 'failed';

export interface ExportResult {
	outcome: ExportOutcome;
	durable: boolean;
}

/** Loads the Markdown export implementation only when a save starts. */
export async function exportMarkdown(id: string, deps: ExportDeps): Promise<ExportResult> {
	const { runExportMarkdown } = await import('./draft-access');
	return runExportMarkdown(id, deps);
}

/** The local calendar day as YYYY-MM-DD, for an archive name. */
function localDateStamp(date: Date): string {
	const month = String(date.getMonth() + 1).padStart(2, '0');
	const day = String(date.getDate()).padStart(2, '0');
	return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Exports all files into a timestamped ZIP.
 * Spinner toast during generation (jszip lazy-loaded in the service).
 */
export async function exportAllZip(deps: ExportDeps): Promise<void> {
	if (!browser) return;
	const snapshot = deps.getFiles().map((file) => ({ ...file }));
	if (snapshot.length === 0) return;
	const { exportZip } = await import('./export-zip');
	const controller = new AbortController();
	const dismiss = spinnerStore.show(t('export.creatingZip'), () => controller.abort());
	try {
		const stamp = localDateStamp(new Date());
		const ok = await exportZip(snapshot, `deckmark-export-${stamp}.zip`, {
			signal: controller.signal
		});
		if (!ok) return; // desktop dialog cancelled - keep dirty, no success toast
		notify.success(t('export.zipCreated', { n: snapshot.length }));
	} catch (err) {
		if (controller.signal.aborted) return;
		reportError('export ZIP', err, { notifyUser: t('export.zipFailed') });
		return; // does not clear `dirty` if the export failed
	} finally {
		dismiss();
	}
	// Reset dirty + save for each exported file. One index avoids a linear
	// current-library scan for every exported document.
	const currentById = new Map(deps.getFiles().map((file) => [file.id, file]));
	for (const file of snapshot) {
		const f = currentById.get(file.id);
		if (
			!f ||
			f.content !== file.content ||
			f.name !== file.name ||
			f.data !== file.data ||
			f.kind !== file.kind ||
			f.mime !== file.mime
		)
			continue;
		// A copy does not put the change in the file on disk.
		if (!deps.hasDiskFile?.(f)) f.dirty = false;
		deps.scheduleSave(f.id);
	}
}

/**
 * Exports a file as HTML (Mermaid + DOMPurify + KaTeX).
 * §6.6 - Spinner toast (can take 1-2 s on a large document).
 */
export async function exportHTML(
	id: string,
	deps: ExportDeps,
	{ includeNotes = false }: { includeNotes?: boolean } = {}
): Promise<void> {
	const file = deps.getFiles().find((f) => f.id === id);
	if (!file || !browser) return;
	const controller = new AbortController();
	const dismiss = spinnerStore.show(t('export.preparingHtml'), () => controller.abort());
	try {
		const snapshot = { ...file };
		const ok = await withMediaConsent(
			(options) =>
				exportHTMLService(snapshot, includeNotes ? { ...options, includeNotes } : options),
			{
				signal: controller.signal,
				onDialog: () => dismiss.disableCancel?.()
			}
		);
		if (!ok) return; // desktop dialog cancelled
		notify.success(t('export.htmlExported'));
	} catch (err) {
		if (!controller.signal.aborted) await reportMediaFailure(err, t('export.htmlFailed'));
	} finally {
		dismiss();
	}
}

/**
 * Exports a file as PDF via a print iframe.
 * §6.6 - Spinner toast (iframe + KaTeX fonts).
 */
export async function exportPDF(id: string, deps: ExportDeps): Promise<void> {
	const file = deps.getFiles().find((f) => f.id === id);
	if (!file || !browser) return;
	const controller = new AbortController();
	const dismiss = spinnerStore.show(t('export.preparingPdf'), () => controller.abort());
	try {
		const snapshot = { ...file };
		const opened = await withMediaConsent((options) => exportPDFService(snapshot, options), {
			signal: controller.signal,
			onDialog: () => dismiss.disableCancel?.()
		});
		if (opened) notify.success(t('export.printDialogOpened'));
	} catch (err) {
		if (!controller.signal.aborted) await reportMediaFailure(err, t('export.pdfFailed'));
	} finally {
		dismiss();
	}
}

/**
 * Exports the files of a selection as a ZIP.
 * No-op if the selection is empty or contains only invalid ids.
 */
export async function exportSelectionZip(
	selectedIds: ReadonlySet<string>,
	deps: ExportDeps
): Promise<void> {
	if (selectedIds.size === 0) return;
	const files = deps
		.getFiles()
		.filter((f) => selectedIds.has(f.id))
		.map((file) => ({ ...file }));
	if (files.length === 0) return;
	const { exportZip } = await import('./export-zip');
	const controller = new AbortController();
	const dismiss = spinnerStore.show(t('export.creatingZip'), () => controller.abort());
	try {
		const stamp = localDateStamp(new Date());
		const ok = await exportZip(files, `deckmark-selection-${stamp}.zip`, {
			signal: controller.signal
		});
		if (!ok) return; // desktop dialog cancelled
		notify.success(t('export.zipCreated', { n: files.length }));
	} catch (err) {
		if (controller.signal.aborted) return;
		reportError('ZIP export (selection)', err, { notifyUser: t('export.zipFailed') });
	} finally {
		dismiss();
	}
}
