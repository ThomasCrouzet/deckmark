<script module lang="ts">
	// DeckMark 4 toast anchor (op/screens/shell/undo-toast.jsx, overlays/toasts.jsx):
	// every toast stack sits centered over the work column, 16 px above the
	// status bar, or 12 px above the phone bars. The notice stack
	// (Toasts.svelte) sits above the undo stack, so this module also shares the
	// height of the undo stack.
	export const toastAnchor = $state({
		/** Distance from the viewport bottom to the bottom of the stack, in px. */
		bottom: 16,
		/** Horizontal center of the work column, in px. 0 means the viewport center. */
		center: 0,
		/** Distance from the viewport right edge to the work column end, in px. */
		right: 0,
		/** Height of the visible undo stack, in px. 0 when it is empty. */
		undoHeight: 0
	});

	const GAP_ABOVE_STATUS_BAR = 16;
	const GAP_ABOVE_BOTTOM_BAR = 12;
	const GAP_WITHOUT_BAR = 16;

	let watchers = 0;
	let stopWatch: (() => void) | null = null;

	function visibleBox(selector: string): DOMRect | null {
		const element = document.querySelector(selector);
		if (!(element instanceof HTMLElement)) return null;
		const box = element.getBoundingClientRect();
		return box.width > 0 && box.height > 0 ? box : null;
	}

	function measureAnchor(): void {
		const height = window.innerHeight;
		// The shell lot marks the phone bottom bar with `data-bottom-bar`.
		const bottomBar = visibleBox('[data-bottom-bar]');
		const statusBar = visibleBox('#app-statusbar');
		const safeBottom =
			parseFloat(
				getComputedStyle(document.documentElement).getPropertyValue('--mdsh-safe-bottom')
			) || 0;
		// On a phone the status bar is above the bottom bar. A notice covers
		// neither of them, so the save state stays readable.
		if (bottomBar)
			toastAnchor.bottom =
				height - Math.min(bottomBar.top, statusBar?.top ?? height) + GAP_ABOVE_BOTTOM_BAR;
		else if (statusBar) toastAnchor.bottom = height - statusBar.top + GAP_ABOVE_STATUS_BAR;
		else toastAnchor.bottom = safeBottom + GAP_WITHOUT_BAR;
		const main = visibleBox('#main');
		// The Contents column or the slide properties column ends the work column.
		const inspector =
			visibleBox('#main .mdsh-toc-col') ?? visibleBox('#main [data-testid="slide-inspector"]');
		if (main && main.width >= 320) {
			const right = inspector && inspector.left > main.left ? inspector.left : main.right;
			toastAnchor.center = main.left + (right - main.left) / 2;
			toastAnchor.right = Math.max(0, document.documentElement.clientWidth - right);
		} else {
			toastAnchor.center = 0;
			toastAnchor.right = 0;
		}
	}

	function startWatch(): () => void {
		let frame = 0;
		// Do not change layout during ResizeObserver delivery in WebKit.
		const schedule = () => {
			if (!frame) frame = requestAnimationFrame(() => ((frame = 0), measureAnchor()));
		};
		measureAnchor();
		const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
		for (const selector of ['#main', '#app-statusbar', '[data-bottom-bar]']) {
			const element = document.querySelector(selector);
			if (element) observer?.observe(element);
		}
		window.addEventListener('resize', schedule);
		// A change of the --mdsh-safe-* insets on the root moves the bars but
		// fires no resize. A mutation callback is a microtask, not a
		// ResizeObserver delivery, so the anchor is measured at once.
		const insets =
			typeof MutationObserver === 'undefined' ? null : new MutationObserver(measureAnchor);
		insets?.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
		return () => {
			observer?.disconnect();
			insets?.disconnect();
			window.removeEventListener('resize', schedule);
			if (frame) cancelAnimationFrame(frame);
		};
	}

	/** Keeps `toastAnchor` current while one or more stacks are visible. */
	export function watchToastAnchor(): () => void {
		if (watchers++ === 0) stopWatch = startWatch();
		return () => {
			if (--watchers === 0) {
				stopWatch?.();
				stopWatch = null;
			}
		};
	}
</script>

<script lang="ts">
	import { filesStore } from '#lib/files.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import { onMount } from 'svelte';
	import { RotateCcw, Trash2 } from '@lucide/svelte';

	function stripExt(name: string) {
		return name.replace(/\.[a-z0-9]{1,10}$/i, '');
	}

	// §B1.2 - Caps at 3 visible toasts: on mobile, 5 toasts at ~50 px
	// each hid ~250 px (half an iPhone SE). Beyond that, a condensed
	// "and N more" toast gives the count without saturating the screen; the
	// hidden files remain restorable via a 2nd quick close
	// (the first toasts purge at 5 s, then the next ones rise up).
	const MAX_VISIBLE = 3;
	let now = $state(Date.now());
	onMount(() => {
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});
	const recent = $derived(filesStore.trash.filter((entry) => entry.trashedAt > now - 5000));
	const visible = $derived(recent.slice(0, MAX_VISIBLE));
	const overflow = $derived(Math.max(0, recent.length - MAX_VISIBLE));

	const shown = $derived(recent.length > 0);
	$effect(() => {
		if (!shown) return;
		const stop = watchToastAnchor();
		return () => {
			stop();
			toastAnchor.undoHeight = 0;
		};
	});
	let stackHeight = $state(0);
	$effect(() => {
		toastAnchor.undoHeight = shown ? stackHeight : 0;
	});
</script>

{#if recent.length > 0}
	<div
		class="mdsh-toast-stack pointer-events-none fixed z-[var(--z-drawer)] flex flex-col items-center gap-2"
		style:bottom="calc({toastAnchor.bottom}px + var(--mdsh-keyboard-inset, 0px))"
		style:left={toastAnchor.center ? `${toastAnchor.center}px` : '50%'}
		bind:clientHeight={stackHeight}
	>
		{#each visible as entry (entry.file.id)}
			<div class="ui-toast pointer-events-auto animate-fade-in" role="status">
				<Trash2 class="mdsh-toast-icon" aria-hidden="true" />
				<span class="mdsh-toast-message">
					<span class="text-muted">{t('toast.deleted')}</span>
					<span class="font-medium">{stripExt(entry.file.name)}</span>
				</span>
				<button
					type="button"
					class="ui-btn ui-btn--ghost"
					onclick={() => filesStore.restore(entry.file.id)}
					title={t('toast.undoClose')}
				>
					<RotateCcw aria-hidden="true" />
					{t('toast.undo')}
				</button>
			</div>
		{/each}
		{#if overflow > 0}
			<div
				class="ui-toast mdsh-toast-overflow pointer-events-auto"
				role="status"
				aria-live="polite"
			>
				{t('toast.overflowClosed', { n: overflow })}
			</div>
		{/if}
	</div>
{/if}

<style>
	.mdsh-toast-stack {
		max-width: calc(100vw - 24px);
		transform: translateX(-50%);
	}
	.mdsh-toast-stack :global(.mdsh-toast-icon) {
		flex: none;
		width: 16px;
		height: 16px;
		color: var(--color-muted);
	}
	.mdsh-toast-message {
		display: flex;
		flex: 1;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 6px;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.mdsh-toast-overflow {
		justify-content: center;
		color: var(--color-muted);
		font-size: 12px;
	}
	/* Phone: the toast takes the width of the screen less 12 px on each side. */
	@media (max-width: 599.98px) {
		.mdsh-toast-stack :global(.ui-toast) {
			width: calc(100vw - 24px - var(--mdsh-safe-left) - var(--mdsh-safe-right));
		}
	}
</style>
