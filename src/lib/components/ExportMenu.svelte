<script lang="ts">
	// Export menu of the top bar (decision O2). It lists the "Save and export"
	// group of the Actions view. The Export button opens it; Mod+Shift+E still
	// downloads at once.
	import Menu from './Menu.svelte';
	import { exportItems, type ShellCommands } from './MoreMenu.svelte';
	import { t } from '#lib/i18n/index.js';

	let {
		open = $bindable(false),
		anchor,
		commands,
		initialFocus = 'first'
	}: {
		open?: boolean;
		anchor: HTMLElement | null;
		commands: ShellCommands;
		initialFocus?: 'first' | 'last';
	} = $props();

	const items = $derived(open ? exportItems(commands) : []);
</script>

<Menu
	bind:open
	{anchor}
	{items}
	{initialFocus}
	id="export-menu"
	label={t('actions.export')}
	placement="bottom-end"
	testid="export-menu"
/>
