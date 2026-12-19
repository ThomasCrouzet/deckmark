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
	import { History, X, RotateCcw } from '@lucide/svelte';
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
		class="fixed inset-0 z-[var(--z-dialog)] flex items-start justify-center bg-black/60 px-4 pb-4 backdrop-blur-sm
		       pt-[max(env(safe-area-inset-top),8vh)]"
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
		<div
			class="mdsh-dialog-panel flex h-[80vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-border
			       bg-raised shadow-2xl animate-fade-in"
		>
			<header class="flex items-center gap-2 border-b border-border px-4 py-2.5">
				<History size={16} class="text-fg-dim" aria-hidden="true" />
				<h2 id="history-title" class="flex-1 text-sm font-medium text-fg">
					{t('versionHistory.title')}
					{#if filesStore.active}<span class="text-fg-dim">- {filesStore.active.name}</span>{/if}
				</h2>
				<button
					bind:this={closeButton}
					class="rounded p-1 text-fg-dim transition hover:bg-hover hover:text-fg"
					onclick={onClose}
					aria-label={t('versionHistory.close')}
				>
					<X size={14} />
				</button>
			</header>

			{#if !filesStore.active}
				<p class="px-4 py-8 text-center text-sm text-fg-dim">{t('versionHistory.noFileOpen')}</p>
			{:else if loading}
				<p class="px-4 py-8 text-center text-sm text-fg-dim">{t('versionHistory.loading')}</p>
			{:else if versions.length === 0}
				<p class="px-4 py-8 text-center text-sm text-fg-dim">
					{t('versionHistory.empty')}
				</p>
			{:else}
				<div class="flex min-h-0 flex-1 flex-col sm:flex-row">
					<!-- Version list -->
					<ul
						class="max-h-32 w-full sm:max-h-none sm:w-56 shrink-0 overflow-y-auto border-b sm:border-r border-border py-1"
						aria-label={t('versionHistory.availableVersions')}
					>
						{#each versions as v, i (v.id)}
							<li>
								<button
									class="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left text-sm transition"
									class:bg-selected={v.id === selectedId}
									class:text-fg={v.id === selectedId}
									class:text-fg-muted={v.id !== selectedId}
									onclick={() => (selectedId = v.id)}
									aria-current={v.id === selectedId}
								>
									<span>{formatSaveAge(v.createdAt)}</span>
									<span class="text-xs text-fg-dim">
										{i === 0
											? t('versionHistory.mostRecent')
											: t('versionHistory.versionLabel', { n: versions.length - i })}
									</span>
								</button>
							</li>
						{/each}
					</ul>

					<!-- Preview of the selected version -->
					<div class="flex min-h-0 min-w-0 flex-1 flex-col">
						{#if selected}
							<div class="min-h-0 flex-1 overflow-auto p-3">
								{#if contentLoading}
									<p class="text-sm text-fg-muted">{t('versionHistory.loading')}</p>
								{:else if missingVersion}
									<div class="flex flex-col items-start gap-2">
										<p role="status" data-testid="history-missing" class="text-sm text-fg-muted">
											{t('versionHistory.missing')}
										</p>
										<button
											type="button"
											data-testid="history-refresh"
											class="rounded-md border border-border px-2 py-1 text-xs text-fg-muted transition hover:bg-hover hover:text-fg"
											onclick={() => void refreshVersions()}
										>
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
							</div>
						{/if}
					</div>
				</div>

				<footer class="flex items-center justify-between gap-2 border-t border-border px-3 py-2">
					<span class="text-xs text-fg-dim">
						{t('versionHistory.kept', { n: versions.length })}
					</span>
					<button
						class="flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs text-fg-muted transition hover:bg-hover hover:text-fg disabled:opacity-40"
						onclick={() => void handleRestore()}
						disabled={!selected || missingVersion}
					>
						<RotateCcw size={13} aria-hidden="true" />
						<span>{t('versionHistory.restoreThisVersion')}</span>
					</button>
				</footer>
			{/if}
		</div>
	</div>
{/if}
