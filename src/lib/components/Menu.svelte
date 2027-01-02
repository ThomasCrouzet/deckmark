<script lang="ts" module>
	import type { Component } from 'svelte';

	/**
	 * One command of the menu. `onSelect` runs after the menu closes. An item
	 * with `submenu` opens a second menu and has no `onSelect`.
	 */
	export type MenuItem = {
		kind?: 'item';
		id: string;
		label: string;
		icon?: Component<{ size?: number | string }>;
		/** Shortcut text from the product shortcut table, for example `keyboardStore.label(id)`. */
		shortcut?: string;
		/** Short value after the label, for example the current choice of a submenu. */
		meta?: string;
		danger?: boolean;
		disabled?: boolean;
		/** A choice of a set (role menuitemradio). `true` marks the current one. */
		checked?: boolean;
		onSelect?: () => void;
		/** Items of the submenu. A submenu has one level only. */
		submenu?: MenuItem[];
	};
	export type MenuSeparator = { kind: 'separator'; id: string };
	/** Group title (op/common.jsx Group): a visual title, not a command. */
	export type MenuGroup = { kind: 'group'; id: string; label: string };
	export type MenuEntry = MenuItem | MenuSeparator | MenuGroup;

	/**
	 * Keyboard rule for the trigger button (ARIA menu button pattern). Call it
	 * from the trigger `onkeydown`. ArrowDown opens the menu on the first item,
	 * ArrowUp opens it on the last item. Returns null for other keys.
	 */
	export function menuTriggerKey(event: KeyboardEvent): 'first' | 'last' | null {
		if (event.key === 'ArrowDown') return 'first';
		if (event.key === 'ArrowUp') return 'last';
		return null;
	}
</script>

