<script lang="ts">
	import { onMount } from 'svelte';
	import { CodeXml } from '@lucide/svelte';
	import type { Compartment } from '@codemirror/state';
	import type { EditorView } from '@codemirror/view';
	import { editorStateCache } from '#lib/editor-state.js';
	import { consumeEditorFocus } from '#lib/ui/editor-focus.js';
	import { reportError } from '#lib/report.js';
	import { notify } from '#lib/notify.svelte.js';
	import { isMac } from '#lib/platform.js';
	import { t } from '#lib/i18n/index.js';
	import { convertLineEndings, detectLineEnding } from '#lib/code/text-changes.js';
	import { externalDocumentChange } from '#lib/code/external-changes.js';
	import { SourceText, createSearchPanel, searchPanelTheme } from '#lib/source-extensions.js';
	import { themedHighlightSpecs } from '#lib/editor-labels.js';
	import {
		createNativeChanges,
		createPublishPipeline,
		editorMark,
		selectionText
	} from '#lib/code/publish.svelte.js';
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
	let applyingExternal = false;
	const createCodeText = (source: string, doc: import('@codemirror/state').Text): SourceText =>
		SourceText.create(source, doc);
	const publish = createPublishPipeline({
		kind: 'code',
		getFileId: () => fileId,
		createText: createCodeText,
		isMounted: () => Boolean(view),
		onChange: (text) => onChange(text),
		getOnFlush: () => onFlush
	});
	const native = createNativeChanges({
		kind: 'code',
		getFileId: () => fileId,
		canNative: () => Boolean(getRevision && applyChange && resyncSnapshot),
		getRevision: (id) => getRevision?.(id) ?? null,
		applyChange: (change) => applyChange?.(change) ?? null,
		resyncSnapshot: (id) => resyncSnapshot?.(id) ?? null
	});
	let loadError = $state(false);
	let showInvisibles = $state(false);
	let wrap = $state(false);
	let indentStyle = $state<'space' | 'tab'>('space');
	let indentSize = $state(2);
	const eol = $derived(detectLineEnding(content));
	const eolLabel = $derived(eol === '\r\n' ? 'CRLF' : eol === '\r' ? 'CR' : 'LF');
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
	// The history effect of a line ending conversion (line-ending-history.ts).
	let lineEndingEffectRef:
		typeof import('#lib/code/line-ending-history.js').lineEndingEffect | null = null;
	// A physical line above the guard limit selects a plain-text configuration.
	// The requested options stay unchanged; the effective options are reduced
	// and the toolbar shows the difference.
	let degraded = $state(false);
	let editorReady = $state(false);
	let riskTimer: ReturnType<typeof setTimeout> | null = null;
	let languageRequest = 0;
	let featureRefs: {
		bracketMatching: typeof import('@codemirror/language').bracketMatching;
		foldGutter: typeof import('@codemirror/language').foldGutter;
		closeBrackets: typeof import('@codemirror/autocomplete').closeBrackets;
		indentOnInput: typeof import('@codemirror/language').indentOnInput;
	} | null = null;

	function indentUnitValue() {
		return indentStyle === 'tab' ? '	' : ' '.repeat(indentSize);
	}

	/** Applies an accepted external snapshot as one bounded native change. */
	function applyExternalDocument(incoming: string): void {
		if (!view) return;
		publish.cancelPublish();
		applyingExternal = true;
		publish.lastEmitted = incoming;
		try {
			const change = externalDocumentChange(view.state, incoming);
			if (change) view.dispatch({ changes: change });
		} finally {
			applyingExternal = false;
		}
		publish.buffer = publish.createText(incoming, view.state.doc);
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

	async function validateJson(text = view ? publish.lastEmitted : content) {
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
		const current = publish.buffer ? publish.buffer.getText() : publish.lastEmitted;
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
		if (native.nativeActive()) {
			if (native.nativeBlocked) return;
			const canonical = getRevision?.(fileId) ?? null;
			if (
				canonical &&
				native.acceptedBase &&
				canonical.fileId === native.acceptedBase.fileId &&
				canonical.generation === native.acceptedBase.generation
			) {
				publish.lastEmitted = incoming;
				return;
			}
			if (incoming === publish.lastEmitted) return;
			native.acceptedBase = canonical;
		} else if (incoming === publish.lastEmitted) {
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
					{
						indentWithTab,
						defaultKeymap,
						history,
						historyField,
						historyKeymap,
						isolateHistory,
						redo
					},
					{ search, searchKeymap },
					{
						syntaxHighlighting,
						defaultHighlightStyle,
						HighlightStyle,
						indentOnInput,
						indentUnit,
						bracketMatching,
						foldGutter
					},
					{ closeBrackets },
					languageSupport,
					{ invisibleLineEnds: invisibleEnds },
					editorHistory,
					{ lineEndingEffect, lineEndingHistory }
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
					import('#lib/editor-history-cache.js'),
					import('#lib/code/line-ending-history.js')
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
				lineEndingEffectRef = lineEndingEffect;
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
					lineEndingHistory,
					EditorView.updateListener.of((update) => {
						for (const transaction of update.transactions)
							for (const effect of transaction.effects)
								if (effect.is(lineEndingEffect)) applyLineEnding(effect.value.after);
					}),
					features.of(featureExtensions()),
					search({ top: true, createPanel: createSearchPanel }),
					// With Caps Lock on, the browser reports `z` for Shift+Z. The key map
					// then reads the key without Shift, and that key is undo.
					EditorView.domEventHandlers({
						keydown: (event, currentView) => {
							const mod = isMac()
								? event.metaKey && !event.ctrlKey
								: event.ctrlKey && !event.metaKey;
							if (!mod || !event.shiftKey || event.altKey || event.key !== 'z') return false;
							event.preventDefault();
							redo(currentView);
							return true;
						}
					}),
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
					optionCompartments.invisibles.of(showInvisibles ? invisiblesRef : []),
					// Syn token colors, shared with Source mode and Edit mode code blocks.
					syntaxHighlighting(
						HighlightStyle.define(themedHighlightSpecs(defaultHighlightStyle.specs)),
						{ fallback: true }
					),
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
							const previous = publish.buffer;
							publish.buffer = publish.applyBufferChange(update.changes, update.state.doc);
							editorMark('mdsh:code-buffer-apply');
							invalidateJson();
							if (native.nativeActive() && applyChange) {
								if (!native.nativeBlocked) {
									const accepted = publish.buffer!;
									const next = applyChange({
										base: native.acceptedBase!,
										edits: {
											kind: 'codemirror',
											changes: update.changes,
											state: update.state
										},
										readText: () => accepted.getText()
									});
									if (next) {
										native.acceptedBase = next;
										editorMark('mdsh:code-native-apply');
									} else {
										editorMark('mdsh:code-native-reject');
										native.handleRejectedChange(previous, accepted, update.changes, update.state);
									}
								}
							} else {
								publish.schedulePublish();
							}
						}
					}),
					EditorView.theme({
						'&': {
							height: '100%',
							color: 'var(--color-ink)',
							backgroundColor: 'var(--color-page)'
						},
						'.cm-scroller': { lineHeight: '1.7' },
						'.cm-content': {
							fontFamily: 'var(--font-mono)',
							fontSize: '13px',
							padding: '24px 0',
							caretColor: 'var(--color-accent)'
						},
						'.cm-cursor, .cm-dropCursor': {
							borderLeftColor: 'var(--color-accent)',
							borderLeftWidth: '2px'
						},
						'.cm-gutters': {
							backgroundColor: 'var(--color-page)',
							color: 'var(--color-dim)',
							border: 'none',
							fontFamily: 'var(--font-mono)',
							fontSize: '12px'
						},
						'.cm-gutter.cm-lineNumbers .cm-gutterElement': {
							boxSizing: 'border-box',
							minWidth: '52px',
							padding: '0 16px 0 8px',
							textAlign: 'right'
						},
						'.cm-activeLine': { backgroundColor: 'var(--color-hover)' },
						'.cm-activeLineGutter': {
							backgroundColor: 'var(--color-hover)',
							color: 'var(--color-ink)'
						},
						'.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
							backgroundColor: 'var(--color-text-sel)'
						},
						'.cm-invisible-newline': { color: 'var(--color-dim)', opacity: '0.6' },
						...searchPanelTheme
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
				publish.lastEmitted = content;
				publish.buffer = publish.createText(content, view.state.doc);
				editorReady = true;
				native.reset();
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
					if (native.nativeActive()) {
						if (native.nativeBlocked) {
							event.preventDefault();
							notify.error(t('documents.nativeConflict'));
						}
						return;
					}
					publish.flushPublish();
					onFlush?.(fileId, publish.lastEmitted);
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
				if (!native.nativeActive()) {
					publish.flushPublish();
					onFlush?.(fileId, publish.lastEmitted);
				}
				const cachedText = publish.buffer ? publish.buffer.getText() : publish.lastEmitted;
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
				editorReady = false;
				publish.buffer = null;
				publish.cancelPublish();
			}
		};
	});

	function toggleLineEnding() {
		if (!view || !publish.buffer || !lineEndingEffectRef) return;
		publish.flushPublish();
		// CR and CRLF convert to LF. LF converts to CRLF.
		const next = eol === '\n' ? '\r\n' : '\n';
		const before = publish.buffer.getText();
		const after = convertLineEndings(before, next);
		// The update listener applies the text. Undo and redo send the same
		// effect with the other text.
		view.dispatch({
			effects: lineEndingEffectRef.of({ before, after }),
			annotations: isolateHistoryRef ? isolateHistoryRef.of('full') : []
		});
	}

	function applyLineEnding(updated: string) {
		if (!view || !publish.buffer) return;
		publish.flushPublish();
		publish.buffer = publish.createText(updated, view.state.doc);
		publish.lastEmitted = updated;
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
		return selectionText(view);
	}
