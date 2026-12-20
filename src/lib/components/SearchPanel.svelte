<script lang="ts">
	import { tick, onMount, untrack } from 'svelte';
	import { browser } from '$app/env';
	import { filesStore } from '#lib/files.svelte.js';
	import { documentKindForFile } from '#lib/document-kind.js';
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import { promptStore } from '#lib/prompt.svelte.js';
	import { notify } from '#lib/notify.svelte.js';
	import { reportError } from '#lib/report.js';
	import { reportPersistenceError } from '#lib/storage.js';
	import { db } from '#lib/db.js';
	import { commitReplacements } from '#lib/replacement-commit.js';
	import { replaceInFilesAsync } from '#lib/replace-worker.js';
	import type { FileItem, Hit } from '#lib/types.js';
	import type { SearchRequest, SearchResponse } from '#lib/workers/search.worker.js';
	import { corpusFingerprint, SEARCH_MAX_HITS } from '#lib/search-core.js';
	import { focusTrap, visualViewportPanel } from '#lib/a11y/focusTrap.js';
	import { isComposingKey, isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import {
		Search,
		X,
		CaseSensitive,
		Regex,
		WholeWord,
		Replace,
		FileText,
		Presentation
	} from '@lucide/svelte';
	import DiffView from './DiffView.svelte';

	interface Props {
		open: boolean;
		onClose: () => void;
		/** §B3.7 - Callback: open a hit in the source editor at the targeted line
		 *  with the query preloaded in the CodeMirror panel. If not provided, fallback
		 *  to a plain `filesStore.setActive`. */
		onOpenHit?: (fileId: string, line: number, query: string) => void;
	}

	let { open, onClose, onOpenHit }: Props = $props();

	let query = $state('');
	let scope = $state<'library' | 'open'>('library');
	const corpus = $derived(scope === 'library' ? filesStore.library : filesStore.files);
	const kindsById = $derived(new Map(corpus.map((file) => [file.id, documentKindForFile(file)])));
	// Debounced query (120 ms): avoids the split×lines of every file
	// on each keystroke. Measurable gain from ~20 moderately-sized files.
	let debouncedQuery = $state('');
	let selected = $state(0);
	let inputEl: HTMLInputElement | null = $state(null);

	// §B3.8 - Search options. Persisted in localStorage to keep
	// the preference across sessions; reset on reload if IDB is cleared.
	let caseSensitive = $state(false);
	let wholeWord = $state(false);
	let useRegex = $state(false);
	let regexError = $state<string | null>(null);
	let queryError = $state<string | null>(null);
	let replacing = $state(false);

	// §2.6 - Cross-file replacement (opt-in: toggled via the replace button).
	let showReplace = $state(false);
	let replacement = $state('');

	interface ReplacePreviewFile {
		id: string;
		name: string;
		before: string;
		after: string;
		count: number;
		updatedAt: number;
		relativePath: string | undefined;
	}

	interface ReplacePreview {
		files: ReplacePreviewFile[];
		total: number;
		query: string;
		replacement: string;
		caseSensitive: boolean;
		wholeWord: boolean;
		useRegex: boolean;
		scope: 'library' | 'open';
	}

	interface ReplaceSlice {
		id: string;
		name: string;
		content: string;
		updatedAt: number;
		relativePath: string | undefined;
	}

	let replacementPreview = $state<ReplacePreview | null>(null);
	let previewIndex = $state(0);
	/** Invalidates a preview that a closed body read or worker run made stale. */
	let replaceRequestId = 0;
	let previewCancelButton: HTMLButtonElement | null = $state(null);
	const previewFile = $derived(replacementPreview?.files[previewIndex] ?? null);

	function closeReplacementPreview(): void {
		replaceRequestId += 1;
		replacementPreview = null;
		previewIndex = 0;
		void tick().then(() => inputEl?.focus());
	}

	/**
	 * Reads the exact replacement corpus. A deferred closed note keeps its body
	 * in IndexedDB, so this reads only the scoped rows and never publishes the
	 * bodies into the store. A missing row fails the whole preview.
	 */
	async function readReplacementSlices(files: readonly FileItem[]): Promise<ReplaceSlice[]> {
		const deferred = files.filter((file) => file.contentDeferred);
		const rows = deferred.length ? await db.drafts.bulkGet(deferred.map((file) => file.id)) : [];
		const rowById = new Map(
			rows.filter((row) => row !== undefined).map((row) => [row.id, row] as const)
		);
		const missing = deferred.find((file) => !rowById.has(file.id));
		if (missing) throw new Error(`Replacement body missing for ${missing.id}`);
		return files.map((file) => {
			const row = rowById.get(file.id);
			return {
				id: file.id,
				name: row?.name ?? file.name,
				content: row?.content ?? file.content,
				updatedAt: row?.updatedAt ?? file.updatedAt,
				relativePath: row?.relativePath ?? file.relativePath
			};
		});
	}

	function diffMessage(key: MessageKey, params?: Record<string, string | number>): string {
		return t(key, params);
	}

	// §A4.1 - Search is offloaded to a Web Worker (cf.
	// `src/lib/workers/search.worker.ts`) so as not to block the main thread
	// on large corpora. The worker is created once on mount and terminated on
	// the component's unmount. Each request carries an incremental `id`; we
	// ignore responses whose id is no longer the latest - equivalent to
	// cancellation without interrupting the worker (which is single-threaded but
	// stays responsive to subsequent messages).
	let hits = $state<Hit[]>([]);
	// One group per document, in hit order. Each hit keeps its global index,
	// which drives the keyboard selection and the option id.
	const groups = $derived.by(() => {
		const list: {
			key: string;
			fileId: string;
			name: string;
			hits: { hit: Hit; index: number }[];
		}[] = [];
		hits.forEach((hit, index) => {
			const last = list[list.length - 1];
			if (last && last.fileId === hit.fileId) last.hits.push({ hit, index });
			else
				list.push({
					key: `${hit.fileId}-${index}`,
					fileId: hit.fileId,
					name: hit.name,
					hits: [{ hit, index }]
				});
		});
		return list;
	});
	let worker: Worker | null = null;
	let nextQueryId = 0;
	let lastSentQueryId = 0;
	/** Fingerprint of the last corpus posted to the worker - skip full
	 *  structured-clone when the snapshot is unchanged (id + updatedAt). */
	let lastCorpusFingerprint = '';
	let lastCorpusFiles = new Map<string, { updatedAt: number; name: string; length: number }>();

	let searchTimeout: ReturnType<typeof setTimeout> | null = null;
	function stopWorker(): void {
		if (searchTimeout) clearTimeout(searchTimeout);
		searchTimeout = null;
		worker?.terminate();
		worker = null;
		// A new worker starts with an empty corpus. The next request must
		// replace it with the full corpus, not send a delta.
		lastCorpusFingerprint = '';
		lastCorpusFiles = new Map();
	}
	function createWorker(): void {
		try {
			worker = new Worker(new URL('../workers/search.worker.ts', import.meta.url), {
				type: 'module'
			});
		} catch (error) {
			queryError = t('search.unavailable');
			reportError('search worker creation', error);
			return;
		}
		worker.addEventListener('message', (e: MessageEvent<SearchResponse>) => {
			// Ignore stale responses (the user typed in the meantime).
			if (e.data.id !== lastSentQueryId) return;
			if (searchTimeout) clearTimeout(searchTimeout);
			searchTimeout = null;
			hits = e.data.hits;
			regexError = e.data.regexError;
		});
		// Load/parse failure of the worker script: without this handler, the error
		// is swallowed (no results, no feedback). We surface it to the user.
		worker.addEventListener('error', (e) => {
			reportError('search-worker', e.message ?? String(e));
			notify.error(t('search.unavailable'));
			stopWorker();
			hits = [];
			queryError = t('search.unavailable');
		});
	}
	onMount(() => {
		if (!browser) return;
		createWorker();
		return () => {
			stopWorker();
			if (debounceTimer) clearTimeout(debounceTimer);
		};
	});

	function stripExt(name: string) {
		return name.replace(/\.[a-z0-9]{1,10}$/i, '');
	}

	let debounceTimer: ReturnType<typeof setTimeout> | null = null;
	$effect(() => {
		const q = query;
		if (debounceTimer) clearTimeout(debounceTimer);
		// Instant feedback for queries that are too short (already filtered out).
		if (q.trim().length < 2) {
			debouncedQuery = q;
			return;
		}
		debounceTimer = setTimeout(() => {
			debouncedQuery = q;
		}, 120);
	});

	// Sends the request to the worker as soon as `debouncedQuery` or the options
	// change. When the panel is closed we send nothing (CPU savings if
	// the user closes before the debounce finishes, for example).
	$effect(() => {
		const q = debouncedQuery.trim();
		void scope;
		const _opts = [caseSensitive, wholeWord, useRegex];
		void _opts;
		if (!open) return;
		queryError = null;
		regexError = null;
		if (q.length < 2) {
			if (searchTimeout) stopWorker();
			hits = [];
			regexError = null;
			return;
		}
		if (searchTimeout) stopWorker();
		if (!worker) createWorker();
		if (!worker) return;
		const id = ++nextQueryId;
		lastSentQueryId = id;
		// `untrack`: do not subscribe to file content mutations.
		// Without it, any keystroke in the editor re-posts the whole corpus to the worker.
		// The effect only re-triggers on the debounced query and the options.
		// Fingerprint only needs id+updatedAt (O(N)); clone full content only when
		// the corpus actually changed so each keystroke does not copy megabytes.
		const meta = untrack(() =>
			corpus.map((f) => ({
				id: f.id,
				updatedAt: f.updatedAt
			}))
		);
		const fingerprint = corpusFingerprint(meta);
		const corpusChanged = fingerprint !== lastCorpusFingerprint;
		if (corpusChanged) lastCorpusFingerprint = fingerprint;
		const changed = corpus.filter((file) => {
			const previous = lastCorpusFiles.get(file.id);
			return (
				!previous ||
				previous.updatedAt !== file.updatedAt ||
				previous.name !== file.name ||
				previous.length !== file.content.length
			);
		});
		const ids = new Set(corpus.map((file) => file.id));
		const removed = [...lastCorpusFiles.keys()].filter((id) => !ids.has(id));
		const sync: 'replace' | 'delta' = lastCorpusFiles.size === 0 ? 'replace' : 'delta';
		if (corpusChanged)
			lastCorpusFiles = new Map(
				corpus.map((file) => [
					file.id,
					{ updatedAt: file.updatedAt, name: file.name, length: file.content.length }
				])
			);
		const send = (files?: Array<{ id: string; name: string; content: string }>) => {
			if (lastSentQueryId !== id) return;
			const activeWorker = worker;
			if (!activeWorker) return;
			const req: SearchRequest = {
				id,
				query: q,
				caseSensitive,
				wholeWord,
				useRegex,
				...(corpusChanged && files ? { files, sync, removed } : {})
			};
			try {
				activeWorker.postMessage(req);
			} catch (error) {
				stopWorker();
				queryError = t('search.unavailable');
				reportError('search request', error);
				return;
			}
			searchTimeout = setTimeout(() => {
				stopWorker();
				hits = [];
				queryError = t('search.timeout');
			}, 1000);
		};
		if (!corpusChanged) {
			send();
			return;
		}
		const snapshot = untrack(() => [...changed]);
		if (!snapshot.some((file) => file.contentDeferred)) {
			send(snapshot.map((file) => ({ id: file.id, name: file.name, content: file.content })));
			return;
		}
		void filesStore
			.searchCorpus(snapshot)
			.then((files) => send(files))
			.catch((error) => {
				if (lastSentQueryId !== id) return;
				queryError = t('search.unavailable');
				reportError('search request', error);
			});
	});

	$effect(() => {
		if (open) {
			selected = 0;
			tick().then(() => inputEl?.focus());
		}
	});

	$effect(() => {
		const _ = query;
		void _;
		selected = 0;
	});

	$effect(() => {
		const preview = replacementPreview;
		if (
			preview &&
			(preview.query !== debouncedQuery.trim() ||
				preview.replacement !== replacement ||
				preview.caseSensitive !== caseSensitive ||
				preview.wholeWord !== wholeWord ||
				preview.useRegex !== useRegex ||
				preview.scope !== scope)
		) {
			replacementPreview = null;
			previewIndex = 0;
		}
	});

	$effect(() => {
		if (!replacementPreview) return;
		void tick().then(() => previewCancelButton?.focus());
	});

	$effect(() => {
		const hit = hits[selected];
		const index = selected;
		if (!hit) return;
		tick().then(() => {
			document
				.getElementById(`search-hit-${hit.fileId}-${hit.line}-${index}`)
				?.scrollIntoView({ block: 'nearest' });
		});
	});

	function openHit(h: Hit) {
		// §B3.7 - Switches to source mode + scrolls to the line + preloads the query
		// in the CodeMirror search panel (callback handled by +page.svelte).
		// Fallback: if no callback, just setActive (legacy).
		if (onOpenHit) {
			onOpenHit(h.fileId, h.line, debouncedQuery);
		} else {
			filesStore.openDocument(h.fileId);
		}
		onClose();
	}

	// Create an immutable preview. Confirmation records all checkpoints before
	// it changes any draft.
	async function handleReplaceAll(): Promise<void> {
		const q = debouncedQuery.trim();
		if (q.length < 2 || replacing) return;
		const requestId = ++replaceRequestId;
		const opts = { caseSensitive, wholeWord, useRegex };
		const replacementValue = replacement;
		const requestScope = scope;
		// A scope, query or option change during hydration makes the result stale.
		const isCurrent = () =>
			requestId === replaceRequestId &&
			requestScope === scope &&
			q === debouncedQuery.trim() &&
			replacementValue === replacement &&
			opts.caseSensitive === caseSensitive &&
			opts.wholeWord === wholeWord &&
			opts.useRegex === useRegex;
		replacing = true;
		queryError = null;
		try {
			await filesStore.flushPendingAwait();
			if (!isCurrent()) return;
			const slices = await readReplacementSlices(
				corpus.filter((file) => documentKindForFile(file) === 'note')
			);
			if (!isCurrent()) return;
			const preview = await replaceInFilesAsync(slices, q, replacementValue, opts);
			if (!isCurrent()) return;
			if (preview.regexError) {
				queryError = preview.regexError;
				return;
			}
			if (preview.total === 0) {
				notify.info(t('search.noOccurrence'));
				return;
			}
			replacementPreview = {
				files: preview.results.map((result) => {
					const source = slices.find((file) => file.id === result.id)!;
					return {
						id: result.id,
						name: result.name,
						before: source.content,
						after: result.content,
						count: result.count,
						updatedAt: source.updatedAt,
						relativePath: source.relativePath
					};
				}),
				total: preview.total,
				query: q,
				replacement: replacementValue,
				caseSensitive: opts.caseSensitive,
				wholeWord: opts.wholeWord,
				useRegex: opts.useRegex,
				scope: requestScope
			};
			previewIndex = 0;
		} catch (error) {
			if (isCurrent()) {
				queryError = t('search.replaceFailed');
				reportPersistenceError(error, 'save');
			}
		} finally {
			replacing = false;
		}
	}

	function previewIsCurrent(preview: ReplacePreview): boolean {
		return preview.files.every((planned) => {
			const current = filesStore.library.find((file) => file.id === planned.id);

			return (
				current?.name === planned.name &&
				// A deferred body is not resident. The durable compare-and-write
				// below is the authority for its exact bytes.
				(current.contentDeferred || current.content === planned.before) &&
				current.updatedAt === planned.updatedAt &&
				current.relativePath === planned.relativePath
			);
		});
	}

	async function confirmReplacement(): Promise<void> {
		const preview = replacementPreview;
		if (!preview || replacing) return;
		replacing = true;
		queryError = null;
		try {
			if (!previewIsCurrent(preview)) {
				closeReplacementPreview();
				queryError = diffMessage('replacePreview.stale');
				return;
			}
			const committed = await commitReplacements(preview.files);
			if (committed.status === 'stale') {
				closeReplacementPreview();
				queryError = diffMessage('replacePreview.stale');
				return;
			}
			const expected = new Map(
				preview.files.map((file) => {
					const current = filesStore.library.find((entry) => entry.id === file.id);
					return [
						file.id,
						{
							// A deferred item holds an empty placeholder. Keep its exact
							// in-memory value so the committed row replaces it in place.
							content: current?.contentDeferred ? current.content : file.before,
							relativePath: file.relativePath,
							updatedAt: file.updatedAt
						}
					];
				})
			);
			const applied = filesStore.acceptProjectRows(committed.rows, expected);
			if (applied.length === committed.rows.length) {
				notify.success(
					t('search.replacedSummary', { n: preview.total, files: preview.files.length })
				);
			} else notify.info(t('files.otherTabChanges'));
			replacementPreview = null;
			onClose();
		} catch (error) {
			queryError = t('search.replaceFailed');
			reportPersistenceError(error, 'save');
		} finally {
			replacing = false;
		}
	}

	function handleKey(e: KeyboardEvent) {
		if (isComposingKey(e) || e.defaultPrevented || promptStore.open) return;
		if (isClosingEscape(e)) {
			e.preventDefault();
			e.stopPropagation();
			if (replacementPreview) {
				closeReplacementPreview();
			} else onClose();
		} else if (e.key === 'ArrowDown') {
			e.preventDefault();
			selected = Math.min(selected + 1, hits.length - 1);
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			selected = Math.max(selected - 1, 0);
		} else if (e.key === 'Enter') {
			e.preventDefault();
			const hit = hits[selected];
			if (hit) openHit(hit);
		}
	}
</script>

{#if open}
	<div
		class="search-overlay fixed inset-0 z-[var(--z-dialog)] flex items-start justify-center bg-scrim px-4 pb-4
		       pt-[max(env(safe-area-inset-top),min(96px,10vh))]"
		style:padding-left="max(env(safe-area-inset-left), 1rem)"
		style:padding-right="max(env(safe-area-inset-right), 1rem)"
		onclick={(e) => {
			if (e.target === e.currentTarget) onClose();
		}}
		onkeydown={(e) => {
			if (isComposingKey(e) || e.defaultPrevented || promptStore.open) return;
			if (isClosingEscape(e)) {
				if (replacementPreview) {
					e.preventDefault();
					closeReplacementPreview();
				} else onClose();
			}
		}}
		role="dialog"
		aria-modal="true"
		aria-labelledby="search-dialog-title"
		inert={promptStore.open}
		aria-hidden={promptStore.open ? 'true' : undefined}
		tabindex="-1"
		use:focusTrap
		use:visualViewportPanel
	>
		<div
			class="mdsh-dialog-panel search-panel flex w-full max-w-[640px] flex-col overflow-hidden bg-raised animate-fade-in"
		>
			<header class="search-title-row">
				<h2 id="search-dialog-title" class="search-title">{t('search.dialogLabel')}</h2>
			</header>
			<div class="search-head">
				<!-- §B1.5 - ARIA combobox + listbox pattern identical to CommandPalette. -->
				<div class="search-input-row">
					<span class="search-field">
						<Search class="search-field-icon" aria-hidden="true" />
						<input
							bind:this={inputEl}
							bind:value={query}
							onkeydown={handleKey}
							type="text"
							placeholder={t('search.placeholder')}
							class="search-input"
							spellcheck="false"
							autocapitalize="off"
							autocomplete="off"
							role="combobox"
							aria-controls="search-listbox"
							aria-expanded={hits.length > 0 && !queryError && !regexError}
							aria-autocomplete="list"
							aria-activedescendant={!queryError && !regexError && hits[selected]?.fileId != null
								? `search-hit-${hits[selected]!.fileId}-${hits[selected]!.line}-${selected}`
								: undefined}
							aria-label={t('search.inputLabel')}
						/>
					</span>
					<button
						type="button"
						class="ui-icon-btn search-close"
						onclick={onClose}
						aria-label={t('search.close')}
					>
						<X aria-hidden="true" />
					</button>
				</div>
				<div role="group" aria-label={t('library.scope')} class="search-scope">
					{#each ['library', 'open'] as value (value)}
						<button
							type="button"
							class="ui-chip search-chip"
							aria-pressed={scope === value}
							disabled={replacing}
							onclick={() => (scope = value as typeof scope)}
						>
							{t(value === 'library' ? 'library.all' : 'library.open')}
						</button>
					{/each}
				</div>
				<!-- §B3.8 - Option toggles: Aa (case), \b (whole word), .* (regex). -->
				<div class="search-options">
					<button
						type="button"
						class="search-opt"
						onclick={() => (caseSensitive = !caseSensitive)}
						aria-pressed={caseSensitive}
						title={t('search.caseSensitive')}
						aria-label={t('search.caseSensitiveLabel')}
					>
						<CaseSensitive aria-hidden="true" />
					</button>
					<button
						type="button"
						class="search-opt"
						onclick={() => (wholeWord = !wholeWord)}
						disabled={useRegex}
						aria-pressed={wholeWord && !useRegex}
						title={useRegex ? t('search.wholeWordDisabled') : t('search.wholeWord')}
						aria-label={t('search.wholeWordLabel')}
					>
						<WholeWord aria-hidden="true" />
					</button>
					<button
						type="button"
						class="search-opt"
						onclick={() => (useRegex = !useRegex)}
						aria-pressed={useRegex}
						title={t('search.regex')}
						aria-label={t('search.regexLabel')}
					>
						<Regex aria-hidden="true" />
					</button>
					<!-- §2.6 - Toggles replacement mode. -->
					<button
						type="button"
						class="search-opt"
						onclick={() => (showReplace = !showReplace)}
						aria-pressed={showReplace}
						title={t('search.replaceInFiles')}
						aria-label={t('search.replaceToggleLabel')}
					>
						<Replace aria-hidden="true" />
					</button>
				</div>
			</div>
			{#if hits.length >= SEARCH_MAX_HITS}
				<p class="search-note" role="status">
					{t('search.limited', { n: SEARCH_MAX_HITS })}
				</p>
			{/if}

			{#if showReplace}
				<!-- §2.6 - Cross-file replacement row. -->
				<div class="search-replace-row">
					<input
						bind:value={replacement}
						type="text"
						placeholder={t('search.replaceWith')}
						class="ui-field search-replace-input"
						spellcheck="false"
						autocapitalize="off"
						autocomplete="off"
						aria-label={t('search.replacementLabel')}
					/>
					<button
						type="button"
						class="ui-btn"
						onclick={() => void handleReplaceAll()}
						disabled={replacing || debouncedQuery.trim().length < 2}
					>
						{t('search.replaceAll')}
					</button>
				</div>
			{/if}

			{#if queryError || regexError}
				<div class="search-error" role="alert">
					{queryError ?? t('search.invalidRegex', { error: regexError ?? '' })}
				</div>
			{/if}

			{#if replacementPreview && previewFile}
				<section class="flex min-h-0 max-h-[68vh] flex-col" aria-labelledby="replace-preview-title">
					<header class="border-b border-border px-3 py-2">
						<h2 id="replace-preview-title" class="text-sm font-medium text-fg">
							{diffMessage('replacePreview.title')}
						</h2>
						<p class="mt-1 text-xs text-fg-muted">{diffMessage('replacePreview.description')}</p>
						<p class="mt-1 text-xs text-fg-dim" role="status">
							{diffMessage('replacePreview.fileCount', {
								files: replacementPreview.files.length,
								occurrences: replacementPreview.total
							})}
						</p>
					</header>
					<div class="flex min-h-0 flex-1 flex-col sm:flex-row">
						<ul
							class="max-h-28 shrink-0 overflow-y-auto border-b border-border py-1 sm:max-h-none sm:w-48 sm:border-b-0 sm:border-r"
							aria-label={diffMessage('replacePreview.title')}
						>
							{#each replacementPreview.files as file, index (file.id)}
								<li>
									<button
										class="w-full px-3 py-2 text-left text-xs text-fg-muted transition hover:bg-hover"
										class:bg-selected={index === previewIndex}
										class:text-fg={index === previewIndex}
										aria-current={index === previewIndex ? 'true' : undefined}
										onclick={() => (previewIndex = index)}
									>
										<span class="block truncate font-medium">{file.name}</span>
										<span class="text-fg-dim">{file.count}</span>
									</button>
								</li>
							{/each}
						</ul>
						<div class="min-h-0 min-w-0 flex-1 overflow-auto p-3">
							<DiffView
								before={previewFile.before}
								after={previewFile.after}
								ariaLabel={previewFile.name}
								maxHeight="42vh"
							/>
						</div>
					</div>
					<footer class="flex flex-wrap justify-end gap-2 border-t border-border px-3 py-2">
						<button
							bind:this={previewCancelButton}
							class="rounded border border-border px-3 py-1.5 text-xs text-fg-muted transition hover:bg-hover hover:text-fg"
							onclick={closeReplacementPreview}
						>
							{diffMessage('replacePreview.cancel')}
						</button>
						<button
							class="rounded bg-danger px-3 py-1.5 text-xs text-on-danger transition hover:opacity-90 disabled:opacity-40"
							disabled={replacing}
							onclick={() => void confirmReplacement()}
						>
							{diffMessage('replacePreview.confirm')}
						</button>
					</footer>
				</section>
			{:else}
				{#if debouncedQuery.trim().length >= 2 && !regexError && !queryError}
					<p class="search-count" aria-live="polite" aria-atomic="true">
						{t('search.resultCount', { n: hits.length })}
					</p>
				{/if}
				<ul
					id="search-listbox"
					hidden={Boolean(queryError || regexError)}
					role="listbox"
					aria-label={t('search.resultsLabel')}
					class="search-list"
				>
					{#if query.trim().length < 2}
						<li class="search-empty" role="option" aria-disabled="true" aria-selected="false">
							{t('search.minChars')}
						</li>
					{:else if hits.length === 0}
						<li class="search-empty" role="option" aria-disabled="true" aria-selected="false">
							{t('search.noResult')}
						</li>
					{:else}
						{#each groups as group (group.key)}
							{@const kind = kindsById.get(group.fileId) ?? 'note'}
							{@const typeLabel = t(kind === 'note' ? 'documents.note' : 'documents.presentation')}
							{@const TypeIcon = kind === 'note' ? FileText : Presentation}
							<li role="group" class="search-group" aria-labelledby={`search-file-${group.key}`}>
								<div class="search-file" aria-hidden="true">
									<TypeIcon aria-hidden="true" />
									<span class="search-file-name" id={`search-file-${group.key}`}>
										{stripExt(group.name)}
									</span>
									<span class="search-file-count">{group.hits.length}</span>
								</div>
								<ul role="none" class="search-hits">
									{#each group.hits as { hit, index: i } (hit.fileId + ':' + hit.line + ':' + i)}
										<li
											role="option"
											id={`search-hit-${hit.fileId}-${hit.line}-${i}`}
											aria-selected={i === selected}
											aria-label={`${stripExt(hit.name)}:${hit.line} ${typeLabel}. ${hit.snippet}`}
											class="search-hit"
											onclick={() => openHit(hit)}
											onkeydown={(event) => {
												if (event.key === 'Enter' || event.key === ' ') {
													event.preventDefault();
													openHit(hit);
												}
											}}
											onmouseenter={() => (selected = i)}
										>
											<span class="search-hit-head" aria-hidden="true">
												<TypeIcon aria-hidden="true" />
												<span class="search-hit-name">{stripExt(hit.name)}</span>
												<span class="search-hit-line">:{hit.line}</span>
											</span>
											<span class="search-hit-text">
												{hit.snippet.slice(0, hit.matchStart)}<mark>
													{hit.snippet.slice(hit.matchStart, hit.matchEnd)}
												</mark>{hit.snippet.slice(hit.matchEnd)}
											</span>
											<span class="search-hit-meta" aria-hidden="true">:{hit.line}</span>
											<span class="search-hit-type">{typeLabel}</span>
										</li>
									{/each}
								</ul>
							</li>
						{/each}
					{/if}
				</ul>
			{/if}
		</div>
	</div>
{/if}

<style>
	/* DeckMark 4 cross-file search (op/screens/shell/search.jsx). The search
	   stays a dialog. Its content has the frame look: the field, scope chips,
	   28 x 24 option toggles, the count as a group title, and the matches
	   grouped under one row per document. */
	.search-title {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
	}
	/* The panel never grows past the viewport: the result list and the
	   replace preview shrink and scroll inside it. */
	.search-panel {
		max-height: calc(100dvh - min(96px, 10vh) - 2rem);
	}
	.search-head {
		display: flex;
		flex: none;
		flex-direction: column;
		padding-bottom: 8px;
		border-bottom: 1px solid var(--color-line);
	}
	.search-input-row {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 52px;
		padding: 0 10px 0 16px;
	}
	.search-field {
		display: flex;
		flex: 1;
		align-items: center;
		gap: 12px;
		min-width: 0;
	}
	.search-field :global(.search-field-icon) {
		flex: none;
		width: 16px;
		height: 16px;
		color: var(--color-dim);
	}
	.search-input {
		flex: 1;
		min-width: 0;
		border: 0;
		background: transparent;
		color: var(--color-ink);
		caret-color: var(--color-accent);
		font-size: 16px;
		line-height: 1.4;
		outline: none;
	}
	.search-input::placeholder {
		color: var(--color-dim);
		opacity: 1;
	}
	.search-scope,
	.search-options {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		padding: 0 16px;
	}
	.search-scope {
		padding-bottom: 6px;
	}
	.search-panel .search-scope :global(.ui-chip) {
		text-decoration: none;
	}
	.search-opt {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 24px;
		padding: 0;
		border: 1px solid transparent;
		border-radius: var(--radius-control);
		background: var(--color-hover);
		color: var(--color-muted);
	}
	.search-opt :global(svg) {
		width: 16px;
		height: 16px;
	}
	.search-panel .search-opt[aria-pressed='true'] {
		border-color: var(--color-accent);
		background: var(--color-accent-tint);
		color: var(--color-ink);
		text-decoration: none;
	}
	.search-opt:disabled {
		cursor: not-allowed;
		opacity: 0.55;
	}
	.search-replace-row {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px 16px;
		border-bottom: 1px solid var(--color-line);
	}
	.search-replace-input {
		flex: 1;
		min-width: 0;
	}
	.search-note,
	.search-error {
		margin: 0;
		padding: 8px 16px;
		border-bottom: 1px solid var(--color-line);
		color: var(--color-muted);
		font-size: 12px;
	}
	.search-error {
		background: var(--color-danger-tint);
		color: var(--color-danger);
	}
	.search-count {
		display: flex;
		flex: none;
		align-items: center;
		min-height: 28px;
		margin: 4px 0 0;
		padding: 0 14px;
		color: var(--color-dim);
		font-size: 12px;
		font-weight: 500;
	}
	.search-list {
		flex: 0 1 auto;
		min-height: 0;
		max-height: 60vh;
		margin: 0;
		padding: 0 6px 6px;
		overflow-y: auto;
		list-style: none;
	}
	.search-empty {
		display: flex;
		align-items: center;
		min-height: 44px;
		padding: 0 10px;
		color: var(--color-muted);
		font-size: var(--text-ui);
	}
	.search-group,
	.search-hits {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.search-file {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 32px;
		padding: 0 8px;
		color: var(--color-ink);
		font-size: var(--text-ui);
	}
	.search-file :global(svg) {
		flex: none;
		width: 16px;
		height: 16px;
		color: var(--color-muted);
	}
	.search-file-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.search-file-count,
	.search-hit-meta,
	.search-hit-line {
		flex: none;
		color: var(--color-dim);
		font-family: var(--font-mono);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}
	.search-hit {
		display: flex;
		align-items: baseline;
		gap: 8px;
		padding: 3px 8px 3px 32px;
		border-radius: var(--radius-control);
		color: var(--color-muted);
		font-size: 12px;
		line-height: 1.45;
		cursor: pointer;
	}
	.search-hit[aria-selected='true'] {
		background: var(--color-selected);
		color: var(--color-ink);
	}
	.search-hit-head {
		display: none;
	}
	.search-hit-type {
		flex: none;
		color: var(--color-dim);
		font-size: 12px;
	}
	.search-hit-text {
		flex: 1;
		min-width: 0;
		display: -webkit-box;
		overflow: hidden;
		overflow-wrap: anywhere;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
	}
	.search-hit-text mark {
		background: transparent;
		color: var(--color-ink);
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 2px;
	}
	@media (max-width: 639px), (pointer: coarse) {
		button {
			min-width: 44px;
			min-height: 44px;
		}
	}

	/* Phone (below 600 px on a coarse pointer, op/screens/phone/search.jsx):
	   a full screen surface with a visible title, a touch field, 44 px option
	   buttons, a segmented scope, and one result block per match. */
	@media (max-width: 599.98px) {
		:global(:root[data-touch-capable='true']) .search-overlay {
			padding: var(--mdsh-safe-top) var(--mdsh-safe-right) 0 var(--mdsh-safe-left) !important;
		}
		:global(:root[data-touch-capable='true']) .search-panel {
			position: relative;
			max-width: none;
			height: 100%;
			max-height: none;
			border: 0 !important;
			border-radius: 0 !important;
			box-shadow: none !important;
		}
		:global(:root[data-touch-capable='true']) .search-title-row {
			display: flex;
			align-items: center;
			min-height: 52px;
			padding: 0 52px 0 16px;
			border-bottom: 1px solid var(--color-line);
		}
		:global(:root[data-touch-capable='true']) .search-title {
			position: static;
			width: auto;
			height: auto;
			margin: 0;
			overflow: hidden;
			clip: auto;
			text-overflow: ellipsis;
			color: var(--color-ink);
			font-size: 16px;
			font-weight: 600;
		}
		:global(:root[data-touch-capable='true']) .search-close {
			position: absolute;
			top: 4px;
			right: 4px;
		}
		:global(:root[data-touch-capable='true']) .search-head {
			gap: 8px;
			padding: 8px 12px;
		}
		:global(:root[data-touch-capable='true']) .search-input-row {
			min-height: 0;
			padding: 0;
		}
		:global(:root[data-touch-capable='true']) .search-field {
			gap: 8px;
			min-height: 44px;
			padding: 0 10px;
			border: 1px solid var(--color-edge);
			border-radius: var(--radius-control);
			background: var(--color-raised);
		}
		:global(:root[data-touch-capable='true']) .search-field:focus-within {
			border-color: var(--color-focus);
			box-shadow: inset 0 0 0 1px var(--color-focus);
		}
		:global(:root[data-touch-capable='true']) .search-options {
			order: 1;
			gap: 0;
			padding: 0;
		}
		:global(:root[data-touch-capable='true']) .search-opt {
			width: 44px;
			height: 44px;
			background: transparent;
		}
		:global(:root[data-touch-capable='true']) .search-opt :global(svg) {
			width: 20px;
			height: 20px;
		}
		:global(:root[data-touch-capable='true']) .search-panel .search-opt[aria-pressed='true'] {
			border-color: transparent;
			background: var(--color-selected);
		}
		:global(:root[data-touch-capable='true']) .search-scope {
			order: 2;
			display: flex;
			flex-wrap: nowrap;
			gap: 2px;
			padding: 2px;
			border-radius: var(--radius-seg);
			background: var(--color-hover);
		}
		:global(:root[data-touch-capable='true']) .search-scope :global(.ui-chip) {
			flex: 1;
			justify-content: center;
			/* Review C1: a full touch target (44 px on a coarse pointer). */
			min-height: var(--control-h);
			padding: 0 14px;
			border: 1px solid transparent;
			background: transparent;
			color: var(--color-muted);
			font-size: 15px;
			font-weight: 400;
		}
		:global(:root[data-touch-capable='true']) .search-scope :global(.ui-chip[aria-pressed='true']) {
			border-color: var(--color-edge);
			background: var(--color-raised);
			color: var(--color-ink);
			font-weight: 600;
		}
		:global(:root[data-touch-capable='true']) .search-count {
			min-height: 36px;
			margin: 0;
			padding: 0 16px;
			font-size: 13px;
			font-weight: 400;
		}
		:global(:root[data-touch-capable='true']) .search-list {
			flex: 1 1 auto;
			max-height: none;
			padding: 0 8px calc(8px + var(--mdsh-keyboard-inset, 0px));
		}
		:global(:root[data-touch-capable='true']) .search-file {
			display: none;
		}
		:global(:root[data-touch-capable='true']) .search-hit {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto;
			align-items: center;
			gap: 2px 8px;
			padding: 10px 8px;
			border-bottom: 1px solid var(--color-line);
			border-radius: 0;
			color: var(--color-muted);
			font-size: 14px;
			line-height: 1.5;
		}
		:global(:root[data-touch-capable='true']) .search-hit-head {
			display: flex;
			align-items: center;
			gap: 8px;
			min-width: 0;
		}
		:global(:root[data-touch-capable='true']) .search-hit-head :global(svg) {
			flex: none;
			width: 20px;
			height: 20px;
			color: var(--color-muted);
		}
		:global(:root[data-touch-capable='true']) .search-hit-name {
			min-width: 0;
			overflow: hidden;
			color: var(--color-ink);
			font-size: 16px;
			font-weight: 500;
			text-overflow: ellipsis;
			white-space: nowrap;
		}
		:global(:root[data-touch-capable='true']) .search-hit-line {
			font-size: 13px;
		}
		:global(:root[data-touch-capable='true']) .search-hit-head {
			grid-row: 1;
			grid-column: 1;
		}
		:global(:root[data-touch-capable='true']) .search-hit-type {
			grid-row: 1;
			grid-column: 2;
		}
		:global(:root[data-touch-capable='true']) .search-hit-text {
			grid-row: 2;
			grid-column: 1 / -1;
		}
		:global(:root[data-touch-capable='true']) .search-hit-meta {
			display: none;
		}
		:global(:root[data-touch-capable='true']) .search-hit-text mark {
			font-weight: 700;
		}
	}
</style>
