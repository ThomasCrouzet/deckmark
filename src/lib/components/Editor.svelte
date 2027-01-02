<script lang="ts">
	// Milkdown Crepe wrapper.
	// Milkdown + its CSS themes + our `milkdown.css` override are loaded
	// dynamically on first mount - kept out of the initial bundle (~500 KiB
	// estimated savings on the page chunk). The first WYSIWYG mode opening
	// pays an extra ~150 ms of loading, while the read/source modes
	// (default for onboarding) become instant.

	import type { Crepe as CrepeType } from '@milkdown/crepe';
	import type { CodeBlockConfig } from '@milkdown/kit/component/code-block';
	import type { EditorView } from '@milkdown/kit/prose/view';
	import { registerAgentEditor } from '#lib/agent/editor-bridge.js';
	import type { Transaction } from '@milkdown/kit/prose/state';
	import type { Slice } from '@milkdown/kit/prose/model';
	import { onDestroy, untrack } from 'svelte';
	import { renderMermaidPreview } from '../milkdown-mermaid-preview';
	import { reportError } from '#lib/report.js';
	import { i18n, t } from '#lib/i18n/index.js';
	import { ensureKatexCss } from '#lib/render/katex-stylesheet.js';
	import { hasMath } from '#lib/render/markdown-source.js';
	import {
		blockEditLabels,
		codeBlockIcons,
		editorIcon,
		tableIcons,
		themedHighlightSpecs,
		toolbarLabels,
		LINK_SHORTCUT
	} from '#lib/editor-labels.js';
	import { notify } from '#lib/notify.svelte.js';
	import { filesStore } from '#lib/files.svelte.js';
	import KeyboardBar, { type KeyboardBarItem } from './KeyboardBar.svelte';
	import type { EditorIconName } from '#lib/editor-labels.js';
	import {
		ImageMarkdownRoundTrip,
		normalizeImageTitlesForMilkdown
	} from '#lib/render/image-markdown.js';
	import { editorStateCache } from '#lib/editor-state.js';
	import { stripFrontmatter } from '#lib/frontmatter.js';
	import { SourceFidelity, type SourceFidelityHint } from '#lib/source-fidelity.js';
	import type { DocumentEditSpan } from '#lib/document-revisions.js';
	import {
		createIncrementalMarkdown,
		updateIncrementalMarkdown,
		type IncrementalMarkdownState
	} from '#lib/markdown-incremental.js';
	import { themeStore } from '#lib/ui/theme.svelte.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { consumeEditorFocus } from '#lib/ui/editor-focus.js';
	import { documentKind } from '#lib/document-kind.js';
	import {
		editorDocumentPolicy,
		estimateMeanHeightFromLengths,
		lengthSpreadSampleIndices,
		scanSourceStructure,
		sourceNeedsContainment,
		structureNeedsContainment
	} from '#lib/editor-document-policy.js';
	import { measureEditorStage, recordEditorCounter, recordEditorEdit } from '#lib/editor-perf.js';
	import { createSourceEdit, type SourceEdit } from '#lib/source-edit.js';
	import {
		localVisualPreview,
		releaseVisualPreviews,
		resolvedVisualPreview
	} from '../../image-block/visual-preview';

	interface Props {
		fileId: string;
		content: string;
		readonly?: boolean;
		onChange: (markdown: string, fileId: string, edit?: SourceEdit) => void;
		// A switch can precede the asynchronous Markdown callback. Flush to the
		// captured outgoing file before the view is replaced.
		onFlush?: (fileId: string, markdown: string, edit?: SourceEdit) => void;
	}

	let { fileId, content, readonly = false, onChange, onFlush }: Props = $props();

	let container: HTMLElement;
	let crepe: CrepeType | null = null;
	// Set at mount: the read-only change that also refreshes the code blocks.
	let applyReadonly: ((value: boolean) => void) | null = null;
	let restoreMountedMarkdown: ((markdown: string) => string | null) | null = null;
	let serializeMountedMarkdown: (() => string) | null = null;
	let imageObserver: MutationObserver | null = null;
	let imageResizeObserver: ResizeObserver | null = null;
	let slashAriaObserver: MutationObserver | null = null;
	// Close button of the phone insert sheet, kept to remove its listeners.
	let slashCloseButton: HTMLButtonElement | null = null;
	const keepEditorSelection = (event: Event) => event.preventDefault();
	let slashMenuFinder: MutationObserver | null = null;
	let loadError = $state(false);
	let retryVersion = $state(0);
	let mountToken = 0;
	let lastEditorMarkdown = '';
	// Exact changed span of the latest restore. The publish and flush paths
	// send this one record to the store instead of letting each consumer
	// compare the complete source again.
	let lastRestoreSpan: DocumentEditSpan | null = null;
	let updateExternalContent: ((markdown: string) => Promise<void>) | null = null;
	let removeFlushListener: (() => void) | null = null;
	let removeHistoryListener: (() => void) | null = null;
	let cancelPendingMarkdown: (() => void) | null = null;
	let removeImageListeners: (() => void) | null = null;
	let unregisterAgentEditor: (() => void) | null = null;
	// One block hint from the latest incremental serialization. It is consumed
	// by the matching restore call and never survives a stale publish.
	let pendingHint: (SourceFidelityHint & { markdown: string }) | null = null;
	// §C1 - fileId associated with the currently mounted Crepe instance. Captured
	// at mount to correctly route a late keystroke (flush or asynchronous
	// `markdownUpdated`) to the right file even after a tab switch.
	let mountedFileId: string | null = null;
	let refreshMountedLocale: (() => void) | null = null;
	let saveMountedPosition: (() => void) | null = null;
	let refreshMountedDiagrams: (() => void) | null = null;

	// Keyboard bar (O4). The bar runs the Crepe toolbar and slash menu items.
	// Crepe hands each item to `buildToolbar` and `buildMenu`; keep the latest
	// item for each key.
	interface CrepeMenuItem {
		key: string;
		onRun?: (ctx: never) => void;
		active?: (ctx: never) => boolean;
	}
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nonreactive registry of Crepe items
	const crepeItems = new Map<string, CrepeMenuItem>();
	function captureCrepeItems(builder: { build: () => { items: object[] }[] }) {
		for (const group of builder.build()) {
			for (const item of group.items as CrepeMenuItem[]) crepeItems.set(item.key, item);
		}
	}
	// Slash menu items that make a new block. The bar runs them in an empty
	// paragraph, as the block handle "+" does, so no text is lost.
	const BLOCK_ITEMS = new Set([
		'h2',
		'bullet-list',
		'ordered-list',
		'task-list',
		'quote',
		'divider',
		'table',
		'image'
	]);
	const FORMAT_ITEMS: [string, EditorIconName, string][] = [
		['bold', 'bold', 'editor.bold'],
		['italic', 'italic', 'editor.italic'],
		['strikethrough', 'strikethrough', 'editor.strikethrough'],
		['code', 'code', 'editor.codeBlock'],
		['link', 'link', 'editor.link'],
		['latex', 'sigma', 'editor.math']
	];
	const TABLET_BLOCK_ITEMS: [string, EditorIconName, string][] = [
		['bullet-list', 'list', 'editor.bulletList'],
		['ordered-list', 'list-ordered', 'editor.orderedList'],
		['task-list', 'list-checks', 'editor.taskList'],
		['quote', 'text-quote', 'editor.quote'],
		['divider', 'minus', 'editor.divider'],
		['table', 'table', 'editor.table'],
		['image', 'image', 'editor.image']
	];
	let barFocused = $state(false);
	let barInset = $state(0);
	let barTouch = $state(false);
	let barPhone = $state(false);
	let barSelection = $state(false);
	let barActive = $state<Record<string, boolean>>({});
	// The bar spans the editor pane, not the sidebar or the panels beside it.
	let barLeft = $state(0);
	let barWidth = $state(0);
	const showKeyboardBar = $derived(barTouch && barFocused && barInset > 0 && !readonly);
	const keyboardBarItems = $derived.by((): KeyboardBarItem[] => {
		void i18n.locale;
		const items: KeyboardBarItem[] = [];
		const label = (key: string) => t(key as Parameters<typeof t>[0]);
		// The phone selection variant drops Add block.
		if (!(barPhone && barSelection)) {
			items.push({ key: 'add', label: t('editor.blockAdd'), icon: 'plus' });
		}
		if (!barPhone) {
			items.push({ key: 'h2', label: t('editor.heading', { n: 2 }), icon: 'heading-2' });
		}
		for (const [key, icon, text] of FORMAT_ITEMS) {
			items.push({ key, label: label(text), icon, active: barActive[key] ?? false });
		}
		if (!barPhone) {
			for (const [key, icon, text] of TABLET_BLOCK_ITEMS) {
				items.push({ key, label: label(text), icon });
			}
		}
		return items;
	});

	/** Hides the Crepe slash menu (the Escape path) and keeps the caret. */
	async function closeSlashMenu() {
		if (!crepe) return;
		const { editorViewCtx } = await import('#lib/milkdown-editor-plugins.js');
		crepe.editor.action((ctx) => {
			// Crepe registers its menu API under this slice name and does not export it.
			(ctx.get('menuAPICtx' as never) as { hide?: () => void } | undefined)?.hide?.();
			ctx.get(editorViewCtx).focus();
		});
	}

	function readKeyboardBarState() {
		const root = document.documentElement;
		barTouch = root.dataset.touchCapable === 'true';
		barPhone = window.innerWidth < 600;
		barInset =
			Number.parseFloat(getComputedStyle(root).getPropertyValue('--mdsh-keyboard-inset')) || 0;
		const rect = container?.getBoundingClientRect();
		barLeft = rect ? Math.round(rect.left) : 0;
		barWidth = rect ? Math.round(rect.width) : 0;
	}

	async function refreshKeyboardBarActive() {
		if (!crepe || !showKeyboardBar) return;
		const { editorViewCtx } = await import('#lib/milkdown-editor-plugins.js');
		crepe.editor.action((ctx) => {
			const view = ctx.get(editorViewCtx);
			barSelection = !view.state.selection.empty;
			const next: Record<string, boolean> = {};
			for (const [key] of FORMAT_ITEMS) {
				const item = crepeItems.get(key);
				try {
					next[key] = item?.active ? item.active(ctx as never) : false;
				} catch {
					next[key] = false;
				}
			}
			barActive = next;
		});
	}

	async function runKeyboardBarItem(key: string) {
		if (!crepe || readonly) return;
		const { editorViewCtx, TextSelection } = await import('#lib/milkdown-editor-plugins.js');
		crepe.editor.action((ctx) => {
			const view = ctx.get(editorViewCtx);
			const isBlock = key === 'add' || BLOCK_ITEMS.has(key);
			if (isBlock) {
				// Use the current paragraph when it is empty. Else add an empty
				// paragraph after the current block.
				const from = view.state.selection.$from;
				const parent = from.parent;
				const empty = parent.type.name === 'paragraph' && parent.content.size === 0;
				if (!empty) {
					// At depth 0 (a node or gap selection between blocks) there is
					// no parent block to insert after, so insert at the selection.
					const pos = from.depth === 0 ? from.pos : from.after(from.depth);
					const tr = view.state.tr.insert(pos, view.state.schema.nodes.paragraph!.create());
					tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)));
					view.dispatch(tr.scrollIntoView());
				}
				if (key === 'add') {
					// Open the slash menu, as a typed "/" does.
					view.dispatch(view.state.tr.insertText('/'));
					view.focus();
					return;
				}
			}
			const item = crepeItems.get(key);
			item?.onRun?.(ctx as never);
			view.focus();
		});
		void refreshKeyboardBarActive();
	}

	$effect(() => {
		readKeyboardBarState();
		let frame = 0;
		const onResize = () => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(readKeyboardBarState);
		};
		window.addEventListener('resize', onResize);
		return () => {
			cancelAnimationFrame(frame);
			window.removeEventListener('resize', onResize);
		};
	});

	// Follow the software keyboard only while a touch editor has focus. The
	// layout holds the only visual-viewport listener and publishes the inset as
	// `--mdsh-keyboard-inset` on the root element. The editor reads that value
	// when the root style changes, so a note holds no visual-viewport listener.
	$effect(() => {
		if (!barTouch || !barFocused) return;
		let frame = 0;
		const onInset = () => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(readKeyboardBarState);
		};
		const onSelection = () => void refreshKeyboardBarActive();
		const insetObserver = new MutationObserver(onInset);
		insetObserver.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ['style']
		});
		document.addEventListener('selectionchange', onSelection);
		return () => {
			cancelAnimationFrame(frame);
			insetObserver.disconnect();
			document.removeEventListener('selectionchange', onSelection);
		};
	});

	// Safari and WKWebView can keep an editable content-visibility subtree blank
	// until a forced layout. Vendor is an engine-family gate, not a version
	// guess, so every Apple WebKit build keeps live blocks in the layout tree.
	const webkitEngine = typeof navigator !== 'undefined' && /Apple/i.test(navigator.vendor ?? '');
	// Gecko pays the containment work on every mounted block. On the 240 KB
	// benchmark note (2 317 blocks, 47 527 elements) the visual-editor mount
	// took 5.17 s with the measured structure and 3.78 s with the origin/main
	// build that has no structural gate, and the typing sample was not faster
	// (p50 123 ms against 114 ms). The engine keeps the character gate that
	// predates this work item.
	const geckoEngine = typeof navigator !== 'undefined' && /Firefox\//.test(navigator.userAgent);
	// Paint containment and the caret plugin follow the rendered interaction
	// surface, not the encoded length of an embedded image. The source length
	// still bounds the render confirmation and the storage/import caps.
	const documentPolicy = $derived(editorDocumentPolicy(content));
	// A document under the source threshold can still build a very large
	// rendered tree: 200 KB of tables costs 55 000 elements and a full layout
	// per keystroke. The measured structure adds containment in that case.
	// The flag is sticky for one mount, because shrinking the tree back under
	// the budget must not reshape the scroll region under the caret.
	let structuralContainment = $state(false);
	// The early gate sets the class before the editor connects, from a linear
	// source scan that needs no layout. The rendered check after the mount
	// stays the authority and reverts the class when the scan over-estimated
	// the tree. Gecko and WebKit keep the present engine policy, and a note
	// over the character gate already carries the class before the connect.
	let earlyContainment = $state(false);
	const paintContainment = $derived(
		documentPolicy.longDocument || structuralContainment || earlyContainment
	);
	// One small generated style sheet carries a measured fallback length per
	// block kind. It is written once per mount and never rewritten: a style
	// sheet change invalidates every element, and a sheet with one rule per
	// block cost 1.3 to 2.2 s of style recalculation on a 240 KB note with
	// 2 140 blocks. `contain-intrinsic-size: auto <length>` remembers the last
	// rendered size of a block, so the fallback only covers a block that has not
	// rendered yet.
	let containmentStyle: HTMLStyleElement | null = null;
	let containmentFrame: number | null = null;
	// The editor view of the current mount, kept for the containment pass that
	// runs with its DOM observer stopped. Null outside a mount.
	let containmentView: EditorView | null = null;

	// `domObserver` and `input` are not in the public typings. `flush` reads
	// pending DOM changes and then the DOM selection, as ProseMirror does at
	// the start of a composition. `stopped` runs a function with the observer
	// stopped, so the DOM writes of the function reach no mutation record.
	type ProseMirrorInternals = {
		domObserver?: { flush?: () => void; stopped?: <T>(f: () => T) => T };
		input?: { lastFocus?: number };
	};

	/**
	 * Block kinds that receive a measured fallback length. Each kind gets the
	 * mean content-box height of its rendered blocks. The mean keeps the
	 * reserved height of the document equal to its laid-out height.
	 */
	const CONTAINMENT_KINDS = [
		'h1, h2, h3, h4, h5, h6',
		'.milkdown-table-block',
		'.milkdown-code-block, pre',
		'.milkdown-list-item-block, ul, ol, blockquote',
		'p'
	] as const;

	/**
	 * Mean content-box height of each rendered block kind. One rect read per
	 * top-level block costs a few milliseconds when the first layout is
	 * complete, and it never forces the document to render.
	 */
	function measureContainmentFallbacks(
		root: HTMLElement
	): Array<{ selector: string; height: number }> {
		const totals: Record<string, { sum: number; count: number; edges: number }> = {};
		for (const child of root.children) {
			const height = child.getBoundingClientRect().height;
			if (!(height > 0)) continue;
			const selector = CONTAINMENT_KINDS.find((kind) => child.matches(kind));
			if (!selector) continue;
			const known = totals[selector];
			if (known) {
				known.sum += height;
				known.count += 1;
				continue;
			}
			const style = getComputedStyle(child);
			// `contain-intrinsic-size` sizes the content box, so the block padding
			// and border are removed from the measured border box. Without this
			// step a code block is reserved at its own height plus padding on
			// every block of the kind. The padding is a style constant of a kind.
			const edges =
				Number.parseFloat(style.paddingTop) +
				Number.parseFloat(style.paddingBottom) +
				Number.parseFloat(style.borderTopWidth) +
				Number.parseFloat(style.borderBottomWidth);
			totals[selector] = { sum: height, count: 1, edges: Number.isFinite(edges) ? edges : 0 };
		}
		const measured: Array<{ selector: string; height: number }> = [];
		for (const [selector, total] of Object.entries(totals)) {
			const height = total.sum / total.count - total.edges;
			if (height > 0) measured.push({ selector, height });
		}
		return measured;
	}

	/**
	 * Blocks sampled per kind when the class is already on. The contained
	 * blocks show their fallback length, so the full measurement would read
	 * estimates instead of heights.
	 */
	const CONTAINMENT_SAMPLE_PER_KIND = 16;

	/**
	 * Mean content-box height of each block kind from a bounded sample. The
	 * text length of every block is read without a layout, so the estimate
	 * uses the whole kind: the sample spreads over the blocks sorted by
	 * length, and a least squares line of height against length, fitted on
	 * the sample, is applied to the mean length of the kind. The estimate
	 * does not depend on the order of the blocks in the note. Only the sample
	 * blocks are forced to render with an inline `content-visibility: visible`,
	 * read in one pass with all writes before all reads, and only that property
	 * is removed. The layout cost stays bound to the sample and not to the
	 * document. The image code sets its own inline `contain-intrinsic-size`
	 * on image blocks; this measurement never removes it.
	 */
	function measureContainmentSample(
		root: HTMLElement
	): Array<{ selector: string; height: number }> {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local measurement pass, never rendered
		const byKind = new Map<string, HTMLElement[]>();
		for (const child of root.children) {
			const element = child as HTMLElement;
			const selector = CONTAINMENT_KINDS.find((kind) => element.matches(kind));
			if (!selector) continue;
			const group = byKind.get(selector);
			if (group) group.push(element);
			else byKind.set(selector, [element]);
		}
		// The sample of each kind, spread over the blocks sorted by text length.
		const sample: Array<{ element: HTMLElement; selector: string; length: number }> = [];
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local measurement pass, never rendered
		const kindLengths = new Map<string, number[]>();
		for (const [selector, elements] of byKind) {
			const lengths = elements.map((element) => (element.textContent ?? '').length);
			kindLengths.set(selector, lengths);
			for (const index of lengthSpreadSampleIndices(lengths, CONTAINMENT_SAMPLE_PER_KIND)) {
				// invariant: index stays below elements.length.
				sample.push({ element: elements[index]!, selector, length: lengths[index]! });
			}
		}
		// All writes before all reads: one forced layout for the whole sample.
		for (const entry of sample) {
			entry.element.style.setProperty('content-visibility', 'visible');
		}
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local measurement pass, never rendered
		const points = new Map<string, Array<{ length: number; height: number }>>();
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local measurement pass, never rendered
		const edges = new Map<string, number>();
		for (const entry of sample) {
			const height = entry.element.getBoundingClientRect().height;
			if (!(height > 0)) continue;
			const known = points.get(entry.selector);
			if (known) {
				known.push({ length: entry.length, height });
				continue;
			}
			const style = getComputedStyle(entry.element);
			// `contain-intrinsic-size` sizes the content box, so the block padding
			// and border are removed from the measured border box, as in the full
			// measurement. The padding is a style constant of a kind.
			const edge =
				Number.parseFloat(style.paddingTop) +
				Number.parseFloat(style.paddingBottom) +
				Number.parseFloat(style.borderTopWidth) +
				Number.parseFloat(style.borderBottomWidth);
			edges.set(entry.selector, Number.isFinite(edge) ? edge : 0);
			points.set(entry.selector, [{ length: entry.length, height }]);
		}
		for (const entry of sample) {
			entry.element.style.removeProperty('content-visibility');
		}
		const measured: Array<{ selector: string; height: number }> = [];
		for (const [selector, kindPoints] of points) {
			const lengths = kindLengths.get(selector) ?? [];
			const meanLength =
				lengths.reduce((sum, length) => sum + length, 0) / Math.max(1, lengths.length);
			// The fit reads border boxes; the padding and border of the kind are
			// removed once, as in the full measurement.
			const height =
				estimateMeanHeightFromLengths(kindPoints, meanLength) - (edges.get(selector) ?? 0);
			if (height > 0) measured.push({ selector, height });
		}
		return measured;
	}

	/** Writes the measured fallback lengths into the generated style sheet. */
	function writeContainmentStyle(
		fallbacks: ReadonlyArray<{ selector: string; height: number }>
	): void {
		if (!containmentStyle) return;
		const rules = fallbacks.map(
			({ selector, height }) =>
				// The editor sheet repeats `.mdsh-editor` to outrank the per-type
				// fallback lengths in milkdown.css. Both use class selectors, so source
				// order would otherwise decide the winner.
				`.mdsh-editor.mdsh-editor.mdsh-long-document:not(.mdsh-webkit-engine) .ProseMirror > :is(${selector}) { contain-intrinsic-size: auto ${Math.round(height)}px; }`
		);
		// Keep the sheet after every bundled stylesheet, including the Milkdown
		// theme that the first mount loads dynamically.
		document.head.append(containmentStyle);
		containmentStyle.textContent = rules.join('\n');
	}

	/** Applies containment when the rendered structure needs it. */
	function refreshPaintContainment(): void {
		if (structuralContainment) return;
		const root = container?.querySelector<HTMLElement>('.ProseMirror');
		if (!root) return;
		// This runs once per mount. The flag stays set for the mount, because
		// shrinking the tree back under the budget must not reshape the scroll
		// region under the caret.
		const structure = {
			topLevelBlocks: root.children.length,
			elements: root.getElementsByTagName('*').length
		};
		const renderedNeedsContainment = structureNeedsContainment(structure);
		// The rendered tree is the authority when the early gate was wrong: the
		// class comes off again and the present short-document policy applies.
		if (earlyContainment && !renderedNeedsContainment) {
			earlyContainment = false;
			return;
		}
		if (!renderedNeedsContainment) return;
		// Gecko keeps the character gate alone and receives no class from the
		// measured structure, so it pays no mount cost.
		if (geckoEngine) return;
		// Apple WebKit never applies the containment rules, and the source-size
		// rule keeps its historical fallback-only behaviour. Both need no sheet.
		if (!webkitEngine && !documentPolicy.longDocument) {
			// With the early class already on, the contained blocks show their
			// fallback length, so the means come from a bounded forced sample.
			// Without it, every block has rendered and the full measurement runs.
			let fallbacks: Array<{ selector: string; height: number }>;
			if (!earlyContainment) {
				fallbacks = measureContainmentFallbacks(root);
			} else {
				// The sample writes inline styles inside the ProseMirror root. Run
				// it with the DOM observer stopped (DOMObserver.stopped, reached
				// through the same internals type as domObserver.flush), so the
				// writes reach no mutation record and ProseMirror does not
				// re-parse the range between the first and the last sampled
				// block. stop() moves the records that wait into the observer
				// queue and flushes them 20 ms later, so a letter typed a moment
				// earlier is not lost; the writes of the pass itself happen while
				// the observer is disconnected and reach no record.
				const view = containmentView;
				const observer = (view as unknown as ProseMirrorInternals | null)?.domObserver;
				if (view?.composing) {
					// Do not stop the observer during a composition: the IME writes
					// of the pass window would reach no record. The caller retries
					// on the next frame.
					return;
				}
				if (!observer || typeof observer.stopped !== 'function') {
					// No view or no stopped method: keep the generic fallback
					// lengths of milkdown.css and write nothing inside the root.
					structuralContainment = true;
					return;
				}
				try {
					// Call stopped as a method, so it keeps its receiver.
					fallbacks = observer.stopped(() => measureContainmentSample(root));
				} catch (error) {
					// The mount must not fail on a measurement error: keep the
					// generic fallback lengths and the class.
					reportError('containment sample', error);
					structuralContainment = true;
					return;
				}
			}
			// A hidden or not yet laid out container reports zero heights. Skipping
			// activation lets the caller retry after the first layout.
			if (!fallbacks.length) return;
			writeContainmentStyle(fallbacks);
		}
		structuralContainment = true;
	}

	/**
	 * Measures after the first layout, because a mode switch can mount the
	 * editor before its container has a box. Each frame retries while the
	 * document is still invisible and stops as soon as the gate or the attempt
	 * limit is reached.
	 */
	function startContainmentCheck(token: number, attempt = 0): void {
		if (geckoEngine) return;
		containmentFrame = requestAnimationFrame(() => {
			containmentFrame = null;
			if (token !== mountToken) return;
			refreshPaintContainment();
			if (!structuralContainment && attempt < 20) startContainmentCheck(token, attempt + 1);
		});
	}

	// These tokens can start a presentation marker, an escaped line or a framed
	// presentation element. A change that touches one of them must keep the full
	// note/presentation validation.
	const PRESENTATION_TOKENS = ['mdsh-presentation', 'mdsh-element', 'mdsh-literal'] as const;
	const STRUCTURAL_TOKENS = /[`~]|<!--|mdsh-/i;

	function includesPresentationToken(value: string): boolean {
		const lower = value.toLowerCase();
		return PRESENTATION_TOKENS.some((token) => lower.includes(token));
	}

	function touchesStructuralSyntax(value: string): boolean {
		return STRUCTURAL_TOKENS.test(value);
	}

	// Module cache: loaded on first call, reused afterwards.
	// CSS import order is critical: Crepe defaults -> frame-dark -> our overrides.
	let crepeModulePromise: Promise<typeof import('@milkdown/crepe')> | null = null;
	function loadCrepeModule(): Promise<typeof import('@milkdown/crepe')> {
		if (!crepeModulePromise) {
			crepeModulePromise = (async () => {
				await import('@milkdown/crepe/theme/common/style.css');
				await import('@milkdown/crepe/theme/frame-dark.css');
				await import('../milkdown.css');
				return import('@milkdown/crepe');
			})().catch((error) => {
				crepeModulePromise = null;
				throw error;
			});
		}
		return crepeModulePromise;
	}

	async function restoreEditorPosition(
		instance: CrepeType,
		id: string,
		token: number
	): Promise<void> {
		const position = editorStateCache.getPosition(id, 'wysiwyg');
		if (!position) return;
		try {
			const { editorViewCtx, TextSelection } = await import('#lib/milkdown-editor-plugins.js');
			if (token !== mountToken) return;
			const editorView = instance.editor.action((ctx) => ctx.get(editorViewCtx));
			const maxPosition = editorView.state.doc.content.size;
			const anchor = editorView.state.doc.resolve(Math.min(position.anchor, maxPosition));
			const head = editorView.state.doc.resolve(Math.min(position.head, maxPosition));
			const selection = TextSelection.between(anchor, head);
			editorView.dispatch(editorView.state.tr.setSelection(selection));
			requestAnimationFrame(() => {
				if (token === mountToken) container.scrollTop = position.scrollTop;
			});
		} catch (error) {
			reportError('visual editor position restore', error);
		}
	}

	async function mount(initial: string, token: number, idForMount: string) {
		if (!container) return;
		if (hasMath(initial)) ensureKatexCss();
		loadError = false;
		structuralContainment = false;
		// The early gate decides from the source scan before the first await, so
		// the class reaches the host element before the ProseMirror root connects
		// and builds its tree. The rendered check after the mount stays the
		// authority and reverts the class when the scan over-estimated the tree.
		earlyContainment =
			!geckoEngine &&
			!webkitEngine &&
			!editorDocumentPolicy(initial).longDocument &&
			sourceNeedsContainment(scanSourceStructure(stripFrontmatter(initial).content));
		// One sheet per mount. It carries the measured fallback lengths and lives
		// outside the editor DOM, where the ProseMirror observer cannot see it.
		containmentStyle?.remove();
		containmentStyle = document.createElement('style');
		containmentStyle.setAttribute('data-mdsh-containment', '');
		document.head.append(containmentStyle);
		const [
			{ Crepe },
			{
				editorViewCtx,
				remarkCtx,
				parserCtx,
				serializerCtx,
				commandsCtx,
				Plugin,
				TextSelection,
				AddMarkStep,
				RemoveMarkStep,
				ReplaceStep,
				ReplaceAroundStep,
				isHistoryTransaction,
				Decoration,
				DecorationSet,
				prosePlugin,
				remarkPlugin,
				remarkPreserveEmptyLinePlugin,
				syncHeadingIdPlugin,
				incrementalHeadingIds,
				agentMarksPlugin,
				alertDisplay,
				configureAlertMarker,
				linkTooltipConfig: linkTooltipConfigCtx,
				imageBlockConfig: imageBlockConfigCtx,
				inlineImageConfig: inlineImageConfigCtx,
				codeBlockConfig: codeBlockConfigCtx,
				withPlainTextLanguage,
				wikiLinkAt,
				wikiLinkPlugins,
				installCompositionEnter,
				installTableBreaks,
				installTableParagraph,
				installTableClipboard,
				configureTableTextSelection,
				installEditorSchemaFixes,
				installDividerSelectionFix,
				installToolbarKeyboardFix,
				codeBlockEditableSync,
				setEditorReadonly,
				replaceAll,
				sinkListItem,
				liftListItem
			},
			{ editorImageSource, embedImageFile, ImageFileError },
			{ configureByteFaithfulTextWhitespace },
			{ HighlightStyle, defaultHighlightStyle, syntaxHighlighting }
		] = await Promise.all([
			loadCrepeModule(),
			import('#lib/milkdown-editor-plugins.js'),
			import('#lib/render/image-media.js'),
			// The handler touches the Milkdown serializer, so it stays in the
			// dynamically loaded group with the other Milkdown modules.
			import('#lib/milkdown-text-whitespace.js'),
			// Crepe already bundles CodeMirror's language package.
			import('@codemirror/language')
		]);
		if (token !== mountToken) return;
		// A note may not become a presentation while the visual editor holds it.
		// Ordinary text edits and safe block splits take this fast path. Paste,
		// history replacements and marker-bearing slices keep full validation.
		const couldAffectPresentationBoundary = (transaction: Transaction): boolean => {
			if (transaction.getMeta('uiEvent') === 'paste') return true;
			if (isHistoryTransaction(transaction)) return true;
			// A structural split or join can add or remove empty blocks. Only text
			// and HTML atoms can introduce a presentation delimiter, so inspect the
			// inserted slice instead of serializing the whole note.
			const safeSlice = (slice: Slice): boolean => {
				let safe = true;
				slice.content.descendants((node) => {
					if (node.isText) return;
					const value = node.attrs.value;
					if (
						node.type.name === 'html' &&
						typeof value === 'string' &&
						(includesPresentationToken(value) || touchesStructuralSyntax(value))
					) {
						safe = false;
						return;
					}
					if (includesPresentationToken(node.textContent)) safe = false;
				});
				if (!safe) return false;
				const text = slice.content.textBetween(0, slice.content.size, '\n', '\n');
				return !includesPresentationToken(text) && !touchesStructuralSyntax(text);
			};
			for (const [index, step] of transaction.steps.entries()) {
				if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) continue;
				// Milkdown updates heading IDs with setNodeMarkup after text input.
				// This wrapper-only step cannot introduce a presentation delimiter.
				if (
					step instanceof ReplaceAroundStep &&
					step.gapFrom === step.from + 1 &&
					step.gapTo === step.to - 1 &&
					step.insert === 1 &&
					step.slice.openStart === 0 &&
					step.slice.openEnd === 0 &&
					step.slice.content.childCount === 1 &&
					step.slice.content.firstChild?.type.name === 'heading' &&
					step.slice.content.firstChild.content.size === 0 &&
					transaction.docs[index]?.nodeAt(step.from)?.type.name === 'heading'
				)
					continue;
				if (!(step instanceof ReplaceStep) && !(step instanceof ReplaceAroundStep)) return true;
				if (!safeSlice(step.slice)) return true;
				const beforeDoc = transaction.docs[index] ?? transaction.before;
				const removed = step.to > step.from ? beforeDoc.textBetween(step.from, step.to, '\n') : '';
				if (touchesStructuralSyntax(removed)) return true;
			}
			const ranges: { from: number; to: number }[] = [];
			transaction.mapping.maps.forEach((map) => {
				map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
					ranges.push({ from: newStart, to: newEnd });
				});
			});
			const size = transaction.doc.content.size;
			for (const range of ranges) {
				for (const position of [range.from, range.to]) {
					const resolved = transaction.doc.resolve(Math.max(0, Math.min(position, size)));
					for (let depth = resolved.depth; depth >= 0; depth--) {
						const node = resolved.node(depth);
						if (!node.isTextblock && node.type.name !== 'html') continue;
						if (includesPresentationToken(node.textContent)) return true;
						const value = node.attrs.value;
						if (
							node.type.name === 'html' &&
							typeof value === 'string' &&
							touchesStructuralSyntax(value)
						)
							return true;
						break;
					}
				}
			}
			return false;
		};
		// Keep YAML outside the Markdown editor so it cannot become headings or links.
		let frontmatter = stripFrontmatter(initial);
		let roundTrip = new ImageMarkdownRoundTrip(frontmatter.content);
		let sourceMarkdown = initial;
		let editorBaseline: string | null = null;
		/** Returns the restore state. The first call parses the note. */
		let fidelity: (() => SourceFidelity) | null = null;
		/**
		 * The editor text that each restore state holds. Undo can go back to a text
		 * whose source is known, and the restore state then stays on the undone text.
		 */
		const heldMarkdown = new WeakMap<ImageMarkdownRoundTrip, string>();
		/** The last accepted editor text. An edit hint starts from it. */
		let previousMarkdown = '';
		interface AcceptedState {
			markdown: string;
			/** The source without its front matter. */
			body: string;
			roundTrip: ImageMarkdownRoundTrip;
			fidelity: (() => SourceFidelity) | null;
		}
		/** Each state holds a parsed note, so keep only the last ones. */
		const MAX_AGENT_STATES = 10;
		/** The texts that undo and redo of an agent change bring back. */
		let agentStates: AcceptedState[] = [];
		const baselineState = (): AcceptedState => ({
			markdown: editorBaseline ?? '',
			body: sourceMarkdown.slice(frontmatter.raw.length),
			roundTrip,
			fidelity
		});
		/**
		 * Restore the accepted source for `markdown`.
		 *
		 * `abort` is checked between the image and source stages. A publish that
		 * a newer transaction superseded stops before it parses the note.
		 */
		const restoreMarkdown = (
			markdown: string,
			commit = true,
			abort?: () => boolean
		): string | null =>
			measureEditorStage('restoreMarkdown', () => {
				lastRestoreSpan = null;
				const hint =
					commit &&
					pendingHint?.markdown === markdown &&
					heldMarkdown.get(roundTrip) === previousMarkdown
						? {
								previousFrom: pendingHint.previousFrom,
								previousTo: pendingHint.previousTo,
								nextFrom: pendingHint.nextFrom,
								nextTo: pendingHint.nextTo
							}
						: undefined;
				if (commit) {
					pendingHint = null;
					previousMarkdown = markdown;
				}
				if (editorBaseline === null || markdown === editorBaseline) return sourceMarkdown;
				const known = agentStates.find((state) => state.markdown === markdown);
				if (known) {
					const source = frontmatter.raw + known.body;
					if (commit) {
						agentStates = [baselineState(), ...agentStates.filter((state) => state !== known)];
						({ roundTrip, fidelity } = known);
						editorBaseline = markdown;
						sourceMarkdown = source;
					}
					return source;
				}
				const restored = roundTrip.restore(markdown, commit, hint);
				if (abort?.()) return null;
				// The serializer hint uses editor Markdown offsets. It stays valid
				// only when the image restore kept the text, for example when it did
				// not put back an alternative text the editor does not hold yet.
				const restoredHint = roundTrip.lastScopedHint ?? (restored === markdown ? hint : undefined);
				const content = fidelity?.().restore(restored, commit, restoredHint) ?? restored;
				if (commit) heldMarkdown.set(roundTrip, markdown);
				const scoped = fidelity?.().lastScopedSpan;
				if (commit && scoped) {
					// Offsets in the restored body, shifted by the unchanged
					// front-matter prefix. The inserted bytes are already known.
					const prefix = frontmatter.raw.length;
					lastRestoreSpan = {
						from: scoped.previousFrom + prefix,
						to: scoped.previousTo + prefix,
						insert: content.slice(scoped.nextFrom, scoped.nextTo)
					};
				}
				return frontmatter.raw + content;
			});
		lastEditorMarkdown = initial;
		let alternativesSignature = '';
		let imageFrame = 0;
		let needsImageMapping = false;
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local non-reactive observer queues
		let pendingImages = new Set<HTMLImageElement>();
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local non-reactive observer queues
		let pendingListNodes = new Set<Element>();
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local non-reactive observer state
		let observedImageBlocks = new Set<HTMLElement>();
		let imageAlternatives = new WeakMap<HTMLImageElement, string>();
		const imageBlockWidths = new WeakMap<HTMLElement, number>();
		const imageIntrinsicSizes = new WeakMap<HTMLElement, string>();
		const scheduleImageWork = () => {
			if (imageFrame) return;
			imageFrame = requestAnimationFrame(() => {
				imageFrame = 0;
				flushImageWork();
			});
		};
		const observeImageBlock = (block: HTMLElement | null) => {
			if (!block || observedImageBlocks.has(block)) return;
			observedImageBlocks.add(block);
			imageResizeObserver?.observe(block);
		};
		const applyImageSize = (
			image: HTMLImageElement,
			block: HTMLElement | null,
			alt: string | undefined
		): {
			image: HTMLImageElement;
			block: HTMLElement | null;
			alt: string | undefined;
			width: string | null;
		} => {
			let width: string | null = null;
			if (block) {
				let blockWidth = imageBlockWidths.get(block);
				if (blockWidth === undefined) {
					blockWidth = block.clientWidth;
					imageBlockWidths.set(block, blockWidth);
				}
				if (image.naturalWidth && blockWidth) {
					const ratio = Number(image.dataset.height) / Number(image.dataset.origin) || 1;
					width = `${Math.min(image.naturalWidth, blockWidth) * ratio}px`;
				}
			}
			return { image, block, alt, width };
		};
		const writeImageSize = (update: {
			image: HTMLImageElement;
			block: HTMLElement | null;
			alt: string | undefined;
			width: string | null;
		}) => {
			const { image, block, alt, width } = update;
			if (alt !== undefined && image.alt !== alt) image.alt = alt;
			if (image.referrerPolicy !== 'no-referrer') image.referrerPolicy = 'no-referrer';
			if (image.crossOrigin !== 'anonymous') image.crossOrigin = 'anonymous';
			if (width === null) return;
			if (image.style.width !== width) image.style.width = width;
			// Offscreen blocks keep a stable intrinsic box from the measured
			// display width and aspect ratio. This replaces the generic 2.4em
			// estimate that is far too small for an image.
			if (block) {
				const measured = Number.parseFloat(width);
				const height = Number(image.dataset.height) || measured;
				const intrinsic = `auto ${Math.round(measured)}px ${Math.round(height)}px`;
				if (imageIntrinsicSizes.get(block) !== intrinsic) {
					block.style.setProperty('contain-intrinsic-size', intrinsic);
					imageIntrinsicSizes.set(block, intrinsic);
				}
			}
		};
		const fullImageScan = () => {
			const alternatives = roundTrip.alternatives;
			const images = [...container.querySelectorAll<HTMLImageElement>('.milkdown-image-block img')];
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local scan result
			const liveBlocks = new Set<HTMLElement>();
			for (const image of images) {
				const block = image.closest<HTMLElement>('.milkdown-image-block');
				if (block) liveBlocks.add(block);
			}
			for (const block of observedImageBlocks) {
				if (!liveBlocks.has(block)) {
					imageResizeObserver?.unobserve(block);
					observedImageBlocks.delete(block);
				}
			}
			imageAlternatives = new WeakMap();
			const next = images.map((image, index) => {
				const block = image.closest<HTMLElement>('.milkdown-image-block');
				observeImageBlock(block);
				const alt = alternatives[index] ?? '';
				imageAlternatives.set(image, alt);
				return applyImageSize(image, block, alt);
			});
			// Read every size before writing any style.
			for (const update of next) writeImageSize(update);
			alternativesSignature = alternatives.join('\u0000');
			needsImageMapping = false;
		};
		const applyListRolesIn = (node: Element) => {
			const items: Element[] = [];
			if (node.matches('.milkdown-list-item-block > li:not([role="none"])')) items.push(node);
			items.push(...node.querySelectorAll('.milkdown-list-item-block > li:not([role="none"])'));
			for (const item of items) {
				item.parentElement?.setAttribute('role', 'listitem');
				item.setAttribute('role', 'none');
			}
		};
		const flushImageWork = () => {
			for (const node of pendingListNodes) {
				if (node.isConnected) applyListRolesIn(node);
			}
			pendingListNodes = new Set();
			if (needsImageMapping) {
				fullImageScan();
				pendingImages = new Set();
				return;
			}
			const updates: {
				image: HTMLImageElement;
				block: HTMLElement | null;
				alt: string | undefined;
				width: string | null;
			}[] = [];
			for (const image of pendingImages) {
				if (!image.isConnected) continue;
				const block = image.closest<HTMLElement>('.milkdown-image-block');
				observeImageBlock(block);
				updates.push(applyImageSize(image, block, imageAlternatives.get(image)));
			}
			// Read every size before writing any style.
			for (const update of updates) writeImageSize(update);
			pendingImages = new Set();
		};
		const applyImageAlternatives = () => {
			const signature = roundTrip.alternatives.join('\u0000');
			if (signature === alternativesSignature) return;
			needsImageMapping = true;
			flushImageWork();
		};
		const collectImageNode = (node: Node): boolean => {
			if (node.nodeType !== Node.ELEMENT_NODE) return false;
			const element = node as Element;
			if (element.tagName === 'IMG') pendingImages.add(element as HTMLImageElement);
			for (const image of element.querySelectorAll<HTMLImageElement>('img'))
				pendingImages.add(image);
			if (element.matches('img') || element.querySelector('img')) return true;
			return false;
		};
		const collectListNodes = (node: Node): boolean => {
			if (node.nodeType !== Node.ELEMENT_NODE) return false;
			const element = node as Element;
			if (!element.matches('li, .milkdown-list-item-block') && !element.querySelector('li'))
				return false;
			pendingListNodes.add(element);
			return true;
		};
		// Milkdown emits markdownUpdated after its own 200 ms debounce. We own the
		// same delay so the emitted snapshot carries an exact applied revision.
		// Source fidelity runs when the main thread is idle, and a newer revision
		// cancels the older result before it can reach the store.
		let markdownRevision = 0;
		// The last revision that reached the store. A repeated schedule for that
		// revision is a no-op, so keys that arrive faster than the debounce do
		// not publish the same source twice.
		let publishedRevision = -1;
		// One publish owns the main thread. A schedule that arrives while it
		// runs is coalesced into one follow-up for the newest revision.
		let publishing = false;
		let publishQueued = false;
		let markdownTimer: ReturnType<typeof setTimeout> | null = null;
		let idleHandle: number | null = null;
		let idleKind: 'idle' | 'timeout' | null = null;
		const cancelIdleWork = () => {
			if (idleHandle === null) return;
			if (idleKind === 'idle' && typeof window.cancelIdleCallback === 'function')
				window.cancelIdleCallback(idleHandle);
			else clearTimeout(idleHandle);
			idleHandle = null;
			idleKind = null;
		};
		// Validate the accepted span against the two published strings once, so
		// a consumer can trust the record. This is a splice and a native string
		// equality, not a search for the changed prefix and suffix.
		const acceptedSourceEdit = (
			previous: string,
			next: string,
			revision: number
		): SourceEdit | null => {
			const span = lastRestoreSpan;
			if (!span || next === previous) {
				recordEditorCounter('derivedSpanMissing');
				return null;
			}
			const spliced = previous.slice(0, span.from) + span.insert + previous.slice(span.to);
			if (spliced !== next) {
				recordEditorCounter('derivedSpanRejected');
				return null;
			}
			recordEditorCounter('derivedSpanAccepted');
			return createSourceEdit(
				idForMount,
				revision,
				'portable-source',
				{
					previousFrom: span.from,
					previousTo: span.to,
					nextFrom: span.from,
					nextTo: span.from + span.insert.length
				},
				previous.length,
				next.length
			);
		};
		const cancelPendingWork = () => {
			if (markdownTimer !== null) {
				clearTimeout(markdownTimer);
				markdownTimer = null;
			}
			publishQueued = false;
			cancelIdleWork();
		};
		const publishMarkdown = () => {
			if (publishing) {
				publishQueued = true;
				return;
			}
			const revision = markdownRevision;
			if (revision === publishedRevision) return;
			const emit = () => {
				publishing = true;
				try {
					// A new transaction or a new mount owns the next publish. The
					// check runs before the serialization and between the stages.
					if (token !== mountToken || revision !== markdownRevision) return;
					// The publication has named stages so a trace can attribute a long
					// task or a waiting input event to the serialization or the restore.
					measureEditorStage('markdownPublish', () => {
						let markdown: string;
						try {
							markdown = measureEditorStage('markdownSerialize', serializeIncrementalMarkdown);
						} catch (error) {
							reportError('visual editor serialization', error);
							return;
						}
						if (token !== mountToken || revision !== markdownRevision) return;
						recordEditorCounter('markdownUpdated');
						// Capture the serializer hint before restore consumes it. The edit
						// stays in editor Markdown coordinates until a consumer maps the
						// portable source boundary.
						const hint = pendingHint ? { ...pendingHint } : null;
						const portableMarkdown = restoreMarkdown(
							markdown,
							true,
							() => token !== mountToken || revision !== markdownRevision
						);
						if (portableMarkdown === null) return;
						if (token !== mountToken || revision !== markdownRevision) return;
						const editorEdit = createSourceEdit(
							idForMount,
							revision,
							'editor-markdown',
							hint,
							editorMarkdownSnapshot.length,
							markdown.length
						);
						editorMarkdownSnapshot = markdown;
						recordEditorEdit(editorEdit);
						const portableEdit = acceptedSourceEdit(lastEditorMarkdown, portableMarkdown, revision);
						lastEditorMarkdown = portableMarkdown;
						queueMicrotask(applyImageAlternatives);
						if (token === mountToken) {
							publishedRevision = revision;
							if (hasMath(portableMarkdown)) ensureKatexCss();
							onChange(portableMarkdown, idForMount, portableEdit ?? undefined);
						} else onFlush?.(idForMount, portableMarkdown, portableEdit ?? undefined);
					});
				} finally {
					publishing = false;
					if (publishQueued) {
						publishQueued = false;
						if (markdownRevision !== publishedRevision) scheduleMarkdownUpdate();
					}
				}
			};
			if (typeof window.requestIdleCallback === 'function') {
				idleKind = 'idle';
				idleHandle = window.requestIdleCallback(
					() => {
						idleHandle = null;
						idleKind = null;
						emit();
					},
					{ timeout: 1_000 }
				);
			} else {
				idleKind = 'timeout';
				idleHandle = window.setTimeout(() => {
					idleHandle = null;
					idleKind = null;
					emit();
				}, 0) as unknown as number;
			}
		};
		const scheduleMarkdownUpdate = () => {
			cancelIdleWork();
			if (markdownTimer !== null) clearTimeout(markdownTimer);
			markdownTimer = setTimeout(() => {
				markdownTimer = null;
				publishMarkdown();
			}, 200);
		};
		cancelPendingMarkdown = cancelPendingWork;
		const blockEditConfig = { ...blockEditLabels(), buildMenu: captureCrepeItems };
		const toolbarConfig = {
			...toolbarLabels(),
			// Mod+Shift+K inserts a link in Edit mode (installToolbarKeyboardFix).
			// Show the chord in the Link item title, as Crepe does for its keymaps.
			buildToolbar: (builder: {
				getGroup: (key: string) => unknown;
				build: () => { items: object[] }[];
			}) => {
				captureCrepeItems(builder);
				const group = builder.getGroup('function') as {
					group?: { items: { key: string; shortcut?: string; ariaKeyshortcuts?: string }[] };
				};
				const link = group.group?.items.find((item) => item.key === 'link');
				if (!link) return;
				link.shortcut = LINK_SHORTCUT.display();
				link.ariaKeyshortcuts = LINK_SHORTCUT.aria();
			}
		};
		const linkTooltipConfig = { inputPlaceholder: t('editor.linkPlaceholder') };
		const imageBlockConfig = {
			blockUploadButton: t('editor.imageUpload'),
			inlineUploadButton: t('editor.imageUpload'),
			blockUploadPlaceholderText: t('editor.imageLinkPlaceholder'),
			inlineUploadPlaceholderText: t('editor.imageLinkPlaceholder'),
			blockCaptionPlaceholderText: t('editor.imageCaption'),
			blockCaptionIcon: editorIcon('captions'),
			blockConfirmButton: t('prompt.confirm'),
			inlineConfirmButton: t('prompt.confirm'),
			proxyDomURL: (source: string) => {
				recordEditorCounter('imageProxyCall');
				const local = localVisualPreview(source);
				if (local !== null) return local;
				return (async () => {
					const { projectContextFor, projectImageSource } = await import('#lib/project-media.js');
					try {
						const resolved = await projectImageSource(source, await projectContextFor(idForMount));
						return resolved ? resolvedVisualPreview(resolved) : editorImageSource(source);
					} catch {
						return editorImageSource(source);
					}
				})();
			},
			onUpload: async (file: File) => {
				try {
					// Resize and recompress a new image. The source file is only read.
					const { prepareImportedImage } = await import('#lib/render/image-optimize.js');
					const prepared = await prepareImportedImage(file);
					const document = filesStore.library.find((document) => document.id === idForMount);
					if (document?.projectId && document.relativePath) {
						const [{ addProjectImage }, { relativeDestination }] = await Promise.all([
							import('#lib/projects.js'),
							import('#lib/project-paths.js')
						]);
						const path = await addProjectImage(document.projectId, prepared);
						const source = relativeDestination(document.relativePath, path);
						roundTrip.registerUpload(source, file.name.replace(/\.[^.]+$/, ''));
						return source;
					}
					const embedded = await embedImageFile(prepared);
					roundTrip.registerUpload(embedded.dataUri, embedded.alt);
					return embedded.dataUri;
				} catch (error) {
					if (error instanceof ImageFileError && error.code === 'too-large') {
						const limitMb = String(error.limitBytes / (1024 * 1024));
						notify.error(t('imageDrop.tooLargeOne', { name: file.name, limitMb }));
					} else {
						notify.error(t('imageDrop.unreadable', { n: 1 }));
					}
					throw error;
				}
			},
			onImageLoadError: () => {
				notify.error(t('imageDrop.unreadable', { n: 1 }));
			}
		};
		const placeholderConfig = { text: t('editor.placeholder'), mode: 'block' as const };
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nonreactive node-view callback registry
		const previews = new Map<
			Parameters<typeof renderMermaidPreview>[2],
			{ language: string; content: string }
		>();
		// The configuration object that the code blocks of the opened note keep.
		// Later blocks keep the object that the end of the mount puts in its place.
		// No other code replaces the object, so a locale change updates these two.
		let mountCodeBlockConfig: CodeBlockConfig | null = null;
		const codeMirrorConfig = {
			...codeBlockIcons(),
			// Crepe applies One Dark when no theme is set. Its light gray
			// punctuation fails 4.5:1 on Paper. Use no palette theme: the
			// tokens below and milkdown.css color the block.
			theme: [],
			// Syn token colors for code blocks; plain code text keeps Ink.
			extensions: [
				syntaxHighlighting(HighlightStyle.define(themedHighlightSpecs(defaultHighlightStyle.specs)))
			],
			previewLabel: t('editor.previewLabel'),
			previewLoading: t('editor.previewLoading'),
			copyText: t('editor.codeCopy'),
			searchPlaceholder: t('editor.codeSearchLanguage'),
			noResultText: t('editor.codeNoResult'),
			noLanguageText: t('editor.codeNoLanguage'),
			previewToggleText: (previewOnlyMode: boolean) =>
				t(previewOnlyMode ? 'editor.codeEdit' : 'editor.codeHide'),
			// A block of the opened note starts with its preview. Without a value,
			// the block reads the editable state when its CodeMirror starts, and
			// that can be before or after the end of the read-only mount.
			// The end of the mount removes the value for the later blocks.
			previewOnlyByDefault: true,
			renderPreview: (...args: Parameters<typeof renderMermaidPreview>) => {
				const [language, content, apply] = args;
				if (language.toLowerCase() === 'mermaid') previews.set(apply, { language, content });
				else previews.delete(apply);
				return renderMermaidPreview(...args);
			}
		};
		const headingLevelPlugin = prosePlugin(
			() =>
				new Plugin({
					props: {
						decorations(state) {
							const head = state.selection.$head;
							for (let depth = head.depth; depth > 0; depth--) {
								const node = head.node(depth);
								if (node.type.name !== 'heading') continue;
								const level = node.attrs.level;
								if (typeof level !== 'number' || level < 1 || level > 6) break;
								const position = head.before(depth);
								return DecorationSet.create(state.doc, [
									Decoration.node(position, position + node.nodeSize, {
										class: 'mdsh-heading-level-active'
									})
								]);
							}
							return DecorationSet.empty;
						}
					}
				})
		);
		// Tab must indent the text at the caret. The browser default moves focus to
		// the next control instead, which can scroll the page to the end. Lists keep
		// their structural indent and tables keep their cell navigation.
		let releaseTabWithEscape = false;
		const tabIndentPlugin = prosePlugin(
			() =>
				new Plugin({
					props: {
						handleKeyDown(view: EditorView, event: KeyboardEvent) {
							if (isClosingEscape(event) && view.editable) {
								releaseTabWithEscape = true;
								return false;
							}
							if (event.key !== 'Tab') {
								releaseTabWithEscape = false;
								return false;
							}
							if (releaseTabWithEscape) {
								releaseTabWithEscape = false;
								// Leave the editor in document order without letting ProseMirror
								// insert a tab character.
								const candidates = Array.from(
									view.dom.ownerDocument.querySelectorAll<HTMLElement>(
										'a[href], button, input, select, textarea, [tabindex]'
									)
								).filter(
									(element) =>
										!view.dom.contains(element) &&
										!element.closest('[inert]') &&
										element.tabIndex >= 0 &&
										element.getClientRects().length > 0 &&
										getComputedStyle(element).visibility !== 'hidden' &&
										!('disabled' in element && (element as HTMLButtonElement).disabled) &&
										element.getAttribute('aria-hidden') !== 'true'
								);
								const next = event.shiftKey
									? candidates
											.filter(
												(element) =>
													(view.dom.compareDocumentPosition(element) &
														Node.DOCUMENT_POSITION_PRECEDING) !==
													0
											)
											.at(-1)
									: candidates.find(
											(element) =>
												(view.dom.compareDocumentPosition(element) &
													Node.DOCUMENT_POSITION_FOLLOWING) !==
												0
										);
								event.preventDefault();
								if (next) {
									next.focus();
									return true;
								}
								view.dom.blur();
								return true;
							}
							if (
								event.altKey ||
								event.ctrlKey ||
								event.metaKey ||
								event.isComposing ||
								!view.editable
							)
								return false;
							const selection = view.state.selection;
							const from = selection.$from;
							let inList = false;
							for (let depth = from.depth; depth > 0; depth--) {
								const name = from.node(depth).type.name;
								if (name === 'table' || name === 'code_block') return false;
								if (name === 'list_item') inList = true;
							}
							if (inList) {
								const listItem = view.state.schema.nodes.list_item;
								if (!listItem) return false;
								event.preventDefault();
								return (event.shiftKey ? liftListItem : sinkListItem)(listItem)(
									view.state,
									view.dispatch
								);
							}
							if (event.shiftKey) return false;
							event.preventDefault();
							view.dispatch(view.state.tr.insertText('\t').scrollIntoView());
							return true;
						}
					}
				})
		);
		// A long document skips the layout of offscreen blocks. A native document
		// boundary move then stops at the start of the last block, and a key that
		// follows can reach the editor before it reads that caret. Two guards keep
		// the typed text at the boundary.
		//
		// 1. Ctrl or Meta with Home or End, and Meta with ArrowUp or ArrowDown
		//    (Cmd+Up and Cmd+Down on macOS), move the caret in the editor state.
		// 2. Before a key or a text input reaches the editor, the state selection
		//    follows the DOM selection. ProseMirror reads the DOM selection on an
		//    asynchronous selectionchange event. Without this step, the first typed
		//    character lands at the DOM caret and the next characters land at the
		//    stale state caret. This covers every native caret move that the
		//    editor does not handle, for example Selection.modify. A key that is
		//    not a printable character syncs at keydown, so Enter and Delete act on
		//    the selection that the user sees.
		// 3. When the editor gets focus, the state selection follows a DOM selection
		//    that a script or a native action set just before. ProseMirror writes
		//    its own selection over such a DOM selection about 20 ms after the focus
		//    event, because the selectionchange event is still queued.
		// ProseMirror treats a collapsed caret at the document start within 200 ms of
		// a focus event as a browser reset and restores the state selection. That
		// rule is right after a focus event. It is wrong for a key or a text input,
		// where a caret at the start is the choice of the user. Clearing the focus
		// time keeps an old state selection from replacing the caret that Home,
		// ArrowLeft or Ctrl+Home just placed.
		const flushDomSelection = (view: EditorView, fromUserInput: boolean) => {
			const internals = view as unknown as ProseMirrorInternals;
			if (fromUserInput && internals.input && typeof internals.input.lastFocus === 'number') {
				internals.input.lastFocus = 0;
			}
			internals.domObserver?.flush?.();
		};
		const syncSelectionFromDom = (view: EditorView, event: Event) => {
			if (!view.editable || view.composing || (event as KeyboardEvent).isComposing) return;
			const inputType = (event as InputEvent).inputType;
			if (inputType && /^(?:history|insertComposition|deleteComposition)/.test(inputType)) return;
			flushDomSelection(view, true);
			if (!inputType?.startsWith('insert')) return;
			// A native boundary move can leave an element caret such as (paragraph, 0)
			// in a block that has no layout. Chrome then puts the next character
			// before the caret, so that character lands behind the ones that follow.
			// Move the caret into the adjacent text node. This is the same position.
			const domSelection = view.dom.ownerDocument.getSelection();
			const focus = domSelection?.focusNode;
			if (!domSelection?.isCollapsed || focus?.nodeType !== Node.ELEMENT_NODE) return;
			if (!view.dom.contains(focus)) return;
			const before = focus.childNodes[domSelection.focusOffset - 1];
			const after = focus.childNodes[domSelection.focusOffset];
			if (after?.nodeType === Node.TEXT_NODE) domSelection.collapse(after, 0);
			else if (before?.nodeType === Node.TEXT_NODE) {
				domSelection.collapse(before, (before as Text).length);
			}
		};
		const documentBoundaryKeysPlugin = prosePlugin(
			() =>
				new Plugin({
					props: {
						handleDOMEvents: {
							focus(view: EditorView) {
								// ProseMirror sets its focus time after this handler. A microtask
								// runs after both and before the timer of ProseMirror.
								queueMicrotask(() => {
									if (view.editable && view.hasFocus()) flushDomSelection(view, false);
								});
								return false;
							},
							keydown(view: EditorView, event: Event) {
								// A printable key reaches beforeinput, which syncs the selection.
								// Skip it here to keep the cost of each typed character low.
								const key = event as KeyboardEvent;
								if (key.key.length === 1 && !key.ctrlKey && !key.metaKey) return false;
								syncSelectionFromDom(view, event);
								return false;
							},
							beforeinput(view: EditorView, event: Event) {
								syncSelectionFromDom(view, event);
								return false;
							}
						},
						handleKeyDown(view: EditorView, event: KeyboardEvent) {
							const toEnd =
								event.key === 'End' ||
								(event.key === 'ArrowDown' && event.metaKey && !event.ctrlKey);
							const toStart =
								event.key === 'Home' ||
								(event.key === 'ArrowUp' && event.metaKey && !event.ctrlKey);
							if (
								(!toEnd && !toStart) ||
								!(event.ctrlKey || event.metaKey) ||
								event.altKey ||
								event.isComposing ||
								!view.editable
							)
								return false;
							const { doc, selection } = view.state;
							const boundary = toEnd ? TextSelection.atEnd(doc) : TextSelection.atStart(doc);
							const next = event.shiftKey
								? TextSelection.between(doc.resolve(selection.anchor), boundary.$head)
								: boundary;
							event.preventDefault();
							view.dispatch(view.state.tr.setSelection(next).scrollIntoView());
							return true;
						}
					}
				})
		);
		// Edit mode renders a wiki link as styled text, because a plain click must
		// place the caret. Ctrl+click (Cmd+click on macOS) and Alt+Enter at the
		// caret follow the link, as Read mode does with a plain click.
		const followWikiLink = (view: EditorView, pos: number): boolean => {
			const hit = wikiLinkAt(view.state.doc, pos);
			if (!hit) return false;
			filesStore.openWikiLink(hit.target, idForMount);
			return true;
		};
		const wikiLinkNavigationPlugin = prosePlugin(
			() =>
				new Plugin({
					view(view: EditorView) {
						const openAtCaret = () => {
							if (!followWikiLink(view, view.state.selection.head)) {
								notify.info(t('editor.noWikiLinkAtCaret'));
							}
						};
						window.addEventListener('mdsh:open-wiki-link', openAtCaret);
						return {
							destroy: () => window.removeEventListener('mdsh:open-wiki-link', openAtCaret)
						};
					},
					props: {
						handleDOMEvents: {
							click(view: EditorView, event: Event) {
								const mouse = event as MouseEvent;
								if (!(mouse.ctrlKey || mouse.metaKey) || mouse.altKey || mouse.shiftKey)
									return false;
								if (mouse.button !== 0 || !view.editable) return false;
								const link = (mouse.target as Element | null)?.closest('span[data-mdsh-wiki-link]');
								if (!link) return false;
								const at = view.posAtCoords({ left: mouse.clientX, top: mouse.clientY });
								if (!at || !followWikiLink(view, at.pos)) return false;
								mouse.preventDefault();
								return true;
							}
						},
						handleKeyDown(view: EditorView, event: KeyboardEvent) {
							if (
								event.key !== 'Enter' ||
								!event.altKey ||
								event.ctrlKey ||
								event.metaKey ||
								event.shiftKey ||
								event.isComposing ||
								!view.editable
							)
								return false;
							if (!followWikiLink(view, view.state.selection.head)) return false;
							event.preventDefault();
							return true;
						}
					}
				})
		);
		const imageTitlePlugin = remarkPlugin(
			'mdshNormalizeImageTitles',
			() => () => normalizeImageTitlesForMilkdown
		);
		const noteTypePlugin = prosePlugin(
			(ctx) =>
				new Plugin({
					filterTransaction(transaction) {
						if (!transaction.docChanged) return true;
						return measureEditorStage('filterTransaction', () => {
							if (!couldAffectPresentationBoundary(transaction)) {
								recordEditorCounter('noteTypeFast');
								return true;
							}
							recordEditorCounter('noteTypeFallback');
							// Validate with a restore that does not commit its caches. A rejected
							// transaction must not leave source-fidelity or image state on a
							// document that the editor never applied.
							const markdown = restoreMarkdown(ctx.get(serializerCtx)(transaction.doc), false);
							if (markdown === null || documentKind(markdown) === 'note') return true;
							notify.error(t('documents.noConversion'));
							return false;
						});
					}
				})
		);
		const markdownRevisionPlugin = prosePlugin(
			() =>
				new Plugin({
					state: {
						init: () => markdownRevision,
						apply: (transaction) => {
							if (!transaction.docChanged) return markdownRevision;
							markdownRevision += 1;
							scheduleMarkdownUpdate();
							return markdownRevision;
						}
					}
				})
		);
		const initialPolicy = editorDocumentPolicy(initial);
		const instance = new Crepe({
			root: container,
			defaultValue: roundTrip.editorMarkdown,
			features: {
				[Crepe.Feature.CodeMirror]: true,
				[Crepe.Feature.ListItem]: true,
				[Crepe.Feature.LinkTooltip]: true,
				[Crepe.Feature.Cursor]: true,
				[Crepe.Feature.ImageBlock]: true,
				[Crepe.Feature.BlockEdit]: true,
				[Crepe.Feature.Placeholder]: true,
				[Crepe.Feature.Toolbar]: true,
				[Crepe.Feature.Table]: true,
				[Crepe.Feature.Latex]: true,
				[Crepe.Feature.TopBar]: false
			},
			featureConfigs: {
				[Crepe.Feature.Cursor]: { virtual: initialPolicy.virtualCursor },
				[Crepe.Feature.BlockEdit]: blockEditConfig,
				[Crepe.Feature.Toolbar]: toolbarConfig,
				[Crepe.Feature.LinkTooltip]: linkTooltipConfig,
				[Crepe.Feature.ImageBlock]: imageBlockConfig,
				[Crepe.Feature.Placeholder]: placeholderConfig,
				[Crepe.Feature.Table]: tableIcons(),
				// Mermaid live-preview: we hook into the Crepe code-block's
				// `renderPreview` (cf. @milkdown/components/src/code-block/config.ts).
				// Latex already uses this hook (chained via `prev.renderPreview`);
				// the chain falls through to our function when the language is not
				// `latex` - where we filter `mermaid` and lazy-load the lib.
				[Crepe.Feature.CodeMirror]: codeMirrorConfig
			}
		});
		await instance.editor.remove(remarkPreserveEmptyLinePlugin);
		// Milkdown 7.24.0 needs the listener context for Crepe creation tracking.
		// The revision plugin owns publication; the listener serializes only
		// when a subscriber exists.
		await instance.editor.remove(syncHeadingIdPlugin);
		instance.editor.use(incrementalHeadingIds);
		instance.editor.use(wikiLinkPlugins);
		instance.editor.use(alertDisplay);
		installCompositionEnter(instance.editor);
		installTableBreaks(instance.editor);
		installTableParagraph(instance.editor);
		installTableClipboard(instance.editor);
		await configureTableTextSelection(instance.editor);
		installEditorSchemaFixes(instance.editor);
		installDividerSelectionFix(instance.editor);
		installToolbarKeyboardFix(instance.editor);
		instance.editor.use(codeBlockEditableSync);
		instance.editor.use(imageTitlePlugin);
		instance.editor.use(headingLevelPlugin);
		instance.editor.use(tabIndentPlugin);
		instance.editor.use(documentBoundaryKeysPlugin);
		instance.editor.use(wikiLinkNavigationPlugin);
		instance.editor.use(noteTypePlugin);
		instance.editor.use(markdownRevisionPlugin);
		instance.editor.use(agentMarksPlugin(idForMount));
		// Crepe builds the language loader when the first code block view starts.
		// Add the plain text entry while the feature configuration is still open.
		instance.editor.config((ctx) => {
			ctx.update(codeBlockConfigCtx.key, (current) => ({
				...current,
				languages: withPlainTextLanguage(current.languages)
			}));
		});
		// A space or a tab that touches a line end stays literal. The source
		// restore compares the serializer form with the accepted source bytes.
		instance.editor.config(configureByteFaithfulTextWhitespace);
		instance.editor.config(configureAlertMarker);
		instance.setReadonly(true);
		try {
			await instance.create();
			instance.editor.action((ctx) => ctx.get(editorViewCtx));
		} catch (err) {
			if (token === mountToken) loadError = true;
			reportError('Crepe mount', err);
			await instance.destroy().catch(() => {});
			return;
		}
		if (token !== mountToken) {
			await instance.destroy().catch(() => {});
			return;
		}
		let acceptMarkdown:
			((markdown: string, replace?: (editorMarkdown: string) => void) => void) | null = null;
		// The live collaboration link (issue #976): the visual editor registers
		// its adapter so an agent edit applies as one attributed ProseMirror
		// transaction with its own undo step. The adapter module loads on
		// demand, like the rest of the agent feature.
		void import('#lib/agent/editor-adapters.js').then(({ createWysiwygAdapter }) => {
			void import('#lib/milkdown-editor-plugins.js').then((plugins) => {
				if (token !== mountToken) return;
				unregisterAgentEditor = registerAgentEditor(
					instance.editor.action((ctx) =>
						createWysiwygAdapter(idForMount, {
							view: ctx.get(plugins.editorViewCtx),
							parse: ctx.get(plugins.parserCtx),
							closeHistory: plugins.closeHistory,
							showRanges: (ranges) => {
								const view = ctx.get(plugins.editorViewCtx);
								if (!plugins.showsRanges(view.state, ranges))
									view.dispatch(view.state.tr.setMeta(plugins.agentMarksKey, ranges));
							},
							createSelection: (doc, position) => plugins.TextSelection.create(doc, position),
							acceptMarkdown: (markdown, replace) => acceptMarkdown?.(markdown, replace)
						})
					)
				);
			});
		});
		// Reuse unchanged ProseMirror blocks instead of walking the full document
		// on every publish. This keeps a keystroke in a multi-megabyte note from
		// waiting for a multi-second Milkdown serializer pass.
		let incrementalMarkdown: IncrementalMarkdownState | null = null;
		const resetIncrementalMarkdown = () => {
			return instance.editor.action((ctx) => {
				incrementalMarkdown = createIncrementalMarkdown(
					ctx.get(editorViewCtx).state.doc,
					ctx.get(serializerCtx)
				);
				return incrementalMarkdown.markdown;
			});
		};
		const serializeIncrementalMarkdown = (): string => {
			return instance.editor.action((ctx) => {
				const doc = ctx.get(editorViewCtx).state.doc;
				const serialize = ctx.get(serializerCtx);
				if (!incrementalMarkdown) {
					incrementalMarkdown = createIncrementalMarkdown(doc, serialize);
					pendingHint = null;
					return incrementalMarkdown.markdown;
				}
				const result = updateIncrementalMarkdown(incrementalMarkdown, doc, serialize);
				incrementalMarkdown = result.state;
				if (result.full) {
					pendingHint = null;
					recordEditorCounter('markdownIncrementalFallback');
				} else {
					recordEditorCounter('markdownIncrementalBlock');
					pendingHint = result.scope ? { ...result.scope, markdown: result.state.markdown } : null;
				}
				return result.state.markdown;
			});
		};
		const acceptBaseline = () => {
			editorBaseline = previousMarkdown = resetIncrementalMarkdown();
			heldMarkdown.set(roundTrip, editorBaseline);
			return editorBaseline;
		};
		let editorMarkdownSnapshot = acceptBaseline();
		serializeMountedMarkdown = serializeIncrementalMarkdown;
		const resetFidelity = () => {
			instance.editor.action((ctx) => {
				const remark = ctx.get(remarkCtx);
				const parser = ctx.get(parserCtx);
				const serializer = ctx.get(serializerCtx);
				// The two parses of a long note can take hundreds of milliseconds. The
				// first paint does not need them. Capture the accepted text now, and
				// parse it on the first idle period or on the first edit.
				const source = frontmatter.content;
				const baseline = roundTrip.restore(serializeIncrementalMarkdown());
				let state: SourceFidelity | null = null;
				const current = () =>
					(state ??= new SourceFidelity(
						source,
						baseline,
						(markdown) => remark.parse(markdown),
						(markdown) => {
							const images = new ImageMarkdownRoundTrip(markdown);
							return images.restore(serializer(parser(images.editorMarkdown)));
						}
					));
				fidelity = current;
				const prepare = () => {
					if (token === mountToken && fidelity === current) current();
				};
				if (typeof window.requestIdleCallback === 'function')
					window.requestIdleCallback(prepare, { timeout: 2_000 });
				else setTimeout(prepare, 200);
			});
		};
		resetFidelity();
		refreshMountedLocale = () => {
			const previousSlashGroups = [
				{
					label: blockEditConfig.textGroup.label,
					items: [
						blockEditConfig.textGroup.text.label,
						blockEditConfig.textGroup.h1.label,
						blockEditConfig.textGroup.h2.label,
						blockEditConfig.textGroup.h3.label,
						blockEditConfig.textGroup.h4.label,
						blockEditConfig.textGroup.h5.label,
						blockEditConfig.textGroup.h6.label,
						blockEditConfig.textGroup.quote.label,
						blockEditConfig.textGroup.divider.label
					]
				},
				{
					label: blockEditConfig.listGroup.label,
					items: [
						blockEditConfig.listGroup.bulletList.label,
						blockEditConfig.listGroup.orderedList.label,
						blockEditConfig.listGroup.taskList.label
					]
				},
				{
					label: blockEditConfig.advancedGroup.label,
					items: [
						blockEditConfig.advancedGroup.image.label,
						blockEditConfig.advancedGroup.codeBlock.label,
						blockEditConfig.advancedGroup.table.label,
						blockEditConfig.advancedGroup.math.label
					]
				}
			];
			Object.assign(blockEditConfig, blockEditLabels());
			const previousToolbarLabels = { ...toolbarConfig };
			Object.assign(toolbarConfig, toolbarLabels());
			linkTooltipConfig.inputPlaceholder = t('editor.linkPlaceholder');
			imageBlockConfig.blockUploadButton = t('editor.imageUpload');
			imageBlockConfig.inlineUploadButton = t('editor.imageUpload');
			imageBlockConfig.blockUploadPlaceholderText = t('editor.imageLinkPlaceholder');
			imageBlockConfig.inlineUploadPlaceholderText = t('editor.imageLinkPlaceholder');
			imageBlockConfig.blockCaptionPlaceholderText = t('editor.imageCaption');
			imageBlockConfig.blockConfirmButton = t('prompt.confirm');
			imageBlockConfig.inlineConfirmButton = t('prompt.confirm');
			placeholderConfig.text = t('editor.placeholder');
			codeMirrorConfig.copyText = t('editor.codeCopy');
			codeMirrorConfig.searchPlaceholder = t('editor.codeSearchLanguage');
			codeMirrorConfig.noResultText = t('editor.codeNoResult');
			codeMirrorConfig.noLanguageText = t('editor.codeNoLanguage');
			codeMirrorConfig.previewLabel = t('editor.previewLabel');
			codeMirrorConfig.previewLoading = t('editor.previewLoading');

			// Crepe resolves feature options into Milkdown context objects during
			// creation. Mutate those objects so existing node views and future views
			// use the selected locale without replacing the editor instance.
			instance.editor.action((ctx) => {
				ctx.update(linkTooltipConfigCtx.key, (current) => {
					current.inputPlaceholder = linkTooltipConfig.inputPlaceholder;
					return current;
				});
				ctx.update(imageBlockConfigCtx.key, (current) => {
					current.uploadButton = imageBlockConfig.blockUploadButton;
					current.uploadPlaceholderText = imageBlockConfig.blockUploadPlaceholderText;
					current.captionPlaceholderText = imageBlockConfig.blockCaptionPlaceholderText;
					current.confirmButton = imageBlockConfig.blockConfirmButton;
					return current;
				});
				ctx.update(inlineImageConfigCtx.key, (current) => {
					current.uploadButton = imageBlockConfig.inlineUploadButton;
					current.uploadPlaceholderText = imageBlockConfig.inlineUploadPlaceholderText;
					current.confirmButton = imageBlockConfig.inlineConfirmButton;
					return current;
				});
				ctx.update(codeBlockConfigCtx.key, (current) => {
					for (const config of [mountCodeBlockConfig, current]) {
						if (!config) continue;
						config.previewLabel = codeMirrorConfig.previewLabel;
						config.previewLoading = codeMirrorConfig.previewLoading;
						config.copyText = codeMirrorConfig.copyText;
						config.searchPlaceholder = codeMirrorConfig.searchPlaceholder;
						config.noResultText = codeMirrorConfig.noResultText;
						config.noLanguageText = codeMirrorConfig.noLanguageText;
					}
					return current;
				});
				// Crepe bundles its placeholder slice into the main package entry.
				// Resolve this internal slice by its stable context name.
				ctx.update('placeholderConfigCtx', (current: { text: string; mode: 'doc' | 'block' }) => {
					current.text = placeholderConfig.text;
					return current;
				});
				const editorView = ctx.get(editorViewCtx);
				editorView.dispatch(editorView.state.tr);
			});

			container
				.querySelector<HTMLElement>('.ProseMirror')
				?.setAttribute('aria-label', t('editor.ariaLabel'));
			container
				.querySelectorAll<HTMLElement>('[data-placeholder]')
				.forEach((element) => element.setAttribute('data-placeholder', placeholderConfig.text));

			const slashGroups = [
				{
					label: blockEditConfig.textGroup.label,
					items: [
						blockEditConfig.textGroup.text.label,
						blockEditConfig.textGroup.h1.label,
						blockEditConfig.textGroup.h2.label,
						blockEditConfig.textGroup.h3.label,
						blockEditConfig.textGroup.h4.label,
						blockEditConfig.textGroup.h5.label,
						blockEditConfig.textGroup.h6.label,
						blockEditConfig.textGroup.quote.label,
						blockEditConfig.textGroup.divider.label
					]
				},
				{
					label: blockEditConfig.listGroup.label,
					items: [
						blockEditConfig.listGroup.bulletList.label,
						blockEditConfig.listGroup.orderedList.label,
						blockEditConfig.listGroup.taskList.label
					]
				},
				{
					label: blockEditConfig.advancedGroup.label,
					items: [
						blockEditConfig.advancedGroup.image.label,
						blockEditConfig.advancedGroup.codeBlock.label,
						blockEditConfig.advancedGroup.table.label,
						blockEditConfig.advancedGroup.math.label
					]
				}
			];
			const slashLabels = slashGroups.flatMap((group) => group.items);
			const previousSlashLabels = previousSlashGroups.flatMap((group) => group.items);
			const groupTranslations = new Map(
				previousSlashGroups.map((group, index) => [group.label, slashGroups[index]?.label])
			);
			const itemTranslations = new Map(
				previousSlashLabels.map((label, index) => [label, slashLabels[index]])
			);
			container
				.querySelectorAll<HTMLElement>(
					'.milkdown-slash-menu .tab-group li, .milkdown-slash-menu .menu-group h6'
				)
				.forEach((element) => {
					const label = groupTranslations.get(element.textContent ?? '');
					if (label) element.textContent = label;
				});
			container
				.querySelectorAll<HTMLElement>('.milkdown-slash-menu [data-index] > span:last-child')
				.forEach((element) => {
					const label = itemTranslations.get(element.textContent ?? '');
					if (label) element.textContent = label;
				});

			container.querySelectorAll<HTMLInputElement>('.milkdown-link-edit input').forEach((input) => {
				input.placeholder = linkTooltipConfig.inputPlaceholder;
				input.setAttribute('aria-label', linkTooltipConfig.inputPlaceholder);
			});
			container
				.querySelectorAll<HTMLElement>('.image-edit .placeholder .text')
				.forEach((element) => (element.textContent = t('editor.imageLinkPlaceholder')));
			container
				.querySelectorAll<HTMLInputElement>('.image-edit .link-input-area')
				.forEach((input) => input.setAttribute('aria-label', t('editor.imageLinkPlaceholder')));
			container.querySelectorAll<HTMLInputElement>('.caption-input').forEach((input) => {
				input.placeholder = imageBlockConfig.blockCaptionPlaceholderText;
				input.setAttribute('aria-label', imageBlockConfig.blockCaptionPlaceholderText);
			});
			container
				.querySelectorAll<HTMLElement>('.milkdown-code-block .preview-label')
				.forEach((element) => (element.textContent = codeMirrorConfig.previewLabel));

			const toolbarKeys = {
				bold: 'boldLabel',
				italic: 'italicLabel',
				code: 'codeLabel',
				link: 'linkLabel',
				strikethrough: 'strikethroughLabel',
				latex: 'latexLabel'
			} as const;
			for (const [item, labelKey] of Object.entries(toolbarKeys)) {
				const button = container.querySelector<HTMLButtonElement>(
					`.milkdown-toolbar [data-toolbar-item="${item}"]`
				);
				if (!button) continue;
				const previousLabel = previousToolbarLabels[labelKey];
				const nextLabel = toolbarConfig[labelKey];
				const previousTitle = button.title;
				const suffix = previousTitle.startsWith(previousLabel)
					? previousTitle.slice(previousLabel.length)
					: '';
				button.setAttribute('aria-label', nextLabel);
				button.title = nextLabel + suffix;
			}
		};
		refreshMountedLocale();
		refreshMountedDiagrams = () => {
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- temporary document scan
			const liveCode = new Set<string>();
			const view = instance.editor.action((ctx) => ctx.get(editorViewCtx));
			view.state.doc.descendants((node) => {
				if (node.type.name === 'code_block') liveCode.add(node.textContent);
			});
			for (const [apply, preview] of previews) {
				if (!liveCode.has(preview.content)) previews.delete(apply);
				else renderMermaidPreview(preview.language, preview.content, apply);
			}
		};
		const proseMirror = container.querySelector<HTMLElement>('.ProseMirror');
		const handleHistory = (event: InputEvent) => {
			if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') return;
			if ((event.target as HTMLElement)?.closest('input, textarea, .cm-editor')) return;
			event.preventDefault();
			instance.editor.action((ctx) =>
				ctx.get(commandsCtx).call(event.inputType === 'historyUndo' ? 'Undo' : 'Redo')
			);
		};
		proseMirror?.addEventListener('beforeinput', handleHistory);
		removeHistoryListener = () => proseMirror?.removeEventListener('beforeinput', handleHistory);
		proseMirror?.setAttribute('aria-label', t('editor.ariaLabel'));
		saveMountedPosition = () => {
			const editorView = instance.editor.action((ctx) => ctx.get(editorViewCtx));
			editorStateCache.setPosition(idForMount, 'wysiwyg', {
				anchor: editorView.state.selection.anchor,
				head: editorView.state.selection.head,
				scrollTop: container.scrollTop
			});
		};
		crepe = instance;
		if (import.meta.env.VITE_SOURCE_FIDELITY_METRICS === '1') {
			// Local diagnostic handle. A normal build never exposes the view.
			(window as unknown as { __MDSH_EDITOR_VIEW__?: unknown }).__MDSH_EDITOR_VIEW__ =
				instance.editor.action((ctx) => ctx.get(editorViewCtx));
		}
		restoreMountedMarkdown = restoreMarkdown;
		// Milkdown wraps each native list item in a direct child of its list.
		// Give that wrapper the list item role. Expose its contents only once.
		const applyListRoles = () => {
			for (const item of container.querySelectorAll(
				'.milkdown-list-item-block > li:not([role="none"])'
			)) {
				item.parentElement?.setAttribute('role', 'listitem');
				item.setAttribute('role', 'none');
			}
		};
		applyListRoles();
		// Expose the Crepe slash menu with the same combobox and listbox pattern
		// as the command palette. Crepe moves the `.hover` class; MutationObserver
		// mirrors it to aria-activedescendant and aria-selected.
		const applySlashAria = () => {
			const menu = container.querySelector<HTMLElement>('.milkdown-slash-menu');
			if (!menu) return;
			const open = menu.dataset.show === 'true';
			// Title of the phone insert sheet (milkdown.css), an existing label.
			menu.dataset.sheetTitle = t('editor.blockAdd');
			// Close button of the phone insert sheet (C19). CSS shows it only on a
			// phone with a coarse pointer. Crepe clears the menu once when it
			// mounts its content, so the observer adds the button again.
			let close = menu.querySelector<HTMLButtonElement>(':scope > .mdsh-slash-close');
			if (!close) {
				close = document.createElement('button');
				close.type = 'button';
				close.className = 'mdsh-slash-close';
				close.innerHTML = editorIcon('x');
				// Keep the editor focus and selection, as the menu rows do.
				close.addEventListener('pointerdown', keepEditorSelection);
				close.addEventListener('click', closeSlashMenu);
				menu.prepend(close);
				slashCloseButton = close;
			}
			const closeLabel = t('prompt.close');
			if (close.getAttribute('aria-label') !== closeLabel) {
				close.setAttribute('aria-label', closeLabel);
			}
			menu.querySelector<HTMLElement>('.tab-group')?.setAttribute('aria-hidden', 'true');
			const listbox = menu.querySelector<HTMLElement>('.menu-groups');
			if (!listbox) return;
			listbox.id = 'mdsh-slash-listbox';
			listbox.setAttribute('role', 'listbox');
			listbox.setAttribute('aria-label', t('editor.slashListboxLabel'));
			let activeId = '';
			for (const option of listbox.querySelectorAll<HTMLElement>('[data-index]')) {
				const id = `mdsh-slash-opt-${option.dataset.index}`;
				// Crepe keeps `.hover` on a closed menu. A closed menu has no selection.
				const selected = open && option.classList.contains('hover');
				option.id = id;
				option.setAttribute('role', 'option');
				option.setAttribute('aria-selected', selected ? 'true' : 'false');
				if (selected) activeId = id;
			}
			for (const group of listbox.querySelectorAll<HTMLElement>('.menu-group')) {
				const heading = group.querySelector<HTMLElement>('h6');
				if (heading) {
					heading.setAttribute('aria-hidden', 'true');
					const label = heading.textContent?.trim();
					if (label) group.setAttribute('aria-label', label);
				}
				group.setAttribute('role', 'group');
				group.querySelector('ul')?.setAttribute('role', 'presentation');
			}
			const editor = container.querySelector<HTMLElement>('.ProseMirror');
			if (!editor) return;
			if (open && activeId) {
				editor.setAttribute('role', 'combobox');
				editor.setAttribute('aria-autocomplete', 'list');
				editor.setAttribute('aria-expanded', 'true');
				editor.setAttribute('aria-controls', 'mdsh-slash-listbox');
				editor.setAttribute('aria-activedescendant', activeId);
			} else {
				// Restore the textbox role that Milkdown sets when the slash menu is
				// closed, so other comboboxes (for example the command palette) stay
				// unique and the editor label stays on a role that permits it.
				editor.setAttribute('role', 'textbox');
				editor.removeAttribute('aria-autocomplete');
				editor.removeAttribute('aria-expanded');
				editor.removeAttribute('aria-controls');
				editor.removeAttribute('aria-activedescendant');
			}
		};
		const attachSlashAria = () => {
			const slashMenu = container.querySelector<HTMLElement>('.milkdown-slash-menu');
			if (!slashMenu) return false;
			applySlashAria();
			slashAriaObserver = new MutationObserver(applySlashAria);
			slashAriaObserver.observe(slashMenu, {
				subtree: true,
				childList: true,
				attributes: true,
				attributeFilter: ['class', 'data-show']
			});
			return true;
		};
		if (!attachSlashAria()) {
			slashMenuFinder = new MutationObserver(() => {
				if (attachSlashAria()) slashMenuFinder?.disconnect();
			});
			slashMenuFinder.observe(container, { subtree: true, childList: true });
		}
		imageResizeObserver = new ResizeObserver((entries) => {
			let changed = false;
			for (const entry of entries) {
				const block = entry.target as HTMLElement;
				const width = entry.contentRect.width;
				if (imageBlockWidths.get(block) === width) continue;
				imageBlockWidths.set(block, width);
				const image = block.querySelector('img');
				if (image) pendingImages.add(image);
				changed = true;
			}
			if (changed) scheduleImageWork();
		});
		imageObserver = new MutationObserver((records) => {
			let imageDirty = false;
			let listDirty = false;
			for (const record of records) {
				if (record.type === 'childList') {
					for (const node of record.addedNodes) {
						if (collectImageNode(node)) {
							// Alt text follows document order. Any image membership change
							// needs a full remap; ordinary text edits never take this path.
							needsImageMapping = true;
							imageDirty = true;
						}
						if (collectListNodes(node)) listDirty = true;
					}
					for (const node of record.removedNodes) {
						if (node.nodeType !== Node.ELEMENT_NODE) continue;
						const element = node as Element;
						if (element.tagName === 'IMG' || element.querySelector('img')) {
							needsImageMapping = true;
							imageDirty = true;
						}
					}
				} else if (record.type === 'attributes' && record.target instanceof HTMLImageElement) {
					if (record.attributeName === 'src') needsImageMapping = true;
					pendingImages.add(record.target);
					imageDirty = true;
				}
			}
			if (imageDirty || listDirty) scheduleImageWork();
		});
		imageObserver.observe(container, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ['src', 'alt', 'data-height', 'data-origin']
		});
		const handleImageLoad = (event: Event) => {
			const target = event.target;
			if (!(target instanceof HTMLImageElement)) return;
			pendingImages.add(target);
			scheduleImageWork();
		};
		container.addEventListener('load', handleImageLoad, true);
		removeImageListeners = () => {
			container.removeEventListener('load', handleImageLoad, true);
			if (imageFrame) cancelAnimationFrame(imageFrame);
			imageFrame = 0;
		};
		fullImageScan();
		// The containment pass runs with the DOM observer of this view stopped.
		containmentView = instance.editor.action((ctx) => ctx.get(editorViewCtx));
		startContainmentCheck(token);
		mountedFileId = idForMount;
		const hadSavedPosition = editorStateCache.getPosition(idForMount, 'wysiwyg') !== null;
		await restoreEditorPosition(instance, idForMount, token);
		// A block that the user adds shows its code: a preview that hides the code
		// at the first letter would stop the typing. Each block keeps the
		// configuration object of its creation, so the blocks above do not change.
		instance.editor.action((ctx) => {
			ctx.update(codeBlockConfigCtx.key, (current) => {
				mountCodeBlockConfig = current;
				const later = { ...current };
				delete later.previewOnlyByDefault;
				return later;
			});
		});
		// Re-enable editing before the caret request. A read-only ProseMirror
		// element cannot take focus, so the new note would lose its caret.
		// The code blocks that started read-only at mount follow it too.
		applyReadonly = (value) => setEditorReadonly(instance, value);
		applyReadonly(readonly);
		// A new note waits for the lazy editor before it can take the caret.
		// The request survives the modal close and the asynchronous mount. A
		// mode switch keeps the restored selection instead of moving to the end.
		const focusedControl = document.activeElement;
		if (
			token === mountToken &&
			consumeEditorFocus(idForMount, 'wysiwyg') &&
			(!focusedControl ||
				container.contains(focusedControl) ||
				!focusedControl.closest('input, textarea, [contenteditable="true"], [role="dialog"]'))
		) {
			const editorView = instance.editor.action((ctx) => ctx.get(editorViewCtx));
			if (!hadSavedPosition) {
				const selection = TextSelection.atEnd(editorView.state.doc);
				editorView.dispatch(editorView.state.tr.setSelection(selection).scrollIntoView());
			}
			editorView.focus();
		}
		const flushCurrentContent = (event: Event) => {
			if (token !== mountToken) return;
			try {
				saveMountedPosition?.();
				const markdown = restoreMarkdown(serializeIncrementalMarkdown());
				if (markdown === null) return;
				const edit = acceptedSourceEdit(lastEditorMarkdown, markdown, markdownRevision);
				lastEditorMarkdown = markdown;
				onFlush?.(idForMount, markdown, edit ?? undefined);
				cancelPendingWork();
			} catch (error) {
				event.preventDefault();
				reportError('visual editor snapshot', error);
			}
		};
		window.addEventListener('mdsh:flush-editor', flushCurrentContent);
		removeFlushListener = () =>
			window.removeEventListener('mdsh:flush-editor', flushCurrentContent);
		updateExternalContent = async (markdown: string) => {
			if (markdown === lastEditorMarkdown) return;
			if (token !== mountToken || markdown !== content || idForMount !== fileId) return;
			acceptMarkdown?.(markdown);
		};
		acceptMarkdown = (markdown, replace) => {
			// Undo of an agent change gives the exact source back. Another program
			// replaces the complete note, so its change starts again without states.
			const source = lastEditorMarkdown.slice(frontmatter.raw.length);
			agentStates = replace
				? [
						{ markdown: previousMarkdown, body: source, roundTrip, fidelity },
						...(previousMarkdown === editorBaseline ? [] : [baselineState()]),
						...agentStates
					].slice(0, MAX_AGENT_STATES)
				: [];
			frontmatter = stripFrontmatter(markdown);
			roundTrip = new ImageMarkdownRoundTrip(frontmatter.content);
			lastEditorMarkdown = markdown;
			sourceMarkdown = markdown;
			editorBaseline = null;
			fidelity = null;
			if (replace) replace(roundTrip.editorMarkdown);
			else instance.editor.action(replaceAll(roundTrip.editorMarkdown));
			acceptBaseline();
			resetFidelity();
			applyImageAlternatives();
		};
		if (content !== initial && fileId === idForMount) await updateExternalContent(content);
	}

	async function unmount() {
		if (containmentFrame !== null) {
			cancelAnimationFrame(containmentFrame);
			containmentFrame = null;
		}
		containmentStyle?.remove();
		containmentStyle = null;
		containmentView = null;
		if (import.meta.env.VITE_SOURCE_FIDELITY_METRICS === '1') {
			delete (window as unknown as { __MDSH_EDITOR_VIEW__?: unknown }).__MDSH_EDITOR_VIEW__;
		}
		refreshMountedDiagrams = null;
		unregisterAgentEditor?.();
		unregisterAgentEditor = null;
		cancelPendingMarkdown?.();
		cancelPendingMarkdown = null;
		removeHistoryListener?.();
		removeHistoryListener = null;
		removeFlushListener?.();
		removeFlushListener = null;
		updateExternalContent = null;
		removeImageListeners?.();
		removeImageListeners = null;
		imageObserver?.disconnect();
		imageObserver = null;
		imageResizeObserver?.disconnect();
		imageResizeObserver = null;
		slashAriaObserver?.disconnect();
		slashAriaObserver = null;
		slashCloseButton?.removeEventListener('pointerdown', keepEditorSelection);
		slashCloseButton?.removeEventListener('click', closeSlashMenu);
		slashCloseButton = null;
		slashMenuFinder?.disconnect();
		slashMenuFinder = null;
		releaseVisualPreviews();
		if (crepe) {
			const instance = crepe;
			const id = mountedFileId;
			crepe = null;
			applyReadonly = null;
			refreshMountedLocale = null;
			saveMountedPosition?.();
			saveMountedPosition = null;
			const restoreMarkdown = restoreMountedMarkdown;
			restoreMountedMarkdown = null;
			mountedFileId = null;
			// §C1 - Before destroying the outgoing instance, we re-read its current
			// markdown (synchronous Crepe API) and flush it one last time to ITS
			// file. Milkdown emits `markdownUpdated` asynchronously: without this
			// flush, the keystroke typed just before a tab switch would be lost
			// (the late event is rejected by the `token === mountToken` guard).
			if (id && onFlush) {
				try {
					const markdown = serializeMountedMarkdown?.() ?? instance.getMarkdown();
					onFlush(id, restoreMarkdown?.(markdown) ?? markdown);
				} catch (err) {
					reportError('Crepe flush on unmount', err);
				}
			}
			serializeMountedMarkdown = null;
			await instance.destroy().catch(() => {});
		}
	}

	$effect(() => {
		const id = fileId;
		void retryVersion;
		const snapshot = untrack(() => content);
		const token = ++mountToken;
		void (async () => {
			await unmount();
			if (token !== mountToken) return;
			await mount(snapshot, token, id);
		})().catch((error) => {
			if (token !== mountToken) return;
			loadError = true;
			reportError('visual editor load', error);
		});
	});

	$effect(() => {
		void i18n.locale;
		refreshMountedLocale?.();
	});

	$effect(() => {
		void themeStore.effective;
		refreshMountedDiagrams?.();
	});

	$effect(() => {
		const ro = readonly;
		if (crepe) (applyReadonly ?? ((value: boolean) => crepe?.setReadonly(value)))(ro);
	});

	$effect(() => {
		const incoming = content;
		if (incoming === lastEditorMarkdown || !updateExternalContent) return;
		void updateExternalContent(incoming).catch((error) =>
			reportError('visual editor update', error)
		);
	});

	onDestroy(() => {
		mountToken++;
		void unmount();
	});
</script>

{#if loadError}
	<div class="mdsh-editor-error" role="alert">
		<p>{t('editor.loadErrorTitle')}</p>
		<p>{t('source.loadErrorHint')}</p>
		<button type="button" onclick={() => retryVersion++}>{t('source.retry')}</button>
	</div>
{/if}
<!-- The scroll region accepts focus so keyboard users can read the document without moving the caret. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	bind:this={container}
	class="mdsh-editor"
	class:mdsh-long-document={paintContainment}
	class:mdsh-webkit-engine={webkitEngine}
	class:mdsh-has-keyboard-bar={showKeyboardBar}
	role="region"
	aria-label={t('editor.ariaLabel')}
	tabindex="0"
	onfocusin={(event) => {
		barFocused = (event.target as HTMLElement).closest('.ProseMirror') !== null;
		readKeyboardBarState();
		void refreshKeyboardBarActive();
	}}
	onfocusout={(event) => {
		const next = event.relatedTarget as HTMLElement | null;
		if (!next?.closest('.ProseMirror')) barFocused = false;
	}}
></div>
{#if showKeyboardBar}
	<KeyboardBar
		items={keyboardBarItems}
		left={barLeft}
		width={barWidth}
		onRun={(key) => void runKeyboardBarItem(key)}
	/>
{/if}

<style>
	.mdsh-editor {
		height: 100%;
		width: 100%;
		overflow-y: auto;
		background: var(--color-page);
	}
	/* Keep the caret above the keyboard bar. */
	.mdsh-editor.mdsh-has-keyboard-bar {
		padding-bottom: 52px;
		scroll-padding-bottom: 60px;
	}
	/* On a phone the keyboard bar holds the formatting tools, so the
	   floating selection toolbar does not cover the text (C19 selection). */
	@media (max-width: 599px) {
		.mdsh-editor.mdsh-has-keyboard-bar :global(.milkdown-toolbar) {
			display: none !important;
		}
	}
	.mdsh-editor-error {
		margin: 1rem;
		padding: 1rem;
		border: 1px solid var(--color-border);
		color: var(--color-fg);
		background: var(--color-bg-1);
	}
	.mdsh-editor-error button {
		margin-top: 0.75rem;
		padding: 0.5rem 0.75rem;
		border: 1px solid var(--color-border-strong);
		background: var(--color-bg-2);
		color: var(--color-fg);
	}
</style>
