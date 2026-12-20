<script lang="ts">
	import { onDestroy } from 'svelte';
	import {
		Download,
		Eraser,
		Highlighter,
		Image as ImageIcon,
		Pen,
		Redo2,
		Trash2,
		Undo2,
		ZoomIn,
		ZoomOut
	} from '@lucide/svelte';
	import type { FileItem } from '#lib/types.js';
	import { t } from '#lib/i18n/index.js';
	import type { MessageKey } from '#lib/i18n/index.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { notify } from '#lib/notify.svelte.js';
	import { planBinaryView, type BinaryViewSnapshot } from '#lib/services/binary-view-plan.js';
	import {
		createBinaryRenderGate,
		loadBinaryImage,
		type PendingBinaryImage
	} from '#lib/services/binary-view-render.js';

	let { file }: { file: FileItem } = $props();

	const MAX_RENDER_PIXELS = 16_000_000;
	const MAX_EXPORT_PIXELS = 24_000_000;
	const COLORS = ['#f5c542', '#ff6b6b', '#4dabf7', '#51cf66'];
	// §737 - A swatch needs a readable name, not a hexadecimal value.
	const COLOR_LABELS: MessageKey[] = [
		'annotations.colorYellow',
		'annotations.colorRed',
		'annotations.colorBlue',
		'annotations.colorGreen'
	];

	interface Point {
		x: number;
		y: number;
	}
	interface Stroke {
		tool: 'pen' | 'highlighter' | 'eraser';
		color: string;
		size: number;
		points: Point[];
	}

	let canvas = $state<HTMLCanvasElement | null>(null);
	let scroller = $state<HTMLDivElement | null>(null);
	let tool = $state<'pen' | 'highlighter' | 'eraser'>('pen');
	let color = $state(COLORS[0]!);
	let size = $state(4);
	let zoom = $state(1);
	let strokes = $state<Stroke[]>([]);
	let redoStack = $state<Stroke[]>([]);
	let current: Stroke | null = null;
	let activePointer: number | null = null;
	let image: HTMLImageElement | null = null;
	let width = $state(0);
	let height = $state(0);
	let renderScale = 1;
	let loadError = $state(false);
	let pointerRect: DOMRect | null = null;
	let loadedGeneration = $state(-1);
	let replacing = $state(false);
	let replacedNotice = $state(false);
	let payload = $state<BinaryViewSnapshot | null>(null);
	let previousSnapshot: BinaryViewSnapshot | null = null;
	const decodeGate = createBinaryRenderGate();
	let pendingLoad: PendingBinaryImage | null = null;

	const exportReady = $derived(
		payload !== null && loadedGeneration === payload.generation && !replacing && !loadError
	);

	function drawStroke(context: CanvasRenderingContext2D, stroke: Stroke, scale: number) {
		if (stroke.points.length === 0) return;
		context.save();
		context.scale(scale, scale);
		context.lineCap = 'round';
		context.lineJoin = 'round';
		context.lineWidth =
			stroke.tool === 'highlighter'
				? stroke.size * 4
				: stroke.tool === 'eraser'
					? stroke.size * 5
					: stroke.size;
		context.strokeStyle = stroke.color;
		context.globalAlpha = stroke.tool === 'highlighter' ? 0.35 : 1;
		context.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over';
		context.beginPath();
		const [first, ...rest] = stroke.points;
		context.moveTo(first!.x, first!.y);
		for (const point of rest) context.lineTo(point.x, point.y);
		if (stroke.points.length === 1) context.lineTo(first!.x + 0.1, first!.y + 0.1);
		context.stroke();
		context.restore();
	}

	// Ink has its own layer above the image. The eraser removes ink from this
	// layer only, so it never makes image pixels transparent.
	let inkLayer: HTMLCanvasElement | null = null;

	function paintInk(
		layer: HTMLCanvasElement,
		layerWidth: number,
		layerHeight: number,
		list: readonly Stroke[],
		scale: number
	): CanvasRenderingContext2D | null {
		if (layer.width !== layerWidth) layer.width = layerWidth;
		if (layer.height !== layerHeight) layer.height = layerHeight;
		const ink = layer.getContext('2d');
		if (!ink) return null;
		ink.setTransform(1, 0, 0, 1, 0, 0);
		ink.clearRect(0, 0, layerWidth, layerHeight);
		for (const stroke of list) drawStroke(ink, stroke, scale);
		return ink;
	}

	interface Area {
		x: number;
		y: number;
		width: number;
		height: number;
	}

	/**
	 * Draws the photo and the ink layer on the visible canvas. With an area,
	 * only that area is cleared and drawn. The clip keeps the same transform
	 * and sampling, so the pixels are the same as a full composite.
	 */
	function composite(
		context: CanvasRenderingContext2D,
		photo: HTMLImageElement | null,
		layer: HTMLCanvasElement,
		area?: Area
	) {
		const target = context.canvas;
		context.setTransform(1, 0, 0, 1, 0, 0);
		const left = area ? Math.max(0, Math.floor(area.x)) : 0;
		const top = area ? Math.max(0, Math.floor(area.y)) : 0;
		const right = area ? Math.min(target.width, Math.ceil(area.x + area.width)) : target.width;
		const bottom = area ? Math.min(target.height, Math.ceil(area.y + area.height)) : target.height;
		if (right <= left || bottom <= top) return;
		context.save();
		if (area) {
			context.beginPath();
			context.rect(left, top, right - left, bottom - top);
			context.clip();
		}
		context.clearRect(left, top, right - left, bottom - top);
		if (photo) context.drawImage(photo, 0, 0, target.width, target.height);
		context.drawImage(layer, 0, 0);
		context.restore();
	}

	function inkContext(): CanvasRenderingContext2D | null {
		return inkLayer?.getContext('2d') ?? null;
	}

	function showInk(area?: Area) {
		const context = canvas?.getContext('2d');
		if (context && inkLayer) composite(context, image, inkLayer, area);
	}

	function redraw() {
		const element = canvas;
		if (!element) return;
		const context = element.getContext('2d');
		if (!context) return;
		inkLayer ??= document.createElement('canvas');
		if (!paintInk(inkLayer, element.width, element.height, strokes, renderScale)) return;
		composite(context, image, inkLayer);
	}

	function pointFrom(event: PointerEvent): Point {
		const rect = pointerRect ?? canvas!.getBoundingClientRect();
		return {
			x: ((event.clientX - rect.left) / rect.width) * width,
			y: ((event.clientY - rect.top) / rect.height) * height
		};
	}

	function start(event: PointerEvent) {
		if (!canvas || !image || replacing || activePointer !== null) return;
		event.preventDefault();
		canvas.setPointerCapture(event.pointerId);
		activePointer = event.pointerId;
		pointerRect = canvas.getBoundingClientRect();
		current = { tool, color, size, points: [pointFrom(event)] };
		const context = inkContext();
		if (!context) return;
		drawStroke(context, current, renderScale);
		showInk();
	}

	function move(event: PointerEvent) {
		if (activePointer !== event.pointerId || !current || !canvas) return;
		event.preventDefault();
		const context = inkContext();
		if (!context) return;
		context.save();
		context.scale(renderScale, renderScale);
		context.lineCap = 'round';
		context.lineJoin = 'round';
		context.lineWidth =
			current.tool === 'highlighter'
				? current.size * 4
				: current.tool === 'eraser'
					? current.size * 5
					: current.size;
		context.strokeStyle = current.color;
		context.globalAlpha = current.tool === 'highlighter' ? 0.35 : 1;
		context.globalCompositeOperation =
			current.tool === 'eraser' ? 'destination-out' : 'source-over';
		// One path per animation frame sample instead of one per pointer event.
		const samples =
			typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [event];
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		for (const sample of samples.length ? samples : [event]) {
			const point = pointFrom(sample);
			const previous = current.points[current.points.length - 1]!;
			if (point.x === previous.x && point.y === previous.y) continue;
			current.points.push(point);
			context.beginPath();
			context.moveTo(previous.x, previous.y);
			context.lineTo(point.x, point.y);
			context.stroke();
			minX = Math.min(minX, previous.x, point.x);
			minY = Math.min(minY, previous.y, point.y);
			maxX = Math.max(maxX, previous.x, point.x);
			maxY = Math.max(maxY, previous.y, point.y);
		}
		const lineWidth = context.lineWidth;
		context.restore();
		if (maxX < minX) return;
		// Redraw only the new segments, with half the line width and a margin
		// for the round caps and the antialiasing.
		const pad = lineWidth / 2 + 2;
		showInk({
			x: (minX - pad) * renderScale,
			y: (minY - pad) * renderScale,
			width: (maxX - minX + 2 * pad) * renderScale,
			height: (maxY - minY + 2 * pad) * renderScale
		});
	}

	function releasePointer(event: PointerEvent) {
		if (canvas?.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
	}

	function end(event: PointerEvent) {
		if (activePointer !== event.pointerId) return;
		const stroke = current;
		activePointer = null;
		current = null;
		pointerRect = null;
		if (stroke) {
			strokes = [...strokes, stroke];
			redoStack = [];
		}
		releasePointer(event);
	}

	function cancel(event: PointerEvent) {
		if (activePointer !== event.pointerId) return;
		const hadStroke = current !== null;
		activePointer = null;
		current = null;
		pointerRect = null;
		releasePointer(event);
		// Interim samples are painted directly. Repaint the committed strokes
		// after a cancel or an interrupted capture.
		if (hadStroke) redraw();
	}

	function undo() {
		if (strokes.length === 0) return;
		redoStack = [...redoStack, strokes[strokes.length - 1]!];
		strokes = strokes.slice(0, -1);
		redraw();
	}

	function redo() {
		if (redoStack.length === 0) return;
		strokes = [...strokes, redoStack[redoStack.length - 1]!];
		redoStack = redoStack.slice(0, -1);
		redraw();
	}

	function clearInk() {
		strokes = [];
		redoStack = [];
		redraw();
	}

	function fitZoom() {
		const container = scroller;
		if (!container || !width || !height) return;
		const scale = Math.min(
			(container.clientWidth - 32) / width,
			(container.clientHeight - 32) / height,
			1
		);
		zoom = Math.max(0.1, Math.min(4, Number(scale.toFixed(2))));
	}

	$effect(() => {
		const plan = planBinaryView(previousSnapshot, { data: file.data, mime: file.mime });
		previousSnapshot = plan.snapshot;
		payload = plan.snapshot;
		if (plan.empty) {
			decodeGate.invalidate();
			pendingLoad?.release();
			pendingLoad = null;
			image = null;
			width = 0;
			height = 0;
			loadedGeneration = -1;
			loadError = true;
			replacing = false;
			return;
		}
		if (!plan.decode) return;
		const token = decodeGate.begin();
		replacing = true;
		loadError = false;
		if (plan.resetAnnotations) {
			strokes = [];
			redoStack = [];
			replacedNotice = true;
		}
		pendingLoad?.release();
		const request = loadBinaryImage(plan.snapshot.data!, token, decodeGate);
		pendingLoad = request;
		void request.result.then((loaded) => {
			if (pendingLoad === request) pendingLoad = null;
			if (!decodeGate.isCurrent(token)) return;
			if (!loaded) {
				image = null;
				width = 0;
				height = 0;
				loadedGeneration = -1;
				loadError = true;
				replacing = false;
				return;
			}
			image = loaded.image;
			width = loaded.width;
			height = loaded.height;
			loadedGeneration = plan.generation;
			renderScale = Math.min(1, Math.sqrt(MAX_RENDER_PIXELS / (width * height)));
			const target = canvas;
			if (!target) {
				replacing = false;
				return;
			}
			target.width = Math.max(1, Math.round(width * renderScale));
			target.height = Math.max(1, Math.round(height * renderScale));
			fitZoom();
			redraw();
			replacing = false;
		});
	});

	onDestroy(() => {
		decodeGate.invalidate();
		pendingLoad?.release();
		pendingLoad = null;
	});

	async function exportFlattened() {
		const current = payload;
		if (!image || !current || loadedGeneration !== current.generation || replacing) {
			notify.error(t('documents.imageExportStale'));
			return;
		}
		const exportName = file.name;
		const exportData = current.data;
		const exportWidth = width;
		const exportHeight = height;
		const exportImage = image;
		const exportStrokes = strokes.map((stroke) => ({
			...stroke,
			points: stroke.points.map((point) => ({ ...point }))
		}));
		if (exportWidth * exportHeight > MAX_EXPORT_PIXELS) {
			notify.error(t('documents.imageTooLarge'));
			return;
		}
		const output = document.createElement('canvas');
		output.width = exportWidth;
		output.height = exportHeight;
		const context = output.getContext('2d');
		if (!context) return;
		const layer = document.createElement('canvas');
		if (!paintInk(layer, exportWidth, exportHeight, exportStrokes, 1)) return;
		composite(context, exportImage, layer);
		const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, 'image/png'));
		if (!blob) {
			notify.error(t('documents.imageExportFailed'));
			return;
		}
		if (payload?.data !== exportData || file.data !== exportData) {
			notify.error(t('documents.imageExportStale'));
			return;
		}
		const { sanitizeFilename, triggerDownload } = await import('#lib/services/export.js');
		const name = exportName.replace(/\.[^.]+$/, '') || 'image';
		await triggerDownload(blob, sanitizeFilename(`${name}-annotated.png`));
	}

	const zoomPercent = $derived(Math.round(zoom * 100));