</script>

{#if loadError}
	<div class="code-error" role="alert">{t('source.loadErrorTitle')}</div>
{:else}
	<div class="code-shell">
		<div class="code-toolbar" role="toolbar" aria-label={t('code.toolbar')}>
			<CodeXml class="code-language-icon" size={16} aria-hidden="true" />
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
			<span class="code-spacer" aria-hidden="true"></span>
			<span class="code-eol" data-testid="code-eol">{eolLabel}</span>
			<!-- The conversion needs the editor, so the button waits for it. -->
			<button
				type="button"
				disabled={!editorReady}
				onclick={toggleLineEnding}
				data-testid="code-eol-toggle"
			>
				{eol === '\n' ? t('code.toCrlf') : t('code.toLf')}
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
			<span class="code-divider" aria-hidden="true"></span>
			<label>
				<span>{t('code.indent')}</span>
				<select
					class="ui-select"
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
					class="ui-select"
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
	/* Code file options: a 48 px Page bar, the language on the start side
	   and the options on the end side. */
	.code-toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		min-height: 48px;
		padding: 8px 12px 8px 16px;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-page);
		font-size: 13px;
		line-height: 1.4;
		color: var(--color-muted);
	}
	.code-toolbar :global(.code-language-icon) {
		flex: none;
		color: var(--color-muted);
	}
	.code-language {
		font-weight: 500;
		color: var(--color-ink);
	}
	.code-spacer {
		flex: 1;
	}
	.code-highlight-status {
		padding: 2px 6px;
		border-radius: var(--radius-control);
		background: var(--color-warning-tint);
		color: var(--color-warning);
		font-size: 12px;
		font-weight: 500;
	}
	.code-divider,
	.json-separator {
		width: 1px;
		height: 20px;
		margin: 0 4px;
		background: var(--color-line);
	}
	.json-status {
		font-family: var(--font-mono);
		font-size: 12px;
	}
	.json-status.valid {
		color: var(--color-success);
	}
	.json-status.invalid,
	.json-error {
		color: var(--color-danger);
	}
	.json-warning {
		color: var(--color-warning);
	}
	.code-eol {
		display: inline-flex;
		align-items: center;
		height: 32px;
		padding: 0 4px;
		color: var(--color-dim);
		font: 400 12px/1.4 var(--font-mono);
	}
	/* Ghost buttons: 32 px, no border, Hover fill. A pressed toggle keeps a
	   visible state: Selected fill. */
	.code-toolbar button {
		height: 32px;
		padding: 0 12px;
		border: none;
		border-radius: var(--radius-control);
		background: transparent;
		color: var(--color-ink);
		font-size: 13px;
		font-weight: 500;
		cursor: pointer;
	}
	.code-toolbar button:hover:not(:disabled) {
		background: var(--color-hover);
	}
	.code-toolbar button:disabled {
		cursor: not-allowed;
	}
	.code-toolbar button[aria-pressed='true'] {
		background: var(--color-selected);
	}
	/* `.ui-select` gives the field look. The frame widths: 104 and 64. */
	.code-toolbar select[data-testid='code-indent-style'] {
		width: 104px;
	}
	.code-toolbar select[data-testid='code-indent-size'] {
		width: 64px;
	}
	.code-toolbar label {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		color: var(--color-muted);
	}
	.code-toolbar button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	:global(:root[data-touch-capable='true']) .code-toolbar :is(button, select) {
		min-height: 44px;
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
