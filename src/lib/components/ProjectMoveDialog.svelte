<script lang="ts">
	import { tick } from 'svelte';
	import { X } from '@lucide/svelte';
	import { focusTrap, visualViewportPanel } from '#lib/a11y/focusTrap.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { t } from '#lib/i18n/index.js';
	import { notify } from '#lib/notify.svelte.js';
	import { promptStore } from '#lib/prompt.svelte.js';
	import { reportError } from '#lib/report.js';
	import type { TransferResult, TransferSelection } from '#lib/project-transfer.js';
	import type { ProjectRoot } from '#lib/project-explorer.svelte.js';

	interface Props {
		open: boolean;
		selection: TransferSelection | null;
		projects: ProjectRoot[];
		onClose: () => void;
		onDone: (result: TransferResult) => void;
	}

	let { open, selection, projects, onClose, onDone }: Props = $props();
	let targetProjectId = $state('');
	let targetFolder = $state('');
	let busy = $state(false);
	let error = $state(false);
	let diskLinkedRefusal = $state(false);
	let firstField = $state<HTMLSelectElement | null>(null);

	$effect(() => {
		if (!open || !selection) return;
		targetProjectId = selection.projectId ?? projects[0]?.id ?? '';
		targetFolder = '';
		busy = false;
		error = false;
		void tick().then(() => firstField?.focus());
	});

	async function run(mode: 'move' | 'copy'): Promise<void> {
		if (!selection || busy || !targetProjectId) return;
		busy = true;
		error = false;
		try {
			const { transferProjectSelection } = await import('#lib/project-io.js');
			const result = await transferProjectSelection(selection, {
				mode,
				targetProjectId,
				...(targetFolder.trim() ? { targetFolder: targetFolder.trim() } : {}),
				onConflict: async (conflicts) =>
					promptStore.confirm({
						title: t('projects.conflictTitle'),
						message: t('projects.conflictMessage', { path: conflicts[0]!.path }),
						confirmLabel: t('projects.keepBoth')
					})
			});
			if (result.status === 'done') {
				if (result.documents)
					notify.success(
						t(mode === 'move' ? 'projects.movedCount' : 'projects.copiedCount', {
							n: result.documents
						})
					);
				if (result.unresolved.length)
					notify.info(t('projects.unresolvedLinks', { n: result.unresolved.length }));
				onDone(result);
				onClose();
			}
		} catch (failure) {
			error = true;
			diskLinkedRefusal = failure instanceof Error && failure.name === 'DiskLinkedMoveError';
			reportError('project transfer', failure);
		} finally {
			busy = false;
		}
	}
</script>

{#if open && selection}
	<div
		class="mdsh-sheet-host fixed inset-0 z-[var(--z-dialog-top)] flex items-center justify-center bg-scrim p-3"
		role="presentation"
		use:visualViewportPanel={'[role="dialog"]'}
		onclick={(event) => {
			if (event.target === event.currentTarget && !busy) onClose();
		}}
	>
		<!-- op/screens/panels/move.jsx: the 480 wide Dialog recipe. -->
		<div
			class="mdsh-dialog-panel mdsh-sheet project-move flex w-full flex-col overflow-hidden bg-raised text-ink"
			role="dialog"
			aria-modal="true"
			aria-labelledby="project-move-title"
			tabindex="-1"
			use:focusTrap
			onkeydown={(event) => {
				if (isClosingEscape(event) && !busy) {
					event.stopPropagation();
					onClose();
				}
			}}
		>
			<span class="mdsh-sheet-grabber" aria-hidden="true"></span>
			<header class="ui-dialog-head">
				<h2 id="project-move-title" class="ui-dialog-title">{t('projects.moveTitle')}</h2>
				<!-- The dialog header pattern of panels/move.jsx: an X at the title row end. -->
				<button
					type="button"
					class="ui-icon-btn"
					onclick={onClose}
					disabled={busy}
					aria-label={t('settings.close')}
				>
					<X size={16} aria-hidden="true" />
				</button>
			</header>
			<div class="ui-dialog-body project-move-body">
				<p class="project-move-note">{t('projects.moveSemantics')}</p>
				<label class="project-move-field">
					<span class="project-move-label">{t('projects.moveTargetProject')}</span>
					<select
						bind:this={firstField}
						bind:value={targetProjectId}
						data-testid="project-move-project"
						class="ui-select"
						disabled={busy}
					>
						{#each projects as project (project.id)}
							<option value={project.id}>{project.name}</option>
						{/each}
					</select>
				</label>
				<label class="project-move-field">
					<span class="project-move-label">{t('projects.moveTargetFolder')}</span>
					<input
						bind:value={targetFolder}
						data-testid="project-move-folder"
						placeholder={t('projects.moveFolderPlaceholder')}
						class="ui-field"
						spellcheck="false"
						autocapitalize="off"
						disabled={busy}
					/>
				</label>
				{#if error}<p role="alert" class="ui-field-error">
						{t(diskLinkedRefusal ? 'projects.diskLinkedMoveRefused' : 'projects.transferFailed')}
					</p>{/if}
			</div>
			<div class="ui-dialog-actions">
				<button type="button" class="ui-btn ui-btn--ghost" onclick={onClose} disabled={busy}>
					{t('projects.cancel')}
				</button>
				<button
					type="button"
					class="ui-btn"
					onclick={() => void run('copy')}
					disabled={busy}
					data-testid="project-move-copy"
				>
					{t('projects.copy')}
				</button>
				<button
					type="button"
					class="ui-btn ui-btn--primary project-move-submit"
					onclick={() => void run('move')}
					disabled={busy}
					data-testid="project-move-submit"
				>
					{t('projects.move')}
				</button>
			</div>
		</div>
	</div>
{/if}

<style>
	.project-move {
		max-width: 480px;
	}
	.project-move-body {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.project-move-note {
		margin: 0;
		color: var(--color-muted);
		font-size: var(--text-ui);
	}
	.project-move-field {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.project-move-label {
		color: var(--color-ink);
		font-size: var(--text-ui);
		font-weight: 500;
	}
	.project-move-submit {
		min-width: 88px;
	}
</style>
