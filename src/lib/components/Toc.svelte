<script lang="ts">
	import {
		completeRenderedHeadings,
		focusDocumentHeading,
		headingIndexForLine,
		invalidateRenderedHeadings,
		sourceHeadingIndex,
		watchRenderedNavigation,
		type DocumentHeading
	} from '#lib/document-navigation.js';
	import type { EditMode } from '#lib/types.js';
	import { t } from '#lib/i18n/index.js';
	import { ListTree } from '@lucide/svelte';
	import { untrack } from 'svelte';

	let {
		container,
		content,
		mode,
		sourceLine,
		onLine,
		onEmpty
	}: {
		container: HTMLElement | null;
		content: string;
		mode: EditMode;
		sourceLine: number;
		onLine: (line: number) => void;
		onEmpty: (empty: boolean) => void;
	} = $props();

	let items = $state<readonly DocumentHeading[]>([]);
	let activeIndex = $state(-1);
	let previousMode: EditMode | undefined;
	let previousRoot: HTMLElement | null = null;

	// Outline length above which the observer stops watching every heading.
	const OBSERVED_FULL_LIMIT = 200;
	// Screens kept observed above and below the viewport. One screen above also
	// covers a text edit that moves the headings by a few lines.
	const OBSERVED_SCREENS_ABOVE = 1;
	const OBSERVED_SCREENS_BELOW = 2;

	// A long note can hold tens of thousands of headings. A new list makes
	// every row update, so keep the current one when the rows stay the same.
	// A click resolves the heading again, so a stale source offset is safe.
	function sameRows(previous: readonly DocumentHeading[], next: readonly DocumentHeading[]) {
		if (previous.length !== next.length) return false;
		for (let index = 0; index < next.length; index += 1) {
			const before = previous[index]!;
			const after = next[index]!;
			if (
				before.text !== after.text ||
				before.level !== after.level ||
				before.line !== after.line ||
				before.element !== after.element
			)
				return false;
		}
		return true;
	}

	$effect(() => {
		if (mode === 'source') {
			activeIndex = headingIndexForLine(items, sourceLine);
		}
	});

	$effect(() => {
		const root = container;
		const selectedMode = mode;
		const text = selectedMode === 'source' ? content : '';
		let timer: ReturnType<typeof setTimeout>;
		let intersection: IntersectionObserver | null = null;
		const modeOrRootChanged = selectedMode !== previousMode || root !== previousRoot;
		const renderedRoot = () =>
			root?.querySelector<HTMLElement>(
				selectedMode === 'read' ? '.mdsh-preview' : '.ProseMirror'
			) ?? null;
		let unwatch: (() => void) | null = null;
		const publishRenderedVisibility = () => {
			if (selectedMode === 'source') return;
			onEmpty(!renderedRoot()?.querySelector('h1,h2,h3,h4,h5,h6'));
		};
		if (modeOrRootChanged) {
			items = [];
			activeIndex = -1;
			previousMode = selectedMode;
			previousRoot = root;
			if (selectedMode === 'source') {
				items = sourceHeadingIndex(text).headings;
				onEmpty(items.length === 0);
			}
		}
		publishRenderedVisibility();
		// A long note can hold thousands of headings. An intersection observer
		// that watches every heading recomputes every intersection on each
		// layout change, and a typed character changes the layout. The observer
		// therefore watches the headings that can reach the active band: the
		// viewport, one screen above it and two screens below it. A short
		// outline keeps the whole list, so a small note does no extra work.
		let tops: number[] = [];
		let measuredFrom = 0;
		let measuredTo = Number.NEGATIVE_INFINITY;
		let observedStart = 0;
		let observedEnd = -1;
		let observedItems: readonly DocumentHeading[] = [];
		let scrollFrame = 0;
		// The rendered document scrolls inside its own region, so the window
		// reads that region instead of the editor column around it.
		const scroller = (): HTMLElement | null =>
			root?.querySelector<HTMLElement>(selectedMode === 'read' ? '.mdsh-read' : '.mdsh-editor') ??
			root ??
			null;
		const measureTops = (list: readonly DocumentHeading[], region: HTMLElement): number[] => {
			// Read the scroll origin once. Each heading then needs one rect read,
			// and a skipped content-visibility block keeps its estimated box.
			const origin = region.getBoundingClientRect().top - region.scrollTop;
			return list.map((item) =>
				item.element?.isConnected
					? item.element.getBoundingClientRect().top - origin
					: Number.POSITIVE_INFINITY
			);
		};
		/**
		 * Measures the heading offsets only when the cached positions stop
		 * covering the viewport. The cache covers several screens in each
		 * direction, so a text edit or one screen of scrolling reuses it.
		 * The measurement reads rects, and the first read lays the document out
		 * again, so a rebuild of the labels must not measure on every key.
		 */
		const ensureTops = (region: HTMLElement): void => {
			const scrolled = region.scrollTop;
			const height = region.clientHeight || 1;
			const covered =
				tops.length === items.length && scrolled >= measuredFrom && scrolled + height <= measuredTo;
			if (covered) return;
			tops = measureTops(items, region);
			measuredFrom = scrolled - height * OBSERVED_SCREENS_ABOVE * 2;
			measuredTo = scrolled + height * (1 + OBSERVED_SCREENS_BELOW * 2);
		};
		const firstAtOrAfter = (offset: number): number => {
			let low = 0;
			let high = tops.length;
			while (low < high) {
				const middle = (low + high) >> 1;
				if ((tops[middle] ?? Number.POSITIVE_INFINITY) < offset) low = middle + 1;
				else high = middle;
			}
			return low;
		};
		const observeWindow = () => {
			if (!intersection) return;
			const region = scroller();
			if (!region) return;
			let start = 0;
			let end = items.length;
			if (items.length > OBSERVED_FULL_LIMIT) {
				ensureTops(region);
				const height = region.clientHeight || 1;
				start = firstAtOrAfter(region.scrollTop - height * OBSERVED_SCREENS_ABOVE);
				end = firstAtOrAfter(region.scrollTop + height * (1 + OBSERVED_SCREENS_BELOW));
			}
			if (start === observedStart && end === observedEnd) return;
			observedStart = start;
			observedEnd = end;
			const previous = new Set(observedItems);
			const next: DocumentHeading[] = [];
			for (let index = start; index < end; index += 1) {
				const item = items[index];
				if (!item?.element) continue;
				next.push(item);
				if (!previous.has(item)) intersection.observe(item.element);
			}
			const kept = new Set(next);
			for (const item of observedItems) {
				if (!kept.has(item) && item.element) intersection.unobserve(item.element);
			}
			observedItems = next;
		};
		const followScroll = () => {
			if (scrollFrame) return;
			scrollFrame = requestAnimationFrame(() => {
				scrollFrame = 0;
				observeWindow();
			});
		};
		const update = () => {
			const next =
				selectedMode === 'source'
					? sourceHeadingIndex(text).headings
					: completeRenderedHeadings(renderedRoot());
			if (
				!sameRows(
					untrack(() => items),
					next
				)
			)
				items = next;
			onEmpty(items.length === 0);
			intersection?.disconnect();
			observedStart = 0;
			observedEnd = -1;
			observedItems = [];
			const region = selectedMode === 'source' ? null : scroller();
			if (region) {
				intersection = new IntersectionObserver(
					(entries) => {
						const visible = entries
							.filter((entry) => entry.isIntersecting)
							.sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
						if (visible[0])
							activeIndex = items.findIndex((item) => item.element === visible[0]!.target);
					},
					{ root, rootMargin: '0px 0px -70% 0px', threshold: 0 }
				);
				observeWindow();
			} else {
				tops = [];
				measuredFrom = 0;
				measuredTo = Number.NEGATIVE_INFINITY;
			}
		};
		const schedule = () => {
			clearTimeout(timer);
			timer = setTimeout(update, 120);
		};
		if (root && selectedMode !== 'source') {
			unwatch = watchRenderedNavigation(root, (change) => {
				if (!change.headingsChanged) {
					// The shared watcher reports text-only mutations for Find. The TOC
					// labels only need a rebuild when heading topology or text changed.
					return;
				}
				invalidateRenderedHeadings(renderedRoot());
				publishRenderedVisibility();
				schedule();
			});
			// A scroll event does not bubble, but it still reaches a capture
			// listener on the editor column.
			root.addEventListener('scroll', followScroll, { passive: true, capture: true });
			window.addEventListener('resize', followScroll);
		}
		schedule();
		return () => {
			clearTimeout(timer);
			if (scrollFrame) cancelAnimationFrame(scrollFrame);
			root?.removeEventListener('scroll', followScroll, { capture: true });
			window.removeEventListener('resize', followScroll);
			intersection?.disconnect();
			unwatch?.();
		};
	});

	function currentHeadings(): readonly DocumentHeading[] {
		if (mode === 'source') return sourceHeadingIndex(content).headings;
		const root =
			container?.querySelector<HTMLElement>(mode === 'read' ? '.mdsh-preview' : '.ProseMirror') ??
			null;
		invalidateRenderedHeadings(root);
		return completeRenderedHeadings(root);
	}

	function jump(item: DocumentHeading, index: number) {
		activeIndex = index;
		// Resolve the heading again at click time. A render can replace the nodes
		// held by the list, and a detached node cannot scroll into view. Without
		// this lookup, the first click after a render did nothing.
		const fresh = currentHeadings()[index] ?? item;
		if (mode === 'source') onLine(fresh.line);
		else focusDocumentHeading(fresh, mode === 'wysiwyg');
	}
