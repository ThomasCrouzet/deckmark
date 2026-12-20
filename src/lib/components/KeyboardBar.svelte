<script lang="ts" module>
	import type { EditorIconName } from '#lib/editor-labels.js';

	/** One tool of the keyboard bar. It runs an existing editor command. */
	export interface KeyboardBarItem {
		/** Crepe toolbar or slash menu item key. */
		key: string;
		label: string;
		icon: EditorIconName;
		active?: boolean;
	}
</script>

<script lang="ts">
	import { t } from '#lib/i18n/index.js';
	import { editorIconNode } from '#lib/editor-labels.js';

	interface Props {
		items: KeyboardBarItem[];
		/** Left edge and width of the editor pane, in CSS pixels. */
		left?: number;
		width?: number;
		onRun: (key: string) => void;
	}

	let { items, left = 0, width = 0, onRun }: Props = $props();
</script>

<!-- Formatting bar above the software keyboard (O4). Coarse pointers only.
     A pointer press keeps the focus in the editor, so the keyboard stays open. -->
<div
	class="mdsh-keyboard-bar"
	role="toolbar"
	aria-label={t('editor.formattingToolbar')}
	data-testid="keyboard-bar"
	style:left={width > 0 ? `${left}px` : undefined}
	style:width={width > 0 ? `${width}px` : undefined}
	style:right={width > 0 ? 'auto' : undefined}
>
	{#each items as item (item.key)}
		<button
			type="button"
			class="mdsh-keyboard-bar-item"
			aria-label={item.label}
			title={item.label}
			aria-pressed={item.active === undefined ? undefined : item.active}
			data-key={item.key}
			onpointerdown={(event) => event.preventDefault()}
			onclick={() => onRun(item.key)}
		>
			<svg
				xmlns="http://www.w3.org/2000/svg"
				width="20"
				height="20"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				{#each editorIconNode(item.icon) as [tag, attributes], index (index)}
					<svelte:element this={tag} {...attributes} />
				{/each}
			</svg>
		</button>
	{/each}
</div>

<style>
	/* Docked on the top edge of the software keyboard: a 48 px Chrome bar
	   (52 px on a tablet) with 44 px tools. It scrolls when the tools do not
	   fit. */
	.mdsh-keyboard-bar {
		position: fixed;
		left: 0;
		right: 0;
		bottom: var(--mdsh-keyboard-inset, 0px);
		z-index: var(--z-sticky);
		display: flex;
		align-items: center;
		gap: 0;
		height: 48px;
		padding: 0 max(2px, var(--mdsh-safe-right)) 0 max(2px, var(--mdsh-safe-left));
		overflow-x: auto;
		overscroll-behavior-x: contain;
		scrollbar-width: none;
		border-top: 1px solid var(--color-line);
		background: var(--color-chrome);
	}
	@media (min-width: 600px) {
		.mdsh-keyboard-bar {
			height: 52px;
			padding-inline: 4px;
		}
	}
	.mdsh-keyboard-bar-item {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		width: 44px;
		height: 44px;
		padding: 0;
		border: none;
		border-radius: var(--radius-control);
		background: transparent;
		color: var(--color-ink);
		touch-action: manipulation;
	}
	.mdsh-keyboard-bar-item:active,
	.mdsh-keyboard-bar-item[aria-pressed='true'] {
		background: var(--color-selected);
	}
	.mdsh-keyboard-bar-item:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
	@media (forced-colors: active) {
		.mdsh-keyboard-bar-item[aria-pressed='true'] {
			outline: 2px solid Highlight;
		}
	}
</style>
