<script lang="ts">
	// Persistent spinner toast for long exports (PDF/HTML with Mermaid).
	// Distinct from the existing Toast (undo-close 5 s) - this one closes only
	// when the store decides (`dismiss()` in the caller's finally).
	import { spinnerStore } from '#lib/spinner.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import { toastAnchor, watchToastAnchor } from './Toast.svelte';

	$effect(() => {
		if (!spinnerStore.visible) return;
		return watchToastAnchor();
	});
</script>

{#if spinnerStore.visible}
	<div
		class="spinner-stack pointer-events-none fixed z-[var(--z-dialog-raised)]"
		style:bottom="calc({toastAnchor.bottom}px + var(--mdsh-keyboard-inset, 0px))"
		style:left={toastAnchor.center ? `${toastAnchor.center}px` : '50%'}
		role="status"
		aria-live="polite"
	>
		<div class="ui-toast spinner-toast pointer-events-auto animate-fade-in">
			<span class="spinner" aria-hidden="true"></span>
			<span class="spinner-message">{spinnerStore.message}</span>
			{#if spinnerStore.cancel}
				<button type="button" class="ui-btn ui-btn--ghost" onclick={spinnerStore.cancel}>
					{t('export.cancel')}
				</button>
			{/if}
		</div>
	</div>
{/if}

<style>
	/* Pure CSS spinner - a spinning circle. Respects prefers-reduced-motion
	   via the global rule in app.css (transition-duration forced to 0.01ms). */
	.spinner-stack {
		max-width: calc(100vw - 24px);
		transform: translateX(-50%);
	}
	/* The deck editor shows the same export state in its message strip
	   (op/screens/slides/export-progress.jsx). One state and one Cancel
	   button: the toast hides while the strip shows. */
	:global(body:has([data-testid='presentation-editor'] .message.busy)) .spinner-stack {
		display: none;
	}
	.spinner-toast {
		width: auto;
		max-width: min(var(--toast-w), calc(100vw - 24px));
	}
	.spinner-message {
		flex: 1;
		min-width: 0;
		padding-block: 6px;
	}
	.spinner {
		display: inline-block;
		flex: none;
		width: 16px;
		height: 16px;
		border: 2px solid var(--color-edge);
		border-top-color: var(--color-accent);
		border-radius: 50%;
		animation: spin 0.7s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
