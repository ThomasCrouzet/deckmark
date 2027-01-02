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
	const counted = $derived(selectionStats ?? stats);
	const counts = $derived(
		counted
			? [
					t('statusBar.words', { n: counted.words }),
					t('statusBar.chars', { n: counted.chars }),
					t('statusBar.lines', { n: counted.lines }),
					...(stats && !selectionStats
						? [t('statusBar.readMinutes', { n: stats.readMinutes })]
						: [])
				]
			: []
	);
</script>

<!-- A state text, in two parts. The second part (the save age, the name of
     another document) hides whole on a narrow bar. The title has a long name. -->
{#snippet state(text: string, start: string)}
	{@const rest = text.slice(start.length)}
	{start}<span class="mdsh-status-detail">{rest.length > 28 ? rest.slice(0, 27) + '…' : rest}</span>
{/snippet}

{#if filesStore.active || filesStore.saveErrorIds.length > 0}
	<!-- Status bar (op/shell.jsx StatusBar): 28 high, Chrome, hairline top, px 12,
	     gap 16, mono 12 uppercase micro labels. One line always. A wrapped second
	     line moves every view above the bar, so the notes and canvas shift under
	     the user's pointer when the save label changes length, for example in
	     French. An item that does not fit hides whole (see the styles). The title
	     of the bar keeps the counts and the offline state. -->
	<footer
		id="app-statusbar"
		class="mdsh-statusbar flex flex-shrink-0 items-center"
		title={[...(kind === 'note' ? counts : []), offlineLabel].join(' · ')}
	>
		{#if kind === 'note'}<div class="mdsh-status-group" data-testid="document-stats">
				{#if selectionStats}
					<span class="text-accent" data-testid="selection-stats">{t('statusBar.selection')}</span>
				{/if}
				{#each counts as count, index (index)}
					<span>{count}</span>
				{:else}
					<span aria-busy={!loadFailed} data-testid={loadFailed ? 'stats-load-error' : undefined}>
						{t(loadFailed ? 'panels.loadFailed' : 'diskLinks.loading')}
					</span>
				{/each}
			</div>{/if}
		<!-- §B3.2 - Ephemeral "saving" state during the debounce + IDB write.
		     Without this, the "saved Xs ago" label only moves every 10 s
		     (setInterval), with no feedback that typing has been saved. -->
		<div class="mdsh-status-group mdsh-status-end">
			{#if backupDue && onOpenSettings && filesStore.library.some((file) => file.contentDeferred || file.content.trim())}
				<span class="mdsh-backup-reminder">
					<!-- The icon stays when a narrow bar hides the label. -->
					<button
						class="mdsh-backup-open"
						title={t('statusBar.backupDue')}
						onclick={() => {
							backupDue = false;
							onOpenSettings?.();
						}}
					>
						<Archive size={16} aria-hidden="true" class="text-accent" />
						<span class="mdsh-status-label">{t('statusBar.backupDue')}</span>
					</button>
					<button
						class="mdsh-backup-dismiss"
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
			<span class="mdsh-local-indicator" role="status" title={offlineLabel}>{offlineLabel}</span>
			{#if saveErrorText}
				<span role="status" class="mdsh-status-state text-danger" title={saveErrorText}>
					{@render state(saveErrorText, t('statusBar.saveFailed'))}
				</span>
				<button
					class="mdsh-status-retry font-medium text-danger"
					title={t('statusBar.retrySave')}
					onclick={() => void retrySave()}
				>
					<span class="mdsh-status-retry-icon" aria-hidden="true">↻</span>
					<span class="mdsh-status-label underline underline-offset-2">
						{t('statusBar.retrySave')}
					</span>
				</button>
			{:else if status?.sync === 'saving'}
				<span class="mdsh-status-state is-saving" aria-live="off">{t('statusBar.saving')}</span>
			{:else if status}
				<span
					class="mdsh-status-state"
					class:text-danger={status.sync === 'conflict' || status.sync === 'broken'}
					data-testid="save-state"
					title={isDiskOrigin(status) ? `${stateText}. ${t('statusBar.diskManual')}` : stateText}
				>
					{@render state(stateText, t(storageSentenceKey(status), { state: t('stats.saved') }))}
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
		container: statusbar / inline-size;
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
	/* Priority on a narrow bar (issue #1046). Each group shows one line of a
	   wrapping row, so an item that does not fit goes to a hidden line whole.
	   No text is cut, and a screen reader still reads the hidden items. In the
	   end group the order is: save state, backup reminder, offline state. The
	   counts use the space that is left, the word count first. */
	.mdsh-status-group {
		display: flex;
		flex: 1 1 0;
		flex-wrap: wrap;
		align-content: flex-start;
		align-items: center;
		gap: 16px;
		min-width: 0;
		height: 24px;
		overflow: clip;
		line-height: 24px;
		white-space: nowrap;
	}
	/* The first item of a row never wraps. This one has no width, so the word
	   count can wrap. Its height keeps the second line out of view. */
	.mdsh-status-group:not(.mdsh-status-end)::before {
		content: '';
		height: 24px;
		margin-right: -16px;
	}
	.mdsh-status-end {
		flex: 0 1 auto;
		flex-direction: row-reverse;
		margin-left: auto;
	}
	.mdsh-status-state {
		order: -1;
	}
	.mdsh-status-retry {
		order: -2;
	}
	.mdsh-status-retry-icon {
		font-size: 16px;
		line-height: 1;
	}
	/* "saving..." keeps the width of the saved text, so the other items do not
	   come and go while the user types. */
	.is-saving {
		min-width: 28ch;
		text-align: end;
	}
	/* The widths are for the French texts, the longest ones. */
	@container statusbar (max-width: 959px) {
		.mdsh-status-state[role='status'] .mdsh-status-detail {
			display: none;
		}
	}
	@container statusbar (max-width: 899px) {
		.mdsh-status-detail {
			display: none;
		}
	}
	@container statusbar (max-width: 739px) {
		.mdsh-backup-open .mdsh-status-label {
			display: none;
		}
	}
	@container statusbar (max-width: 499px) {
		.mdsh-status-label {
			display: none;
		}
	}
	/* 200 percent zoom of a phone: the save state wraps and the bar grows. */
	@container statusbar (max-width: 299px) {
		.mdsh-status-group:not(.mdsh-status-end) {
			display: none;
		}
		.mdsh-status-end {
			height: auto;
			white-space: normal;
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
	/* WCAG 2.5.8: 24 x 24 px. Touch devices get 44 px (app.css). */
	.mdsh-statusbar button {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		gap: 6px;
		min-width: 24px;
		height: 24px;
		padding: 0 4px;
		border: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		letter-spacing: inherit;
		text-transform: inherit;
	}
	.mdsh-statusbar button:hover {
		background: var(--color-hover);
	}
	/* The group clips, so the focus ring is inside the button. */
	.mdsh-statusbar button:focus-visible {
		outline-offset: -2px;
	}
	:global(:root[data-touch-capable='true']) .mdsh-status-end:has(button) {
		height: 44px;
	}
	.mdsh-backup-reminder {
		display: inline-flex;
		flex: none;
	}
	.mdsh-statusbar .mdsh-backup-open {
		color: var(--color-ink);
	}
	.mdsh-statusbar .mdsh-status-retry {
		color: var(--color-danger);
	}
	.mdsh-local-indicator::before {
		display: none;
	}
</style>
