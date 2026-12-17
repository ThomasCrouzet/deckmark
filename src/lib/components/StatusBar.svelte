<script lang="ts">
	import { filesStore } from '#lib/files.svelte.js';
	import type { DocStats, SelectionStats } from '#lib/stats-count.js';
	import type { StatsRuntime } from '#lib/stats-runtime.js';
	import { reportError } from '#lib/report.js';
	import { t } from '#lib/i18n/index.js';
	import { onMount } from 'svelte';
	import { readPreference, writePreference } from '#lib/preferences.js';
	import {
		formatSaveAge,
		reportPersistenceError,
		isBackupReminderDueNow,
		recordBackupReminderShown,
		subscribeBackupReminder
	} from '#lib/storage.js';
	import type { DocumentKind } from '#lib/document-kind.js';
	let { kind = 'note', onOpenSettings }: { kind?: DocumentKind; onOpenSettings?: () => void } =
		$props();
	let backupDue = $state(false);
	// A dismissed reminder stays hidden across reloads. The backup-reminder
	// timestamp still sets the 7-day window; this key only records the explicit
	// dismissal of the banner.
	const REMINDER_HIDDEN_KEY = 'mdsh:ui:backup-reminder-hidden';
	function dismissReminder() {
		recordBackupReminderShown();
		writePreference(REMINDER_HIDDEN_KEY, '1');
		backupDue = false;
	}
	async function retrySave() {
		try {
			await filesStore.flushPendingAwait();
		} catch (error) {
			reportPersistenceError(error, 'save');
		}
	}

	let now = $state(Date.now());
	// Plain text of a nonempty selection inside the active editor or reader.
	// The selection never leaves this component.
	let selectedText = $state('');
	let selectedFileId = $state<string | null>(null);

	$effect(() => {
		const id = filesStore.activeId;
		if (id !== selectedFileId) {
			selectedFileId = id;
			selectedText = '';
		}
	});

	onMount(() => {
		// The reminder depends only on two local timestamps. A full health read
		// would add an asset-index cursor and a storage estimate for no benefit.
		const syncBackupReminder = () => {
			const due = isBackupReminderDueNow();
			// A completed backup clears the explicit dismissal, so the next
			// overdue window can show the banner again.
			if (!due) writePreference(REMINDER_HIDDEN_KEY, null);
			backupDue = due && readPreference(REMINDER_HIDDEN_KEY) !== '1';
		};
		syncBackupReminder();
		const stopBackupReminder = subscribeBackupReminder(syncBackupReminder);
		const id = setInterval(() => (now = Date.now()), 10_000);
		// Edit, Source and Read use different DOM roots. One listener covers
		// them and rejects selections that start in application chrome.
		const rootOf = (node: Node | null): Element | null => {
			const element =
				node?.nodeType === Node.ELEMENT_NODE ? (node as Element) : node?.parentElement;
			return element?.closest('.ProseMirror, .cm-content, .mdsh-preview') ?? null;
		};
		const isVisible = (root: Element): boolean =>
			typeof root.checkVisibility === 'function' ? root.checkVisibility() : true;
		// A short selection is cheap to read. A long one is read after a quiet
		// delay, because a drag can emit many events and a large Read selection
		// costs a full text copy on each one.
		const SMALL_SELECTION = 16 * 1024;
		const SELECTION_DELAY = 50;
		const shortSelectionLength = (selection: Selection): number | null => {
			const node = selection.anchorNode;
			if (!node || node !== selection.focusNode || node.nodeType !== Node.TEXT_NODE) return null;
			return Math.abs(selection.focusOffset - selection.anchorOffset);
		};
		let timer: ReturnType<typeof setTimeout> | null = null;
		let anchorNode: Node | null = null;
		let focusNode: Node | null = null;
		let anchorOffset = -1;
		let focusOffset = -1;
		const publishSelection = (selection: Selection) => {
			const start = rootOf(selection.anchorNode);
			const end = rootOf(selection.focusNode);
			selectedText = start && start === end && isVisible(start) ? selection.toString() : '';
		};
		const readSelection = () => {
			timer = null;
			const selection = document.getSelection();
			if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
				selectedText = '';
				return;
			}
			publishSelection(selection);
		};
		const onSelectionChange = () => {
			const selection = document.getSelection();
			if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
				anchorNode = null;
				focusNode = null;
				anchorOffset = -1;
				focusOffset = -1;
				selectedText = '';
				return;
			}
			if (
				selection.anchorNode === anchorNode &&
				selection.focusNode === focusNode &&
				selection.anchorOffset === anchorOffset &&
				selection.focusOffset === focusOffset
			)
				return;
			anchorNode = selection.anchorNode;
			focusNode = selection.focusNode;
			anchorOffset = selection.anchorOffset;
			focusOffset = selection.focusOffset;
			const length = shortSelectionLength(selection);
			if (length !== null && length < SMALL_SELECTION) {
				if (timer) clearTimeout(timer);
				timer = null;
				publishSelection(selection);
				return;
			}
			// Every event restarts the delay, so a drag reads once after it stops.
			if (timer) clearTimeout(timer);
			timer = setTimeout(readSelection, SELECTION_DELAY);
		};
		document.addEventListener('selectionchange', onSelectionChange);
		return () => {
			stopBackupReminder();
			clearInterval(id);
			if (timer) clearTimeout(timer);
			document.removeEventListener('selectionchange', onSelectionChange);
		};
	});

	// The empty shell needs save status, not the counter and Worker runtime.
	const emptyStats: DocStats = { chars: 0, words: 0, lines: 0, readMinutes: 0 };
	let stats = $state<DocStats | null>(emptyStats);
	let selectionStats = $state<SelectionStats | null>(null);
	let loadFailed = $state(false);
	let runtime: StatsRuntime | null = null;
	let runtimeLoad: Promise<StatsRuntime | null> | null = null;
	// A reactive readiness marker. The deferred runtime must not publish a
	// selection count itself, because only the selection effect owns the
	// generation and file guards.
	let runtimeReady = $state(0);
	let requestedId: string | null = null;
	let disposed = false;

	function getRuntime(): Promise<StatsRuntime | null> {
		return (runtimeLoad ??= import('#lib/stats-runtime.js')
			.then((module) => {
				if (disposed) return null;
				runtime = module.createStatsRuntime((id, content, value) => {
					if (disposed || filesStore.activeId !== id || filesStore.active?.content !== content)
						return;
					stats = value;
				});
				// One pending load reads current state, not one retained text closure per edit.
				const active = filesStore.active;
				if (kind === 'note' && active)
					runtime.setDocument(
						active.id,
						active.content,
						filesStore.documents.edit(active.id),
						filesStore.documents.editChanges(active.id)
					);
				// Let the selection effect start its own guarded request.
				runtimeReady += 1;
				return runtime;
			})
			.catch((error) => {
				if (!disposed) {
					loadFailed = true;
					reportError('statistics module', error, { notifyUser: t('panels.loadFailed') });
				}
				return null;
			}));
	}

	$effect(() => {
		const active = filesStore.active;
		const id = active?.id ?? null;
		const content = kind === 'note' ? (active?.content ?? '') : '';
		if (!id || kind !== 'note') {
			runtime?.setDocument(null, '');
			requestedId = null;
			stats = emptyStats;
			return;
		}
		if (id !== requestedId || !runtime) stats = content.length === 0 ? emptyStats : null;
		requestedId = id;
		if (runtime)
			runtime.setDocument(
				id,
				content,
				filesStore.documents.edit(id),
				filesStore.documents.editChanges(id)
			);
		else void getRuntime();
	});

	let selectionJob = 0;
	$effect(() => {
		// Re-run when the deferred runtime becomes ready, so this effect also owns
		// the first selection count.
		void runtimeReady;
		const text = selectedText;
		const job = ++selectionJob;
		if (!text || kind !== 'note') {
			runtime?.cancelSelection();
			selectionStats = null;
			return;
		}
		// Selection counting is O(selection length). Run it after the input event
		// and cancel an older selection walk as soon as the selection changes.
		const run = () => {
			if (job !== selectionJob || disposed) return;
			if (runtime)
				void runtime.selection(text).then((value) => {
					if (job === selectionJob && !disposed && value) selectionStats = value;
				});
			else void getRuntime();
		};
		const handle =
			typeof requestIdleCallback === 'function'
				? requestIdleCallback(run, { timeout: 200 })
				: setTimeout(run, 0);
		return () => {
			selectionJob += 1;
			if (typeof cancelIdleCallback === 'function' && typeof handle === 'number')
				cancelIdleCallback(handle);
			else clearTimeout(handle as ReturnType<typeof setTimeout>);
		};
	});

	onMount(() => () => {
		disposed = true;
		runtime?.dispose();
		runtime = null;
	});
	// A derived block does not see a later write to the saved-time Map on
	// svelte 5.59, so the label keeps its first value. The template reads the
	// same store again on every render and stays correct there, so compute the
	// label on render instead of inside a derived.
	const saveLabel = () => {
		const active = filesStore.active;
		if (!active) return '';
		const savedAt = filesStore.savedAtFor(active.id);
		// §731 - Each document shows its own write time. A restored draft is
		// durable before this session records a save for it.
		return savedAt === 0 ? t('stats.saved') : formatSaveAge(savedAt, now);
	};
