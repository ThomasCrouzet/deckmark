<script lang="ts">
	// §J1 - Displays the transient toasts of the `notify` store (errors, success,
	// info). DeckMark 4 stacks every toast over the work column, above the
	// status bar or the phone bottom bar (op/screens/overlays/toasts.jsx). The
	// notices sit above the undo stack of Toast.svelte, which owns the anchor.
	//
	// A11y (WCAG 4.1.3): each toast carries `role="alert"` for errors
	// (assertive announcement) and `role="status"` for success/info (polite
	// announcement). The icon is purely decorative (`aria-hidden`) - the
	// message carries the meaning.
	import { notify, type ToastLevel } from '#lib/notify.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import { CircleAlert, Check, Info, X } from '@lucide/svelte';
	import { toastAnchor, watchToastAnchor } from './Toast.svelte';
	let { embedded = false }: { embedded?: boolean } = $props();

	$effect(() => {
		if (embedded || notify.toasts.length === 0) return;
		return watchToastAnchor();
	});
	const stackBottom = $derived(
		toastAnchor.bottom + (toastAnchor.undoHeight > 0 ? toastAnchor.undoHeight + 8 : 0)
	);

	// An embedded stack sits above the controls of a dialog. A notice that arrives
	// or leaves while a control has focus moves that control. The browser does not
	// scroll a focused control back into view after a layout change, so a keyboard
	// user can lose it below or above the panel. Reveal it again in the same task as
	// the change, before any paint.
	let marker: HTMLElement | undefined = $state();
	let shownCount = notify.toasts.length;
	$effect(() => {
		const count = notify.toasts.length;
		if (count === shownCount) return;
		shownCount = count;
		if (!embedded || !marker) return;
		const active = document.activeElement;
		if (!(active instanceof HTMLElement)) return;
		const owner = marker.closest('[role="dialog"]') ?? marker.parentElement;
		if (!owner?.contains(active)) return;
		active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});

	const icons = { error: CircleAlert, success: Check, info: Info } as const;
	const iconColor: Record<ToastLevel, string> = {
		error: 'text-danger',
		success: 'text-success',
		info: 'text-muted'
	};
</script>

{#if embedded}<span bind:this={marker} class="hidden" aria-hidden="true"></span>{/if}
{#if notify.toasts.length > 0}
	<div
		class={embedded
			? 'mdsh-toasts flex shrink-0 flex-col gap-2 px-3 py-2'
			: 'mdsh-toasts mdsh-toasts--floating pointer-events-none fixed z-[var(--z-toast)] flex flex-col items-center gap-2'}
		style:bottom={embedded ? undefined : `calc(${stackBottom}px + var(--mdsh-keyboard-inset, 0px))`}
		style:left={embedded ? undefined : toastAnchor.center ? `${toastAnchor.center}px` : '50%'}
	>
		{#each notify.toasts as toast (toast.id)}
			{@const Icon = icons[toast.level]}
			<div
				class="ui-toast mdsh-notice animate-fade-in pointer-events-none"
				class:ui-toast--danger={toast.level === 'error'}
				class:border-danger={toast.level === 'error'}
				class:mdsh-embedded-notice={embedded}
				role={toast.level === 'error' ? 'alert' : 'status'}
			>
				<span class="mdsh-notice-icon {iconColor[toast.level]}">
					<Icon aria-hidden="true" />
				</span>
				<span class="mdsh-notice-message">{toast.message}</span>
				{#if toast.action}
					<button
						type="button"
						class="notice-action ui-btn ui-btn--ghost pointer-events-auto"
						onclick={() => {
							toast.action?.run();
							if (toast.action?.dismissOnRun !== false) notify.dismiss(toast.id);
						}}
					>
						{toast.action.label}
					</button>
				{/if}
				<button
					type="button"
					class="notice-dismiss ui-icon-btn pointer-events-auto"
					onclick={() => notify.dismiss(toast.id)}
					aria-label={t('toasts.dismiss')}
				>
					<X aria-hidden="true" />
				</button>
			</div>
		{/each}
	</div>
{/if}

<style>
	.mdsh-toasts--floating {
		max-width: calc(100vw - 24px);
		transform: translateX(-50%);
	}
	/* A notice with a long message aligns its parts at the top (save failure). */
	.mdsh-notice {
		align-items: flex-start;
	}
	.mdsh-notice-icon {
		display: flex;
		flex: none;
		align-items: center;
		min-height: 32px;
	}
	.mdsh-notice-icon :global(svg) {
		width: 16px;
		height: 16px;
	}
	/* Whole pixel line boxes keep the controls of an embedded stack on whole
	   pixels, so a scrolled dialog does not clip them by a fraction. */
	.mdsh-notice-message {
		flex: 1;
		min-width: 0;
		padding-block: 6px;
		line-height: 20px;
		overflow-wrap: anywhere;
	}
	.mdsh-toasts:not(.mdsh-toasts--floating) .mdsh-notice {
		width: auto;
	}
	@media (max-width: 599.98px) {
		.mdsh-toasts--floating .mdsh-notice {
			flex-wrap: wrap;
			width: calc(100vw - 24px - var(--mdsh-safe-left) - var(--mdsh-safe-right));
		}
		/* The action goes under the message, so a long label does not take the
		   width of the text. 84 px is the icon, the close button and the gaps. */
		.mdsh-toasts--floating .mdsh-notice-message {
			flex-basis: calc(100% - 84px);
		}
		.mdsh-toasts--floating .notice-action {
			order: 1;
			margin-left: auto;
		}
	}
</style>
