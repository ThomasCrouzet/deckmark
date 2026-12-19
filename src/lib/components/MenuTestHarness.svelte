<script lang="ts">
	// Test harness for `Menu.svelte`. Only the instrumented E2E build mounts
	// it (`window.__mdshTest.mountMenu` in src/routes/+page.svelte). The
	// production build removes it. The labels are fixtures, not product text.
	import { ArrowUp, Pencil, Trash2, X } from '@lucide/svelte';
	import Menu, { menuTriggerKey, type MenuEntry } from './Menu.svelte';

	let { x = 24, y = 24 }: { x?: number; y?: number } = $props();

	let open = $state(false);
	let initialFocus = $state<'first' | 'last'>('first');
	let trigger = $state<HTMLButtonElement>();
	let selected = $state('');

	const pick = (id: string) => () => {
		selected = id;
	};
	const items: MenuEntry[] = [
		{ id: 'rename', label: 'Rename document', icon: Pencil, onSelect: pick('rename') },
		{
			id: 'up',
			label: 'Move document up',
			icon: ArrowUp,
			shortcut: 'Alt+Up',
			onSelect: pick('up')
		},
		{
			id: 'close',
			label: 'Close document tab',
			icon: X,
			shortcut: 'Ctrl+W',
			onSelect: pick('close')
		},
		{ id: 'off', label: 'Copy link', disabled: true, onSelect: pick('off') },
		{ kind: 'separator', id: 'sep' },
		{
			id: 'trash',
			label: 'Move document to trash',
			icon: Trash2,
			danger: true,
			onSelect: pick('trash')
		}
	];

	function onkeydown(event: KeyboardEvent) {
		const focus = menuTriggerKey(event);
		if (!focus) return;
		event.preventDefault();
		initialFocus = focus;
		open = true;
	}
</script>

<div class="menu-harness" style:left={`${x}px`} style:top={`${y}px`} data-testid="menu-harness">
	<button
		bind:this={trigger}
		type="button"
		class="ui-btn"
		aria-haspopup="menu"
		aria-expanded={open}
		aria-controls="menu-harness-menu"
		data-testid="menu-harness-trigger"
		onclick={() => {
			initialFocus = 'first';
			open = !open;
		}}
		{onkeydown}
	>
		Actions
	</button>
	<output data-testid="menu-harness-selected">{selected}</output>
</div>
<Menu
	bind:open
	anchor={trigger}
	{items}
	{initialFocus}
	id="menu-harness-menu"
	label="Actions"
	testid="menu-harness-menu"
/>

<style>
	.menu-harness {
		position: fixed;
		z-index: var(--z-dialog);
		display: flex;
		align-items: center;
		gap: 8px;
	}
</style>
