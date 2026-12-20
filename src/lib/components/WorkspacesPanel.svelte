<script lang="ts">
	// §6.8 - Workspace management modal.
	//
	// Lists the saved workspaces with actions:
	//   - Restore: restores the set of open files
	//   - Update: refreshes with the current state
	//   - Rename: native prompt (simple, no nested modal)
	//   - Delete: native confirmation + delete
	//
	// No initial focus on a list item (the list may be empty): we target the
	// "Save" button at the top, which acts as a natural entry point.

	import { tick } from 'svelte';
	import LoadError from './LoadError.svelte';
	import { formatSaveAge, reportPersistenceError } from '#lib/storage.js';
	import { browser } from '$app/env';
	import { t } from '#lib/i18n/index.js';
	import { workspaceStore } from '#lib/workspaces.svelte.js';
	import { promptStore } from '#lib/prompt.svelte.js';
	import { focusTrap } from '#lib/a11y/focusTrap.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { Layers, Plus, Play, RefreshCw, Pencil, Trash2, X } from '@lucide/svelte';

	interface Props {
		open: boolean;
		onClose: () => void;
	}

	let { open, onClose }: Props = $props();

	let saveButton: HTMLButtonElement | null = $state(null);

	let loadError = $state(false);
	let loading = $state(false);
	async function loadWorkspaces() {
		loading = true;
		loadError = false;
		try {
			await workspaceStore.load();
		} catch (error) {
			loadError = true;
			reportPersistenceError(error, 'load');
		} finally {
			loading = false;
			await tick();
			saveButton?.focus();
		}
	}
	$effect(() => {
		if (open && browser) void loadWorkspaces();
	});

	async function handleSave(): Promise<void> {
		if (!browser) return;
		// §B1.3 - Custom modal (cf. PromptModal + promptStore). Previously: window.prompt.
		const name = await promptStore.prompt({
			title: t('workspaces.promptSaveTitle'),
			placeholder: t('workspaces.promptSavePlaceholder')
		});
		if (name === null) return;
		await workspaceStore.save(name);
	}

	async function handleRestore(id: string): Promise<void> {
		await workspaceStore.restore(id);
		onClose();
	}

	async function handleUpdate(id: string): Promise<void> {
		await workspaceStore.update(id);
	}

	async function handleRename(id: string, currentName: string): Promise<void> {
		if (!browser) return;
		const next = await promptStore.prompt({
			title: t('workspaces.promptRenameTitle'),
			defaultValue: currentName
		});
		if (next === null) return;
		await workspaceStore.rename(id, next);
	}

	async function handleDelete(id: string, name: string): Promise<void> {
		if (!browser) return;
		const ok = await promptStore.confirm({
			title: t('workspaces.confirmDeleteTitle', { name }),
			message: t('workspaces.confirmDeleteMessage'),
			confirmLabel: t('workspaces.confirmDeleteLabel'),
			danger: true
		});
		if (!ok) return;
		await workspaceStore.delete(id);
	}
</script>

{#if open}
	<div
		class="mdsh-sheet-host fixed inset-0 z-[var(--z-dialog)] flex items-start justify-center bg-scrim px-4 pb-4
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
		aria-labelledby="workspaces-title"
		inert={promptStore.open}
		aria-hidden={promptStore.open ? 'true' : undefined}
		tabindex="-1"
		use:focusTrap
	>
		<div
			class="mdsh-dialog-panel mdsh-sheet flex w-full max-w-xl flex-col overflow-hidden bg-raised text-ink animate-fade-in"
		>
			<span class="mdsh-sheet-grabber" aria-hidden="true"></span>
			<!-- Dialog recipe of op/common.jsx (O6). The rows keep their spacing. -->
			<header class="ui-dialog-head workspaces-head">
				<Layers size={16} class="text-muted" aria-hidden="true" />
				<h2 id="workspaces-title" class="ui-dialog-title flex-1">
					{t('workspaces.title')}
				</h2>
				<button
					bind:this={saveButton}
					class="ui-btn"
					onclick={() => void handleSave()}
					aria-label={t('workspaces.saveCurrentAria')}
				>
					<Plus size={16} aria-hidden="true" />
					<span>{t('workspaces.save')}</span>
				</button>
				<button class="ui-icon-btn" onclick={onClose} aria-label={t('workspaces.close')}>
					<X size={16} aria-hidden="true" />
				</button>
			</header>

			<div class="max-h-[60vh] overflow-y-auto">
				{#if loadError}
					<LoadError onRetry={() => void loadWorkspaces()} busy={loading} />
				{:else if !workspaceStore.loaded}
					<p class="px-4 py-6 text-center text-[13px] text-muted">{t('workspaces.loading')}</p>
				{:else if workspaceStore.workspaces.length === 0}
					<p class="px-4 py-6 text-center text-[13px] text-muted">
						{t('workspaces.empty')}
					</p>
				{:else}
					<ul class="divide-y divide-line" aria-label={t('workspaces.listAria')}>
						{#each workspaceStore.workspaces as ws (ws.id)}
							<li class="workspaces-row flex items-center gap-3 px-3 py-2.5">
								<div class="min-w-0 flex-1">
									<div class="truncate text-[13px] font-medium text-ink" title={ws.name}>
										{ws.name}
									</div>
									<div class="text-xs text-dim">
										{t('workspaces.fileCount', { n: ws.fileIds.length })}
										· {formatSaveAge(ws.updatedAt)}
									</div>
								</div>
								<button
									class="ui-btn"
									onclick={() => void handleRestore(ws.id)}
									aria-label={t('workspaces.restoreAria', { name: ws.name })}
								>
									<Play size={16} aria-hidden="true" />
									<span>{t('workspaces.restore')}</span>
								</button>
								<button
									class="ui-icon-btn"
									onclick={() => void handleUpdate(ws.id)}
									title={t('workspaces.updateTitle')}
									aria-label={t('workspaces.updateAria', { name: ws.name })}
								>
									<RefreshCw size={16} aria-hidden="true" />
								</button>
								<button
									class="ui-icon-btn"
									onclick={() => void handleRename(ws.id, ws.name)}
									title={t('workspaces.renameTitle')}
									aria-label={t('workspaces.renameAria', { name: ws.name })}
								>
									<Pencil size={16} aria-hidden="true" />
								</button>
								<button
									class="ui-icon-btn workspaces-delete"
									onclick={() => void handleDelete(ws.id, ws.name)}
									title={t('workspaces.deleteTitle')}
									aria-label={t('workspaces.deleteAria', { name: ws.name })}
								>
									<Trash2 size={16} aria-hidden="true" />
								</button>
							</li>
						{/each}
					</ul>
				{/if}
			</div>

			<footer class="border-t border-line bg-chrome px-5 py-3 text-xs text-dim">
				<!-- The count is a fact only after a successful read of the list. -->
				{#if workspaceStore.loaded && !loadError}
					{t('workspaces.footerCount', { n: workspaceStore.workspaces.length })} ·
				{/if}
				{t('workspaces.footerHint')}
			</footer>
		</div>
	</div>
{/if}

<style>
	.workspaces-head {
		padding-bottom: 12px;
		border-bottom: 1px solid var(--color-line);
	}
	.workspaces-row:hover {
		background: var(--color-hover);
	}
	.workspaces-delete:hover {
		color: var(--color-danger);
	}
</style>
