<script lang="ts">
	import { tick } from 'svelte';
	import { Download, Upload, X } from '@lucide/svelte';
	import DiffView from './DiffView.svelte';
	import { focusTrap } from '#lib/a11y/focusTrap.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { diskConflictStore } from '#lib/disk-conflict.svelte.js';
	import { t, type MessageKey } from '#lib/i18n/index.js';

	let cancelButton: HTMLButtonElement | null = $state(null);
	const request = $derived(diskConflictStore.pending);

	function message(key: MessageKey, params?: Record<string, string | number>): string {
		return t(key, params);
	}

	$effect(() => {
		if (request) void tick().then(() => cancelButton?.focus());
	});
</script>

{#if request}
	<div
		class="conflict-backdrop panel-sheet-host"
		style:padding-left="max(env(safe-area-inset-left), 1rem)"
		style:padding-right="max(env(safe-area-inset-right), 1rem)"
		onkeydown={(event) => {
			if (isClosingEscape(event)) {
				event.preventDefault();
				event.stopPropagation();
				diskConflictStore.choose('cancel');
			}
		}}
		role="dialog"
		aria-modal="true"
		aria-labelledby="disk-conflict-title"
		aria-describedby="disk-conflict-description"
		tabindex="-1"
		use:focusTrap
	>
		<div class="mdsh-dialog-panel conflict-panel panel-sheet animate-fade-in">
			<span class="panel-grabber" aria-hidden="true"></span>
			<header class="ui-dialog-head conflict-head">
				<h2 id="disk-conflict-title" class="ui-dialog-title conflict-title">
					{message('diskConflict.title', { name: request.name })}
				</h2>
				<button
					bind:this={cancelButton}
					type="button"
					class="ui-icon-btn"
					onclick={() => diskConflictStore.choose('cancel')}
					aria-label={message('diskConflict.cancel')}
				>
					<X aria-hidden="true" />
				</button>
			</header>
			<div class="ui-dialog-body conflict-body">
				<p id="disk-conflict-description" class="conflict-description">
					{message('diskConflict.description')}
				</p>
				<DiffView
					before={request.localContent}
					after={request.diskContent}
					beforeLabel={message('diskConflict.local')}
					afterLabel={message('diskConflict.disk')}
					ariaLabel={message('diskConflict.title', { name: request.name })}
					maxHeight="55vh"
				/>
			</div>
			<footer class="ui-dialog-actions conflict-actions">
				<button
					type="button"
					class="ui-btn ui-btn--ghost"
					onclick={() => diskConflictStore.choose('cancel')}
				>
					{message('diskConflict.cancel')}
				</button>
				<button type="button" class="ui-btn" onclick={() => diskConflictStore.choose('reload')}>
					<Download aria-hidden="true" />
					{message('diskConflict.reload')}
				</button>
				<button type="button" class="ui-btn" onclick={() => diskConflictStore.choose('overwrite')}>
					<Upload aria-hidden="true" />
					{message('diskConflict.overwrite')}
				</button>
			</footer>
		</div>
	</div>
{/if}

<style>
	/* DeckMark 4 disk conflict (op/screens/panels/disk-conflict.jsx): a 760 px
	   dialog with the description, the line comparison and three choices. */
	.conflict-backdrop {
		position: fixed;
		inset: 0;
		z-index: var(--z-dialog-top);
		display: flex;
		align-items: flex-start;
		justify-content: center;
		padding-top: max(env(safe-area-inset-top), 5vh);
		padding-bottom: 1rem;
		background: var(--color-scrim);
	}
	.conflict-panel {
		display: flex;
		width: 100%;
		max-width: 760px;
		max-height: 90vh;
		flex-direction: column;
		overflow: hidden;
	}
	.conflict-head {
		flex: none;
	}
	.conflict-title {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.conflict-body {
		min-height: 0;
		flex: 1;
		overflow: auto;
	}
	.conflict-description {
		margin: 0;
		color: var(--color-muted);
		font-size: 14px;
		line-height: 1.5;
	}
	.conflict-actions {
		flex: none;
	}
	@media (max-width: 599.98px) {
		:global(:root[data-touch-capable='true']) .conflict-backdrop {
			padding-right: 0 !important;
			padding-left: 0 !important;
		}
		:global(:root[data-touch-capable='true']) .conflict-title {
			white-space: normal;
		}
		:global(:root[data-touch-capable='true']) .conflict-body {
			padding: 0 16px 16px;
		}
		:global(:root[data-touch-capable='true']) .conflict-actions {
			flex-direction: column-reverse;
			align-items: stretch;
			padding: 8px 16px calc(8px + var(--mdsh-safe-bottom));
		}
	}
</style>
