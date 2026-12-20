<script lang="ts">
	// Mode switch (Edit, Source, Read) and the phone document bar.
	//
	// variant 'toolbar': the segmented control of the top bar (op/common.jsx Seg).
	// variant 'bar': the document bar below 600 px (op/screens/phone/_lib.jsx
	// DocBar): the segmented control (w 246, touch), then Find in this document
	// and Document outline. The bar replaces the mode switch of the top bar,
	// so only one radiogroup exists at a time.
	import { List, Search } from '@lucide/svelte';
	import type { EditMode } from '#lib/types.js';
	import { keyboardStore } from '#lib/ui/keyboard.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import { withShortcut } from '#lib/shortcut-title.js';

	interface Props {
		mode: EditMode;
		onSetMode: (mode: EditMode) => void;
		variant?: 'toolbar' | 'bar';
		onFind?: () => void;
		onOutline?: () => void;
	}

	let { mode, onSetMode, variant = 'bar', onFind, onOutline }: Props = $props();

	let modeGroup = $state<HTMLDivElement | null>(null);

	// Arrow keyboard navigation within the mode radiogroup (ARIA Authoring
	// Practices: Tab enters/exits, Arrow moves within the group).
	const MODE_ORDER: readonly EditMode[] = ['wysiwyg', 'source', 'read'];

	function handleModeKey(e: KeyboardEvent) {
		const idx = MODE_ORDER.indexOf(mode);
		let next: number;
		if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
			next = (idx + 1) % MODE_ORDER.length;
		} else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
			next = (idx - 1 + MODE_ORDER.length) % MODE_ORDER.length;
		} else if (e.key === 'Home') {
			next = 0;
		} else if (e.key === 'End') {
			next = MODE_ORDER.length - 1;
		} else {
			return;
		}
		e.preventDefault();
		// invariant: next is computed via modulo on MODE_ORDER.length → always within bounds.
		const nextMode = MODE_ORDER[next]!;
		onSetMode(nextMode);
		// Move focus to the activated radio (ARIA radiogroup pattern).
		const btn = modeGroup?.querySelector<HTMLButtonElement>(`button[data-mode="${nextMode}"]`);
		btn?.focus();
	}
</script>

{#snippet modeSwitch()}
	<div
		bind:this={modeGroup}
		class="mdsh-mode-switch ui-seg"
		role="radiogroup"
		aria-label={t('toolbar.editMode')}
		tabindex="-1"
		onkeydown={handleModeKey}
	>
		<button
			onclick={() => onSetMode('wysiwyg')}
			title={withShortcut(t('toolbar.wysiwygEdit'), keyboardStore.label('mode-wysiwyg'))}
			aria-label={t('toolbar.wysiwygMode')}
			aria-keyshortcuts={keyboardStore.aria('mode-wysiwyg')}
			role="radio"
			aria-checked={mode === 'wysiwyg'}
			tabindex={mode === 'wysiwyg' ? 0 : -1}
			data-mode="wysiwyg"
		>
			<span>{t('toolbar.modeEdit')}</span>
		</button>
		<button
			onclick={() => onSetMode('source')}
			title={withShortcut(t('toolbar.sourceMarkdown'), keyboardStore.label('mode-source'))}
			aria-label={t('toolbar.sourceMode')}
			aria-keyshortcuts={keyboardStore.aria('mode-source')}
			role="radio"
			aria-checked={mode === 'source'}
			tabindex={mode === 'source' ? 0 : -1}
			data-mode="source"
		>
			<span>{t('toolbar.modeSource')}</span>
		</button>
		<button
			onclick={() => onSetMode('read')}
			title={withShortcut(t('toolbar.reading'), keyboardStore.label('mode-read'))}
			aria-label={t('toolbar.readingMode')}
			aria-keyshortcuts={keyboardStore.aria('mode-read')}
			role="radio"
			aria-checked={mode === 'read'}
			tabindex={mode === 'read' ? 0 : -1}
			data-mode="read"
		>
			<span>{t('toolbar.modeRead')}</span>
		</button>
	</div>
{/snippet}

{#if variant === 'toolbar'}
	{@render modeSwitch()}
{:else}
	<div class="mdsh-document-bar" data-testid="phone-document-bar" data-bottom-bar>
		{@render modeSwitch()}
		<span class="grow"></span>
		<button
			type="button"
			class="mdsh-icon-button ui-icon-btn"
			onclick={() => onFind?.()}
			aria-label={t('navigation.find')}
			title={t('navigation.find')}
		>
			<Search size={20} />
		</button>
		<button
			type="button"
			class="mdsh-icon-button ui-icon-btn"
			onclick={() => onOutline?.()}
			aria-label={t('navigation.outline')}
			title={t('navigation.outline')}
		>
			<List size={20} />
		</button>
	</div>
{/if}

<style>
	/* Segmented control (op/common.jsx Seg): 32 high, p 2, gap 2, r 6, Hover
	   track; segment px 12, r 4; current Raised, Edge, semibold. The `.ui-seg`
	   primitive draws the track and the current segment. */
	.mdsh-mode-switch {
		flex: none;
		font-size: 13px;
	}
	.mdsh-mode-switch button {
		height: 28px;
		min-height: 28px;
		padding-inline: 12px;
		border-radius: var(--radius-control);
	}
	/* Touch: w 246. The segments keep the 44 px touch target of the product
	   (e2e/toolbar-density.spec.ts), so the track is 48 high, not 44. */
	:global(#app-toolbar.is-touch) .mdsh-mode-switch,
	.mdsh-document-bar .mdsh-mode-switch {
		flex-wrap: nowrap;
		width: 246px;
		font-size: 15px;
	}
	:global(#app-toolbar.is-touch) .mdsh-mode-switch button,
	.mdsh-document-bar .mdsh-mode-switch button {
		flex: 1;
		height: auto;
		min-height: 44px;
		min-width: 0;
		padding-inline: 8px;
	}
	:global(#app-toolbar.is-touch) .mdsh-mode-switch {
		margin-inline: auto;
	}
	/* DocBar: 56 high, Chrome, hairline top, px 8, gap 4. */
	.mdsh-document-bar {
		display: flex;
		flex: none;
		align-items: center;
		gap: 4px;
		height: var(--bottombar-h, 56px);
		padding: 0 8px;
		border-top: 1px solid var(--color-line);
		background: var(--color-chrome);
	}
	/* The bar needs 358 px. The shell clips, so on a narrower bar (a 320 px
	   phone, 200 percent zoom) the switch shrinks and the Find and Outline
	   controls stay in the window. */
	.mdsh-document-bar .mdsh-mode-switch {
		flex: 0 1 auto;
		min-width: 0;
	}
	.mdsh-document-bar .ui-icon-btn {
		width: 44px;
		height: 44px;
	}
	.grow {
		flex: 1;
	}
</style>
