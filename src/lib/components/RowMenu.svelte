<script lang="ts">
	// Per-row menu of the sidebar (decision D6, op/screens/shell/row-menu.jsx).
	// It holds the commands of the former "Document actions" disclosure for
	// one document: rename, move up, move down, edit a copy, edit the
	// original, close the tab and move to the trash. Every entry dispatches
	// through the single action dispatcher (issue #975), the same path as the
	// palette, the More menu, the native menu, the shortcuts and the agent
	// bridge. The parity test in src/lib/agent/registry.test.ts scans this
	// file and fails on an action id without a registry entry.
	import { ArrowDown, ArrowUp, Copy, Ellipsis, Link2, Pencil, Trash2, X } from '@lucide/svelte';
	import type { FileItem } from '#lib/types.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { isDiskLinkingAvailable } from '#lib/disk-linking.js';
	import { keyboardStore } from '#lib/ui/keyboard.svelte.js';
	import { actionNameForId, dispatchAction } from '#lib/ui/dispatcher.js';
	import { t } from '#lib/i18n/index.js';
	import Menu, { menuTriggerKey, type MenuEntry } from './Menu.svelte';

	interface Props {
		file: FileItem;
		active: boolean;
		/** The row above this one in the visible list, when there is one. */
		moveUpTarget?: string | undefined;
		/** The row below this one in the visible list, when there is one. */
		moveDownTarget?: string | undefined;
	}

	let { file, active, moveUpTarget, moveDownTarget }: Props = $props();

	let open = $state(false);
	let trigger = $state<HTMLButtonElement | null>(null);
	let initialFocus = $state<'first' | 'last'>('first');
	const menuId = $derived(`row-menu-${file.id}`);

	/** Dispatches one row action through the single dispatcher. */
	function run(id: string, target?: string) {
		void dispatchAction(actionNameForId(id), {
			id: file.id,
			...(target ? { target } : {})
		}).catch(() => {});
	}

	const items = $derived.by((): MenuEntry[] => {
		if (!open) return [];
		const close = keyboardStore.label('close-file');
		return [
			{ kind: 'group', id: 'group-document', label: t('sidebar.fileActions') },
			{ id: 'rename', label: t('palette.renameFile'), icon: Pencil, onSelect: () => run('rename') },
			{
				id: 'move-up',
				label: t('sidebar.moveUp'),
				icon: ArrowUp,
				shortcut: 'Alt+↑',
				disabled: !moveUpTarget,
				onSelect: () => run('move-up', moveUpTarget)
			},
			{
				id: 'move-down',
				label: t('sidebar.moveDown'),
				icon: ArrowDown,
				shortcut: 'Alt+↓',
				disabled: !moveDownTarget,
				onSelect: () => run('move-down', moveDownTarget)
			},
			{
				id: 'edit-copy',
				label: t('palette.editCopy'),
				icon: Copy,
				onSelect: () => run('edit-copy')
			},
			...(isDiskLinkingAvailable() || file.sourceFileId
				? [
						{
							id: 'edit-original',
							label: t('palette.editOriginal'),
							icon: Link2,
							onSelect: () => run('edit-original')
						}
					]
				: []),
			{ kind: 'separator', id: 'sep-close' },
			{
				id: 'close',
				label: t('sidebar.closeFile', { label: filesStore.displayTitle(file.id) }),
				icon: X,
				...(close ? { shortcut: close } : {}),
				onSelect: () => run('close')
			},
			{
				id: 'delete',
				label: t('palette.deleteFile'),
				icon: Trash2,
				danger: true,
				onSelect: () => run('delete')
			}
		];
	});
</script>

<button
	bind:this={trigger}
	type="button"
	class="mdsh-row-menu ui-icon-btn"
	class:is-open={open}
	data-row-menu
	data-active={active ? 'true' : undefined}
	aria-label={t('sidebar.fileActionsNamed', { name: filesStore.displayTitle(file.id) })}
	title={t('sidebar.fileActions')}
	aria-haspopup="menu"
	aria-expanded={open}
	aria-controls={open ? menuId : undefined}
	onclick={() => {
		initialFocus = 'first';
		open = !open;
	}}
	onkeydown={(event) => {
		const where = menuTriggerKey(event);
		if (!where) return;
		event.preventDefault();
		initialFocus = where;
		open = true;
	}}
>
	<Ellipsis size={16} aria-hidden="true" />
</button>
<Menu
	bind:open
	anchor={trigger}
	{items}
	{initialFocus}
	id={menuId}
	label={t('sidebar.fileActions')}
	testid="row-menu"
/>
