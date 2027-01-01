<script lang="ts">
	// §2.9 - Graph view of the links between files.
	//
	// SVG rendering of an in-house force-directed layout (cf. lib/graph.ts) - nodes =
	// files, edges = resolved wiki-links. No graph library (bundle budget).
	// Clicking a node opens the file. Lazy-loaded (modal).

	import { tick, untrack } from 'svelte';
	import { focusTrap } from '#lib/a11y/focusTrap.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { t } from '#lib/i18n/index.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { sameNamePaths } from '#lib/same-name-paths.js';
	import { documentKindForFile } from '#lib/document-kind.js';
	import {
		buildGraph,
		computeLayoutAsync,
		SMALL_GRAPH,
		type GraphData,
		type PositionedNode,
		type GraphEdge
	} from '#lib/graph.js';
	import { ChevronRight, X } from '@lucide/svelte';
	import { DESKTOP_QUERY } from '#lib/ui/breakpoints.js';

	interface Props {
		open: boolean;
		onClose: () => void;
	}

	let { open, onClose }: Props = $props();

	const WIDTH = 900;
	const HEIGHT = 620;

	// One layout replaces both arrays. A deep proxy would track each coordinate
	// and each link end of a large library for no later change.
	let positions = $state.raw<PositionedNode[]>([]);
	let edges = $state.raw<GraphEdge[]>([]);
	/** Paths of the documents whose label another node also has. */
	let paths = $state.raw<ReadonlyMap<string, string>>(new Map());
	let closeButton: HTMLButtonElement | null = $state(null);
	let coarsePointer = $state(false);
	let svgEl = $state<SVGSVGElement | null>(null);
	let nodeHitRadius = $state(12);
	// D13: the text view is an always visible column at the desktop width and
	// a collapsible disclosure below it.
	let wide = $state(false);
	let layoutJob = 0;

	$effect(() => {
		if (typeof window.matchMedia !== 'function') return;
		const query = window.matchMedia(DESKTOP_QUERY);
		const update = () => (wide = query.matches);
		update();
		query.addEventListener('change', update);
		return () => query.removeEventListener('change', update);
	});

	$effect(() => {
		if (typeof window.matchMedia !== 'function') return;
		const query = window.matchMedia('(any-pointer: coarse)');
		const update = () => (coarsePointer = query.matches);
		update();
		query.addEventListener('change', update);
		return () => query.removeEventListener('change', update);
	});

	// The graph scales its viewBox to the panel, so a viewBox radius is not a
	// CSS pixel target. Scale the invisible hit circle to 24 CSS px on fine
	// pointers and 44 CSS px on touch pointers.
	$effect(() => {
		const coarse = coarsePointer;
		const svg = svgEl;
		if (!svg || typeof ResizeObserver === 'undefined') {
			nodeHitRadius = coarse ? 22 : 12;
			return;
		}
		const update = () => {
			const rect = svg.getBoundingClientRect();
			if (!rect.width || !rect.height) return;
			const scale = Math.min(rect.width / WIDTH, rect.height / HEIGHT);
			nodeHitRadius = (coarse ? 22 : 12) / Math.max(scale, 0.05);
		};
		update();
		const observer = new ResizeObserver(update);
		observer.observe(svg);
		return () => observer.disconnect();
	});

	function layoutInWorker(
		data: GraphData,
		iterations: number,
		signal: AbortSignal
	): Promise<PositionedNode[]> {
		const options = { width: WIDTH, height: HEIGHT, iterations };
		if (typeof Worker === 'undefined') return computeLayoutAsync(data, options, signal);
		return new Promise((resolve, reject) => {
			let worker: Worker;
			const terminate = () => {
				worker.terminate();
				signal.removeEventListener('abort', abort);
				clearTimeout(watchdog);
			};
			const abort = () => {
				terminate();
				reject(new DOMException('Graph layout cancelled', 'AbortError'));
			};
			try {
				worker = new Worker(new URL('../workers/graph.worker.ts', import.meta.url), {
					type: 'module',
					name: 'graph-layout'
				});
			} catch {
				reject(new Error('graph worker unavailable'));
				return;
			}
			const watchdog = setTimeout(() => {
				terminate();
				reject(new Error('graph layout timed out'));
			}, 15_000);
			signal.addEventListener('abort', abort, { once: true });
			worker.onmessage = (
				event: MessageEvent<{ positions?: PositionedNode[]; error?: string }>
			) => {
				terminate();
				if (event.data.positions) resolve(event.data.positions);
				else reject(new Error(event.data.error ?? 'graph layout failed'));
			};
			worker.onerror = () => {
				terminate();
				reject(new Error('graph worker failed'));
			};
			worker.postMessage({ id: Date.now(), data, ...options });
		});
	}

	// §a11y - Sets the initial focus inside the dialog on open (WCAG 2.4.3).
	// `use:focusTrap` only moves focus on Tab; without this initial focus, the
	// focus stayed outside the modal (all the other modals do the same).
	$effect(() => {
		if (open) tick().then(() => closeButton?.focus());
	});

	// Recompute the layout on OPEN only (costly: O(n²×iters), one-shot).
	// `untrack` around the file read: without it, the effect re-ran on every
	// keystroke (mutation of `filesStore.files`) as long as the graph is open.
	$effect(() => {
		if (!open) return;
		const job = ++layoutJob;
		const controller = new AbortController();
		untrack(() => {
			const files = filesStore.library
				.filter((file) => documentKindForFile(file) === 'note')
				.map((f) => ({
					id: f.id,
					label: filesStore.displayTitle(f.id)
				}));
			const labels = new Map(files.map((file) => [file.id, file.label]));
			paths = sameNamePaths(
				filesStore.library.filter((file) => labels.has(file.id)),
				(file) => labels.get(file.id)!
			);
			const data = buildGraph(
				files,
				(id) =>
					filesStore
						.wikiLinkTargets(id)
						.map((target) => filesStore.resolveWikiLink(target, id))
						.filter((target): target is string => target !== null),
				(target) => target
			);
			edges = data.edges;
			// Fewer iterations on large graphs to stay smooth.
			const iterations = data.nodes.length > 120 ? 60 : 120;
			void layoutInWorker(data, iterations, controller.signal)
				.then((result) => {
					if (!open || job !== layoutJob) return;
					positions = result;
				})
				.catch(() => {
					if (!open || job !== layoutJob || controller.signal.aborted) return;
					// Never run the full quadratic layout synchronously on the UI
					// thread. One iteration per task keeps the dialog responsive.
					void computeLayoutAsync(
						data,
						{ width: WIDTH, height: HEIGHT, iterations },
						controller.signal
					)
						.then((result) => {
							if (!open || job !== layoutJob) return;
							positions = result;
						})
						.catch(() => {});
				});
		});
		return () => controller.abort();
	});

	const posById = $derived(new Map(positions.map((p) => [p.id, p])));
	const edgesBySource = $derived.by(() => {
		const groups: Record<string, GraphEdge[]> = Object.create(null);
		for (const edge of edges) (groups[edge.source] ??= []).push(edge);
		return groups;
	});
	// op/screens/panels/graph.jsx: 6 px dots, 9 px for the current document.
	function radius(id: string): number {
		return id === filesStore.activeId ? 9 : 6;
	}

	function fullLabel(node: PositionedNode): string {
		const path = paths.get(node.id);
		return path ? `${node.label} (${path})` : node.label;
	}

	/** A path keeps its end, where equal names differ most often. */
	function shortLabel(node: PositionedNode): string {
		const path = paths.get(node.id);
		if (path) return path.length > 24 ? '…' + path.slice(-23) : path;
		return node.label.length > 24 ? node.label.slice(0, 23) + '…' : node.label;
	}

	function current(edge: GraphEdge): boolean {
		return edge.source === filesStore.activeId || edge.target === filesStore.activeId;
	}

	// A label of a small graph goes away from the center. In a large graph, it
	// sits at the right of its dot, or at the left near the right edge.
	function labelEnd(node: PositionedNode): boolean {
		return positions.length <= SMALL_GRAPH ? node.x < WIDTH / 2 - 1 : node.x > WIDTH - 160;
	}

	function openNode(id: string) {
		filesStore.openDocument(id);
		onClose();
	}
