<script lang="ts">
	import { tick } from 'svelte';
	import { RotateCcw, Trash2, X } from '@lucide/svelte';
	import { filesStore, type TrashEntry } from '#lib/files.svelte.js';
	import { promptStore } from '#lib/prompt.svelte.js';
	import { t, i18n } from '#lib/i18n/index.js';
	import { TIMERS } from '#lib/config.js';

	let { onEmpty }: { onEmpty: () => void } = $props();
	let summary: HTMLElement | undefined = $state();
	let selectedIds = $state<string[]>([]);
	const selected = $derived(new Set(selectedIds));
	const selectedEntries = $derived(filesStore.trash.filter((entry) => selected.has(entry.file.id)));

	function purgeLabel(entry: TrashEntry): string {
		// Loaded entries carry the remaining time computed by the purge scan.
		// A document moved to the trash in this session falls back to its age.
		const remaining = entry.remainingMs ?? TIMERS.trashRetentionMs - (Date.now() - entry.trashedAt);
		const date = new Intl.DateTimeFormat(i18n.locale === 'fr' ? 'fr-FR' : 'en-US', {
			dateStyle: 'medium'
		}).format(Date.now() + remaining);
		return t('sidebar.trashPurgeOn', { date });
	}
	$effect(() => {
		const available = new Set(filesStore.trash.map((entry) => entry.file.id));
		const retained = selectedIds.filter((id) => available.has(id));
		if (retained.length !== selectedIds.length) selectedIds = retained;
	});

	async function focusAfterChange() {
		await tick();
		if (filesStore.trash.length) summary?.focus();
		else onEmpty();
	}

	async function purge(ids: string[], all = false, single = false) {
		if (filesStore.trashBusy || ids.length === 0) return;
		if (
			!(await promptStore.confirm({
				title: t(
					single
						? 'sidebar.purgeConfirm'
						: all
							? 'bulkDelete.emptyConfirm'
							: 'bulkDelete.purgeSelectedConfirm',
					{ n: ids.length }
				),
				message: t('bulkDelete.purgeMessage'),
				confirmLabel: t(all ? 'bulkDelete.emptyTrash' : 'bulkDelete.purge'),
				danger: true
			}))
		)
			return;
		if (await filesStore.purgeTrashMany(ids)) selectedIds = [];
		await focusAfterChange();
	}

	async function restore(id: string) {
		if (filesStore.trashBusy) return;
		filesStore.restore(id);
		await focusAfterChange();
	}
</script>

<!-- Sidebar footer row (op/shell.jsx Sidebar) that opens the trash list
     (op/screens/panels/trash.jsx rows and actions, in the sidebar column). -->
