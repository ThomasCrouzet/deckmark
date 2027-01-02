<script lang="ts">
	// Read view: full HTML rendering via our renderer (same output as the PDF).
	// Supports: GFM, KaTeX, highlight.js, Mermaid diagrams.
	//
	// The renderer is dynamically imported - loads only when the user
	// enters read mode (or triggers a PDF/HTML export elsewhere).

	import '../render/preview.css';
	import { filesStore } from '#lib/files.svelte.js';
	import { decodeWikiTarget } from '#lib/wiki-links.js';
	import { i18n, t, type MessageKey } from '#lib/i18n/index.js';
	import { mermaidThemeFromDataTheme } from '#lib/theme.js';
	import { themeStore } from '#lib/ui/theme.svelte.js';
	import { notify } from '#lib/notify.svelte.js';
	import { reportError } from '#lib/report.js';
	import { isAbortError } from '#lib/abort.js';
	import { editorStateCache } from '#lib/editor-state.js';
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { createRenderInstanceId, nextRenderGeneration } from '../render/render-identity';
	import { mountPreview, type PreviewMount } from '../render/preview-dom';
	import {
		fitTables,
		markBrokenImage,
		markImages,
		markWikiLinks
	} from '../render/preview-decorate';
	import { ReadInkIndex, strokeWidth, type InkPoint, type InkStroke } from '#lib/read-ink.js';

	interface Props {
		fileId: string;
		content: string;
		/** Callback invoked when the rendered `<article>` is mounted/unmounted.
		 *  Lets a consumer (e.g. TOC) target this container without
		 *  digging through the DOM itself. */
		onArticleRef?: (el: HTMLElement | null) => void;
		onRendered?: (article: HTMLElement, content: string, generation: number) => void;
		/** Split view needs complete geometry before it maps the caret to the preview. */
		progressive?: boolean;
	}

	let { fileId, content, onArticleRef, onRendered, progressive = true }: Props = $props();
	let articleEl: HTMLElement | null = $state(null);
	let readScroller: HTMLDivElement | null = $state(null);
	let positionFileId: string | null = null;
	// Last scroll offset observed while this file was rendered. It keeps a
	// same-file rerender from restoring an older cached position.
	let livePosition: { fileId: string; scrollTop: number } | null = null;
	// A restore owns the scroller until its animation frame applies the saved
	// offset. Until then the scroller offset is not authoritative for a save.
	let pendingRestore: { fileId: string; token: number } | null = null;
	let restoreToken = 0;

	let annotate = $state(false);
	let hasInk = $state(false);
	let tool = $state<'pen' | 'highlighter' | 'eraser'>('pen');
	let color = $state('#f5c542');
	let inkSize = $state(3);
	let canvas = $state<HTMLCanvasElement | null>(null);
	let current: InkStroke | null = null;
	let activePointer: number | null = null;
	let nextStroke = 0;
	let inkFrame = 0;
	const inkIndex = new ReadInkIndex();
	const MAX_INK_SIDE = 4096;
	const MAX_INK_PIXELS = 4 * 1024 * 1024;
	const ANNOTATION_COLORS = ['#f5c542', '#ff6b6b', '#4dabf7', '#51cf66'];
	const ANNOTATION_LABELS: MessageKey[] = [
		'annotations.colorYellow',
		'annotations.colorRed',
		'annotations.colorBlue',
		'annotations.colorGreen'
	];

	function scheduleInk() {
		if (!canvas || inkFrame || typeof window === 'undefined') return;
		inkFrame = requestAnimationFrame(() => {
			inkFrame = 0;
			renderInk();
		});
	}

	function renderInk() {
		const element = canvas;
		const scroller = readScroller;
		if (!element || !scroller) return;
		const width = scroller.clientWidth;
		const height = scroller.clientHeight;
		if (!width || !height) return;
		// Keep the bitmap below both side and area limits, even at high DPR or zoom.
		const ratio = Math.min(
			window.devicePixelRatio || 1,
			MAX_INK_SIDE / width,
			MAX_INK_SIDE / height,
			Math.sqrt(MAX_INK_PIXELS / (width * height))
		);
		const pixelWidth = Math.max(1, Math.floor(width * ratio));
		const pixelHeight = Math.max(1, Math.floor(height * ratio));
		if (element.width !== pixelWidth) element.width = pixelWidth;
		if (element.height !== pixelHeight) element.height = pixelHeight;
		element.style.width = `${width}px`;
		element.style.height = `${height}px`;
		const context = element.getContext('2d');
		if (!context) return;
		context.setTransform(1, 0, 0, 1, 0, 0);
		context.clearRect(0, 0, element.width, element.height);
		const left = scroller.scrollLeft;
		const top = scroller.scrollTop;
		const scaleX = pixelWidth / width;
		const scaleY = pixelHeight / height;
		context.setTransform(scaleX, 0, 0, scaleY, -left * scaleX, -top * scaleY);
		for (const stroke of inkIndex.visible(top, height)) {
			if (
				stroke.right >= left &&
				stroke.left <= left + width &&
				stroke.bottom >= top &&
				stroke.top <= top + height
			)
				drawStroke(context, stroke);
		}
	}

	function drawStroke(context: CanvasRenderingContext2D, stroke: InkStroke) {
		if (stroke.points.length === 0) return;
		context.save();
		context.lineCap = 'round';
		context.lineJoin = 'round';
		context.lineWidth = strokeWidth(stroke);
		context.strokeStyle = stroke.color;
		context.globalAlpha = stroke.tool === 'highlighter' ? 0.35 : 1;
		context.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over';
		context.beginPath();
		const first = stroke.points[0]!;
		context.moveTo(first!.x, first!.y);
		for (let index = 1; index < stroke.points.length; index++) {
			const point = stroke.points[index]!;
			context.lineTo(point.x, point.y);
		}
		if (stroke.points.length === 1) context.lineTo(first!.x + 0.1, first!.y + 0.1);
		context.stroke();
		context.restore();
	}

	function pointFrom(event: PointerEvent): InkPoint {
		const scroller = readScroller!;
		const rect = scroller.getBoundingClientRect();
		return {
			x:
				((event.clientX - rect.left) * scroller.offsetWidth) / rect.width -
				scroller.clientLeft +
				scroller.scrollLeft,
			y:
				((event.clientY - rect.top) * scroller.offsetHeight) / rect.height -
				scroller.clientTop +
				scroller.scrollTop
		};
	}

	function startInk(event: PointerEvent) {
		if (!annotate || !canvas || activePointer !== null || event.button !== 0) return;
		event.preventDefault();
		canvas.setPointerCapture(event.pointerId);
		activePointer = event.pointerId;
		hasInk = true;
		const point = pointFrom(event);
		current = {
			order: nextStroke++,
			tool,
			color,
			size: inkSize,
			points: [point],
			left: Infinity,
			top: Infinity,
			right: -Infinity,
			bottom: -Infinity,
			firstBand: Infinity,
			lastBand: -Infinity,
			wide: false
		};
		inkIndex.update(current, point);
		scheduleInk();
	}

	function moveInk(event: PointerEvent) {
		if (activePointer !== event.pointerId || !current || !canvas) return;
		event.preventDefault();
		const point = pointFrom(event);
		current.points.push(point);
		inkIndex.update(current, point);
		scheduleInk();
	}

	function endInk(event: PointerEvent) {
		if (activePointer !== event.pointerId) return;
		activePointer = null;
		current = null;
		if (canvas?.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
	}

	function cancelInk(event: PointerEvent) {
		if (activePointer !== event.pointerId) return;
		const stroke = current;
		activePointer = null;
		current = null;
		if (stroke) {
			inkIndex.remove(stroke);
			hasInk = !inkIndex.isEmpty;
		}
		if (canvas?.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
		scheduleInk();
	}

	function clearInk() {
		const pointer = activePointer;
		activePointer = null;
		current = null;
		if (pointer !== null && canvas?.hasPointerCapture(pointer))
			canvas.releasePointerCapture(pointer);
		inkIndex.clear();
		nextStroke = 0;
		hasInk = false;
		scheduleInk();
	}

	function handleReadScroll() {
		// A scroll event during a deferred render can report a clamped zero.
		// Record the offset only after the current file has rendered.
		if (readScroller && renderedFileId === fileId) {
			livePosition = { fileId, scrollTop: readScroller.scrollTop };
		}
		scheduleInk();
	}

	onMount(() => {
		const resize = new ResizeObserver(scheduleInk);
		if (readScroller) resize.observe(readScroller);
		const scroller = readScroller;
		scroller?.addEventListener('scroll', handleReadScroll, { passive: true });
		window.addEventListener('resize', scheduleInk);
		const saveWhenHidden = () => {
			if (document.visibilityState === 'hidden' && positionFileId) {
				saveReadPosition(positionFileId);
			}
		};
		document.addEventListener('visibilitychange', saveWhenHidden);
		let density: MediaQueryList;
		function watchDensity() {
			density?.removeEventListener('change', densityChanged);
			density = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
			density.addEventListener('change', densityChanged);
		}
		function densityChanged() {
			watchDensity();
			scheduleInk();
		}
		watchDensity();
		return () => {
			resize.disconnect();
			scroller?.removeEventListener('scroll', handleReadScroll);
			window.removeEventListener('resize', scheduleInk);
			document.removeEventListener('visibilitychange', saveWhenHidden);
			density.removeEventListener('change', densityChanged);
			if (inkFrame) cancelAnimationFrame(inkFrame);
			inkFrame = 0;
		};
	});

	$effect(() => {
		void fileId;
		untrack(clearInk);
	});

	$effect(() => {
		if (readScroller && canvas) tick().then(scheduleInk);
	});

	function saveReadPosition(id: string): void {
		if (!readScroller) return;
		// Prefer the live offset of the rendered file. A file switch can already
		// have replaced the `fileId` prop, so the scroller offset is authoritative
		// only for the file that is still rendered and has no pending restore.
		let scrollTop: number | null = null;
		if (livePosition?.fileId === id) scrollTop = livePosition.scrollTop;
		else if (pendingRestore?.fileId !== id && id === fileId && renderedFileId === id)
			scrollTop = readScroller.scrollTop;
		if (scrollTop === null) return;
		editorStateCache.setPosition(id, 'read', {
			anchor: 0,
			head: 0,
			scrollTop
		});
	}

	function restoreReadPosition(id: string): void {
		// A same-file rerender must keep the live offset. The cache can hold an
		// older position from the last file switch or lifecycle event.
		const liveTop = livePosition?.fileId === id ? livePosition.scrollTop : null;
		const position = liveTop === null ? editorStateCache.getPosition(id, 'read') : undefined;
		const scrollTop = liveTop ?? position?.scrollTop;
		if (scrollTop === undefined) return;
		const token = ++restoreToken;
		pendingRestore = { fileId: id, token };
		void tick().then(() => {
			requestAnimationFrame(() => {
				if (pendingRestore?.token !== token) return;
				if (!readScroller || fileId !== id) {
					pendingRestore = null;
					return;
				}
				readScroller.scrollTop = scrollTop;
				// Keep the guard when the document cannot reach the saved offset
				// yet. A later render restores again with a newer token.
				if (scrollTop === 0 || Math.abs(readScroller.scrollTop - scrollTop) <= 1) {
					pendingRestore = null;
				}
			});
		});
	}

	/**
	 * §5.2 - Shares click and keyboard handling. Finds the parent `a.wiki-link`
	 * and reads its encoded target from `data-mdsh-wiki`.
	 * Blocks the logical href, which has no DOM target. The store opens an existing
	 * file or creates a missing one, as in Obsidian.
	 * Returns true when it opens a link. One article-level listener handles all
	 * rendered links and continues to work after DOM rebuilds.
	 */
	function openWikiLinkFromEvent(e: Event): boolean {
		if (htmlFileId !== fileId) {
			e.preventDefault();
			return true;
		}
		const target = e.target as HTMLElement | null;
		const projectLink = target?.closest<HTMLAnchorElement>('a[href]:not(.wiki-link)');
		const destination = projectLink?.getAttribute('href');
		const file = filesStore.library.find((file) => file.id === fileId);
		if (file?.projectId && destination && !/^(?:#|[a-z][a-z\d+.-]*:|\/\/)/i.test(destination)) {
			e.preventDefault();
			void filesStore.openProjectLink(fileId, destination);
			return true;
		}
		const link = target?.closest<HTMLAnchorElement>('a.wiki-link');
		if (!link) return false;
		const encoded = link.getAttribute('data-mdsh-wiki');
		if (!encoded) return false;
		const wikiTarget = decodeWikiTarget(encoded);
		// Prevent the logical href from adding an unused browser history entry.
		// Apply this to Cmd/Ctrl-click too; internal mdsh links have no alternate behavior.
		e.preventDefault();
		filesStore.openWikiLink(wikiTarget, fileId);
		return true;
	}

	function handleWikiLinkClick(e: MouseEvent) {
		openWikiLinkFromEvent(e);
	}

	/**
	 * §a11y (WCAG 2.1.1) - keyboard activation of wiki-links in read mode.
	 * Handle Enter and Space through the same path as a click. This opens the
	 * target file instead of the logical `#mdsh-wiki-…` anchor after Tab.
	 * The `a.wiki-link` guard prevents interference with other input in the article.
	 */
	function handleWikiLinkKeydown(e: KeyboardEvent) {
		if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
		openWikiLinkFromEvent(e);
	}

	// Notifies the parent on every reference change (mount, unmount,
	// switch between error state and article).
	$effect(() => {
		onArticleRef?.(articleEl);
	});

	// Save before a file change removes the article and resets the scroll position.
	$effect.pre(() => {
		const id = fileId;
		const scroller = readScroller;
		if (!scroller) return;
		if (positionFileId && positionFileId !== id) saveReadPosition(positionFileId);
		positionFileId = id;
		restoreReadPosition(id);
	});

	let html = $state('');
	let previewMount = $state<PreviewMount | null>(null);
	const instanceId = createRenderInstanceId();
	let renderController: AbortController | null = null;
	// Keep the HTML owner while a same-file refresh is pending.
	let htmlFileId = $state<string | null>(null);
	let renderedFileId = $state<string | null>(null);
	let partialMountedFor = $state<string | null>(null);

	$effect(() => {
		const anchor = filesStore.projectAnchor;
		void html;
		if (!anchor || anchor.id !== fileId || renderedFileId !== fileId) return;
		void tick().then(() =>
			requestAnimationFrame(() => {
				if (filesStore.projectAnchor !== anchor || anchor.id !== fileId) return;
				articleEl
					?.querySelector(`#${CSS.escape(anchor.fragment)}`)
					?.scrollIntoView({ block: 'start' });
				filesStore.projectAnchor = null;
			})
		);
	});
	// §B3.1 - `loading` is now gated by a 200 ms timer. Before: a "Rendering…"
	// flash on every switch (~50 ms typical). The pattern mirrors
	// `spinner.svelte.ts`: we only show the spinner if the render takes > 200 ms,
	// enough to avoid disrupting a fast workflow.
	let loading = $state(false);
	let err = $state<string | null>(null);
	let hasBlockedRemoteImages = $state(false);
	let mediaBusy = $state(false);
	let mediaAbort: AbortController | null = null;
	$effect(() => {
		void fileId;
		mediaAbort?.abort();
		mediaAbort = null;
	});
	// Each complete mount replaces the marked nodes, so the marks run again.
	let mountedVersion = $state(0);
	let failedImages = $state.raw<ReadonlySet<string>>(new Set());
	$effect(() => {
		void fileId;
		failedImages = new Set();
	});
	const imageOptions = () => ({
		failed: failedImages,
		busy: mediaBusy,
		load: (source: string) => void incorporateImages({ allowNetwork: true, only: source })
	});

	$effect(() => {
		void mountedVersion;
		const article = articleEl;
		if (!article) return;
		const id = fileId;
		markWikiLinks(
			article,
			(target) => filesStore.wikiLinkMissing(target, id),
			`${instanceId}-wiki-missing`
		);
	});

	$effect(() => {
		void mountedVersion;
		if (articleEl) markImages(articleEl, imageOptions());
	});

	$effect(() => {
		void mountedVersion;
		const article = articleEl;
		if (!article) return;
		// An image error does not bubble, so listen in the capture phase.
		const broken = (event: Event) => {
			if (event.target instanceof HTMLImageElement)
				markBrokenImage(event.target, untrack(imageOptions));
		};
		article.addEventListener('error', broken, true);
		// The column width decides which tables scroll.
		let width = 0;
		const resize = new ResizeObserver(() => {
			if (article.clientWidth === width) return;
			width = article.clientWidth;
			fitTables(article);
		});
		resize.observe(article);
		fitTables(article);
		return () => {
			article.removeEventListener('error', broken, true);
			resize.disconnect();
		};
	});

	let retryVersion = $state(0);
	let renderSeq = 0;

	async function doRender(md: string, fid: string, projectId?: string, relativePath?: string) {
		renderController?.abort();
		const controller = new AbortController();
		renderController = controller;
		const seq = ++renderSeq;
		const member = filesStore.library.find((file) => file.id === fid);
		const theme = themeStore.effective;
		const isCurrent = () =>
			!!member &&
			!controller.signal.aborted &&
			seq === renderSeq &&
			fid === fileId &&
			content === md &&
			themeStore.effective === theme &&
			filesStore.library.find((file) => file.id === fid) === member &&
			member.projectId === projectId &&
			member.relativePath === relativePath;
		if (!member) {
			htmlFileId = null;
			previewMount = null;
			loading = false;
			return;
		}
		renderedFileId = null;
		err = null;
		const loadingTimer = setTimeout(() => {
			if (seq === renderSeq) loading = true;
		}, 200);
		try {
			const { renderMarkdown } = await import('../render/markdown');
			if (!isCurrent()) return;
			// Mermaid palette follows the live UI theme (same rule as presentation mode).
			const mermaidTheme = mermaidThemeFromDataTheme(
				document.documentElement.getAttribute('data-theme')
			);
			const out = await renderMarkdown(md, {
				fileId: fid,
				projectContext: projectId && relativePath ? { projectId, relativePath } : null,
				signal: controller.signal,
				instanceId,
				mermaidTheme,
				priority: 'active',
				headingPermalinks: true,
				allowRemoteImages: false,
				...(progressive
					? {
							onPartialHtml: (partial: string) => {
								if (!isCurrent() || partialMountedFor === fid) return;
								html = partial;
								// Mount the parsed document before costly diagrams finish. The
								// final render reconciles the diagram placeholders in place.
								previewMount = {
									fileId: fid,
									content: md,
									html: partial,
									generation: nextRenderGeneration(),
									isCurrent,
									onRendered: () => {}
								};
								htmlFileId = fid;
								hasBlockedRemoteImages = partial.includes('data-mdsh-remote-');
							}
						}
					: {})
			});
			if (!isCurrent()) return;
			html = out;
			partialMountedFor = fid;
			previewMount = {
				fileId: fid,
				content: md,
				html: out,
				generation: nextRenderGeneration(),
				isCurrent,
				onRendered: (article, source, generation) => {
					if (!isCurrent()) return;
					renderedFileId = fid;
					mountedVersion++;
					hasBlockedRemoteImages = out.includes('data-mdsh-remote-');
					if (filesStore.projectAnchor?.id !== fid) restoreReadPosition(fid);
					onRendered?.(article, source, generation);
				}
			};
			htmlFileId = fid;
		} catch (e) {
			if (!isCurrent()) return;
			err = e instanceof Error ? e.message : String(e);
		} finally {
			clearTimeout(loadingTimer);
			if (seq === renderSeq) loading = false;
		}
	}

	async function incorporateImages(options: {
		files?: readonly File[];
		allowNetwork?: boolean;
		only?: string;
	}) {
		if (mediaBusy) return;
		const snapshot = content;
		const id = fileId;
		mediaBusy = true;
		mediaAbort?.abort();
		const controller = new AbortController();
		mediaAbort = controller;
		try {
			const { incorporateDocumentImages } = await import('../render/document-media');
			const result = await incorporateDocumentImages(snapshot, {
				...options,
				signal: controller.signal
			});
			if (controller.signal.aborted) return;
			const current = filesStore.files.find((file) => file.id === id);
			if (!current || current.content !== snapshot) {
				notify.error(t('read.imageContentChanged'));
				return;
			}
			if (options.only && result.embedded === 0) {
				failedImages = new Set([...failedImages, options.only]);
				return;
			}
			if (result.embedded > 0) {
				filesStore.updateContent(id, result.markdown);
				notify.success(t('read.imagesEmbedded', { n: result.embedded }));
			}
			if (result.issues.length > 0) {
				notify.error(
					t('read.imagesFailed', {
						n: result.issues.length,
						sources: result.issues
							.map((issue) => issue.source)
							.slice(0, 3)
							.join(', ')
					})
				);
			}
		} catch (error) {
			if (controller.signal.aborted || isAbortError(error)) return;
			reportError('document image import', error, {
				notifyUser: t('imageDrop.unreadable', { n: 1 })
			});
		} finally {
			if (mediaAbort === controller) mediaAbort = null;
			mediaBusy = false;
		}
	}

	function chooseImageFiles(directory: boolean) {
		const input = document.createElement('input');
		input.type = 'file';
		input.multiple = true;
		input.accept = 'image/*';
		if (directory) input.setAttribute('webkitdirectory', '');
		input.onchange = () => {
			const selected = Array.from(input.files ?? []);
			if (selected.length > 0) void incorporateImages({ files: selected });
		};
		input.click();
	}

	// Re-render when content, file, or UI theme changes (Mermaid palette).
	$effect(() => {
		const c = content;
		const f = fileId;
		const member = filesStore.library.find((file) => file.id === f);
		const projectId = member?.projectId;
		const relativePath = member?.relativePath;
		void retryVersion;
		// Subscribe to theme pref so light/dark toggles re-run Mermaid.
		void themeStore.effective;
		// The rendered HTML holds interface text, such as the alert titles.
		void i18n.locale;
		void doRender(c, f, projectId, relativePath);
		return () => renderController?.abort();
	});

	onDestroy(() => {
		renderController?.abort();
		mediaAbort?.abort();
		renderSeq++;
		if (positionFileId) saveReadPosition(positionFileId);
	});
</script>

<svelte:window onpagehide={() => positionFileId && saveReadPosition(positionFileId)} />

<div class="mdsh-read-wrapper">
	<!-- The focusable scroller lets keyboard users scroll rendered documents. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div
		class="mdsh-read"
		bind:this={readScroller}
		role="region"
		tabindex="0"
		aria-label={t('toolbar.readingMode')}
	>
		{#if !err && htmlFileId === fileId && (annotate || hasInk)}
			<div class="annotation-viewport">
				<canvas
					bind:this={canvas}
					class="annotation-canvas"
					class:drawing={annotate}
					aria-hidden="true"
					data-testid="annotation-canvas"
					onpointerdown={startInk}
					onpointermove={moveInk}
					onpointerup={endInk}
					onpointercancel={cancelInk}
					onlostpointercapture={cancelInk}
				></canvas>
			</div>
		{/if}
		{#if err}
			<div class="mdsh-read-error" role="alert">
				<strong>{t('read.renderError')}</strong>
				<pre>{err}</pre>
				<button type="button" onclick={() => retryVersion++}>{t('source.retry')}</button>
			</div>
		{:else if htmlFileId === fileId && previewMount}
			{#if hasBlockedRemoteImages}
				<div class="mdsh-remote-images-notice" role="status">
					<span>{t('read.remoteImagesBlocked')}</span>
					<button
						type="button"
						disabled={mediaBusy}
						onclick={() => void incorporateImages({ allowNetwork: true })}
					>
						{t('read.loadRemoteImages')}
					</button>
					<button type="button" disabled={mediaBusy} onclick={() => chooseImageFiles(false)}>
						{t('read.importImageFiles')}
					</button>
					<button type="button" disabled={mediaBusy} onclick={() => chooseImageFiles(true)}>
						{t('read.importImageFolder')}
					</button>
				</div>
			{/if}
			<!-- Delegated onclick + onkeydown: capture the activation of child
			     `.wiki-link` elements - the article itself is not interactive,
			     it is the internal <a> elements (keyboard-focusable) that are. The
			     delegation to the parent avoids N listeners on links regenerated on
			     every render. The keydown makes wiki-links activable with the
			     keyboard (Enter/Space) - otherwise Tab+Enter followed the dummy
			     anchor instead of opening the target file (WCAG 2.1.1). -->
			<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
			<article
				tabindex="-1"
				class="mdsh-preview"
				bind:this={articleEl}
				use:mountPreview={previewMount}
				aria-busy={loading}
				onclick={handleWikiLinkClick}
				onkeydown={handleWikiLinkKeydown}
			></article>
			<span id={`${instanceId}-wiki-missing`} hidden>{t('read.wikiLinkMissing')}</span>
		{/if}
	</div>
	<div class="annotation-bar" role="toolbar" aria-label={t('annotations.toolbar')}>
		<button
			type="button"
			aria-pressed={annotate}
			onclick={() => {
				annotate = !annotate;
				if (annotate) tick().then(scheduleInk);
			}}
			data-testid="annotation-toggle"
		>
			{t('annotations.toggle')}
		</button>
		{#if annotate}
			<span class="annotation-sep" aria-hidden="true"></span>
			<button
				type="button"
				aria-pressed={tool === 'pen'}
				onclick={() => (tool = 'pen')}
				data-testid="annotation-pen"
			>
				{t('annotations.pen')}
			</button>
			<button
				type="button"
				aria-pressed={tool === 'highlighter'}
				onclick={() => (tool = 'highlighter')}
				data-testid="annotation-highlighter"
			>
				{t('annotations.highlighter')}
			</button>
			<button
				type="button"
				aria-pressed={tool === 'eraser'}
				onclick={() => (tool = 'eraser')}
				data-testid="annotation-eraser"
			>
				{t('annotations.eraser')}
			</button>
			<span class="annotation-sep" aria-hidden="true"></span>
			{#each ANNOTATION_COLORS as swatch, index (swatch)}
				<button
					type="button"
					class="annotation-color"
					class:active={color === swatch}
					style:background={swatch}
					aria-label={t(ANNOTATION_LABELS[index]!)}
					onclick={() => (color = swatch)}
					data-testid={`annotation-color-${index}`}
				></button>
			{/each}
			<span class="annotation-sep" aria-hidden="true"></span>
			<label class="annotation-size">
				<span>{t('annotations.size')}</span>
				<input type="range" min="1" max="10" bind:value={inkSize} />
			</label>
			<button type="button" onclick={clearInk} data-testid="annotation-clear">
				{t('annotations.clear')}
			</button>
		{/if}
	</div>
	{#if loading && !err}
		<div class="mdsh-read-loading" role="status" aria-live="polite">{t('read.rendering')}</div>
	{/if}
</div>

<style>
	.mdsh-read-wrapper {
		position: relative;
		height: 100%;
		width: 100%;
	}
	.mdsh-read {
		position: relative;
		height: 100%;
		width: 100%;
		overflow-y: auto;
		background: var(--color-page);
	}
	.annotation-viewport {
		position: sticky;
		top: 0;
		left: 0;
		/* The anchor must not change document layout. */
		width: 0;
		height: 0;
		z-index: var(--z-float);
		pointer-events: none;
	}
	.annotation-canvas {
		position: absolute;
		top: 0;
		left: 0;
		z-index: var(--z-float);
		pointer-events: none;
	}
	.annotation-canvas.drawing {
		pointer-events: auto;
		touch-action: none;
		cursor: crosshair;
	}
	/* Annotation bar: a floating surface of 32 px text tools, separated
	   in groups, under the top bar on the end side. */
	/* Above the editor width handle (EditorPane, --z-control): at some pane
	   widths the handle runs under the toolbar and took its clicks. */
	.annotation-bar {
		position: absolute;
		top: 8px;
		right: 12px;
		z-index: var(--z-sticky);
		display: flex;
		flex-wrap: wrap;
		max-width: min(calc(100% - 24px), 720px);
		align-items: center;
		gap: 2px;
		padding: 4px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-surface);
		background: var(--color-raised);
		box-shadow: var(--shadow-float);
		font-family: var(--font-sans);
	}
	.annotation-bar button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 32px;
		min-height: 32px;
		padding: 0 8px;
		border: none;
		border-radius: var(--radius-control);
		background: transparent;
		color: var(--color-ink);
		font-size: 13px;
		font-weight: 500;
		line-height: 1.4;
	}
	.annotation-bar button:hover {
		background: var(--color-hover);
	}
	:global(:root[data-touch-capable='true']) .annotation-bar button {
		min-width: 44px;
		min-height: 44px;
	}
	.annotation-bar button[aria-pressed='true'] {
		background: var(--color-selected);
	}
	.annotation-sep {
		flex: none;
		width: 1px;
		height: 20px;
		margin: 0 4px;
		background: var(--color-line);
	}
	/* Ink swatches: an 18 px dot in a 28 px round target, a 2 px Ink ring on
	   the active one. The colors are fixed product values. */
	.annotation-bar .annotation-color {
		width: 28px;
		min-width: 28px;
		height: 28px;
		min-height: 28px;
		padding: 0;
		border: 5px solid transparent;
		border-radius: var(--radius-round);
		background-clip: content-box !important;
	}
	.annotation-color.active {
		outline: 2px solid var(--color-ink);
		outline-offset: -2px;
	}
	.annotation-size {
		display: flex;
		align-items: center;
		gap: 8px;
		height: 32px;
		padding: 0 8px;
		font-size: 13px;
		color: var(--color-muted);
	}
	.annotation-size input {
		width: 72px;
		accent-color: var(--color-accent);
	}
	@media print {
		.annotation-bar,
		.annotation-canvas {
			display: none !important;
		}
	}
	.mdsh-read:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
	.mdsh-read-loading {
		position: absolute;
		top: 0.6rem;
		right: 0.9rem;
		padding: 0.2rem 0.6rem;
		font-size: 12px;
		color: var(--color-dim);
		background: var(--color-raised);
		border: 1px solid var(--color-line);
		border-radius: var(--radius-control);
		opacity: 0.85;
		pointer-events: none;
	}
	.mdsh-remote-images-notice {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		max-width: 720px;
		/* Without room at its side, the notice starts under the Annotate button. */
		--annotate-h: 58px;
		margin: clamp(0.75rem, (960px - 100%) * 99, var(--annotate-h)) auto 0;
		padding: 0.65rem 0.8rem;
		color: var(--color-ink);
		background: var(--color-raised);
		border: 1px solid var(--color-line);
		border-radius: var(--radius-surface);
		font-size: 13px;
	}
	:global(:root[data-touch-capable='true']) .mdsh-remote-images-notice {
		--annotate-h: 70px;
	}
	.mdsh-remote-images-notice button {
		flex: none;
		min-height: var(--control-h);
		padding: 0 12px;
		color: var(--color-ink);
		background: var(--color-raised);
		border: 1px solid var(--color-edge);
		border-radius: var(--radius-control);
		font-weight: 500;
		cursor: pointer;
	}
	.mdsh-read-error {
		max-width: 720px;
		margin: 2rem auto;
		padding: 1rem 1.2rem;
		color: var(--color-danger);
		background: var(--color-danger-tint);
		border: 1px solid var(--color-danger);
		border-radius: var(--radius-md);
		font-family: var(--font-mono);
		font-size: 13px;
	}
	.mdsh-read-error pre {
		margin: 0.6em 0 0;
		white-space: pre-wrap;
	}
</style>
