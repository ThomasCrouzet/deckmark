<script lang="ts">
	import { onMount } from 'svelte';
	import type { Compartment } from '@codemirror/state';
	import type { EditorView } from '@codemirror/view';
	import { editorStateCache } from '#lib/editor-state.js';
	import { consumeEditorFocus } from '#lib/ui/editor-focus.js';
	import { reportError } from '#lib/report.js';
	import { notify } from '#lib/notify.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import { convertLineEndings, detectLineEnding } from '#lib/code/text-changes.js';
	import { externalDocumentChange } from '#lib/code/external-changes.js';
	import { SourceText } from '#lib/source-extensions.js';
	import { loadCodeLanguage, resolveCodeLanguage } from '#lib/code/languages.js';
	import {
		LONG_LINE_RECHECK_MS,
		changeCreatesLongLine,
		documentHasLongLine,
		textHasLongLine
	} from '#lib/source-extensions.js';
	import {
		hasJsonSchemaValidator,
		validateJsonValueAgainstSchemaDetailed,
		type JsonAnalysis,
		type JsonSchemaStatus
	} from '#lib/code/json-tools.js';
	import { JsonWorkerClient } from '#lib/code/json-worker-client.js';
	import { resolveRejectedNativeChange } from '#lib/code/native-adapter.js';
	import type {
		DocumentChange,
		DocumentRevision,
		DocumentSnapshot
	} from '#lib/document-revisions.js';

	interface Props {
		fileId: string;
		name: string;
		content: string;
		readonly?: boolean;
		onChange: (text: string) => void;
		onFlush?: (fileId: string, text: string) => void;
		/** Store authority for the next native change. */
		getRevision?: ((fileId: string) => DocumentRevision | null) | undefined;
		applyChange?: ((change: DocumentChange) => DocumentRevision | null) | undefined;
		resyncSnapshot?: ((fileId: string) => DocumentSnapshot | null) | undefined;
		onCursorLine?: (line: number) => void;
	}

	let {
		fileId,
		name,
		content,
		readonly = false,
		onChange,
		onFlush,
		getRevision,
		applyChange,
		resyncSnapshot,
		onCursorLine
	}: Props = $props();

	const resolution = $derived(resolveCodeLanguage(name));
	const language = $derived(resolution.language);
	const languageLabel = $derived(
		resolution.fallback
			? t('code.plainFallback', { extension: resolution.extension })
			: language.label
	);
	let host = $state<HTMLDivElement>();
	let view: EditorView | null = null;
	let lastEmitted = '';
	// Local compile-time instrumentation. A production build removes it.
	const SOURCE_METRICS = import.meta.env.VITE_SOURCE_FIDELITY_METRICS === '1';
	function sourceMark(name: string): void {
		if (SOURCE_METRICS) performance.mark(name);
	}
	// Immutable raw bytes for the mounted document.
	let buffer: SourceText | null = null;
	let publishTimer: ReturnType<typeof setTimeout> | null = null;
	let lastPublishAt = Number.NEGATIVE_INFINITY;
	const PUBLISH_THROTTLE_MS = 150;
	let applyingExternal = false;
	// Store authority for the next native change. The buffer revision is a
	// separate, editor-local counter and is never used as this base.
	let acceptedBase: DocumentRevision | null = null;
	let nativeBlocked = false;
	function nativeCapable(): boolean {
		return Boolean(getRevision && applyChange && resyncSnapshot);
	}
	let loadError = $state(false);
	let showInvisibles = $state(false);
	let wrap = $state(false);
	let indentStyle = $state<'space' | 'tab'>('space');
	let indentSize = $state(2);
	const eol = $derived(detectLineEnding(content));
	let optionCompartments: {
		indent: import('@codemirror/state').Compartment;
		wrap: import('@codemirror/state').Compartment;
		invisibles: import('@codemirror/state').Compartment;
	} | null = null;
	let cm: typeof import('@codemirror/view') | null = null;
	let languageCompartment: Compartment | null = null;
	let featureCompartment: Compartment | null = null;
	let loadedLanguageId = $state('');
	let historyFieldRef: import('@codemirror/state').StateField<unknown> | null = null;
	let indentUnitRef: typeof import('@codemirror/language').indentUnit | null = null;
	let invisiblesRef: import('@codemirror/state').Extension = [];
	let removeTabListener: (() => void) | null = null;
	let jsonCheck = $state<JsonAnalysis | null>(null);
	let jsonError = $state('');
	let jsonSchemaIssues = $state<string[]>([]);
	let jsonSchemaStatus = $state<JsonSchemaStatus>('none');
	let jsonSchemaMessage = $state('');
	const JSON_SCHEMA_VALUE_LIMIT = 1_000_000;
	let jsonClient = $state.raw<JsonWorkerClient | null>(null);
	let jsonRevision = 0;
	let jsonAction = $state(false);
	let jsonPending = $state(false);
	let jsonManual = $state(false);
	let jsonTimer: ReturnType<typeof setTimeout> | undefined;
	let isolateHistoryRef: typeof import('@codemirror/commands').isolateHistory | null = null;
	// A physical line above the guard limit selects a plain-text configuration.
	// The requested options stay unchanged; the effective options are reduced
	// and the toolbar shows the difference.
	let degraded = $state(false);
	let riskTimer: ReturnType<typeof setTimeout> | null = null;
	let languageRequest = 0;
	let featureRefs: {
		bracketMatching: typeof import('@codemirror/language').bracketMatching;
		foldGutter: typeof import('@codemirror/language').foldGutter;
		closeBrackets: typeof import('@codemirror/autocomplete').closeBrackets;
		indentOnInput: typeof import('@codemirror/language').indentOnInput;
	} | null = null;

	function indentUnitValue() {
		return indentStyle === 'tab' ? '\t' : ' '.repeat(indentSize);
	}

	function applyBufferChange(
		changes: import('@codemirror/state').ChangeSet,
		doc: import('@codemirror/state').Text
	): SourceText {
		if (!buffer) return SourceText.create(doc.toString(), doc);
		try {
			return buffer.apply(changes, doc);
		} catch (error) {
			reportError('code buffer resync', error);
			return SourceText.create(doc.toString(), doc);
		}
	}

	/** Materializes the captured raw bytes. Call only at a publication boundary. */
	function materialize(): string {
		if (!buffer) return lastEmitted;
		sourceMark('mdsh:code-snapshot');
		return buffer.getText();
	}

	function publish(): void {
		if (!buffer || !view) return;
		const text = materialize();
		if (text !== lastEmitted) {
			lastEmitted = text;
			sourceMark('mdsh:code-string-publish');
			onChange(text);
		}
	}

	/** Publishes the first change after a pause, then coalesces a typing burst. */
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

	function nativeActive(): boolean {
		return nativeCapable() && acceptedBase !== null;
	}

	/** Applies an accepted external snapshot as one bounded native change. */
	function applyExternalDocument(incoming: string): void {
		if (!view) return;
		cancelPublish();
		applyingExternal = true;
		lastEmitted = incoming;
		try {
			const change = externalDocumentChange(view.state, incoming);
			if (change) view.dispatch({ changes: change });
		} finally {
			applyingExternal = false;
		}
		buffer = SourceText.create(incoming, view.state.doc);
	}

	/**
	 * A rejected native change must not be forced through a fresh base. Adopt an
	 * authoritative snapshot only when its captured text equals the previous
	 * accepted text. Otherwise keep the local work and stop publishing.
	 */
	function handleRejectedChange(
		previous: SourceText | null,
		accepted: SourceText,
		changes: import('@codemirror/state').ChangeSet,
		state: import('@codemirror/state').EditorState
	): void {
		if (!applyChange) {
			nativeBlocked = true;
			return;
		}
		const snapshot = resyncSnapshot?.(fileId) ?? null;
		const decision = resolveRejectedNativeChange(
			fileId,
			previous ? previous.getText() : '',
			snapshot
		);
		if (decision.kind === 'block') {
			nativeBlocked = true;
			sourceMark('mdsh:code-native-block');
			notify.error(t('documents.nativeConflict'));
			return;
		}
		acceptedBase = decision.revision;
		const next = applyChange({
			base: decision.revision,
			edits: { kind: 'codemirror', changes, state },
			readText: () => accepted.getText()
		});
		if (next) {
			acceptedBase = next;
			sourceMark('mdsh:code-native-resync');
			return;
		}
		nativeBlocked = true;
		sourceMark('mdsh:code-native-block');
		notify.error(t('documents.nativeConflict'));
	}

	function featureExtensions(): import('@codemirror/state').Extension {
		if (degraded || !featureRefs) return [];
		return [
			featureRefs.bracketMatching(),
			featureRefs.foldGutter(),
			featureRefs.closeBrackets(),
			featureRefs.indentOnInput()
		];
	}

	function applyOptions() {
		if (!view || !optionCompartments || !cm || !indentUnitRef) return;
		view.dispatch({
			effects: [
				optionCompartments.indent.reconfigure(indentUnitRef.of(indentUnitValue())),
				optionCompartments.wrap.reconfigure(wrap && !degraded ? cm.EditorView.lineWrapping : []),
				optionCompartments.invisibles.reconfigure(showInvisibles ? invisiblesRef : [])
			]
		});
	}

	function setDegraded(next: boolean) {
		if (next === degraded) return;
		degraded = next;
	}

	function scheduleRiskRecheck() {
		if (riskTimer) clearTimeout(riskTimer);
		riskTimer = setTimeout(() => {
			riskTimer = null;
			if (!view) return;
			setDegraded(documentHasLongLine(view.state.doc));
		}, LONG_LINE_RECHECK_MS);
	}

	$effect(() => {
		const id = language.id;
		// Track the guard and the loaded grammar before the mount guard. The
		// view and compartment are plain variables, so these state reads keep
		// the effect subscribed after a degraded-to-normal transition.
		void degraded;
		void loadedLanguageId;
		const compartment = languageCompartment;
		if (!view || !compartment) return;
		if (degraded) {
			languageRequest += 1;
			if (loadedLanguageId !== '') {
				view.dispatch({ effects: compartment.reconfigure([]) });
				loadedLanguageId = '';
			}
			return;
		}
		if (loadedLanguageId === id) return;
		const request = ++languageRequest;
		let disposed = false;
		void loadCodeLanguage(id)
			.then((support) => {
				if (disposed || !view || request !== languageRequest || degraded || language.id !== id)
					return;
				view.dispatch({ effects: compartment.reconfigure(support) });
				loadedLanguageId = id;
			})
			.catch(() => {
				// Keep the current grammar and the plain-text editor usable.
			});
		return () => {
			disposed = true;
		};
	});

	$effect(() => {
		void showInvisibles;
		void wrap;
		void indentStyle;
		void indentSize;
		void degraded;
		applyOptions();
		const features = featureCompartment;
		if (view && features) {
			view.dispatch({ effects: features.reconfigure(featureExtensions()) });
		}
	});

	$effect(() => {
		if (language.id !== 'json') return;
		void fileId;
		const client = new JsonWorkerClient();
		jsonClient = client;
		return () => {
			clearTimeout(jsonTimer);
			client.dispose();
		};
	});

	function invalidateJson() {
		jsonRevision++;
		jsonClient?.setRevision(fileId, jsonRevision);
		jsonCheck = null;
		jsonSchemaIssues = [];
		jsonSchemaStatus = 'none';
		jsonSchemaMessage = '';
		jsonAction = false;
		jsonPending = false;
		clearTimeout(jsonTimer);
	}

	$effect(() => {
		if (language.id !== 'json' || !jsonClient) return;
		const text = content;
		invalidateJson();
		jsonError = '';
		jsonManual = text.length >= 5_000_000;
		if (!jsonManual) {
			jsonPending = true;
			jsonTimer = setTimeout(() => validateJson(text), text.length >= 1_000_000 ? 750 : 200);
		}
		return () => clearTimeout(jsonTimer);
	});

	async function validateJson(text = view ? lastEmitted : content) {
		const client = jsonClient;
		if (!client) return;
		clearTimeout(jsonTimer);
		const revision = jsonRevision;
		const hasSchema = hasJsonSchemaValidator();
		// A large document must not clone its complete parsed object back to the
		// main thread only to run an optional callback. Report the degraded state.
		const includeValue = hasSchema && text.length <= JSON_SCHEMA_VALUE_LIMIT;
		jsonPending = true;
		jsonError = '';
		const reply = await client.request({ kind: 'analyze', text, includeValue });
		if (client !== jsonClient || revision !== jsonRevision || !reply) return;
		jsonPending = false;
		if (reply.kind !== 'analysis') {
			jsonError = t('json.workerError');
			return;
		}
		jsonCheck = reply.analysis;
		jsonSchemaIssues = [];
		jsonSchemaStatus = !hasSchema || !reply.analysis.valid ? 'none' : 'unavailable';
		jsonSchemaMessage = '';
		if (hasSchema && reply.analysis.valid && includeValue) {
			const result = validateJsonValueAgainstSchemaDetailed(reply.value);
			jsonSchemaStatus = result.status;
			jsonSchemaIssues = result.issues;
			jsonSchemaMessage = result.message ?? '';
		}
	}

	function applyWholeDocument(text: string) {
		if (!view) return;
		const { anchor, head } = view.state.selection.main;
		const length = text.replace(/\r\n?/g, '\n').length;
		view.dispatch({
			changes: { from: 0, to: view.state.doc.length, insert: text },
			selection: { anchor: Math.min(anchor, length), head: Math.min(head, length) },
			annotations: isolateHistoryRef ? isolateHistoryRef.of('full') : [],
			scrollIntoView: true
		});
		view.focus();
	}

	async function runJsonAction(action: 'format' | 'minify') {
		const client = jsonClient;
		if (!client || !view) return;
		clearTimeout(jsonTimer);
		const revision = jsonRevision;
		jsonAction = true;
		jsonPending = false;
		jsonError = '';
		const current = buffer ? buffer.getText() : lastEmitted;
		const reply = await client.request({
			kind: action,
			text: current,
			options: {
				indent: ' '.repeat(indentSize),
				eol
			}
		});
		if (client !== jsonClient || revision !== jsonRevision || !reply) return;
		jsonAction = false;
		if (reply.kind !== 'action') {
			jsonError = t('json.workerError');
			return;
		}
		const result = reply.result;
		if (!result.ok) {
			jsonError = result.reason;
			return;
		}
		jsonError = '';
		applyWholeDocument(result.text);
	}

	function cancelJsonAction() {
		jsonClient?.cancel();
		jsonAction = false;
		jsonPending = false;
	}

	$effect(() => {
		const incoming = content;
		if (!view) {
			setDegraded(textHasLongLine(incoming));
			return;
		}
		if (nativeActive()) {
			if (nativeBlocked) return;
			const canonical = getRevision?.(fileId) ?? null;
			if (
				canonical &&
				acceptedBase &&
				canonical.fileId === acceptedBase.fileId &&
				canonical.generation === acceptedBase.generation
			) {
				lastEmitted = incoming;
				return;
			}
			if (incoming === lastEmitted) return;
			acceptedBase = canonical;
		} else if (incoming === lastEmitted) {
			return;
		}
		setDegraded(textHasLongLine(incoming));
		applyExternalDocument(incoming);
	});

	onMount(() => {
		let disposed = false;
		// Running estimated charge for the resident native history. It starts from
		// a restored snapshot and never shrinks while the view stays mounted.
		let historyTracker: import('#lib/editor-history-cache.js').HistoryTracker | null = null;
		let historyApi: typeof import('#lib/editor-history-cache.js') | null = null;
		let lastScrollTop = 0;
		void (async () => {
			try {
				const viewModule = await import('@codemirror/view');
				cm = viewModule;
				const initialDegraded = textHasLongLine(content);
				degraded = initialDegraded;
				const [
					{ EditorState, Compartment },
					{ indentWithTab, defaultKeymap, history, historyField, historyKeymap, isolateHistory },
					{ search, searchKeymap },
					{
						syntaxHighlighting,
						defaultHighlightStyle,
						indentOnInput,
						indentUnit,
						bracketMatching,
						foldGutter
					},
					{ closeBrackets },
					languageSupport,
					{ invisibleLineEnds: invisibleEnds },
					editorHistory
				] = await Promise.all([
					import('@codemirror/state'),
					import('@codemirror/commands'),
					import('@codemirror/search'),
					import('@codemirror/language'),
					import('@codemirror/autocomplete'),
					initialDegraded
						? Promise.resolve<import('@codemirror/state').Extension>([])
						: loadCodeLanguage(language.id),
					import('#lib/code/invisibles.js'),
					import('#lib/editor-history-cache.js')
				]);
				const {
					EditorView,
					keymap,
					lineNumbers,
					highlightActiveLine,
					highlightWhitespace,
					highlightTrailingWhitespace
				} = viewModule;
				if (disposed || !host) return;
				const mount = host;
				historyApi = editorHistory;
				historyFieldRef = historyField as import('@codemirror/state').StateField<unknown>;
				isolateHistoryRef = isolateHistory;
				indentUnitRef = indentUnit;
				invisiblesRef = [highlightWhitespace(), highlightTrailingWhitespace(), invisibleEnds];
				featureRefs = { bracketMatching, foldGutter, closeBrackets, indentOnInput };
				const compartment = new Compartment();
				languageCompartment = compartment;
				const features = new Compartment();
				featureCompartment = features;
				optionCompartments = {
					indent: new Compartment(),
					wrap: new Compartment(),
					invisibles: new Compartment()
				};
				const extensions = [
					lineNumbers(),
					highlightActiveLine(),
					history(),
					features.of(featureExtensions()),
					search({ top: false }),
					// Mod-/ belongs to the global Source mode command. Keep the
					// CodeMirror toggleComment binding out of the code block.
					keymap.of([
						indentWithTab,
						...searchKeymap,
						...defaultKeymap.filter((binding) => binding.key !== 'Mod-/'),
						...historyKeymap
					]),
					optionCompartments.indent.of(indentUnit.of(indentUnitValue())),
					optionCompartments.wrap.of(wrap && !initialDegraded ? EditorView.lineWrapping : []),
					optionCompartments.invisibles.of([]),
					syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
					compartment.of(languageSupport),
					...(readonly ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []),
					EditorView.updateListener.of((update) => {
						if (!update.selectionSet && !update.docChanged) return;
						if (update.docChanged && !applyingExternal) {
							if (changeCreatesLongLine(update.state.doc, update.changes)) {
								setDegraded(true);
							} else if (degraded) {
								scheduleRiskRecheck();
							}
						}
						onCursorLine?.(update.state.doc.lineAt(update.state.selection.main.head).number);
						if (update.docChanged && !applyingExternal && view) {
							const previous = buffer;
							buffer = applyBufferChange(update.changes, update.state.doc);
							sourceMark('mdsh:code-buffer-apply');
							invalidateJson();
							if (nativeActive() && applyChange) {
								if (!nativeBlocked) {
									const accepted = buffer!;
									const next = applyChange({
										base: acceptedBase!,
										edits: {
											kind: 'codemirror',
											changes: update.changes,
											state: update.state
										},
										readText: () => accepted.getText()
									});
									if (next) {
										acceptedBase = next;
										sourceMark('mdsh:code-native-apply');
									} else {
										sourceMark('mdsh:code-native-reject');
										handleRejectedChange(previous, accepted, update.changes, update.state);
									}
								}
							} else {
								schedulePublish();
							}
						}
					}),
					EditorView.theme({
						'&': {
							height: '100%',
							color: 'var(--color-fg)',
							backgroundColor: 'var(--color-bg)'
						},
						'.cm-content': {
							fontFamily: 'var(--font-mono)',
							fontSize: '13px',
							padding: '12px 0'
						},
						'.cm-gutters': {
							backgroundColor: 'var(--color-bg-1)',
							color: 'var(--color-fg-dim)',
							borderRight: '1px solid var(--color-border)'
						},
						'.cm-activeLine': {
							backgroundColor: 'color-mix(in oklab, var(--color-bg-3) 45%, transparent)'
						},
						'.cm-activeLineGutter': { backgroundColor: 'var(--color-bg-2)' },
						'.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
							backgroundColor: 'var(--color-accent)',
							opacity: '0.3'
						},
						'.cm-invisible-newline': { color: 'var(--color-fg-dim)', opacity: '0.6' }
					})
				];
				const cached = editorHistory.editorHistoryCache.get(fileId);
				const saved = editorStateCache.getPosition(fileId, 'source');
				const restored = editorHistory.restoreHistoryState({
					EditorState,
					historyField,
					content,
					cached,
					savedPosition: saved,
					extensions
				});
				const state = restored.state;
				historyTracker = restored.tracker;
				view = new EditorView({ state, parent: mount });
				loadedLanguageId = initialDegraded ? '' : language.id;
				lastEmitted = content;
				buffer = SourceText.create(content, view.state.doc);
				acceptedBase = nativeCapable() ? (getRevision?.(fileId) ?? null) : null;
				nativeBlocked = false;
				const tabListener = (event: KeyboardEvent) => {
					if (
						event.key !== 'Tab' ||
						event.shiftKey ||
						event.altKey ||
						event.ctrlKey ||
						event.metaKey ||
						event.isComposing ||
						!view
					)
						return;
					const element = event.target;
					if (element instanceof Element && !element.closest('.cm-content')) return;
					if (!view.state.selection.main.empty) return;
					event.preventDefault();
					event.stopPropagation();
					const unit = indentUnitValue();
					const selection = view.state.selection.main;
					view.dispatch({
						changes: { from: selection.from, to: selection.to, insert: unit },
						selection: { anchor: selection.from + unit.length },
						scrollIntoView: true
					});
				};
				mount.addEventListener('keydown', tabListener, true);
				const flushListener = (event: Event) => {
					if (nativeActive()) {
						if (nativeBlocked) {
							event.preventDefault();
							notify.error(t('documents.nativeConflict'));
						}
						return;
					}
					flushPublish();
					onFlush?.(fileId, lastEmitted);
				};
				window.addEventListener('mdsh:flush-editor', flushListener);
				// A detached scroll container can report scrollTop 0. Keep the last
				// connected value so the saved position survives component teardown.
				lastScrollTop = saved?.scrollTop ?? 0;
				const scrollListener = () => {
					if (view?.scrollDOM.isConnected) lastScrollTop = view.scrollDOM.scrollTop;
				};
				view.scrollDOM.addEventListener('scroll', scrollListener, { passive: true });
				removeTabListener = () => {
					mount.removeEventListener('keydown', tabListener, true);
					window.removeEventListener('mdsh:flush-editor', flushListener);
					view?.scrollDOM.removeEventListener('scroll', scrollListener);
				};
				if (saved?.scrollTop) {
					const mountedView = view;
					mountedView.requestMeasure({
						read: (measuredView) =>
							Math.max(
								0,
								measuredView.scrollDOM.scrollHeight - measuredView.scrollDOM.clientHeight
							),
						write: (maxScrollTop, measuredView) => {
							if (view !== mountedView || measuredView !== mountedView) return;
							measuredView.scrollDOM.scrollTop = Math.min(saved.scrollTop, maxScrollTop);
						}
					});
				}
				requestAnimationFrame(() => {
					if (!view) return;
					if (consumeEditorFocus(fileId) || document.activeElement === document.body) view.focus();
				});
			} catch (error) {
				loadError = true;
				reportError('code editor load', error);
			}
		})();
		return () => {
			disposed = true;
			jsonClient?.dispose();
			clearTimeout(jsonTimer);
			if (riskTimer) {
				clearTimeout(riskTimer);
				riskTimer = null;
			}
			removeTabListener?.();
			removeTabListener = null;
			if (view) {
				// Route the final keystroke to its own file before the active tab
				// changes. Writing through onChange would target the new active file.
				if (!nativeActive()) {
					flushPublish();
					onFlush?.(fileId, lastEmitted);
				}
				const cachedText = buffer ? buffer.getText() : lastEmitted;
				if (historyApi && historyTracker) {
					historyApi.editorHistoryCache.set(
						fileId,
						historyApi.captureHistoryState(view, historyFieldRef, cachedText, historyTracker.bytes)
					);
				}
				editorStateCache.setPosition(fileId, 'source', {
					anchor: view.state.selection.main.anchor,
					head: view.state.selection.main.head,
					scrollTop: lastScrollTop
				});
				view.destroy();
				view = null;
				buffer = null;
				cancelPublish();
			}
		};
	});

	function toggleLineEnding() {
		if (!view || !buffer) return;
		flushPublish();
		const next = eol === '\r\n' ? '\n' : '\r\n';
		const updated = convertLineEndings(buffer.getText(), next);
		buffer = SourceText.create(updated, view.state.doc);
		lastEmitted = updated;
		onChange(updated);
	}

	export function goToLine(line: number) {
		if (!view) return;
		const target = Math.min(Math.max(1, line), view.state.doc.lines);
		const position = view.state.doc.line(target).from;
		view.dispatch({ selection: { anchor: position }, scrollIntoView: true });
		view.focus();
	}

	/** Returns the selected text. The CodeMirror state keeps it after blur. */
	export function getSelectionText(): string {
		if (!view) return '';
		const { from, to } = view.state.selection.main;
		return from === to ? '' : view.state.sliceDoc(from, to);
	}
