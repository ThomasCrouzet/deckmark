<script lang="ts">
	import { ArrowDown, ArrowUp } from '@lucide/svelte';
	import { onDestroy, onMount } from 'svelte';
	import type { EditMode } from '#lib/types.js';
	import { t } from '#lib/i18n/index.js';

	interface Props {
		contentRoot: HTMLElement | null;
		mode: EditMode;
		activeId: string | null;
	}

	let { contentRoot, mode, activeId }: Props = $props();
	let scrollable = $state(false);
	let canUp = $state(false);
	let canDown = $state(false);
	// 0-100, drives the progress line of the compact control.
	let progress = $state(0);
	// A phone shows one contextual control instead of two side-by-side FABs.
	let compact = $state(false);

	onMount(() => {
		const query = window.matchMedia('(max-width: 639px)');
		const sync = () => (compact = query.matches);
		sync();
		query.addEventListener('change', sync);
		return () => query.removeEventListener('change', sync);
	});

	// Resolve the live scroller at call time. A stale element from another
	// mode or file can therefore never receive the scroll.
	function scroller(): HTMLElement | null {
		const root = contentRoot;
		if (!root) return null;
		if (mode === 'read') return root.querySelector<HTMLElement>('.mdsh-read');
		if (mode === 'source') return root.querySelector<HTMLElement>('.cm-scroller');
		return root.querySelector<HTMLElement>('.mdsh-editor');
	}

	function update() {
		const element = scroller();
		if (!element) {
			scrollable = false;
			canUp = false;
			canDown = false;
			progress = 0;
			return;
		}
		scrollable = element.scrollHeight > element.clientHeight + 24;
		canUp = element.scrollTop > 1;
		canDown = element.scrollTop + element.clientHeight < element.scrollHeight - 2;
		const range = element.scrollHeight - element.clientHeight;
		progress = range > 0 ? Math.round((element.scrollTop / range) * 100) : 0;
	}

	/** Stops the bottom pin of the previous jump. */
	let cancelPin: (() => void) | null = null;

	/**
	 * A virtualized note reports an estimated scroll height until its lines are
	 * measured. A jump to the estimated bottom then stops short of the real end.
	 * Pin the bottom while the height changes, and stop at the first user input,
	 * after a stable frame, or after a bounded number of frames.
	 */
	function pinBottom(element: HTMLElement, behavior: 'auto' | 'smooth'): void {
		cancelPin?.();
		let frame = 0;
		let frames = 0;
		let stable = 0;
		let height = element.scrollHeight;
		const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
		const stop = () => {
			if (frame) cancelAnimationFrame(frame);
			frame = 0;
			for (const name of events) window.removeEventListener(name, stop, true);
			if (cancelPin === stop) cancelPin = null;
		};
		const step = () => {
			frame = 0;
			if (!element.isConnected || ++frames > 120) return stop();
			if (element.scrollHeight === height) {
				if (++stable >= 3) return stop();
			} else {
				height = element.scrollHeight;
				stable = 0;
				element.scrollTo({ top: height, behavior });
			}
			frame = requestAnimationFrame(step);
		};
		cancelPin = stop;
		// Register after the current event so the shortcut key itself does not stop the pin.
		frame = requestAnimationFrame(() => {
			for (const name of events) window.addEventListener(name, stop, true);
			step();
		});
	}

	function go(edge: 'top' | 'bottom') {
		const element = scroller();
		if (!element) return;
		const reduced =
			typeof window.matchMedia === 'function' &&
			window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		const behavior: 'auto' | 'smooth' = reduced ? 'auto' : 'smooth';
		cancelPin?.();
		element.scrollTo({ top: edge === 'top' ? 0 : element.scrollHeight, behavior });
		if (edge === 'bottom') pinBottom(element, behavior);
	}

	let bound: HTMLElement | null = null;
	let unbind: (() => void) | null = null;
	let scheduled = 0;
	let bindFrame = 0;

	/** Coalesces content mutations into one geometry read per frame. */
	function scheduleUpdate(): void {
		if (scheduled) return;
		scheduled = requestAnimationFrame(() => {
			scheduled = 0;
			update();
		});
	}

	/** Coalesces root mutations into one scroller-identity check per frame. */
	function scheduleBind(): void {
		if (bindFrame) return;
		bindFrame = requestAnimationFrame(() => {
			bindFrame = 0;
			bind();
		});
	}

	function bind() {
		const element = scroller();
		if (element === bound) {
			// A content mutation did not replace the live scroller. Defer the
			// scrollHeight/clientHeight read to the coalesced update instead of
			// forcing layout in the mutation task.
			scheduleUpdate();
			return;
		}
		unbind?.();
		unbind = null;
		bound = element;
		if (!element) {
			update();
			return;
		}
		update();
		element.addEventListener('scroll', update, { passive: true });
		const observer = new ResizeObserver(scheduleUpdate);
		observer.observe(element);
		const mutations = new MutationObserver(scheduleUpdate);
		// A text mutation changes no scroll target until the next scroll or
		// resize. Structural nodes still refresh the button state.
		mutations.observe(element, { childList: true, subtree: true });
		unbind = () => {
			element.removeEventListener('scroll', update);
			observer.disconnect();
			mutations.disconnect();
		};
	}

	$effect(() => {
		void mode;
		void activeId;
		void contentRoot;
		const root = contentRoot;
		if (!root) return;
		// Edit, Source and Read mount their scroll container lazily. Observe the
		// content root so a late mount still binds, and a file switch rebinds.
		scheduleBind();
		const rootObserver = new MutationObserver(scheduleBind);
		rootObserver.observe(root, { childList: true, subtree: true });
		return () => {
			rootObserver.disconnect();
			if (scheduled) cancelAnimationFrame(scheduled);
			scheduled = 0;
			if (bindFrame) cancelAnimationFrame(bindFrame);
			bindFrame = 0;
			unbind?.();
			unbind = null;
			bound = null;
			cancelPin?.();
		};
	});

	function onKeydown(event: KeyboardEvent) {
		if (event.defaultPrevented || event.isComposing || event.repeat) return;
		if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		if (event.key !== 'Home' && event.key !== 'End') return;
		const target = event.target instanceof Element ? event.target : null;
		// A foreground modal or an inert workspace owns the keyboard.
		if (target?.closest('[inert]')) return;
		if (
			typeof document !== 'undefined' &&
			document.querySelector('[role="dialog"][aria-modal="true"]')
		)
			return;
		// Keep native editing keys for fields outside the active note.
		if (
			target?.closest('input, textarea, select, [contenteditable="true"]') &&
			!contentRoot?.contains(target)
		)
			return;
		const element = scroller();
		// A short note has no scroll target, so the shortcut is not a document
		// navigation command and the browser keeps it.
		if (!element || !element.isConnected) return;
		if (element.scrollHeight <= element.clientHeight + 24) return;
		event.preventDefault();
		go(event.key === 'Home' ? 'top' : 'bottom');
	}

	if (typeof window !== 'undefined') window.addEventListener('keydown', onKeydown);
	onDestroy(() => {
		window.removeEventListener('keydown', onKeydown);
		cancelPin?.();
	});