<details class="trash-panel" aria-busy={filesStore.trashBusy}>
	<summary bind:this={summary} class="ui-row trash-summary">
		<!-- No text before the label: the summary text starts with "Trash". -->
		<Trash2 size={16} aria-hidden="true" /><span class="trash-label">{t('sidebar.trash')}</span>
		<span class="ui-row-meta">({filesStore.trash.length})</span>
	</summary>
	<div class="trash-body">
		<div class="trash-actions" role="group" aria-label={t('bulkDelete.trashActions')}>
			<label class="trash-check-all">
				<input
					type="checkbox"
					class="ui-check"
					checked={filesStore.trash.length > 0 &&
						selectedEntries.length === filesStore.trash.length}
					indeterminate={selectedEntries.length > 0 &&
						selectedEntries.length < filesStore.trash.length}
					disabled={filesStore.trashBusy}
					onchange={(event) =>
						(selectedIds = event.currentTarget.checked
							? filesStore.trash.map((entry) => entry.file.id)
							: [])}
				/>
				{t('bulkDelete.selectTrash')}
			</label>
			<span class="trash-status" role="status" aria-live="polite" aria-atomic="true">
				{t('bulkDelete.selectedCount', { n: selectedEntries.length })}
			</span>
			<div class="trash-buttons">
				<button
					type="button"
					class="ui-btn ui-btn--danger-ghost"
					disabled={filesStore.trashBusy || selectedEntries.length === 0}
					onclick={() => void purge(selectedEntries.map((entry) => entry.file.id))}
				>
					<Trash2 size={16} aria-hidden="true" />
					{t('bulkDelete.deleteSelected')}
				</button>
				<button
					type="button"
					class="ui-btn ui-btn--danger-line"
					disabled={filesStore.trashBusy}
					onclick={() =>
						void purge(
							filesStore.trash.map((entry) => entry.file.id),
							true
						)}
				>
					{t('bulkDelete.emptyTrash')}
				</button>
			</div>
		</div>
		{#each filesStore.trash as entry (entry.file.id)}
			<div class="trash-row" class:is-checked={selected.has(entry.file.id)}>
				<label class="trash-row-check">
					<input
						type="checkbox"
						class="ui-check"
						aria-label={t('bulkDelete.selectDocument', { name: entry.file.name })}
						checked={selected.has(entry.file.id)}
						disabled={filesStore.trashBusy}
						onchange={(event) => {
							selectedIds = event.currentTarget.checked
								? [...selectedIds, entry.file.id]
								: selectedIds.filter((id) => id !== entry.file.id);
						}}
					/>
				</label>
				<div class="trash-row-text">
					<button
						type="button"
						class="trash-restore"
						disabled={filesStore.trashBusy}
						onclick={() => void restore(entry.file.id)}
					>
						<RotateCcw size={16} aria-hidden="true" />
						<span class="truncate">{t('sidebar.restore', { name: entry.file.name })}</span>
					</button>
					<span class="trash-purge" data-testid="trash-purge-hint">{purgeLabel(entry)}</span>
				</div>
				<button
					type="button"
					class="ui-icon-btn trash-purge-button"
					disabled={filesStore.trashBusy}
					aria-label={t('sidebar.purge', { name: entry.file.name })}
					onclick={() => void purge([entry.file.id], false, true)}
				>
					<X size={16} aria-hidden="true" />
				</button>
			</div>
		{/each}
	</div>
</details>

<style>
	.trash-summary {
		cursor: pointer;
		list-style: none;
	}
	.trash-summary::-webkit-details-marker {
		display: none;
	}
	.trash-summary :global(svg) {
		color: var(--color-muted);
	}
	.trash-label {
		min-width: 0;
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.trash-panel[open] > .trash-summary {
		background: var(--color-selected);
		font-weight: 500;
	}
	.trash-body {
		max-height: 18rem;
		overflow-y: auto;
		padding: 4px 0 8px;
		font-size: 12px;
	}
	.trash-actions {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 4px 4px 8px;
		border-bottom: 1px solid var(--color-line);
	}
	.trash-check-all {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 32px;
		padding-left: 4px;
		color: var(--color-ink);
		font-size: var(--text-ui);
		cursor: pointer;
	}
	.trash-check-all .ui-check {
		margin: 4px;
	}
	.trash-status {
		padding-left: 4px;
		color: var(--color-muted);
	}
	.trash-buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 8px;
	}
	.trash-row {
		display: flex;
		align-items: center;
		gap: 4px;
		border-bottom: 1px solid var(--color-line);
	}
	.trash-row:hover {
		background: var(--color-hover);
	}
	.trash-row.is-checked {
		background: var(--color-selected);
	}
	.trash-row-check {
		display: flex;
		flex: none;
		align-items: center;
		justify-content: center;
		min-width: 32px;
		min-height: 48px;
		cursor: pointer;
	}
	.trash-row-text {
		display: flex;
		min-width: 0;
		flex: 1;
		flex-direction: column;
		padding: 4px 0;
	}
	.trash-restore {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		min-height: 28px;
		padding: 0 6px;
		border: 1px solid transparent;
		border-radius: var(--radius-control);
		background: transparent;
		color: var(--color-ink);
		font-size: var(--text-ui);
		font-weight: 500;
		text-align: left;
	}
	.trash-restore:hover:not(:disabled) {
		border-color: var(--color-edge);
		background: var(--color-raised);
	}
	.trash-restore :global(svg) {
		flex: none;
		color: var(--color-ink);
	}
	.trash-purge {
		overflow: hidden;
		padding-left: 30px;
		color: var(--color-muted);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.trash-purge-button {
		color: var(--color-danger);
	}
	:global(:root[data-touch-capable='true']) .trash-row-check {
		min-width: 44px;
	}
</style>
