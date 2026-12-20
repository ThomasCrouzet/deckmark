<script lang="ts">
	// §2.4 - Version history panel for the active file.
	//
	// Lists the timestamped snapshots (db.versions), shows a preview of a selected
	// version's content with a bounded line diff, and allows a safe restore.
	// All local (Dexie), no network.

	import { tick } from 'svelte';
	import { browser } from '$app/env';
	import { t } from '#lib/i18n/index.js';
	import { focusTrap } from '#lib/a11y/focusTrap.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { promptStore } from '#lib/prompt.svelte.js';
	import { notify } from '#lib/notify.svelte.js';
	import { reportError } from '#lib/report.js';
	import { formatSaveAge, reportPersistenceError } from '#lib/storage.js';
	import { getVersion, listVersionSummaries, type VersionSummary } from '#lib/version-history.js';
	import { History, RefreshCw, RotateCcw, X } from '@lucide/svelte';
	import DiffView from './DiffView.svelte';

	interface Props {
		open: boolean;
		onClose: () => void;
	}

	let { open, onClose }: Props = $props();

	let versions = $state<VersionSummary[]>([]);
	let selectedContent = $state('');
	let contentLoading = $state(false);
	let loading = $state(true);
	let selectedId = $state<string | null>(null);
	let refreshRevision = $state(0);
	let loadedId = $state<string | null>(null);
	let missingVersion = $state(false);
	let closeButton: HTMLButtonElement | null = $state(null);

	const selected = $derived(versions.find((v) => v.id === selectedId) ?? null);
	const currentContent = $derived(filesStore.active?.content ?? '');

	$effect(() => {
		if (!open || !browser) return;
		let cancelled = false;
		loading = true;
		missingVersion = false;
		const id = filesStore.active?.id;
		loadedId = id ?? null;
		if (!id) {
			versions = [];
			selectedId = null;
			loading = false;
			return;
		}
		void listVersionSummaries(id)
			.then((rows) => {
				if (cancelled || filesStore.activeId !== id) return;
				versions = rows;
				selectedId = rows[0]?.id ?? null;
				loading = false;
				tick().then(() => {
					if (!cancelled) closeButton?.focus();
				});
			})
			.catch((err) => {
				if (cancelled) return;
				// Without this .catch, an IDB failure left the "Loading..." spinner
				// frozen indefinitely. We exit the loading state and notify.
				versions = [];
				loading = false;
				reportError('load version history', err, {
					notifyUser: t('versionHistory.loadError')
				});
				tick().then(() => {
					if (!cancelled) closeButton?.focus();
				});
			});
		return () => {
			cancelled = true;
		};
	});

	$effect(() => {
		const requestedId = selectedId;
		void refreshRevision;
		if (!open || !browser || !requestedId) {
			selectedContent = '';
			contentLoading = false;
			missingVersion = false;
			return;
		}
		let cancelled = false;
		contentLoading = true;
		missingVersion = false;
		void getVersion(requestedId)
			.then((row) => {
				if (cancelled || selectedId !== requestedId) return;
				contentLoading = false;
				// A current read without a row is a missing version, not a stale
				// request. Settle the preview and offer the refresh control.
				if (!row) {
					selectedContent = '';
					missingVersion = true;
					return;
				}
				selectedContent = row.content;
			})
			.catch((err) => {
				if (cancelled || selectedId !== requestedId) return;
				selectedContent = '';
				contentLoading = false;
				reportError('load version body', err, {
					notifyUser: t('versionHistory.loadError')
				});
			});
		return () => {
			cancelled = true;
		};
	});

	/** Rebuilds the summary list after a missing row and selects a usable one. */
	async function refreshVersions(): Promise<void> {
		const targetId = loadedId;
		if (!targetId) return;
		loading = true;
		try {
			const rows = await listVersionSummaries(targetId);
			if (filesStore.activeId !== targetId) return;
			versions = rows;
			if (!rows.some((version) => version.id === selectedId)) {
				selectedId = rows[0]?.id ?? null;
				if (!selectedId) {
					selectedContent = '';
					contentLoading = false;
					missingVersion = false;
				}
			} else if (missingVersion) {
				refreshRevision += 1;
			}
		} catch (err) {
			reportError('load version history', err, {
				notifyUser: t('versionHistory.loadError')
			});
		} finally {
			loading = false;
		}
	}

	async function handleRestore(): Promise<void> {
		const v = selected;
		const targetId = loadedId;
		if (!v || !targetId || filesStore.activeId !== targetId) {
			notify.error(t('versionHistory.staleDocument'));
			return;
		}
		const version = await getVersion(v.id);
		if (!version || version.draftId !== targetId) {
			notify.error(t('versionHistory.staleDocument'));
			return;
		}
		const ok = await promptStore.confirm({
			title: t('versionHistory.restoreConfirmTitle'),
			message: t('versionHistory.restoreConfirmMessage'),
			confirmLabel: t('versionHistory.restore')
		});
		if (!ok) return;
		if (filesStore.activeId !== targetId || selected?.id !== v.id) {
			notify.error(t('versionHistory.staleDocument'));
			return;
		}
		try {
			const restored = await filesStore.restoreVersion(targetId, version.content);
			if (!restored) return;
			notify.success(t('versionHistory.restored'));
			onClose();
		} catch (error) {
			reportPersistenceError(error, 'save');
		}
	}