<script lang="ts">
	// Anchored menu (decision O2). The consumer owns the trigger button and the
	// `open` state:
	//
	//   <button bind:this={trigger} aria-haspopup="menu" aria-expanded={open}
	//     aria-controls="export-menu" onclick={() => (open = !open)}>…</button>
	//   <Menu bind:open anchor={trigger} id="export-menu" label={…} {items} />
	//
	// Behavior: role="menu" with role="menuitem" buttons and roving focus.
	// ArrowDown and ArrowUp move and wrap, Home and End go to the ends, a
	// printed character moves to the next item that starts with the typed
	// text. Enter and Space run the item. Escape and Tab close the menu and
	// return focus to the trigger. A pointer press outside closes the menu.
	// The menu flips above the trigger and to the trigger end edge when it
	// does not fit in the viewport. On a phone width with a coarse pointer
	// (src/lib/ui/breakpoints.ts) it is a bottom sheet over a scrim.
	// Submenu: ArrowRight, Enter, Space, a click or the pointer on the parent
	// item opens it. ArrowLeft and Escape close it and return focus to the
	// parent item. It opens at the start side of a menu anchored at its end
	// (placement bottom-end), else at the end side. It flips when it does not
	// fit. In the bottom sheet, its items show inline under
	// a group title.
	// The menu renders in <body>, so a container query, a transform or an
	// `inert` region around the trigger does not clip or block it.
	import { tick } from 'svelte';
	import { Check, ChevronRight } from '@lucide/svelte';
	import { isClosingEscape, isComposingKey } from '#lib/ui/keyboard-escape.js';
	import { usesBottomSheet } from '#lib/ui/breakpoints.js';

	type Props = {
		open?: boolean;
		anchor: HTMLElement | null | undefined;
		items: MenuEntry[];
		id?: string;
		label?: string;
		labelledby?: string;
		placement?: 'bottom-start' | 'bottom-end';
		initialFocus?: 'first' | 'last';
		testid?: string;
		onclose?: () => void;
	};

	let {
		open = $bindable(false),
		anchor,
		items,
		id,
		label,
		labelledby,
		placement = 'bottom-start',
		initialFocus = 'first',
		testid,
		onclose
	}: Props = $props();

	const GAP = 4;
	const MARGIN = 8;
	const TYPEAHEAD_MS = 500;

	let menu = $state<HTMLUListElement | null>(null);
	let subMenu = $state<HTMLUListElement | null>(null);
	let subParent = $state<MenuItem | null>(null);
	let subTop = $state(0);
	let subLeft = $state(0);
	let sheet = $state(false);
	let top = $state(0);
	// Height cap of an anchored menu: the room on the side where it opens.
	let maxHeight = $state<number | null>(null);
	let left = $state(0);
	let side = $state<'below' | 'above'>('below');
	let typed = '';
	let typedAt = 0;

	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return {
			destroy() {
				node.remove();
			}
		};
	}

	// In the bottom sheet, a submenu shows inline: its parent becomes a group
	// title and its items follow.
	const entries = $derived.by((): MenuEntry[] =>
		sheet
			? items.flatMap((entry): MenuEntry[] =>
					entry.kind !== 'separator' && entry.kind !== 'group' && entry.submenu
						? [{ kind: 'group', id: `${entry.id}-group`, label: entry.label }, ...entry.submenu]
						: [entry]
				)
			: items
	);
	const subId = $derived(`${id ?? 'menu'}-sub`);

	function commandOf(element: Element | null, list: MenuEntry[]): MenuItem | undefined {
		const key = element instanceof HTMLElement ? element.dataset.menuItem : undefined;
		if (!key) return undefined;
		return list.find(
			(entry): entry is MenuItem =>
				entry.kind !== 'separator' && entry.kind !== 'group' && entry.id === key
		);
	}

	function itemsOf(root: HTMLElement | null): HTMLElement[] {
		return root ? [...root.querySelectorAll<HTMLElement>(':scope > li > [data-menu-item]')] : [];
	}

	function menuItems(): HTMLElement[] {
		return itemsOf(menu);
	}

	function focusIn(list: HTMLElement[], index: number) {
		if (!list.length) return;
		const next = ((index % list.length) + list.length) % list.length;
		list[next]?.focus();
	}

	function focusAt(index: number) {
		focusIn(menuItems(), index);
	}

	function placeSub() {
		if (!subMenu || !menu || !subParent) return;
		const row = menu
			.querySelector<HTMLElement>(`[data-menu-item="${CSS.escape(subParent.id)}"]`)
			?.getBoundingClientRect();
		if (!row) return;
		const box = menu.getBoundingClientRect();
		const width = subMenu.offsetWidth;
		const height = subMenu.offsetHeight;
		const viewWidth = document.documentElement.clientWidth;
		const viewHeight = window.innerHeight;
		// A menu anchored at its end (More, Export) opens the submenu at its
		// start side, as the More frame shows. Each side falls back to the
		// other one when it does not fit.
		const end = box.right + GAP;
		const start = box.left - GAP - width;
		const endFits = end + width <= viewWidth - MARGIN;
		const startFits = start >= MARGIN;
		if (placement === 'bottom-end' && startFits) subLeft = start;
		else if (endFits) subLeft = end;
		else if (startFits) subLeft = start;
		else subLeft = Math.max(MARGIN, viewWidth - MARGIN - width);
		subTop = Math.max(MARGIN, Math.min(row.top - 4, viewHeight - MARGIN - height));
	}

	function openSub(item: MenuItem, focus: 'checked' | 'none') {
		if (item.disabled || !item.submenu) return;
		subParent = item;
		void tick().then(() => {
			placeSub();
			if (focus === 'none') return;
			const list = itemsOf(subMenu);
			const checked = item.submenu?.findIndex((entry) => entry.checked) ?? -1;
			focusIn(list, Math.max(0, checked));
		});
	}

	function closeSub(restoreFocus: boolean) {
		const parent = subParent;
		subParent = null;
		if (restoreFocus && parent)
			menu?.querySelector<HTMLElement>(`[data-menu-item="${CSS.escape(parent.id)}"]`)?.focus();
	}

	function place() {
		if (!menu || !anchor || sheet) return;
		const box = anchor.getBoundingClientRect();
		const width = menu.offsetWidth;
		// The natural height, before any cap of an earlier placement.
		const height = menu.scrollHeight;
		const viewWidth = document.documentElement.clientWidth;
		const viewHeight = window.innerHeight;
		let x = placement === 'bottom-end' ? box.right - width : box.left;
		if (x + width > viewWidth - MARGIN) x = box.right - width;
		if (x < MARGIN) x = box.left;
		left = Math.max(MARGIN, Math.min(x, viewWidth - MARGIN - width));
		const below = box.bottom + GAP;
		const roomBelow = viewHeight - MARGIN - below;
		const roomAbove = box.top - GAP - MARGIN;
		if (height <= roomBelow || roomBelow >= roomAbove) {
			// A menu taller than the room below keeps its place under the
			// trigger and scrolls; it never covers the trigger or the top bar.
			side = 'below';
			maxHeight = height > roomBelow ? Math.max(roomBelow, 0) : null;
			top = below;
		} else {
			side = 'above';
			maxHeight = height > roomAbove ? Math.max(roomAbove, 0) : null;
			top = box.top - GAP - Math.min(height, roomAbove);
		}
	}

	function close(restoreFocus: boolean) {
		if (!open) return;
		subParent = null;
		open = false;
		onclose?.();
		if (restoreFocus) anchor?.focus();
	}

	function run(item: MenuItem) {
		if (item.disabled) return;
		if (item.submenu) {
			// The pointer opens the submenu before the click, so a click must not
			// close it. Escape and ArrowLeft close it.
			openSub(item, 'checked');
			return;
		}
		close(true);
		item.onSelect?.();
	}

	function typeahead(key: string, current: number, list: HTMLElement[]) {
		const now = Date.now();
		typed = now - typedAt > TYPEAHEAD_MS ? key : typed + key;
		typedAt = now;
		// The same letter again cycles through the items that start with it.
		const repeat = [...typed].every((char) => char === typed[0]);
		const text = (repeat ? key : typed).toLocaleLowerCase();
		const start = repeat ? current + 1 : Math.max(current, 0);
		for (let step = 0; step < list.length; step++) {
			const candidate = list[(start + step) % list.length];
			const name = candidate?.dataset.label?.toLocaleLowerCase() ?? '';
			if (name.startsWith(text)) {
				candidate?.focus();
				return;
			}
		}
	}

	function onkeydown(event: KeyboardEvent) {
		if (isComposingKey(event)) return;
		const inSub = !!subMenu && subMenu.contains(document.activeElement);
		const list = inSub ? itemsOf(subMenu) : menuItems();
		const current = list.indexOf(document.activeElement as HTMLElement);
		const entry = commandOf(document.activeElement, inSub ? (subParent?.submenu ?? []) : entries);
		if (inSub && (isClosingEscape(event) || event.key === 'ArrowLeft')) {
			closeSub(true);
		} else if (isClosingEscape(event) || event.key === 'Tab') {
			close(true);
		} else if (event.key === 'ArrowDown') {
			focusIn(list, current + 1);
		} else if (event.key === 'ArrowUp') {
			focusIn(list, current < 0 ? -1 : current - 1);
		} else if (event.key === 'Home' || event.key === 'PageUp') {
			focusIn(list, 0);
		} else if (event.key === 'End' || event.key === 'PageDown') {
			focusIn(list, -1);
		} else if (event.key === 'ArrowRight' && !inSub && entry?.submenu) {
			openSub(entry, 'checked');
		} else if (event.key === 'Enter' || event.key === ' ') {
			if (entry) run(entry);
		} else if (
			event.key.length === 1 &&
			!event.ctrlKey &&
			!event.metaKey &&
			!event.altKey &&
			event.key.trim()
		) {
			typeahead(event.key, current, list);
		} else {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
	}

	function hover(event: PointerEvent, entry: MenuItem, inSub: boolean) {
		const target = event.currentTarget as HTMLElement;
		if (event.pointerType === 'touch') return;
		if (document.activeElement !== target) target.focus();
		if (inSub || sheet) return;
		if (entry.submenu) {
			if (subParent?.id !== entry.id) openSub(entry, 'none');
		} else if (subParent) {
			subParent = null;
		}
	}

	$effect(() => {
		if (!open) return;
		sheet = usesBottomSheet();
		typed = '';
		const first = initialFocus === 'last' ? -1 : 0;
		void tick().then(() => {
			place();
			focusAt(first);
		});
		const outside = (event: PointerEvent) => {
			const target = event.target as Node | null;
			if (
				!target ||
				menu?.contains(target) ||
				subMenu?.contains(target) ||
				anchor?.contains(target)
			)
				return;
			if (target instanceof Element && target.closest('.ui-menu-scrim')) return;
			close(false);
		};
		const relayout = () => {
			sheet = usesBottomSheet();
			if (sheet) subParent = null;
			place();
			placeSub();
		};
		document.addEventListener('pointerdown', outside, true);
		window.addEventListener('resize', relayout);
		window.addEventListener('scroll', relayout, true);
		return () => {
			document.removeEventListener('pointerdown', outside, true);
			window.removeEventListener('resize', relayout);
			window.removeEventListener('scroll', relayout, true);
		};
	});
</script>

{#if open}
	<div class="ui-menu-layer" use:portal>
		{#if sheet}
			<!-- The scrim is a pointer target only. Escape closes the sheet from the keyboard. -->
			<div class="ui-scrim ui-menu-scrim" aria-hidden="true" onclick={() => close(true)}></div>
		{/if}
		<ul
			bind:this={menu}
			{id}
			role="menu"
			aria-label={label}
			aria-labelledby={labelledby}
			tabindex="-1"
			class="ui-menu ui-menu-pop"
			class:ui-menu--sheet={sheet}
			data-side={sheet ? 'sheet' : side}
			data-testid={testid}
			style:top={sheet ? null : `${top}px`}
			style:left={sheet ? null : `${left}px`}
			style:max-height={sheet || maxHeight === null ? null : `${maxHeight}px`}
			{onkeydown}
		>
			{#if sheet}
				<!-- Phone sheet head (op/screens/phone/more-sheet.jsx): grabber and
				     title. Visual only: the menu name already carries the title. -->
				<li aria-hidden="true" class="ui-menu-sheet-head">
					<span class="ui-menu-grabber"></span>
					{#if label}<span class="ui-menu-sheet-title">{label}</span>{/if}
				</li>
			{/if}
			{#each entries as entry (entry.id)}
				{#if entry.kind === 'separator'}
					<li role="separator" class="ui-menu-sep"></li>
				{:else if entry.kind === 'group'}
					<!-- The menu name carries the purpose; the title is visual only. -->
					<li aria-hidden="true" class="ui-group-title ui-menu-group">
						{entry.label}
					</li>
				{:else}
					<li role="none">
						{@render row(entry, false)}
					</li>
				{/if}
			{/each}
		</ul>
		{#if subParent?.submenu && !sheet}
			<ul
				bind:this={subMenu}
				id={subId}
				role="menu"
				aria-label={subParent.label}
				tabindex="-1"
				class="ui-menu ui-menu-pop ui-menu--sub"
				data-testid={testid ? `${testid}-sub` : undefined}
				style:top={`${subTop}px`}
				style:left={`${subLeft}px`}
				{onkeydown}
			>
				{#each subParent.submenu as entry (entry.id)}
					<li role="none">
						{@render row(entry, true)}
					</li>
				{/each}
			</ul>
		{/if}
	</div>
{/if}

{#snippet row(entry: MenuItem, inSub: boolean)}
	<button
		type="button"
		role={entry.checked === undefined ? 'menuitem' : 'menuitemradio'}
		tabindex="-1"
		class="ui-menu-item"
		class:ui-menu-item--danger={entry.danger}
		class:is-checked={entry.checked}
		aria-checked={entry.checked === undefined ? undefined : entry.checked}
		aria-disabled={entry.disabled ? 'true' : undefined}
		aria-haspopup={entry.submenu ? 'menu' : undefined}
		aria-expanded={entry.submenu ? subParent?.id === entry.id : undefined}
		aria-controls={entry.submenu && subParent?.id === entry.id ? subId : undefined}
		data-label={entry.label}
		data-menu-item={entry.id}
		onclick={() => run(entry)}
		onpointermove={(event) => hover(event, entry, inSub)}
	>
		{#if entry.icon}
			<entry.icon size={16} />
		{/if}
		<span class="ui-menu-label">{entry.label}</span>
		{#if entry.meta}
			<span class="ui-micro ui-menu-meta">{entry.meta}</span>
		{/if}
		{#if entry.shortcut}
			<kbd class="ui-kbd ui-kbd--plain">{entry.shortcut}</kbd>
		{/if}
		{#if entry.checked}
			<Check size={16} class="ui-menu-trail" aria-hidden="true" />
		{/if}
		{#if entry.submenu}
			<ChevronRight size={16} class="ui-menu-trail" aria-hidden="true" />
		{/if}
	</button>
{/snippet}

<style>
	.ui-menu-pop {
		position: fixed;
		z-index: var(--z-dialog-top);
		max-width: calc(100vw - 16px);
		max-height: calc(100dvh - 16px);
		overflow-y: auto;
	}
	/* Width submenu (op/screens/shell/more-menu.jsx): 200 wide. */
	.ui-menu--sub {
		min-width: 200px;
	}
	/* Current choice: Selected fill, medium label, check (Row state selected). */
	.ui-menu-pop :global(.ui-menu-item.is-checked) {
		background: var(--color-selected);
		font-weight: 500;
	}
	.ui-menu-pop :global(.ui-menu-item .ui-menu-trail) {
		flex: none;
		color: var(--color-dim);
	}
	.ui-menu-pop :global(.ui-menu-item.is-checked .ui-menu-trail) {
		color: var(--color-ink);
	}
	.ui-menu-scrim {
		position: fixed;
		inset: 0;
		z-index: var(--z-dialog-top);
	}
	.ui-menu--sheet {
		top: auto;
		right: 0;
		bottom: 0;
		left: 0;
		width: 100%;
		max-width: none;
		max-height: 70dvh;
		padding: 8px 8px calc(8px + var(--mdsh-safe-bottom, 0px));
		border-bottom: 0;
		border-radius: var(--radius-round) var(--radius-round) 0 0;
	}
	.ui-menu-sheet-head {
		position: sticky;
		top: -8px;
		z-index: var(--z-raised);
		display: flex;
		flex-direction: column;
		margin: -8px -8px 4px;
		padding: 8px 16px 8px;
		background: inherit;
	}
	/* The more sheet keeps All commands pinned at its foot as an outlined
	   full-width button above a divider (op/screens/phone/more-sheet.jsx). */
	.ui-menu--sheet[data-testid='more-menu'] > li:last-child {
		position: sticky;
		bottom: calc(-8px - var(--mdsh-safe-bottom, 0px));
		z-index: var(--z-raised);
		margin: 4px -8px calc(-8px - var(--mdsh-safe-bottom, 0px));
		padding: 8px 16px calc(8px + var(--mdsh-safe-bottom, 0px));
		border-top: 1px solid var(--color-line);
		background: inherit;
	}
	.ui-menu--sheet[data-testid='more-menu'] > li:last-child > :global([role='menuitem']) {
		justify-content: center;
		border: 1px solid var(--color-edge);
		border-radius: var(--radius-control);
		/* Touch button label: 15 px (op/common.jsx Btn). */
		font-size: 15px;
	}
	.ui-menu--sheet[data-testid='more-menu'] > li.ui-menu-sep:nth-last-child(2) {
		display: none;
	}
	.ui-menu-grabber {
		align-self: center;
		width: 36px;
		height: 4px;
		margin-bottom: 12px;
		border-radius: 2px;
		background: var(--color-edge);
	}
	.ui-menu-sheet-title {
		color: var(--color-ink);
		font-size: 16px;
		font-weight: 600;
		line-height: 24px;
	}
	@media (prefers-reduced-motion: no-preference) {
		.ui-menu-pop {
			animation: menu-in var(--dur-menu) var(--ease-default);
		}
		.ui-menu--sheet {
			animation: sheet-in var(--dur-sheet-in) var(--ease-sheet);
		}
	}
	@keyframes menu-in {
		from {
			opacity: 0;
			transform: translateY(-4px);
		}
	}
	@keyframes sheet-in {
		from {
			transform: translateY(100%);
		}
	}
</style>