</script>

{#if filesStore.active || filesStore.saveErrorIds.length > 0}
	<!-- One line always. A wrapped second line moves every view above the bar, so the
	     notes and canvas shift under the user's pointer when the save label changes
	     length, for example in French. Long text truncates and keeps its full value
	     in the accessible name and in the title. -->
	<footer
		id="app-statusbar"
		class="flex min-h-6 flex-shrink-0 flex-nowrap items-center justify-between gap-3 overflow-hidden
		       border-t border-border bg-bg px-3 font-mono text-[11px] text-fg-muted"
	>
		{#if kind === 'note'}<div
				class="hidden min-w-0 flex-nowrap items-center gap-3 overflow-hidden sm:flex"
				data-testid="document-stats"
			>
				{#if selectionStats}
					<span class="text-accent" data-testid="selection-stats">{t('statusBar.selection')}</span>
					<span>{t('statusBar.words', { n: selectionStats.words })}</span>
					<span class="text-fg-dim/60">·</span>
					<span>{t('statusBar.chars', { n: selectionStats.chars })}</span>
					<span class="hidden sm:inline text-fg-dim/60">·</span>
					<span class="hidden sm:inline">{t('statusBar.lines', { n: selectionStats.lines })}</span>
				{:else if stats}
					<span>{t('statusBar.words', { n: stats.words })}</span>
					<span class="text-fg-dim/60">·</span>
					<span>{t('statusBar.chars', { n: stats.chars })}</span>
					<span class="hidden sm:inline text-fg-dim/60">·</span>
					<span class="hidden sm:inline">{t('statusBar.lines', { n: stats.lines })}</span>
					<span class="hidden md:inline text-fg-dim/60">·</span>
					<span class="hidden md:inline">
						{t('statusBar.readMinutes', { n: stats.readMinutes })}
					</span>
				{:else}
					<span aria-busy={!loadFailed} data-testid={loadFailed ? 'stats-load-error' : undefined}>
						{t(loadFailed ? 'panels.loadFailed' : 'diskLinks.loading')}
					</span>
				{/if}
			</div>{/if}
		<!-- §B3.2 - Ephemeral "saving" state during the debounce + IDB write.
		     Without this, the "saved Xs ago" label only moves every 10 s
		     (setInterval), with no feedback that typing has been saved. -->
		<div class="flex min-w-0 flex-nowrap items-center gap-2 overflow-hidden">
			{#if backupDue && onOpenSettings && filesStore.library.some((file) => file.contentDeferred || file.content.trim())}
				<button
					class="min-w-0 truncate text-accent underline"
					title={t('statusBar.backupDue')}
					onclick={() => {
						backupDue = false;
						onOpenSettings?.();
					}}
				>
					{t('statusBar.backupDue')}
				</button>
				<button
					class="shrink-0 px-1 text-fg-muted"
					onclick={dismissReminder}
					aria-label={t('statusBar.dismissReminder')}
				>
					×
				</button>
			{/if}
			{#if filesStore.active?.linkedToDisk}<span
					class="hidden min-w-0 truncate text-fg-muted lg:inline"
					title={t('statusBar.diskManual')}
				>
					{t('statusBar.diskManual')}
				</span>{/if}
			{#if filesStore.saveErrorIds.length > 0}
				<span role="status" class="min-w-0 truncate text-danger" title={t('statusBar.saveFailed')}>
					{t('statusBar.saveFailed')}
				</span>
				<button class="ml-2 shrink-0 underline text-danger" onclick={() => void retrySave()}>
					{t('statusBar.retrySave')}
				</button>
			{:else if filesStore.hasPendingSave}
				<span class="min-w-0 truncate text-accent" aria-live="off" title={t('statusBar.saving')}>
					{t('statusBar.saving')}
				</span>
			{:else}
				<span
					class="shrink-0 truncate"
					data-testid="save-state"
					title={t('statusBar.local', { state: saveLabel() })}
				>
					{t('statusBar.local', {
						state: saveLabel()
					})}
				</span>
			{/if}
		</div>
	</footer>
{/if}
