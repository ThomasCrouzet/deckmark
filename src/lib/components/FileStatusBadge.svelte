<script lang="ts">
	import { AlertTriangle, Clipboard, Database, FolderOpen, HardDrive } from '@lucide/svelte';
	import type { FileItem } from '#lib/types.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import { storageOriginKey, storageSyncKey, type StorageOrigin } from '#lib/storage-status.js';

	let { file, showLabel = false }: { file: FileItem; showLabel?: boolean } = $props();

	const status = $derived(filesStore.storageStatus(file));
	const originKey = $derived(storageOriginKey(status));
	const syncKey = $derived(storageSyncKey(status));
	/** The state needs words or a dot. The status bar shows a short local write. */
	const notable = $derived(status.sync !== 'saved' && status.sync !== 'saving');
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
							: status.origin === 'folder'
								? 'storage.hintFolder'
								: 'storage.hintDraft'
	);
	const label = $derived(
		`${t(originKey)}. ${t(syncKey)}. ${t(hintKey, { name: filesStore.diskFolder(file) ?? '' })}`
	);
	const icons: Record<StorageOrigin, typeof Database> = {
		draft: Database,
		temporary: Clipboard,
		disk: HardDrive,
		folder: FolderOpen,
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
	{#if notable}
		<span class="file-status-dot" aria-hidden="true"></span>
	{/if}
	{#if showLabel}
		<span>{t(originKey)}</span>
		<!-- op/shell.jsx SaveState: the state in words after the origin. -->
		{#if notable}<span class="file-status-sync">· {t(syncKey)}</span>{/if}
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
	   an error, a conflict or a broken link. In a narrow top bar the words
	   that do not fit wrap to a hidden line: first the state, then the origin.
	   The icon and the dot stay, and the status bar has the state in words. */
	.file-status.labelled {
		--file-status-tone: var(--color-dim);
		flex: 0 1 auto;
		flex-wrap: wrap;
		gap: 6px;
		min-width: 0;
		height: 17px;
		overflow: clip;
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
	.file-status.labelled .file-status-dot,
	.file-status-sync {
		color: var(--file-status-tone);
	}
	.file-status-sync {
		font-weight: 500;
	}
	.file-status-dot {
		width: 5px;
		height: 5px;
		border-radius: 999px;
		background: currentColor;
	}
</style>
