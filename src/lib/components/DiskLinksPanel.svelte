<script lang="ts">
	// §5.7 - "Disk links" panel: lists the FileSystemFileHandle entries persisted
	// in IDB (`mdsh-fs.handles`), with Verify / Unlink actions.
	//
	// Why: FSA handles are opaque on the UI side (a file may have been
	// moved/deleted on disk, or its permission revoked after a reload).
	// Until now the user had no way to view or clean up these links.
	//
	// SSR-safe: the component is used in a prerender=true page but only touches
	// the APIs (`navigator`, IDB, FSA) inside `onMount` or effects guarded by
	// `browser`. The lists stay empty on the SSR side.

	import { tick } from 'svelte';
	import LoadError from './LoadError.svelte';
	import { reportPersistenceError } from '#lib/storage.js';
	import { browser } from '$app/env';
	import { t } from '#lib/i18n/index.js';
	import { keyboardStore } from '#lib/ui/keyboard.svelte.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { notify } from '#lib/notify.svelte.js';
	import { listDiskLinks, checkHandle } from '#lib/fsa.js';
	import { isDiskLinkingAvailable } from '#lib/disk-linking.js';
	import { tauriCheckPath } from '#lib/disk-tauri.js';
	import { focusTrap } from '#lib/a11y/focusTrap.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { CircleCheck, CircleDashed, CircleX, RefreshCw, TriangleAlert, X } from '@lucide/svelte';

	interface Props {
		open: boolean;
		onClose: () => void;
	}

	let { open, onClose }: Props = $props();

	type LinkStatus = 'unknown' | 'ok' | 'permission-needed' | 'broken';

	interface DiskLink {
		id: string;
		kind: 'fsa' | 'path';
		handle?: FileSystemFileHandle;
		path?: string;
		// Display name: the file's name in the store, or link label as a
		// fallback (orphan case: draft deleted but handle still present). We also
		// expose `orphan` to style/warn.
		displayName: string;
		orphan: boolean;
		status: LinkStatus;
	}

	let entries = $state<DiskLink[]>([]);
	let loading = $state(false);
	let loadError = $state(false);
	let closeButton: HTMLButtonElement | null = $state(null);

	function findFileName(id: string, fallbackLabel: string): { name: string; orphan: boolean } {
		const f = filesStore.library.find((file) => file.id === id);
		if (f) return { name: f.name, orphan: false };
		if (fallbackLabel.length > 0) {
			return { name: fallbackLabel, orphan: true };
		}
		const short = id.length > 12 ? `${id.slice(0, 8)}…` : id;
		return { name: short, orphan: true };
	}

	async function refresh(): Promise<void> {
		if (!browser) return;
		loading = true;
		loadError = false;
		try {
			const raw = await listDiskLinks();
			entries = raw.map((entry) => {
				const meta = findFileName(entry.id, entry.label);
				if (entry.kind === 'path') {
					return {
						id: entry.id,
						kind: 'path' as const,
						path: entry.path,
						displayName: meta.name,
						orphan: meta.orphan,
						status: 'unknown' as const
					};
				}
				return {
					id: entry.id,
					kind: 'fsa' as const,
					handle: entry.handle,
					displayName: meta.name,
					orphan: meta.orphan,
					status: 'unknown' as const
				};
			});
		} catch (error) {
			loadError = true;
			reportPersistenceError(error, 'load');
		} finally {
			loading = false;
		}
	}

	async function verify(entry: DiskLink): Promise<void> {
		const idx = entries.findIndex((e) => e.id === entry.id);
		if (idx === -1) return;
		let status: LinkStatus = 'broken';
		if (entry.kind === 'path' && entry.path) {
			status = await tauriCheckPath(entry.path);
		} else if (entry.handle) {
			status = await checkHandle(entry.handle);
		}
		// Index-by-index mutation: we replace the entry so that Svelte 5 runes
		// observe the change (pushing a new status onto a copy would not
		// trigger reactivity on the original array).
		// invariant: idx !== -1 guarantees entries[idx] is defined.
		const existing = entries[idx]!;
		entries[idx] = { ...existing, status };
		// WCAG 4.1.3 - The per-row status is only an icon plus a static sr-only
		// label: without an announcement, a screen reader does not perceive the
		// result of clicking "Verify". We route it to the notify store (polite for
		// ok/info, assertive for a broken link).
		const message = t('diskLinks.statusMessage', {
			name: entry.displayName,
			status: statusLabel(status)
		});
		if (status === 'ok') notify.success(message);
		else if (status === 'broken') notify.error(message);
		else notify.info(message);
	}

	async function unlink(entry: DiskLink): Promise<void> {
		await filesStore.unlinkFromDisk(entry.id);
		// If the file was not in the store (orphan), filesStore.unlinkFromDisk
		// is a no-op on the state side - we still need to remove the handle from IDB.
		// We refresh the list to reflect the actual state.
		await refresh();
	}

	$effect(() => {
		if (open) {
			void refresh().then(() => {
				tick().then(() => closeButton?.focus());
			});
		}
	});

	function statusLabel(s: LinkStatus): string {
		switch (s) {
			case 'ok':
				return t('diskLinks.statusOk');
			case 'permission-needed':
				return t('diskLinks.statusPermissionNeeded');
			case 'broken':
				return t('diskLinks.statusBroken');
			default:
				return t('diskLinks.statusUnknown');
		}
	}