</script>

{#if items.length > 0}
	<nav class="mdsh-toc" aria-label={t('toc.ariaLabel')}>
		<!-- One header, no tab strip (decisions D8 and O6). -->
		<div class="mdsh-toc-head" aria-hidden="true">
			<span class="mdsh-toc-title"><ListTree size={16} />{t('toc.title')}</span>
		</div>
		<ol>
			{#each items as item, index (index)}
				<li
					style:--heading-indent={`${8 + (item.level - 1) * 16}px`}
					class:active={index === activeIndex}
				>
					<button
						type="button"
						onclick={() => jump(item, index)}
						title={item.text || t('toolbar.untitled')}
						aria-current={index === activeIndex ? 'location' : undefined}
					>
						{item.text || t('toolbar.untitled')}
					</button>
				</li>
			{/each}
		</ol>
	</nav>
{/if}

<style>
	/* Inspector body (op/shell.jsx Inspector): a 48 header with the current
	   tab look (icon and label on Selected, h 32, px 10, 13 medium), then rows
	   (op/common.jsx Row: h 32, 13, indent 16 per level; current = Selected and
	   medium). Touch (op/screens/tablet/_lib.jsx): header 56, rows 48, 16. */
	.mdsh-toc {
		display: flex;
		flex-direction: column;
		height: 100%;
		max-height: 100%;
		min-height: 0;
		font-size: 13px;
		line-height: 1.4;
		color: var(--color-ink);
	}
	.mdsh-toc-head {
		display: flex;
		flex: none;
		align-items: center;
		height: 48px;
		padding: 0 8px;
		border-bottom: 1px solid var(--color-line);
	}
	.mdsh-toc-title {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 32px;
		padding: 0 10px;
		border-radius: var(--radius-control);
		background: var(--color-selected);
		color: var(--color-ink);
		font-weight: 500;
	}
	.mdsh-toc ol {
		flex: 1;
		min-height: 0;
		margin: 0;
		padding: 8px;
		overflow-y: auto;
		list-style: none;
	}
	.mdsh-toc li {
		margin: 0;
	}
	.mdsh-toc li button {
		display: block;
		width: 100%;
		min-height: 32px;
		padding: 0 8px 0 var(--heading-indent);
		border: none;
		border-radius: var(--radius-control);
		background: transparent;
		color: inherit;
		cursor: pointer;
		font: inherit;
		line-height: 32px;
		text-align: left;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.mdsh-toc li button:hover {
		background: var(--color-hover);
	}
	.mdsh-toc li button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
	.mdsh-toc li.active button {
		background: var(--color-selected);
		font-weight: 500;
	}
	:global(:root[data-touch-capable='true']) .mdsh-toc {
		font-size: 16px;
	}
	:global(:root[data-touch-capable='true']) .mdsh-toc-head {
		height: 56px;
		padding: 0 6px;
	}
	:global(:root[data-touch-capable='true']) .mdsh-toc-title {
		height: 44px;
		padding: 0 12px;
		font-size: 15px;
		font-weight: 600;
	}
	:global(:root[data-touch-capable='true']) .mdsh-toc li button {
		min-height: 48px;
		line-height: 48px;
	}

	/* Below 1024 px the column is hidden. The palette and the phone document
	   bar keep the outline reachable. */
	@media (max-width: 1023px) {
		.mdsh-toc {
			display: none;
		}
	}
</style>