</script>

{#if open}
	<div
		class="history-backdrop"
		style:padding-left="max(env(safe-area-inset-left), 1rem)"
		style:padding-right="max(env(safe-area-inset-right), 1rem)"
		onclick={(e) => {
			if (e.target === e.currentTarget) onClose();
		}}
		onkeydown={(e) => {
			if (isClosingEscape(e)) onClose();
		}}
		inert={promptStore.open}
		aria-hidden={promptStore.open ? 'true' : undefined}
		role="dialog"
		aria-modal="true"
		aria-labelledby="history-title"
		tabindex="-1"
		use:focusTrap
	>
		<div class="mdsh-dialog-panel history-panel animate-fade-in">
			<header class="ui-dialog-head history-head">
				<History class="history-icon" aria-hidden="true" />
				<h2 id="history-title" class="ui-dialog-title history-title">
					{t('versionHistory.title')}
					{#if filesStore.active}<span class="history-file">{filesStore.active.name}</span>{/if}
				</h2>
				<button
					bind:this={closeButton}
					type="button"
					class="ui-icon-btn history-close"
					onclick={onClose}
					aria-label={t('versionHistory.close')}
				>
					<X aria-hidden="true" />
				</button>
			</header>

			{#if !filesStore.active}
				<p class="history-state">{t('versionHistory.noFileOpen')}</p>
			{:else if loading}
				<p class="history-state">{t('versionHistory.loading')}</p>
			{:else if versions.length === 0}
				<p class="history-state">
					{t('versionHistory.empty')}
				</p>
			{:else}
				<div class="history-main">
					<!-- Version list -->
					<div class="history-list">
						<h3 id="history-list-title" class="ui-group-title history-list-title">
							{t('versionHistory.availableVersions')}
						</h3>
						<ul aria-labelledby="history-list-title">
							{#each versions as v, i (v.id)}
								<li>
									<button
										type="button"
										class="history-version"
										class:is-selected={v.id === selectedId}
										onclick={() => (selectedId = v.id)}
										aria-current={v.id === selectedId}
									>
										<History class="history-version-icon" aria-hidden="true" />
										<span class="history-version-text">
											<span class="history-age">{formatSaveAge(v.createdAt)}</span>
											<span class="history-label">
												{i === 0
													? t('versionHistory.mostRecent')
													: t('versionHistory.versionLabel', { n: versions.length - i })}
											</span>
										</span>
									</button>
								</li>
							{/each}
						</ul>
					</div>

					<!-- Preview of the selected version -->
					<div class="history-preview">
						{#if selected}
							{#if contentLoading}
								<p class="history-note">{t('versionHistory.loading')}</p>
							{:else if missingVersion}
								<div class="history-missing">
									<p role="status" data-testid="history-missing" class="history-note">
										{t('versionHistory.missing')}
									</p>
									<button
										type="button"
										data-testid="history-refresh"
										class="ui-btn"
										onclick={() => void refreshVersions()}
									>
										<RefreshCw aria-hidden="true" />
										{t('versionHistory.refresh')}
									</button>
								</div>
							{:else}
								<DiffView
									before={currentContent}
									after={selectedContent}
									ariaLabel={`${t('versionHistory.preview')} ${t('versionHistory.vsCurrent')}`}
									maxHeight="55vh"
								/>
							{/if}
						{/if}
					</div>

					<footer class="history-footer">
						<span class="history-kept">
							{t('versionHistory.kept', { n: versions.length })}
						</span>
						<button
							type="button"
							class="ui-btn ui-btn--primary history-restore"
							onclick={() => void handleRestore()}
							disabled={!selected || missingVersion}
						>
							<RotateCcw aria-hidden="true" />
							<span>{t('versionHistory.restoreThisVersion')}</span>
						</button>
					</footer>
				</div>
			{/if}
		</div>
	</div>
{/if}

<style>
	/* DeckMark 4 Version history (op/screens/panels/history.jsx). The product
	   dialog keeps the list and the preview side by side: the list column is
	   the frame's inspector (Chrome, 40 px rows, Selected row, the kept count
	   and the primary Restore button under it), the preview is the frame's
	   main area with the line comparison. Phone: op/screens/phone/history-diff.jsx
	   (a full screen page). Tablet: op/screens/tablet/history-diff.jsx. */
	.history-backdrop {
		position: fixed;
		inset: 0;
		z-index: var(--z-dialog);
		display: flex;
		align-items: flex-start;
		justify-content: center;
		padding-top: max(env(safe-area-inset-top), 8vh);
		padding-bottom: 1rem;
		background: var(--color-scrim);
	}
	.history-panel {
		display: flex;
		width: 100%;
		max-width: 1040px;
		height: 80vh;
		flex-direction: column;
		overflow: hidden;
	}
	.history-head {
		flex: none;
		padding-bottom: 12px;
		border-bottom: 1px solid var(--color-line);
	}
	.history-head :global(.history-icon) {
		flex: none;
		width: 16px;
		height: 16px;
		color: var(--color-muted);
	}
	.history-title {
		display: flex;
		min-width: 0;
		flex-wrap: wrap;
		align-items: baseline;
		column-gap: 8px;
	}
	.history-file {
		min-width: 0;
		overflow: hidden;
		color: var(--color-muted);
		font-size: 14px;
		font-weight: 400;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.history-state {
		margin: 0;
		padding: 32px 20px;
		color: var(--color-dim);
		font-size: 13px;
		text-align: center;
	}
	.history-main {
		display: grid;
		min-height: 0;
		flex: 1;
		grid-template-columns: 280px minmax(0, 1fr);
		grid-template-rows: minmax(0, 1fr) auto;
		grid-template-areas:
			'list preview'
			'footer preview';
	}
	.history-list {
		grid-area: list;
		min-height: 0;
		overflow-y: auto;
		padding: 8px;
		border-right: 1px solid var(--color-line);
		background: var(--color-chrome);
	}
	.history-list-title {
		margin: 0;
	}
	.history-list ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.history-version {
		display: flex;
		width: 100%;
		min-height: 40px;
		align-items: center;
		gap: 8px;
		padding: 0 10px;
		border: 0;
		border-radius: var(--radius-control);
		background: transparent;
		color: var(--color-muted);
		text-align: start;
	}
	.history-version:hover {
		background: var(--color-hover);
	}
	.history-version.is-selected {
		background: var(--color-selected);
		color: var(--color-ink);
	}
	.history-version:focus-visible {
		outline-offset: -2px;
	}
	.history-version :global(.history-version-icon) {
		display: none;
	}
	.history-version-text {
		display: flex;
		min-width: 0;
		flex: 1;
		align-items: center;
		gap: 8px;
	}
	.history-age {
		min-width: 0;
		flex: 1;
		font-size: 13px;
	}
	.is-selected .history-age {
		font-weight: 500;
	}
	.history-label {
		flex: none;
		color: var(--color-dim);
		font-size: 12px;
	}
	.history-preview {
		grid-area: preview;
		min-height: 0;
		min-width: 0;
		overflow: auto;
		padding: 16px 20px 20px;
		background: var(--color-page);
	}
	.history-note {
		margin: 0;
		color: var(--color-muted);
		font-size: 13px;
	}
	.history-missing {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
	}
	.history-footer {
		grid-area: footer;
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 8px;
		padding: 12px;
		border-top: 1px solid var(--color-line);
		border-right: 1px solid var(--color-line);
		background: var(--color-chrome);
	}
	.history-kept {
		color: var(--color-dim);
		font-size: 12px;
	}
	.history-restore {
		width: 100%;
	}

	/* Touch rows: 48 px (op/screens/phone/_lib.jsx PRowT). */
	:global(:root[data-touch-capable='true']) .history-version {
		min-height: 48px;
	}
	:global(:root[data-touch-capable='true']) .history-age {
		font-size: 16px;
	}
	:global(:root[data-touch-capable='true']) .history-label {
		font-size: 13px;
	}

	/* Tablet (coarse pointer, 600 px and wider): a history icon and the label
	   under the time, one column below 1000 px, and a 68 px restore bar. */
	@media (min-width: 600px) {
		:global(:root[data-touch-capable='true']) .history-version {
			padding: 0 8px;
		}
		:global(:root[data-touch-capable='true']) .history-version :global(.history-version-icon) {
			display: block;
			flex: none;
			width: 20px;
			height: 20px;
			color: var(--color-muted);
		}
		:global(:root[data-touch-capable='true']) .history-version-text {
			flex-direction: column;
			align-items: flex-start;
			gap: 0;
		}
		:global(:root[data-touch-capable='true']) .history-version.is-selected .history-age {
			font-weight: 400;
		}
	}
	@media (min-width: 600px) and (max-width: 999.98px) {
		:global(:root[data-touch-capable='true']) .history-main {
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: auto minmax(0, 1fr) auto;
			grid-template-areas: 'list' 'preview' 'footer';
		}
		:global(:root[data-touch-capable='true']) .history-list {
			max-height: min(36dvh, 20rem);
			border-right: 0;
			border-bottom: 1px solid var(--color-line);
		}
		:global(:root[data-touch-capable='true']) .history-preview {
			padding: 8px;
		}
		:global(:root[data-touch-capable='true']) .history-footer {
			min-height: 68px;
			flex-direction: row;
			align-items: center;
			justify-content: space-between;
			border-right: 0;
		}
		:global(:root[data-touch-capable='true']) .history-restore {
			width: auto;
			min-width: 220px;
		}
	}

	/* Narrow fine pointer: the list stacks over the preview. */
	@media (max-width: 639.98px) {
		.history-main {
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: auto minmax(0, 1fr) auto;
			grid-template-areas: 'list' 'preview' 'footer';
		}
		.history-list {
			max-height: 9rem;
			border-right: 0;
			border-bottom: 1px solid var(--color-line);
		}
		.history-footer {
			flex-direction: row;
			align-items: center;
			justify-content: space-between;
			border-right: 0;
		}
		.history-restore {
			width: auto;
		}
	}

	/* Phone (coarse pointer below 600 px): a full screen page. The close button
	   is at the start of the top bar, the file name is a sub line, the version
	   rows are 48 px with a bottom hairline, and a 64 px restore bar sits above
	   the home area. */
	@media (max-width: 599.98px) {
		:global(:root[data-touch-capable='true']) .history-backdrop {
			padding: 0 !important;
		}
		:global(:root[data-touch-capable='true']) .history-panel {
			max-width: none;
			height: 100%;
			padding-top: var(--mdsh-safe-top);
			border: 0 !important;
			border-radius: 0 !important;
			box-shadow: none !important;
			background: var(--color-page);
		}
		:global(:root[data-touch-capable='true']) .history-head {
			min-height: 52px;
			gap: 2px;
			padding: 0 4px;
		}
		:global(:root[data-touch-capable='true']) .history-head :global(.history-icon) {
			display: none;
		}
		:global(:root[data-touch-capable='true']) .history-close {
			order: -1;
		}
		:global(:root[data-touch-capable='true']) .history-close :global(svg) {
			width: 20px;
			height: 20px;
		}
		:global(:root[data-touch-capable='true']) .history-title {
			flex-direction: column;
			align-items: flex-start;
			padding-left: 2px;
			font-size: 16px;
		}
		:global(:root[data-touch-capable='true']) .history-file {
			max-width: 100%;
			color: var(--color-dim);
			font-size: 12px;
		}
		:global(:root[data-touch-capable='true']) .history-list {
			max-height: min(36dvh, 15rem);
			padding: 0;
			background: var(--color-page);
		}
		:global(:root[data-touch-capable='true']) .history-list-title {
			display: none;
		}
		:global(:root[data-touch-capable='true']) .history-version {
			padding: 0 16px;
			border-radius: 0;
		}
		:global(:root[data-touch-capable='true']) .history-preview {
			padding: 0;
		}
		:global(:root[data-touch-capable='true']) .history-preview :global(.diff-view) {
			border: 0;
			border-radius: 0;
		}
		:global(:root[data-touch-capable='true']) .history-missing {
			padding: 16px;
		}
		:global(:root[data-touch-capable='true']) .history-footer {
			min-height: 64px;
			padding: 10px 16px calc(10px + var(--mdsh-safe-bottom));
		}
		:global(:root[data-touch-capable='true']) .history-kept {
			font-size: 13px;
		}
		:global(:root[data-touch-capable='true']) .history-restore {
			min-width: 0;
			flex: none;
		}
	}
</style>