</script>

{#if loadError}
	<div class="code-error" role="alert">{t('source.loadErrorTitle')}</div>
{:else}
	<div class="code-shell">
		<div class="code-toolbar" role="toolbar" aria-label={t('code.toolbar')}>
			<span
				class="code-language"
				class:fallback={resolution.fallback}
				data-testid="code-language"
				data-fallback={resolution.fallback ? 'true' : undefined}
			>
				{languageLabel}
			</span>
			{#if degraded}
				<span
					class="code-highlight-status"
					role="status"
					data-testid="code-highlight-status"
					data-degraded="true"
				>
					{t('code.longLineDegraded')}
				</span>
			{/if}
			<span class="code-eol" data-testid="code-eol">{eol === '\r\n' ? 'CRLF' : 'LF'}</span>
			<button type="button" onclick={toggleLineEnding} data-testid="code-eol-toggle">
				{eol === '\r\n' ? t('code.toLf') : t('code.toCrlf')}
			</button>
			<button
				type="button"
				aria-pressed={wrap}
				onclick={() => (wrap = !wrap)}
				data-testid="code-wrap"
			>
				{t('code.wrap')}
			</button>
			<button
				type="button"
				aria-pressed={showInvisibles}
				onclick={() => (showInvisibles = !showInvisibles)}
				data-testid="code-invisibles"
			>
				{t('code.invisibles')}
			</button>
			<label>
				<span>{t('code.indent')}</span>
				<select
					bind:value={indentStyle}
					aria-label={t('code.indentStyle')}
					data-testid="code-indent-style"
				>
					<option value="space">{t('code.spaces')}</option>
					<option value="tab">{t('code.tabs')}</option>
				</select>
			</label>
			<label>
				<span>{t('code.indentSize')}</span>
				<select
					bind:value={indentSize}
					aria-label={t('code.indentSize')}
					data-testid="code-indent-size"
				>
					<option value={2}>2</option>
					<option value={4}>4</option>
					<option value={8}>8</option>
				</select>
			</label>
			{#if language.id === 'json'}
				<span class="json-separator" aria-hidden="true"></span>
				{#if jsonPending && !jsonAction}
					<span role="status" data-testid="json-pending">{t('json.checking')}</span>
				{:else if jsonManual && !jsonCheck}
					<span role="status">{t('json.manual')}</span>
				{/if}
				<button
					type="button"
					disabled={jsonAction || jsonPending}
					onclick={() => validateJson()}
					data-testid="json-validate"
				>
					{t('json.validate')}
				</button>
				{#if jsonAction}
					<span role="status" data-testid="json-progress">{t('json.working')}</span>
					<button type="button" onclick={cancelJsonAction} data-testid="json-cancel">
						{t('json.cancel')}
					</button>
				{/if}
				{#if jsonCheck}
					<span
						class="json-status"
						class:valid={jsonCheck.valid}
						class:invalid={!jsonCheck.valid}
						role="status"
						data-testid="json-status"
					>
						{jsonCheck.valid
							? t('json.valid')
							: t('json.invalid', {
									line: jsonCheck.line ?? 1,
									column: jsonCheck.column ?? 1
								})}
					</span>
					{#if jsonCheck.duplicateKeys.length > 0}
						<span class="json-warning" data-testid="json-duplicates">
							{t('json.duplicates', { keys: jsonCheck.duplicateKeys.join(', ') })}
						</span>
					{/if}
					{#if jsonSchemaIssues.length > 0}
						<span class="json-warning" data-testid="json-schema">
							{t('json.schemaIssues', { n: jsonSchemaIssues.length })}
						</span>
					{/if}
					{#if jsonSchemaStatus === 'failed'}
						<span class="json-warning" data-testid="json-schema-failed" title={jsonSchemaMessage}>
							{t('json.schemaFailed')}
						</span>
					{:else if jsonSchemaStatus === 'unavailable'}
						<span class="json-warning" data-testid="json-schema-unavailable">
							{t('json.schemaUnavailable')}
						</span>
					{/if}
				{/if}
				<button
					type="button"
					disabled={!jsonCheck?.valid || jsonAction || readonly}
					onclick={() => runJsonAction('format')}
					data-testid="json-format"
				>
					{t('json.format')}
				</button>
				<button
					type="button"
					disabled={!jsonCheck?.valid || jsonAction || readonly}
					onclick={() => runJsonAction('minify')}
					data-testid="json-minify"
				>
					{t('json.minify')}
				</button>
				{#if jsonError}
					<span class="json-error" role="alert" data-testid="json-action-error">{jsonError}</span>
				{/if}
			{/if}
		</div>
		<div bind:this={host} class="code-host" data-testid="code-editor"></div>
	</div>
{/if}

<style>
	.code-shell {
		display: flex;
		height: 100%;
		min-height: 0;
		flex-direction: column;
	}
	.code-toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		padding: 4px 10px;
		border-bottom: 1px solid var(--color-border);
		background: var(--color-bg-1);
		font-size: 11px;
		color: var(--color-fg-muted);
	}
	.code-language {
		font-weight: 600;
		color: var(--color-fg);
	}
	.code-highlight-status {
		padding: 1px 6px;
		border: 1px solid var(--color-warning, #d19a66);
		border-radius: var(--radius-xs);
		color: var(--color-warning, #d19a66);
	}
	.json-separator {
		width: 1px;
		align-self: stretch;
		background: var(--color-border);
	}
	.json-status {
		font-family: var(--font-mono);
	}
	.json-status.valid {
		color: var(--color-accent);
	}
	.json-status.invalid,
	.json-error {
		color: var(--color-danger);
	}
	.json-warning {
		color: var(--color-warning, #d19a66);
	}
	.code-eol {
		padding: 1px 5px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-xs);
		font-family: var(--font-mono);
	}
	.code-toolbar button,
	.code-toolbar select {
		min-height: 30px;
		padding: 2px 8px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-xs);
		background: var(--color-bg-2);
		color: var(--color-fg);
		font-size: 11px;
	}
	.code-toolbar button[aria-pressed='true'] {
		border-color: var(--color-accent);
		color: var(--color-accent);
	}
	.code-toolbar label {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.code-toolbar button:focus-visible,
	.code-toolbar select:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: 2px;
	}
	.code-host {
		min-height: 0;
		flex: 1;
		overflow: hidden;
	}
	.code-host :global(.cm-editor) {
		height: 100%;
	}
	.code-error {
		padding: 16px;
		color: var(--color-danger);
	}
</style>