</script>

<div class="image-document" data-testid="image-document">
	<div class="image-toolbar">
		<span class="image-kind"><ImageIcon size={16} aria-hidden="true" />{t('documents.image')}</span>
		<span class="image-meta" data-testid="image-meta">{file.mime ?? 'image'} · {file.name}</span>
		<div class="ink-tools" role="toolbar" aria-label={t('annotations.toolbar')}>
			<button
				type="button"
				aria-pressed={tool === 'pen'}
				onclick={() => (tool = 'pen')}
				title={t('annotations.pen')}
				data-testid="image-pen"
			>
				<Pen size={16} />
			</button>
			<button
				type="button"
				aria-pressed={tool === 'highlighter'}
				onclick={() => (tool = 'highlighter')}
				title={t('annotations.highlighter')}
				data-testid="image-highlighter"
			>
				<Highlighter size={16} />
			</button>
			<button
				type="button"
				aria-pressed={tool === 'eraser'}
				onclick={() => (tool = 'eraser')}
				title={t('annotations.eraser')}
				data-testid="image-eraser"
			>
				<Eraser size={16} />
			</button>
			{#each COLORS as swatch, index (swatch)}
				<button
					type="button"
					class="ink-color"
					class:active={color === swatch}
					style:background={swatch}
					aria-label={t(COLOR_LABELS[index]!)}
					aria-pressed={color === swatch}
					data-testid={`image-color-${index}`}
					onclick={() => (color = swatch)}
				></button>
			{/each}
			<label class="ink-size">
				<input type="range" min="1" max="16" bind:value={size} aria-label={t('annotations.size')} />
			</label>
			<button
				type="button"
				onclick={undo}
				disabled={strokes.length === 0}
				title={t('annotations.undo')}
			>
				<Undo2 size={16} />
			</button>
			<button
				type="button"
				onclick={redo}
				disabled={redoStack.length === 0}
				title={t('annotations.redo')}
			>
				<Redo2 size={16} />
			</button>
			<button
				type="button"
				onclick={clearInk}
				title={t('annotations.clear')}
				data-testid="image-clear"
			>
				<Trash2 size={16} />
			</button>
		</div>
		<div class="zoom-controls">
			<button
				type="button"
				onclick={() => (zoom = Math.max(0.1, zoom - 0.1))}
				title={t('documents.zoomOut')}
			>
				<ZoomOut size={16} />
			</button>
			<span data-testid="image-zoom">{zoomPercent}%</span>
			<button
				type="button"
				onclick={() => (zoom = Math.min(4, zoom + 0.1))}
				title={t('documents.zoomIn')}
			>
				<ZoomIn size={16} />
			</button>
			<button type="button" onclick={fitZoom}>{t('documents.fit')}</button>
		</div>
		<button
			type="button"
			onclick={() => void exportFlattened()}
			disabled={!exportReady}
			data-testid="image-export"
		>
			<Download size={16} aria-hidden="true" />
			{t('documents.exportAnnotated')}
		</button>
		<button type="button" onclick={() => filesStore.export(file.id)}>{t('toolbar.export')}</button>
	</div>
	<div bind:this={scroller} class="image-viewport">
		{#if replacing}
			<p class="image-status" role="status" data-testid="image-loading">
				{t('documents.imageLoading')}
			</p>
		{/if}
		{#if replacedNotice && !loadError}
			<p class="image-status" role="status" data-testid="image-replaced-notice">
				{t('documents.imageReplaced')}
			</p>
		{/if}
		{#if loadError}
			<p role="alert">{t('documents.imageUnavailable')}</p>
		{:else}
			<canvas
				bind:this={canvas}
				class="image-canvas"
				style:width="{width * zoom}px"
				style:height="{height * zoom}px"
				data-testid="image-canvas"
				onpointerdown={start}
				onpointermove={move}
				onpointerup={end}
				onpointercancel={cancel}
				onlostpointercapture={cancel}
			></canvas>
		{/if}
	</div>
</div>

<style>
	.image-document {
		display: flex;
		height: 100%;
		min-height: 0;
		flex-direction: column;
	}
	/* Image header: the PDF header look (48 px Page bar, 13 px labels) with
	   the product's ink, zoom and export tools as quiet 32 px tools. */
	.image-toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		min-height: 48px;
		padding: 8px 12px 8px 16px;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-page);
		font-size: 13px;
		line-height: 1.4;
		color: var(--color-muted);
	}
	.image-kind {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		color: var(--color-ink);
		font-weight: 500;
	}
	.image-kind :global(svg) {
		color: var(--color-muted);
	}
	.image-meta {
		min-width: 0;
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--color-dim);
		font-family: var(--font-mono);
		font-size: 12px;
	}
	.ink-tools,
	.zoom-controls {
		display: flex;
		align-items: center;
		gap: 2px;
	}
	.ink-tools::after {
		content: '';
		width: 1px;
		height: 20px;
		margin: 0 4px;
		background: var(--color-line);
	}
	.image-toolbar button {
		display: inline-flex;
		min-height: 32px;
		min-width: 32px;
		align-items: center;
		justify-content: center;
		gap: 8px;
		padding: 0 8px;
		border: none;
		border-radius: var(--radius-control);
		background: transparent;
		color: var(--color-ink);
		font-size: 13px;
		font-weight: 500;
		cursor: pointer;
	}
	.image-toolbar button:hover:not(:disabled) {
		background: var(--color-hover);
	}
	.image-toolbar button[aria-pressed='true'] {
		background: var(--color-selected);
	}
	.image-toolbar > button {
		padding: 0 12px;
		border: 1px solid var(--color-edge);
		background: var(--color-raised);
	}
	.zoom-controls span {
		min-width: 40px;
		color: var(--color-muted);
		font: 400 12px/1.4 var(--font-mono);
		text-align: center;
	}
	/* Ink swatches: an 18 px dot in a 28 px round target, a 2 px Ink ring on
	   the active one. */
	.ink-color {
		width: 28px;
		min-width: 28px;
		padding: 0 !important;
		border-radius: var(--radius-round) !important;
		background-clip: content-box !important;
		border: 5px solid transparent !important;
	}
	.ink-color.active {
		outline: 2px solid var(--color-ink);
		outline-offset: -2px;
	}
	.ink-size input {
		width: 72px;
		accent-color: var(--color-accent);
	}
	.image-viewport {
		display: block;
		min-height: 0;
		flex: 1;
		overflow: auto;
		padding: 24px;
		background: var(--color-hover);
	}
	.image-canvas {
		display: block;
		margin: 0 auto;
		touch-action: none;
		cursor: crosshair;
		box-shadow: var(--shadow-float);
	}
	.image-status {
		margin: 0 0 8px;
		padding: 8px 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-control);
		background: var(--color-raised);
		font-size: 13px;
		color: var(--color-ink);
	}
	@media (max-width: 700px) {
		.image-meta {
			display: none;
		}
	}
</style>
