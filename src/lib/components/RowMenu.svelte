<script lang="ts">
	// Per-row menu of the sidebar (decision D6, op/screens/shell/row-menu.jsx).
	// It holds the commands of the former "Document actions" disclosure for
	// one document: rename, move up, move down, edit a copy, edit the
	// original, close the tab and move to the trash.
	import { ArrowDown, ArrowUp, Copy, Ellipsis, Link2, Pencil, Trash2, X } from '@lucide/svelte';
	import type { FileItem } from '#lib/types.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { isDiskLinkingAvailable } from '#lib/disk-linking.js';
	import { keyboardStore } from '#lib/ui/keyboard.svelte.js';
	import { promptStore } from '#lib/prompt.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import Menu, { menuTriggerKey, type MenuEntry } from './Menu.svelte';

	interface Props {
		file: FileItem;
		active: boolean;
		/** The row has a visible row above or below it. */
		canMoveUp: boolean;
		canMoveDown: boolean;
		onMove: (id: string, direction: number) => void;
		onDelete: (id: string) => void;
	}

	let { file, active, canMoveUp, canMoveDown, onMove, onDelete }: Props = $props();

	let open = $state(false);
	let trigger = $state<HTMLButtonElement | null>(null);
	let initialFocus = $state<'first' | 'last'>('first');
	const menuId = $derived(`row-menu-${file.id}`);

	function stripExt(name: string) {
		return name.replace(/\.[a-z0-9]{1,10}$/i, '');
	}

	function rename() {
		void promptStore
			.prompt({ title: t('palette.renameFilePrompt'), defaultValue: stripExt(file.name) })
			.then(async (name) => {
				if (name !== null) await filesStore.rename(file.id, name);
			});
	}

	const items = $derived.by((): MenuEntry[] => {
		if (!open) return [];
		const close = keyboardStore.label('close-file');
		return [
			{ kind: 'group', id: 'group-document', label: t('sidebar.fileActions') },
			{ id: 'rename', label: t('palette.renameFile'), icon: Pencil, onSelect: rename },
			{
				id: 'move-up',
				label: t('sidebar.moveUp'),
				icon: ArrowUp,
				shortcut: 'Alt+↑',
				disabled: !canMoveUp,
				onSelect: () => onMove(file.id, -1)
			},
			{
				id: 'move-down',
				label: t('sidebar.moveDown'),
				icon: ArrowDown,
				shortcut: 'Alt+↓',
				disabled: !canMoveDown,
				onSelect: () => onMove(file.id, 1)
			},
			{
				id: 'edit-copy',
				label: t('palette.editCopy'),
				icon: Copy,
				onSelect: () => filesStore.editCopy(file.id)
			},
			...(isDiskLinkingAvailable() || file.sourceFileId
				? [
						{
							id: 'edit-original',
							label: t('palette.editOriginal'),
							icon: Link2,
							onSelect: () => void filesStore.editOriginal(file.id)
						}
					]
				: []),
			{ kind: 'separator', id: 'sep-close' },
			{
				id: 'close',
				label: t('sidebar.closeFile', { label: filesStore.displayTitle(file.id) }),
				icon: X,
				...(close ? { shortcut: close } : {}),
				onSelect: () => filesStore.close(file.id)
			},
			{
				id: 'delete',
				label: t('palette.deleteFile'),
				icon: Trash2,
				danger: true,
				onSelect: () => onDelete(file.id)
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
	aria-label={t('sidebar.fileActions')}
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