</script>

{#if open}
	<div
		class="mdsh-sheet-host fixed inset-0 z-[var(--z-dialog)] flex items-start justify-center bg-scrim px-4 pb-4
		       pt-[max(env(safe-area-inset-top),6vh)]"
		style:padding-left="max(env(safe-area-inset-left), 1rem)"
		style:padding-right="max(env(safe-area-inset-right), 1rem)"
		onclick={(e) => {
			if (e.target === e.currentTarget) onClose();
		}}
		onkeydown={(e) => {
			if (isClosingEscape(e)) onClose();
		}}
		role="dialog"
		aria-modal="true"
		aria-labelledby="graph-title"
		tabindex="-1"
		use:focusTrap
	>
		<div
			class="mdsh-dialog-panel mdsh-sheet graph-panel flex h-[84vh] w-full flex-col overflow-hidden bg-raised animate-fade-in"
			class:is-wide={wide}
		>
			<span class="mdsh-sheet-grabber" aria-hidden="true"></span>
			<header class="ui-dialog-head graph-head">
				<h2 id="graph-title" class="ui-dialog-title">{t('graph.title')}</h2>
				<button
					bind:this={closeButton}
					type="button"
					class="ui-icon-btn"
					onclick={onClose}
					aria-label={t('graph.close')}
				>
					<X size={16} aria-hidden="true" />
				</button>
			</header>

			{#if positions.length === 0}
				<p class="graph-empty">{t('graph.empty')}</p>
			{:else}
				<div class="graph-layout">
					<div class="graph-column">
						<!-- labelled role="group": keeps the per-node buttons (role="button")
						     exposed to assistive technologies. A role="img" on the
						     <svg> would instead make its descendants presentational. -->
						<div class="graph-canvas" role="group" aria-label={t('graph.regionLabel')}>
							<svg bind:this={svgEl} viewBox="0 0 {WIDTH} {HEIGHT}" class="h-full w-full">
								<!-- Edges -->
								{#each edges as e (e.source + '|' + e.target)}
									{@const a = posById.get(e.source)}
									{@const b = posById.get(e.target)}
									{#if a && b}
										<line
											x1={a.x}
											y1={a.y}
											x2={b.x}
											y2={b.y}
											stroke={current(e) ? 'var(--color-accent)' : 'var(--color-line)'}
											stroke-width={current(e) ? 1.5 : 1}
										/>
									{/if}
								{/each}
								<!-- Nodes -->
								{#each positions as p (p.id)}
									{@const active = p.id === filesStore.activeId}
									<g
										class="graph-node cursor-pointer"
										role="button"
										tabindex="0"
										aria-label={t('graph.openNode', { label: fullLabel(p) })}
										onclick={() => openNode(p.id)}
										onkeydown={(ev) => {
											if (ev.key === 'Enter' || ev.key === ' ') {
												ev.preventDefault();
												openNode(p.id);
											}
										}}
									>
										<circle
											class="graph-node-hit"
											cx={p.x}
											cy={p.y}
											r={nodeHitRadius}
											fill="transparent"
										/>
										<circle
											class="graph-node-dot"
											class:is-current={active}
											cx={p.x}
											cy={p.y}
											r={radius(p.id)}
											fill={active ? 'var(--color-accent)' : 'var(--color-edge)'}
										/>
										<text
											x={labelEnd(p) ? p.x - radius(p.id) - 6 : p.x + radius(p.id) + 6}
											y={p.y + 4}
											text-anchor={labelEnd(p) ? 'end' : 'start'}
											font-size="12"
											font-weight={active ? 500 : 400}
											fill="var(--color-ink)"
										>
											{shortLabel(p)}
										</text>
									</g>
								{/each}
							</svg>
						</div>
						<footer class="graph-help">
							<span class="graph-help-text">{t('graph.help')} <code>[[…]]</code></span>
							<span class="graph-counts">
								{t('graph.counts', { nodes: positions.length, edges: edges.length })}
							</span>
						</footer>
					</div>
					{#snippet textView()}
						<ul class="graph-links">
							{#each positions as node (node.id)}
								<li>
									<button type="button" class="graph-link-source" onclick={() => openNode(node.id)}>
										{node.label}
										{#if paths.has(node.id)}
											<span class="graph-link-path">{paths.get(node.id)}</span>
										{/if}
									</button>
									{#each edgesBySource[node.id] ?? [] as edge (edge.target)}
										<span class="graph-link-target">
											<span class="graph-links-to">{t('graph.linksTo')}</span>
											<button type="button" onclick={() => openNode(edge.target)}>
												{posById.has(edge.target) ? fullLabel(posById.get(edge.target)!) : ''}
											</button>
										</span>
									{/each}
								</li>
							{/each}
						</ul>
					{/snippet}
					{#if wide}
						<section class="graph-text-column" aria-labelledby="graph-text-title">
							<h3 id="graph-text-title" class="ui-group-title">{t('graph.textView')}</h3>
							{@render textView()}
						</section>
					{:else}
						<details class="graph-text-details">
							<summary>
								<ChevronRight size={16} class="graph-chevron" aria-hidden="true" />
								{t('graph.textView')}
							</summary>
							{@render textView()}
						</details>
					{/if}
				</div>
			{/if}
		</div>
	</div>
{/if}

<style>
	/* op/screens/panels/graph.jsx inside the product dialog (O6). */
	.graph-panel {
		max-width: 896px;
	}
	.graph-panel.is-wide {
		max-width: 1176px;
	}
	.graph-head {
		padding-bottom: 12px;
		border-bottom: 1px solid var(--color-line);
	}
	.graph-empty {
		margin: 0;
		padding: 40px 24px;
		color: var(--color-dim);
		text-align: center;
	}
	.graph-layout {
		display: flex;
		min-height: 0;
		flex: 1;
		flex-direction: column;
	}
	.is-wide .graph-layout {
		flex-direction: row;
	}
	.graph-column {
		display: flex;
		min-width: 0;
		min-height: 0;
		flex: 1;
		flex-direction: column;
		background: var(--color-page);
	}
	.graph-canvas {
		min-height: 0;
		flex: 1;
		overflow: auto;
		padding: 8px;
	}
	.graph-help {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
		min-height: 40px;
		padding: 8px 24px;
		border-top: 1px solid var(--color-line);
		background: var(--color-raised);
		color: var(--color-dim);
		font-size: 12px;
	}
	.graph-help-text {
		flex: 1;
	}
	.graph-help code {
		font-family: var(--font-mono);
	}
	.graph-counts {
		color: var(--color-muted);
	}
	.graph-text-column {
		display: flex;
		flex: none;
		flex-direction: column;
		width: 300px;
		min-height: 0;
		overflow-y: auto;
		padding: 8px;
		border-left: 1px solid var(--color-line);
		background: var(--color-chrome);
	}
	.graph-text-column h3 {
		margin: 0;
	}
	.graph-text-details {
		flex: none;
		max-height: 12rem;
		overflow-y: auto;
		border-top: 1px solid var(--color-line);
		background: var(--color-chrome);
	}
	.graph-text-details summary {
		display: flex;
		align-items: center;
		gap: 6px;
		min-height: 36px;
		padding: 0 24px;
		color: var(--color-ink);
		font-weight: 500;
		cursor: pointer;
		list-style: none;
	}
	.graph-text-details summary::-webkit-details-marker {
		display: none;
	}
	.graph-text-details summary :global(.graph-chevron) {
		flex: none;
		color: var(--color-dim);
	}
	.graph-text-details[open] summary :global(.graph-chevron) {
		transform: rotate(90deg);
	}
	.graph-text-details summary:focus-visible {
		outline-offset: -2px;
	}
	.graph-text-details .graph-links {
		padding: 0 16px 8px;
	}
	.graph-links {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.graph-links li {
		display: flex;
		flex-direction: column;
		padding: 6px 8px;
		border-bottom: 1px solid var(--color-line);
	}
	.graph-links button {
		padding: 0;
		border: 0;
		background: transparent;
		text-align: left;
	}
	.graph-links button:hover {
		text-decoration: underline;
	}
	.graph-link-source {
		color: var(--color-ink);
		font-weight: 500;
	}
	.graph-link-path {
		display: block;
		overflow-wrap: anywhere;
		color: var(--color-dim);
		font-size: 12px;
		font-weight: 400;
	}
	.graph-link-target {
		display: flex;
		align-items: center;
		gap: 6px;
		min-height: 24px;
		font-size: 12px;
	}
	.graph-links-to {
		color: var(--color-dim);
	}
	.graph-link-target button {
		min-width: 0;
		overflow: hidden;
		color: var(--color-muted);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	/* A label stays readable where a link passes under it. */
	.graph-node text {
		paint-order: stroke;
		stroke: var(--color-page);
		stroke-width: 4px;
		stroke-linejoin: round;
	}
	.graph-node-dot.is-current {
		stroke: var(--color-focus);
		stroke-width: 2;
	}
	/* §a11y WCAG 2.4.7 - Show a reliable focus indicator on graph nodes.
	   Chromium and WebKit do not reliably paint an outline on the focusable <g>.
	   Draw the focus ring on its <circle> and disable the default <g> outline. */
	.graph-node:focus {
		outline: none;
	}
	.graph-node:focus-visible {
		outline: none;
	}
	.graph-node:focus-visible :global(.graph-node-dot) {
		stroke: var(--color-focus);
		stroke-width: 3;
		paint-order: stroke;
	}
	:global(:root[data-touch-capable='true']) .graph-links button {
		min-height: 44px;
	}
</style>
