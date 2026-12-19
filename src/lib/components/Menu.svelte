<script lang="ts" module>
	import type { Component } from 'svelte';

	/** One command of the menu. `onSelect` runs after the menu closes. */
	export type MenuItem = {
		kind?: 'item';
		id: string;
		label: string;
		icon?: Component<{ size?: number | string }>;
		/** Shortcut text from the product shortcut table, for example `keyboardStore.label(id)`. */
		shortcut?: string;
		danger?: boolean;
		disabled?: boolean;
		onSelect: () => void;
	};
	export type MenuSeparator = { kind: 'separator'; id: string };
	export type MenuEntry = MenuItem | MenuSeparator;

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
	// The menu renders in <body>, so a container query, a transform or an
	// `inert` region around the trigger does not clip or block it.
	import { tick } from 'svelte';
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
	let sheet = $state(false);
	let top = $state(0);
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

	function menuItems(): HTMLElement[] {
		return menu ? [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')] : [];
	}

	function focusAt(index: number) {
		const list = menuItems();
		if (!list.length) return;
		const next = ((index % list.length) + list.length) % list.length;
		list[next]?.focus();
	}

	function place() {
		if (!menu || !anchor || sheet) return;
		const box = anchor.getBoundingClientRect();
		const width = menu.offsetWidth;
		const height = menu.offsetHeight;
		const viewWidth = document.documentElement.clientWidth;
		const viewHeight = window.innerHeight;
		let x = placement === 'bottom-end' ? box.right - width : box.left;
		if (x + width > viewWidth - MARGIN) x = box.right - width;
		if (x < MARGIN) x = box.left;
		left = Math.max(MARGIN, Math.min(x, viewWidth - MARGIN - width));
		const below = box.bottom + GAP;
		const above = box.top - GAP - height;
		if (below + height <= viewHeight - MARGIN || above < MARGIN) {
			side = 'below';
			top = Math.max(MARGIN, Math.min(below, viewHeight - MARGIN - height));
		} else {
			side = 'above';
			top = above;
		}
	}

	function close(restoreFocus: boolean) {
		if (!open) return;
		open = false;
		onclose?.();
		if (restoreFocus) anchor?.focus();
	}

	function run(item: MenuItem) {
		if (item.disabled) return;
		close(true);
		item.onSelect();
	}

	function typeahead(key: string, current: number) {
		const now = Date.now();
		typed = now - typedAt > TYPEAHEAD_MS ? key : typed + key;
		typedAt = now;
		// The same letter again cycles through the items that start with it.
		const repeat = [...typed].every((char) => char === typed[0]);
		const text = (repeat ? key : typed).toLocaleLowerCase();
		const list = menuItems();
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
		const list = menuItems();
		const current = list.indexOf(document.activeElement as HTMLElement);
		if (isClosingEscape(event) || event.key === 'Tab') {
			close(true);
		} else if (event.key === 'ArrowDown') {
			focusAt(current + 1);
		} else if (event.key === 'ArrowUp') {
			focusAt(current < 0 ? -1 : current - 1);
		} else if (event.key === 'Home' || event.key === 'PageUp') {
			focusAt(0);
		} else if (event.key === 'End' || event.key === 'PageDown') {
			focusAt(-1);
		} else if (event.key === 'Enter' || event.key === ' ') {
			const commands = items.filter((item): item is MenuItem => item.kind !== 'separator');
			const entry = commands[current];
			if (entry) run(entry);
		} else if (
			event.key.length === 1 &&
			!event.ctrlKey &&
			!event.metaKey &&
			!event.altKey &&
			event.key.trim()
		) {
			typeahead(event.key, current);
		} else {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
	}

	function hover(event: PointerEvent) {
		const target = event.currentTarget as HTMLElement;
		if (event.pointerType !== 'touch' && document.activeElement !== target) target.focus();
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
			if (!target || menu?.contains(target) || anchor?.contains(target)) return;
			if (target instanceof Element && target.closest('.ui-menu-scrim')) return;
			close(false);
		};
		const relayout = () => {
			sheet = usesBottomSheet();
			place();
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
			{onkeydown}
		>
			{#each items as entry (entry.id)}
				{#if entry.kind === 'separator'}
					<li role="separator" class="ui-menu-sep"></li>
				{:else}
					<li role="none">
						<button
							type="button"
							role="menuitem"
							tabindex="-1"
							class="ui-menu-item"
							class:ui-menu-item--danger={entry.danger}
							aria-disabled={entry.disabled ? 'true' : undefined}
							data-label={entry.label}
							data-menu-item={entry.id}
							onclick={() => run(entry)}
							onpointermove={hover}
						>
							{#if entry.icon}
								<entry.icon size={16} />
							{/if}
							<span class="ui-menu-label">{entry.label}</span>
							{#if entry.shortcut}
								<kbd class="ui-kbd ui-kbd--plain">{entry.shortcut}</kbd>
							{/if}
						</button>
					</li>
				{/if}
			{/each}
		</ul>
	</div>
{/if}

<style>
	.ui-menu-pop {
		position: fixed;
		z-index: var(--z-dialog-top);
		max-width: calc(100vw - 16px);
		max-height: calc(100dvh - 16px);
		overflow-y: auto;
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
