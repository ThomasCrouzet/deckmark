<script lang="ts">
	import { AlertTriangle, Clipboard, Database, HardDrive } from '@lucide/svelte';
	import type { FileItem } from '#lib/types.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { diskConflictStore } from '#lib/disk-conflict.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import { resolveStorageStatus, type StorageOrigin } from '#lib/storage-status.js';

	let { file, showLabel = false }: { file: FileItem; showLabel?: boolean } = $props();

	const status = $derived(
		resolveStorageStatus({
			origin: file.origin,
			linkedToDisk: file.linkedToDisk,
			brokenLink: file.brokenLink,
			dirty: file.dirty,
			saveError: filesStore.hasSaveError(file.id),
			conflict: diskConflictStore.pending?.fileId === file.id
		})
	);
	const originKey = $derived(
		status.origin === 'disk'
			? 'storage.originDisk'
			: status.origin === 'temporary'
				? 'storage.originTemporary'
				: status.origin === 'broken'
					? 'storage.originBroken'
					: 'storage.originDraft'
	);
	const syncKey = $derived(
		status.sync === 'pending'
			? 'storage.syncPending'
			: status.sync === 'error'
				? 'storage.syncError'
				: status.sync === 'conflict'
					? 'storage.syncConflict'
					: status.sync === 'broken'
						? 'storage.syncBroken'
						: 'storage.syncSaved'
	);
	const hintKey = $derived(
		status.sync === 'conflict'
			? 'storage.hintConflict'
			: status.sync === 'error'
				? 'storage.hintError'
				: status.origin === 'broken'
					? 'storage.hintBroken'
					: status.origin === 'temporary'
						? 'storage.hintTemporary'
						: status.origin === 'disk'
							? 'storage.hintDisk'
							: 'storage.hintDraft'
	);
	const label = $derived(`${t(originKey)}. ${t(syncKey)}. ${t(hintKey)}`);
	const icons: Record<StorageOrigin, typeof Database> = {
		draft: Database,
		temporary: Clipboard,
		disk: HardDrive,
		broken: AlertTriangle
	};
	const Icon = $derived(icons[status.origin]);
	const alarming = $derived(
		status.sync === 'error' || status.sync === 'conflict' || status.origin === 'broken'
	);
</script>

<span
	class="file-status"
	class:alarming
	class:active={status.sync === 'pending'}
	class:labelled={showLabel}
	role="img"
	aria-label={label}
	title={label}
	data-origin={status.origin}
	data-sync={status.sync}
	data-testid={`storage-status-${file.id}`}
>
	<Icon size={showLabel ? 16 : 12} aria-hidden="true" />
	{#if showLabel}<span class="file-status-label">{t(originKey)}</span>{/if}
	{#if showLabel && status.sync !== 'saved'}
		<!-- op/shell.jsx SaveState: the state in words after the origin. -->
		<span class="file-status-label file-status-sep" aria-hidden="true">·</span>
		<span class="file-status-label file-status-sync">{t(syncKey)}</span>
	{/if}
	{#if status.sync !== 'saved'}
		<span class="file-status-dot" aria-hidden="true"></span>
	{/if}
</span>

<style>
	.file-status {
		display: inline-flex;
		flex-shrink: 0;
		align-items: center;
		gap: 3px;
		color: var(--color-dim);
	}
	.file-status.active {
		color: var(--color-accent);
	}
	.file-status.alarming {
		color: var(--color-danger);
	}
	/* Save state of the top bar (op/shell.jsx SaveState): icon 16 in the
	   tone, the origin in 12 Dim, then a dot and the state in 12 medium in
	   the tone. Tone: Dim when saved, Accent for pending changes, Danger for
	   an error, a conflict or a broken link. */
	.file-status.labelled {
		--file-status-tone: var(--color-dim);
		gap: 6px;
		color: var(--color-dim);
		font-size: 12px;
		line-height: 1.4;
		white-space: nowrap;
	}
	.file-status.labelled.active {
		--file-status-tone: var(--color-accent);
	}
	.file-status.labelled.alarming {
		--file-status-tone: var(--color-danger);
	}
	.file-status.labelled > :global(svg),
	.file-status-sync {
		color: var(--file-status-tone);
	}
	.file-status-sync {
		font-weight: 500;
	}
	/* The words replace the dot. The top bar shows the dot again when a
	   narrow bar hides the words (Toolbar.svelte). */
	.file-status.labelled .file-status-dot {
		display: none;
	}
	.file-status-dot {
		width: 5px;
		height: 5px;
		border-radius: 999px;
		background: currentColor;
	}
</style>
