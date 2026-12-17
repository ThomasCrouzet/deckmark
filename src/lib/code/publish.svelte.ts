// Shared CodeMirror source/code editor pipeline. The two editors keep their
// own view setup and document policy; buffer updates, throttled publication,
// snapshot access and native-change bookkeeping stay here so fixes land once.

import type { ChangeSet, EditorState, Text, Transaction } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { SourceText } from '#lib/code/source-text.js';
import { resolveRejectedNativeChange } from './native-adapter.js';
import type {
	DocumentChange,
	DocumentRevision,
	DocumentSnapshot
} from '#lib/document-revisions.js';
import { reportError } from '#lib/report.js';
import { notify } from '#lib/notify.svelte.js';
import { t } from '#lib/i18n/index.js';

const EDITOR_METRICS = import.meta.env.VITE_SOURCE_FIDELITY_METRICS === '1';
const PUBLISH_THROTTLE_MS = 150;

export type EditorKind = 'source' | 'code';

export function editorMark(name: string): void {
	if (EDITOR_METRICS) performance.mark(name);
}

export function editorMeasure<T>(name: string, run: () => T): T {
	if (!EDITOR_METRICS) return run();
	const startedAt = performance.now();
	try {
		return run();
	} finally {
		performance.measure(name, { start: startedAt, end: performance.now() });
	}
}

/** Returns the selection text from a mounted view, or '' when collapsed. */
export function selectionText(view: EditorView | null): string {
	if (!view) return '';
	const { from, to } = view.state.selection.main;
	return from === to ? '' : view.state.sliceDoc(from, to);
}

export interface PublishPipelineOptions {
	kind: EditorKind;
	getFileId: () => string;
	createText: (source: string, doc: Text) => SourceText;
	isMounted: () => boolean;
	onChange: (text: string) => void;
	getOnFlush?: (() => ((fileId: string, text: string) => void) | undefined) | undefined;
}

export function createPublishPipeline(options: PublishPipelineOptions) {
	let buffer: SourceText | null = null;
	let lastEmitted = '';
	let publishTimer: ReturnType<typeof setTimeout> | null = null;
	let lastPublishAt = Number.NEGATIVE_INFINITY;

	function applyBufferChange(changes: ChangeSet, doc: Text): SourceText {
		if (!buffer) return options.createText(doc.toString(), doc);
		try {
			return buffer.apply(changes, doc);
		} catch (error) {
			reportError(`${options.kind} buffer resync`, error);
			return options.createText(doc.toString(), doc);
		}
	}

	function candidateBuffer(transaction: Transaction): SourceText {
		if (!buffer) return options.createText(transaction.newDoc.toString(), transaction.newDoc);
		try {
			return buffer.apply(transaction.changes, transaction.newDoc);
		} catch {
			return options.createText(transaction.newDoc.toString(), transaction.newDoc);
		}
	}

	/** Materializes the captured raw bytes. Call only at a publication boundary. */
	function materialize(): string {
		if (!buffer) return lastEmitted;
		if (options.kind === 'code') {
			editorMark('mdsh:code-snapshot');
			return buffer.getText();
		}
		return editorMeasure('mdsh:source-change', () => buffer!.getText());
	}

	/** Publishes the latest accepted bytes to the existing string adapter. */
	function publish(): void {
		if (!buffer || !options.isMounted()) return;
		const text = materialize();
		if (text !== lastEmitted) {
			lastEmitted = text;
			editorMark(`mdsh:${options.kind}-string-publish`);
			options.onChange(text);
		}
	}

	/**
	 * Publishes the first change after a pause immediately, then coalesces a
	 * typing burst to one raw materialization per interval. Accepted changes
	 * still update the immutable buffer immediately.
	 */
	function schedulePublish(): void {
		if (publishTimer !== null) return;
		const wait = Math.max(0, PUBLISH_THROTTLE_MS - (performance.now() - lastPublishAt));
		publishTimer = setTimeout(() => {
			publishTimer = null;
			lastPublishAt = performance.now();
			publish();
		}, wait);
	}

	function cancelPublish(): void {
		if (publishTimer === null) return;
		clearTimeout(publishTimer);
		publishTimer = null;
	}

	/** Synchronous boundary: save, export, pagehide, detach or a public snapshot. */
	function flushPublish(): void {
		cancelPublish();
		publish();
	}

	/** Captures the outgoing file before detach. Callers check native ownership. */
	function flushOutgoing(): void {
		if (!options.isMounted() || !buffer) return;
		cancelPublish();
		const text = materialize();
		const changed = text !== lastEmitted;
		lastEmitted = text;
		const fileId = options.getFileId();
		const flush = options.getOnFlush?.();
		if (flush) flush(fileId, text);
		else if (changed) options.onChange(text);
	}

	return {
		get buffer() {
			return buffer;
		},
		set buffer(value: SourceText | null) {
			buffer = value;
		},
		get lastEmitted() {
			return lastEmitted;
		},
		set lastEmitted(value: string) {
			lastEmitted = value;
		},
		createText: options.createText,
		applyBufferChange,
		candidateBuffer,
		materialize,
		publish,
		schedulePublish,
		cancelPublish,
		flushPublish,
		flushOutgoing
	};
}

