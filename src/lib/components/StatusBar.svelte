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
	import { isDiskOrigin, storageSentenceKey } from '#lib/storage-status.js';
	import { offlineState } from '#lib/ui/offline.svelte.js';
	import { Archive, X } from '@lucide/svelte';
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
	const offlineLabel = $derived(
		t(
			offlineState.status === 'ready'
				? 'pwa.ready'
				: offlineState.status === 'preparing'
					? 'pwa.preparing'
					: 'pwa.unavailable'
		)
	);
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

	const status = $derived(filesStore.active ? filesStore.storageStatus(filesStore.active) : null);
	const stateText = $derived(status ? t(storageSentenceKey(status), { state: saveLabel() }) : '');
	/** A failure of another document names it: the top bar shows the active one. */
	const saveErrorText = $derived.by(() => {
		if (status?.sync === 'error') return t('statusBar.saveFailed');
		const other = filesStore.saveErrorIds[0];
		if (!other) return '';
		const name = filesStore.library.find((file) => file.id === other)?.name ?? '';
		return t('statusBar.otherSaveFailed', { name });
	});
</script>

{#if filesStore.active || filesStore.saveErrorIds.length > 0}
	<!-- Status bar (op/shell.jsx StatusBar): 28 high, Chrome, hairline top, px 12,
	     gap 16, mono 12 uppercase micro labels. One line always. A wrapped second
	     line moves every view above the bar, so the notes and canvas shift under
	     the user's pointer when the save label changes length, for example in
	     French. Long text truncates and keeps its full value in the accessible
	     name and in the title. -->
	<footer
		id="app-statusbar"
		class="mdsh-statusbar flex flex-shrink-0 flex-nowrap items-center justify-between overflow-hidden"
	>
		{#if kind === 'note'}<div
				class="mdsh-status-group hidden min-w-0 flex-nowrap items-center overflow-hidden sm:flex"
				data-testid="document-stats"
			>
				{#if selectionStats}
					<span class="text-accent" data-testid="selection-stats">{t('statusBar.selection')}</span>
					<span>{t('statusBar.words', { n: selectionStats.words })}</span>
					<span>{t('statusBar.chars', { n: selectionStats.chars })}</span>
					<span class="hidden sm:inline">{t('statusBar.lines', { n: selectionStats.lines })}</span>
				{:else if stats}
					<span>{t('statusBar.words', { n: stats.words })}</span>
					<span>{t('statusBar.chars', { n: stats.chars })}</span>
					<span class="hidden sm:inline">{t('statusBar.lines', { n: stats.lines })}</span>
					<span class="mdsh-status-read hidden md:inline">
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
		<div
			class="mdsh-status-group mdsh-status-end ml-auto flex flex-nowrap items-center overflow-hidden"
		>
			{#if backupDue && onOpenSettings && filesStore.library.some((file) => file.contentDeferred || file.content.trim())}
				<span class="mdsh-backup-reminder">
					<!-- The icon is part of the button, so the button keeps a visible
					     sign when its label truncates to nothing on a narrow bar. -->
					<button
						class="mdsh-backup-open min-w-0 truncate"
						title={t('statusBar.backupDue')}
						onclick={() => {
							backupDue = false;
							onOpenSettings?.();
						}}
					>
						<Archive size={16} aria-hidden="true" class="mdsh-backup-icon text-accent" />
						{t('statusBar.backupDue')}
					</button>
					<button
						class="mdsh-backup-dismiss ui-icon-btn"
						onclick={dismissReminder}
						aria-label={t('statusBar.dismissReminder')}
						title={t('statusBar.dismissReminder')}
					>
						<X size={16} aria-hidden="true" />
					</button>
				</span>
			{/if}
			<!-- Decision D4: the offline status moves from the top bar to here.
			     It never leaves the page: see .mdsh-local-indicator below. -->
			<span class="mdsh-local-indicator min-w-0 truncate" role="status" title={offlineLabel}>
				{offlineLabel}
			</span>
			{#if saveErrorText}
				<span role="status" class="min-w-0 truncate text-danger" title={saveErrorText}>
					{saveErrorText}
				</span>
				<button
					class="shrink-0 font-medium text-danger underline underline-offset-2"
					onclick={() => void retrySave()}
				>
					{t('statusBar.retrySave')}
				</button>
			{:else if status?.sync === 'saving'}
				<span class="min-w-0 truncate" aria-live="off" title={t('statusBar.saving')}>
					{t('statusBar.saving')}
				</span>
			{:else if status}
				<span
					class="shrink-0 truncate"
					class:text-danger={status.sync === 'conflict' || status.sync === 'broken'}
					data-testid="save-state"
					title={isDiskOrigin(status) ? `${stateText}. ${t('statusBar.diskManual')}` : stateText}
				>
					{stateText}
				</span>
			{/if}
		</div>
	</footer>
{:else}
	<!-- Review A2: the status bar needs a document, so the start view keeps
	     the offline state in a live region. The frames show no offline line
	     on the start view. -->
	<p class="sr-only" role="status" data-testid="offline-status">
		{offlineLabel}
	</p>
{/if}

<style>
	.mdsh-statusbar {
		gap: 16px;
		min-height: var(--statusbar-h, 28px);
		padding: 0 12px;
		border-top: 1px solid var(--color-line);
		background: var(--color-chrome);
		color: var(--color-dim);
		font-family: var(--font-mono);
		font-size: 12px;
		letter-spacing: 0.4px;
		text-transform: uppercase;
		font-variant-numeric: tabular-nums;
	}
	.mdsh-status-group {
		gap: 16px;
		white-space: nowrap;
	}
	/* Priority on a narrow bar: the counts give way first. The disk and save
	   states never truncate (op/screens/desktop/disk-save-failed.jsx). In the
	   end group the backup label truncates to a floor, then the offline state
	   truncates to a floor. The offline state never hides: 3.1.0
	   showed it in every window of 1000 px or more, and a hidden status is not
	   announced either. */
	.mdsh-statusbar {
		container: statusbar / inline-size;
	}
	/* The counts take the shrink first. The end group can then shrink too,
	   so on a phone the backup label truncates and the save state stays. */
	.mdsh-status-group:not(.mdsh-status-end) {
		flex-shrink: 1000;
	}
	.mdsh-status-end {
		flex: 0 1 auto;
		min-width: 0;
	}
	/* From 1000 px the backup reminder takes the end-group shrink first: its
	   label truncates to 4ch, and the icon and close button stay. The offline
	   text then truncates to 10ch and keeps its full text in the title. The
	   save state never truncates. The factors are 1000 and 1, not 1 and a
	   fraction: when the free factors add up to less than 1, flex layout
	   shrinks by only that part of the overflow and the save state clips.
	   52 px is the icon, the close button and the two gaps. */
	@media (min-width: 1000px) {
		.mdsh-local-indicator {
			flex: 0 1 auto;
			min-width: 10ch;
		}
		.mdsh-status-end .mdsh-backup-reminder {
			flex-shrink: 1000;
			min-width: calc(52px + 4ch);
		}
	}
	/* The floors give way on narrow bars, so the save state never clips. The
	   widths are the bar content box. A 1024 px window with the sidebar and
	   the Contents column gives 416 px: the label can close up there, and the
	   icon, the close button and 10ch of offline text stay. Under 400 px no
	   floor is left. */
	@container statusbar (max-width: 479px) {
		.mdsh-status-end .mdsh-backup-reminder {
			min-width: 52px;
		}
	}
	@container statusbar (max-width: 399px) {
		.mdsh-local-indicator,
		.mdsh-status-end .mdsh-backup-reminder {
			min-width: 0;
		}
	}
	/* Below 1000 px the phone and tablet bars keep their decided layout and do
	   not show the offline state. It stays in the page, out of view, so the
	   live region is still announced. */
	@media (max-width: 999.98px) {
		.mdsh-local-indicator {
			position: absolute;
			width: 1px;
			height: 1px;
			margin: -1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
	}
	@container statusbar (max-width: 899px) {
		.mdsh-status-read {
			display: none;
		}
		/* On a tablet bar the backup label shortens, so the counts stay whole
		   (op/screens/tablet/palette.jsx). */
		.mdsh-backup-open {
			max-width: 12ch;
		}
	}
	/* From 560 px the counts, the shortest reminder (icon and close button)
	   and the save state fit together, so the counts keep their width and the
	   backup label truncates. Below 560 px the phone rule above stays: the
	   counts shrink first, so the end group never clips the save state. */
	@container statusbar (min-width: 560px) and (max-width: 899px) {
		.mdsh-status-group:not(.mdsh-status-end) {
			flex-shrink: 0;
		}
	}
	.mdsh-statusbar button {
		border: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		letter-spacing: inherit;
		text-transform: inherit;
	}
	.mdsh-backup-reminder {
		display: inline-flex;
		flex: 0 1 auto;
		min-width: 0;
		align-items: center;
		gap: 6px;
	}
	.mdsh-backup-open {
		min-width: 16px;
		color: var(--color-ink);
	}
	.mdsh-backup-open :global(.mdsh-backup-icon) {
		display: inline-block;
		margin-right: 6px;
		vertical-align: -3px;
	}
	.mdsh-backup-open:hover {
		text-decoration: underline;
	}
	.mdsh-statusbar .mdsh-backup-dismiss {
		width: 24px;
		height: 24px;
		color: var(--color-dim);
	}
	.mdsh-local-indicator::before {
		display: none;
	}
</style>
