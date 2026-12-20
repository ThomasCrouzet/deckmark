<script lang="ts">
	// §B1.3 - Reusable prompt/confirm modal. Replaces the 4 native
	// `window.prompt` / `window.confirm` calls (CommandPalette + WorkspacesPanel)
	// which had inconsistent native styling (ignores dark mode), focus/Esc
	// behaviors that diverged per OS, and variable SR support.
	//
	// `prompt` mode: text input + OK/Cancel buttons.
	// `confirm` mode: just OK/Cancel with a message + optional danger button.
	//
	// Pattern:
	//   <PromptModal
	//     open={state.promptOpen}
	//     mode="prompt"
	//     title="Workspace name?"
	//     defaultValue=""
	//     onResolve={(value) => { ... }}
	//   />
	//
	// `onResolve(null)` = cancellation, `onResolve(string)` = validated input
	// (prompt mode) or `onResolve(true|false)` (confirm mode).

	import { tick } from 'svelte';
	import { focusTrap, visualViewportPanel } from '#lib/a11y/focusTrap.js';
	import { isComposingKey, isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { t } from '#lib/i18n/index.js';
	import { formatKbd } from '#lib/platform.js';
	import { X } from '@lucide/svelte';
	import Toasts from './Toasts.svelte';
	import { promptStore } from '#lib/prompt.svelte.js';

	interface Props {
		open: boolean;
		mode: 'prompt' | 'confirm' | 'choice';
		title: string;
		message?: string | undefined;
		defaultValue?: string | undefined;
		placeholder?: string | undefined;
		label?: string | undefined;
		confirmLabel?: string | undefined;
		cancelLabel?: string | undefined;
		alternateLabel?: string | undefined;
		inputType?: 'text' | 'password' | undefined;
		danger?: boolean | undefined;
		showNotices?: boolean;
		onResolve: (value: string | boolean | null) => void;
	}

	let {
		open,
		mode,
		title,
		message,
		defaultValue = '',
		placeholder,
		label,
		confirmLabel,
		cancelLabel,
		alternateLabel,
		inputType = 'text',
		danger = false,
		showNotices = false,
		onResolve
	}: Props = $props();

	let value = $state('');
	// The template name prompt (op/screens/panels/template-save.jsx) uses a
	// quiet Cancel without the key hint and a 132 px primary button. Every
	// other prompt keeps the C08 dialog design.
	const templatePrompt = $derived(mode === 'prompt' && title === t('palette.templateNamePrompt'));
	// A blank line splits the message into paragraphs (the restore summary,
	// then its explanation).
	const paragraphs = $derived((message ?? '').split(/\n\s*\n/));
	// Visible field label (C08 passphrase). The singleton mount passes the
	// store fields one by one, so the label also comes from the store.
	const fieldLabel = $derived(
		mode === 'prompt' ? (label ?? (open ? promptStore.config?.label : undefined)) : undefined
	);
	let inputEl: HTMLInputElement | null = $state(null);
	let confirmEl: HTMLButtonElement | null = $state(null);
	let cancelEl: HTMLButtonElement | null = $state(null);

	$effect(() => {
		void title;
		if (open) {
			value = defaultValue;
			tick().then(() => {
				if (mode === 'prompt') {
					inputEl?.focus();
					inputEl?.select();
				} else if (danger) {
					cancelEl?.focus();
				} else {
					confirmEl?.focus();
				}
			});
		}
	});

	function handleConfirm() {
		if (mode === 'prompt') onResolve(value);
		else if (mode === 'choice') onResolve('primary');
		else onResolve(true);
	}

	function handleAlternate() {
		onResolve('alternate');
	}

	function handleCancel() {
		onResolve(mode === 'confirm' ? false : null);
	}

	function handleKey(e: KeyboardEvent) {
		// An active IME owns Escape and Enter. Key code 229 covers the engines
		// that end a composition with `isComposing` false.
		if (isComposingKey(e) || e.defaultPrevented) return;
		if (isClosingEscape(e)) {
			e.preventDefault();
			handleCancel();
		} else if (e.key === 'Enter' && mode === 'prompt' && e.target === inputEl) {
			e.preventDefault();
			handleConfirm();
		}
	}
</script>

{#if open}
	<div
		class="prompt-overlay fixed inset-0 z-[var(--z-prompt)] flex items-center justify-center bg-scrim px-4 py-4"
		style:padding-top="max(env(safe-area-inset-top), 1rem)"
		style:padding-left="max(env(safe-area-inset-left), 1rem)"
		style:padding-right="max(env(safe-area-inset-right), 1rem)"
		onclick={(e) => {
			if (e.target === e.currentTarget) handleCancel();
		}}
		onkeydown={handleKey}
		role="dialog"
		aria-modal="true"
		aria-labelledby="prompt-modal-title"
		aria-describedby={message ? 'prompt-modal-message' : undefined}
		tabindex="-1"
		use:focusTrap
		use:visualViewportPanel
	>
		<div
			class="mdsh-dialog-panel prompt-panel flex max-h-[85dvh] w-full flex-col overflow-hidden bg-raised animate-fade-in"
			class:prompt-panel--wide={mode === 'choice'}
			class:prompt-panel--template={templatePrompt}
		>
			<span class="prompt-grabber" aria-hidden="true"></span>
			<header class="ui-dialog-head prompt-head">
				<h2 id="prompt-modal-title" class="ui-dialog-title">{title}</h2>
				<button
					type="button"
					class="ui-icon-btn prompt-close"
					onclick={handleCancel}
					aria-label={t('prompt.close')}
				>
					<X aria-hidden="true" />
				</button>
			</header>
			<div class="ui-dialog-body prompt-body">
				{#if showNotices}<Toasts embedded />{/if}

				{#if message}
					<div id="prompt-modal-message" class="prompt-message">
						{#each paragraphs as paragraph, index (index)}
							<p class:prompt-lead={paragraphs.length > 1 && index === 0}>{paragraph}</p>
						{/each}
					</div>
				{/if}

				{#if mode === 'prompt'}
					<div class="prompt-field">
						{#if fieldLabel}
							<label for="prompt-modal-input" class="ui-field-label">{fieldLabel}</label>
						{/if}
						<input
							id="prompt-modal-input"
							bind:this={inputEl}
							bind:value
							type={inputType}
							{placeholder}
							class="ui-field prompt-input"
							spellcheck="false"
							autocapitalize="off"
							autocomplete="off"
							aria-label={fieldLabel ? undefined : title}
						/>
					</div>
				{/if}
			</div>

			<div class="ui-dialog-actions prompt-actions">
				<button
					bind:this={cancelEl}
					type="button"
					class="ui-btn prompt-cancel"
					class:ui-btn--ghost={templatePrompt}
					onclick={handleCancel}
				>
					{cancelLabel ?? t('prompt.cancel')}
					{#if !templatePrompt}<kbd class="ui-btn-kbd" aria-hidden="true">
							{formatKbd('Esc')}
						</kbd>{/if}
				</button>
				{#if mode === 'choice' && alternateLabel}
					<button type="button" class="ui-btn prompt-alternate" onclick={handleAlternate}>
						{alternateLabel}
					</button>
				{/if}
				<button
					bind:this={confirmEl}
					type="button"
					class="ui-btn prompt-confirm"
					class:ui-btn--danger={danger}
					class:border-danger={danger}
					class:ui-btn--primary={!danger}
					onclick={handleConfirm}
				>
					{confirmLabel ?? (mode === 'confirm' ? t('prompt.confirm') : t('prompt.ok'))}
				</button>
			</div>
		</div>
	</div>
{/if}

<style>
	/* DeckMark 4 dialog (op/common.jsx Dialog): 480 wide (520 for the restore
	   choice), header, body, and the Chrome action row. */
	.prompt-panel {
		max-width: 480px;
	}
	.prompt-panel--wide {
		max-width: 520px;
	}
	.prompt-grabber {
		display: none;
	}
	.prompt-body {
		min-height: 0;
		overflow-y: auto;
	}
	.prompt-message {
		display: flex;
		flex-direction: column;
		gap: 16px;
		color: var(--color-muted);
		font-size: 14px;
		line-height: 1.5;
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	.prompt-message p {
		margin: 0;
	}
	.prompt-message .prompt-lead {
		color: var(--color-ink);
	}
	.prompt-actions {
		flex: none;
	}
	/* Label 13 medium, 6 px above the box (op/common.jsx Field). */
	.prompt-field {
		display: flex;
		flex-direction: column;
	}
	.prompt-panel--template .prompt-confirm {
		min-width: 132px;
	}
	.prompt-panel--template .prompt-input:focus-visible {
		outline: none;
	}

	/* Phone (below 600 px on a coarse pointer, op/screens/phone/confirm.jsx):
	   a bottom sheet with a grabber, a 17 px title, 16 px text, and full width
	   buttons with the confirm button first. */
	@media (max-width: 599.98px) {
		:global(:root[data-touch-capable='true']) .prompt-overlay {
			align-items: flex-end;
			padding: var(--mdsh-safe-top) 0 0 !important;
		}
		:global(:root[data-touch-capable='true']) .prompt-panel {
			max-width: none;
			max-height: 100%;
			border-bottom-right-radius: 0 !important;
			border-bottom-left-radius: 0 !important;
		}
		:global(:root[data-touch-capable='true']) .prompt-grabber {
			display: block;
			flex: none;
			width: 36px;
			height: 4px;
			margin: 8px auto;
			border-radius: 2px;
			background: var(--color-edge);
		}
		:global(:root[data-touch-capable='true']) .prompt-head {
			min-height: 48px;
			padding: 0 4px 0 16px;
		}
		:global(:root[data-touch-capable='true']) .prompt-head :global(.ui-dialog-title) {
			font-size: 17px;
		}
		:global(:root[data-touch-capable='true']) .prompt-body {
			padding: 0 16px 16px;
		}
		:global(:root[data-touch-capable='true']) .prompt-message {
			font-size: 16px;
		}
		:global(:root[data-touch-capable='true']) .prompt-actions {
			flex-direction: column-reverse;
			align-items: stretch;
			padding: 0 16px calc(16px + var(--mdsh-safe-bottom));
			border-top: 0;
			background: transparent;
		}
		:global(:root[data-touch-capable='true']) .prompt-actions :global(.ui-btn) {
			width: 100%;
		}
		:global(:root[data-touch-capable='true']) .prompt-panel--template .prompt-cancel {
			border-color: var(--color-edge);
			background: var(--color-raised);
		}
	}
</style>