export interface NativeChangeOptions {
	kind: EditorKind;
	getFileId: () => string;
	canNative?: (() => boolean) | undefined;
	getRevision?: ((fileId: string) => DocumentRevision | null) | undefined;
	applyChange?: ((change: DocumentChange) => DocumentRevision | null) | undefined;
	resyncSnapshot?: ((fileId: string) => DocumentSnapshot | null) | undefined;
}

export function createNativeChanges(options: NativeChangeOptions) {
	let acceptedBase: DocumentRevision | null = null;
	let nativeBlocked = false;

	function nativeCapable(): boolean {
		return options.canNative?.() ?? false;
	}

	function nativeActive(): boolean {
		return nativeCapable() && acceptedBase !== null;
	}

	function reset(): void {
		acceptedBase = nativeCapable() ? (options.getRevision?.(options.getFileId()) ?? null) : null;
		nativeBlocked = false;
	}

	/**
	 * A rejected native change must not be forced through a fresh base. Adopt an
	 * authoritative snapshot only when its captured text equals the previous
	 * accepted text. Otherwise keep the local work and stop publishing.
	 */
	function handleRejectedChange(
		previous: SourceText | null,
		accepted: SourceText,
		changes: ChangeSet,
		state: EditorState
	): void {
		const apply = options.applyChange;
		if (!nativeCapable() || !apply) {
			nativeBlocked = true;
			return;
		}
		const snapshot = options.resyncSnapshot?.(options.getFileId()) ?? null;
		const decision = resolveRejectedNativeChange(
			options.getFileId(),
			previous ? previous.getText() : '',
			snapshot
		);
		if (decision.kind === 'block') {
			nativeBlocked = true;
			editorMark(`mdsh:${options.kind}-native-block`);
			notify.error(t('documents.nativeConflict'));
			return;
		}
		acceptedBase = decision.revision;
		const next = apply({
			base: decision.revision,
			edits: { kind: 'codemirror', changes, state },
			readText: () => accepted.getText()
		});
		if (next) {
			acceptedBase = next;
			editorMark(`mdsh:${options.kind}-native-resync`);
			return;
		}
		nativeBlocked = true;
		editorMark(`mdsh:${options.kind}-native-block`);
		notify.error(t('documents.nativeConflict'));
	}

	return {
		get acceptedBase() {
			return acceptedBase;
		},
		set acceptedBase(value: DocumentRevision | null) {
			acceptedBase = value;
		},
		get nativeBlocked() {
			return nativeBlocked;
		},
		set nativeBlocked(value: boolean) {
			nativeBlocked = value;
		},
		nativeCapable,
		nativeActive,
		reset,
		handleRejectedChange
	};
}