</script>

{#if scrollable}
	<div class="mdsh-scroll-nav" role="group" aria-label={t('scroll.navigation')}>
		{#if compact}
			<!-- One contextual control at phone widths: it points to the next
			     reachable edge, and the line at its bottom shows the position. -->
			<button
				type="button"
				class="mdsh-scroll-toggle"
				onclick={() => go(canDown ? 'bottom' : 'top')}
				aria-label={t(canDown ? 'scroll.toBottom' : 'scroll.toTop')}
				aria-keyshortcuts={canDown ? 'Alt+End' : 'Alt+Home'}
				title={`${t(canDown ? 'scroll.toBottom' : 'scroll.toTop')} (${
					canDown ? 'Alt+End' : 'Alt+Home'
				})`}
				style:--scroll-progress="{progress}%"
				data-testid="scroll-nav-toggle"
			>
				{#if canDown}
					<ArrowDown size={16} aria-hidden="true" />
				{:else}
					<ArrowUp size={16} aria-hidden="true" />
				{/if}
			</button>
		{:else}
			<button
				type="button"
				onclick={() => go('top')}
				disabled={!canUp}
				aria-label={t('scroll.toTop')}
				aria-keyshortcuts="Alt+Home"
				title={`${t('scroll.toTop')} (Alt+Home)`}
				data-testid="scroll-top"
			>
				<ArrowUp size={16} aria-hidden="true" />
			</button>
			<button
				type="button"
				onclick={() => go('bottom')}
				disabled={!canDown}
				aria-label={t('scroll.toBottom')}
				aria-keyshortcuts="Alt+End"
				title={`${t('scroll.toBottom')} (Alt+End)`}
				data-testid="scroll-bottom"
			>
				<ArrowDown size={16} aria-hidden="true" />
			</button>
		{/if}
	</div>
{/if}

<style>
	.mdsh-scroll-nav {
		position: absolute;
		/* Clear the native scrollbar gutter so the thumb stays draggable. */
		right: max(3rem, env(safe-area-inset-right));
		bottom: max(0.5rem, env(safe-area-inset-bottom));
		z-index: var(--z-sticky);
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}
	/* The Source find panel fills the pane bottom (editor/find-replace.jsx)
	   and has its own next and previous, so the scroll buttons step aside.
	   The :has() subject is the one content column: an unanchored :has()
	   slowed style updates in Firefox (offline-review.spec.ts:279). */
	:global(.mdsh-content-col:has(.cm-panels-bottom)) .mdsh-scroll-nav {
		display: none;
	}
	.mdsh-scroll-nav button {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 2.25rem;
		height: 2.25rem;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: color-mix(in oklab, var(--color-bg-1) 88%, transparent);
		color: var(--color-fg-muted);
		box-shadow: var(--shadow-float);
		cursor: pointer;
	}
	.mdsh-scroll-nav button:hover:not(:disabled) {
		color: var(--color-fg);
		border-color: var(--color-border-strong);
	}
	.mdsh-scroll-nav .mdsh-scroll-toggle {
		/* The compact control is the only pointer target in the thumb zone, so
		   keep the 44 px touch size at every pointer type. */
		width: 2.75rem;
		height: 2.75rem;
		/* The line reports the reading position without adding a second control. */
		background-image: linear-gradient(var(--color-accent), var(--color-accent));
		background-repeat: no-repeat;
		background-position: center calc(100% - 5px);
		background-size: var(--scroll-progress, 0%) 2px;
	}
	.mdsh-scroll-nav button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.mdsh-scroll-nav button:disabled {
		opacity: 0.35;
		cursor: default;
	}
	@media (pointer: coarse) {
		.mdsh-scroll-nav button {
			width: 2.75rem;
			height: 2.75rem;
		}
	}
</style>
