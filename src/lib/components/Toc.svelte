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
			items =
				selectedMode === 'source'
					? sourceHeadingIndex(text).headings
					: completeRenderedHeadings(renderedRoot());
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
		<div class="mdsh-toc-title" aria-hidden="true">{t('toc.title')}</div>
		<ol>
			{#each items as item, index (index)}
				<li
					style:--heading-indent={`${8 + (item.level - 1) * 10}px`}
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
	.mdsh-toc {
		height: 100%;
		max-height: 100%;
		overflow-y: auto;
		padding: 0.75rem 0.75rem 1rem;
		font-size: 12px;
		line-height: 1.5;
		color: var(--color-fg-dim);
		border-left: 1px solid var(--color-border);
	}
	.mdsh-toc-title {
		font-size: 10px;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: var(--color-fg-subtle);
		margin: 0 0 0.5rem 8px;
	}
	.mdsh-toc ol {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.mdsh-toc li {
		margin: 0;
	}
	.mdsh-toc li button {
		display: block;
		width: 100%;
		text-align: left;
		background: transparent;
		border: none;
		padding: 2px 0 2px var(--heading-indent);
		color: inherit;
		cursor: pointer;
		border-left: 2px solid transparent;
		transition:
			color 0.12s,
			border-color 0.12s;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font: inherit;
	}
	.mdsh-toc li button:hover {
		color: var(--color-fg);
	}
	.mdsh-toc li button:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: -2px;
		border-radius: var(--radius-xs);
	}
	.mdsh-toc li.active button {
		color: var(--color-accent);
		border-left-color: var(--color-accent);
	}

	/* Mobile: the TOC is hidden. The toggle stays functional but the
	   grid column disappears on the +page.svelte side (cf. .with-toc). */
	@media (max-width: 1023px) {
		.mdsh-toc {
			display: none;
		}
	}
</style>