</script>

{#if open}
	<div
		class="fixed inset-0 z-[var(--z-dialog)] flex items-start justify-center bg-scrim px-4 pb-4
		       pt-[max(env(safe-area-inset-top),12vh)]"
		style:padding-left="max(env(safe-area-inset-left), 1rem)"
		style:padding-right="max(env(safe-area-inset-right), 1rem)"
		onclick={(e) => {
			if (e.target === e.currentTarget) onClose();
		}}
		onkeydown={(e) => {
			if (isClosingEscape(e)) onClose();
		}}
		role="dialog"
		aria-modal="true"
		aria-labelledby="disk-links-title"
		tabindex="-1"
		use:focusTrap
	>
		<div class="mdsh-dialog-panel links-panel animate-fade-in">
			<header class="links-head">
				<h2 id="disk-links-title" class="links-title">
					{t('diskLinks.title')}
				</h2>
				<button
					type="button"
					class="ui-btn"
					onclick={() => void refresh()}
					aria-label={t('diskLinks.refreshList')}
					disabled={loading}
				>
					<RefreshCw class={loading ? 'animate-spin' : ''} aria-hidden="true" />
					<span>{t('diskLinks.refresh')}</span>
				</button>
				<button
					type="button"
					bind:this={closeButton}
					class="ui-icon-btn"
					onclick={onClose}
					aria-label={t('diskLinks.close')}
				>
					<X aria-hidden="true" />
				</button>
			</header>

			<div class="links-body">
				{#if !isDiskLinkingAvailable()}
					<p class="links-empty">{t('diskLinks.notSupported')}</p>
				{:else if loadError}
					<LoadError onRetry={() => void refresh()} busy={loading} />
				{:else if loading && entries.length === 0}
					<p class="links-empty">{t('diskLinks.loading')}</p>
				{:else if entries.length === 0}
					<p class="links-empty">
						{keyboardStore.label('save')
							? t('diskLinks.empty', { shortcut: keyboardStore.label('save') ?? '' })
							: t('diskLinks.emptyNoShortcut')}
					</p>
				{:else}
					<ul class="links-list" aria-label={t('diskLinks.listLabel')}>
						{#each entries as entry (entry.id)}
							<li class="links-row" data-status={entry.status}>
								<span class="links-mark" aria-hidden="true">
									{#if entry.status === 'ok'}
										<CircleCheck />
									{:else if entry.status === 'permission-needed'}
										<TriangleAlert />
									{:else if entry.status === 'broken'}
										<CircleX />
									{:else}
										<CircleDashed />
									{/if}
								</span>
								<div class="links-name">
									<div class="truncate font-medium text-ink" title={entry.displayName}>
										{entry.displayName}
									</div>
									{#if entry.orphan}
										<div class="truncate text-xs text-dim">{t('diskLinks.orphan')}</div>
									{/if}
								</div>
								<span class="links-status">{statusLabel(entry.status)}</span>
								<div class="links-actions">
									<button
										type="button"
										class="ui-btn links-action"
										onclick={() => void verify(entry)}
										aria-label={t('diskLinks.verifyLink', { name: entry.displayName })}
									>
										{t('diskLinks.verify')}
									</button>
									<button
										type="button"
										class="ui-btn links-action"
										onclick={() => void unlink(entry)}
										aria-label={t('diskLinks.unlinkFile', { name: entry.displayName })}
									>
										{t('diskLinks.unlink')}
									</button>
								</div>
							</li>
						{/each}
					</ul>
				{/if}
			</div>

			<footer class="links-foot">
				<span>{t('diskLinks.count', { n: entries.length })}</span>
				<span class="links-legend">
					<CircleCheck class="text-success" aria-hidden="true" />{t('diskLinks.legendOk')}
				</span>
				<span class="links-legend">
					<TriangleAlert class="text-warning" aria-hidden="true" />{t('diskLinks.legendPermission')}
				</span>
				<span class="links-legend">
					<CircleX class="text-danger" aria-hidden="true" />{t('diskLinks.legendBroken')}
				</span>
			</footer>
		</div>
	</div>
{/if}

<style>
	/* Decision 5: Disk links stays a dialog. Its content takes the disk-links
	   frame (op/screens/desktop/disk-links.jsx): a 64 header, 48 rows with a
	   visible status column, and a 40 Chrome footer with the legend. */
	.links-panel {
		display: flex;
		flex-direction: column;
		width: 100%;
		max-width: 880px;
		overflow: hidden;
		background: var(--color-page);
		color: var(--color-ink);
	}
	.links-head {
		display: flex;
		flex: none;
		align-items: center;
		gap: 12px;
		min-height: 64px;
		padding: 8px 12px 8px 24px;
		border-bottom: 1px solid var(--color-line);
	}
	.links-title {
		flex: 1 1 auto;
		min-width: 0;
		font-size: var(--text-title);
		font-weight: 600;
		line-height: 1.25;
	}
	.links-body {
		max-height: 60vh;
		overflow-y: auto;
	}
	.links-empty {
		padding: 24px;
		color: var(--color-dim);
		font-size: var(--text-ui);
		text-align: center;
	}
	.links-list {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	/* Decision 7: the rows touch with a Line between them, as in 3.1.0. */
	.links-row {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 48px;
		padding: 6px 24px;
		border-bottom: 1px solid var(--color-line);
		font-size: var(--text-ui);
	}
	.links-mark {
		display: inline-flex;
		flex: none;
		color: var(--color-dim);
	}
	.links-mark :global(svg),
	.links-legend :global(svg) {
		width: 16px;
		height: 16px;
	}
	.links-row[data-status='ok'] .links-mark {
		color: var(--color-success);
	}
	.links-row[data-status='permission-needed'] .links-mark {
		color: var(--color-warning);
	}
	.links-row[data-status='broken'] .links-mark {
		color: var(--color-danger);
	}
	.links-name {
		flex: 1 1 auto;
		min-width: 0;
		line-height: 1.4;
	}
	.links-status {
		flex: none;
		width: 220px;
		overflow: hidden;
		color: var(--color-muted);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.links-actions {
		display: flex;
		flex: none;
		gap: 12px;
	}
	/* Frame width 62; French labels need more, so this is a minimum. */
	.links-action {
		min-width: 62px;
		padding-inline: 8px;
	}
	.links-foot {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
		min-height: 40px;
		padding: 8px 24px;
		border-top: 1px solid var(--color-line);
		background: var(--color-chrome);
		color: var(--color-muted);
		font-size: 12px;
	}
	.links-legend {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	/* A narrow window puts the status and the actions under the name. */
	@media (max-width: 639.98px) {
		.links-row {
			flex-wrap: wrap;
			padding-inline: 16px;
		}
		.links-name {
			flex-basis: calc(100% - 28px);
		}
		.links-status {
			width: auto;
			flex: 1 1 auto;
			padding-left: 28px;
			white-space: normal;
		}
	}
</style>
