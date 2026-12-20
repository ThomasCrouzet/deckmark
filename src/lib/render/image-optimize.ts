// Image optimization at import. A new image that a user brings into a
// document is resized and recompressed before it is stored. The source file
// is only read. Formats with animation or vector content stay as they are.
//
// Rules (see docs/DEVELOPMENT.md, "Images at import"):
// - JPEG, PNG, static WebP and static AVIF are candidates. GIF and SVG are
//   not changed. An animated PNG, WebP or AVIF keeps its frames and loses its
//   metadata.
// - The long edge is scaled down to the setting. The EXIF orientation is
//   applied in the pixels. A canvas encode drops all metadata.
// - Photos are JPEG. Graphics and images with alpha are WebP when the engine
//   can encode it, or PNG. The smallest candidate wins.
// - The original stays when the result is not clearly smaller. Its location
//   and other metadata are removed without a re-encode. A source whose
//   metadata cannot be removed that way (a static AVIF, an unknown
//   structure) always gets the re-encoded result, or it is rejected.
// - An animation is never flattened.

import { checkAborted, isAbortError } from '../abort';
import { IMAGE_IMPORT, MAX_IMAGE_BYTES } from '../config';
import { readImageImportSettings, type ImageImportSettings } from '../image-import-settings.svelte';
import { probeImageDimensions } from '../../image-block/dimensions';
import {
	ImageFileError,
	MAX_IMAGE_DIMENSION,
	MAX_IMAGE_PIXELS,
	blobBytes,
	hasExpectedSignature,
	normalizedMime
} from './image-media';
import { isAnimatedAvif, isAnimatedPng, isAnimatedWebp, stripImageMetadata } from './image-bytes';
import {
	optimizeDecoded,
	probeEncoders,
	type CanvasEnv,
	type EncoderSupport,
	type OptimizedImage,
	type OptimizeOptions,
	type Surface
} from './image-optimize-core';
import type { ImageOptimizeRequest, ImageOptimizeResponse } from '../workers/image-optimize.worker';

const OPTIMIZABLE = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
const EXTENSIONS: Record<string, string> = {
	'image/jpeg': 'jpg',
	'image/png': 'png',
	'image/webp': 'webp'
};

function optionsFor(settings: ImageImportSettings): OptimizeOptions {
	return {
		maxEdge: settings.maxEdge === 'original' ? null : settings.maxEdge,
		quality: IMAGE_IMPORT.quality[settings.quality],
		graphicQuality: IMAGE_IMPORT.graphicQuality
	};
}

/**
 * The byte limit for one source file. An optimizable raster can be larger than
 * the stored limit when optimization is on, because the result must fit.
 */
export function importSourceLimit(file: Blob & { name?: string }): number {
	const mime = normalizedMime(file);
	return readImageImportSettings().enabled && mime && OPTIMIZABLE.has(mime)
		? IMAGE_IMPORT.maxSourceBytes
		: MAX_IMAGE_BYTES;
}

/**
 * The byte limit for one remote source. Its type is known only after the
 * read, so the source limit applies when optimization is on. A file that is
 * not optimized still meets the stored limit when it is embedded.
 */
export function remoteSourceLimit(remainingBytes: number): number {
	return readImageImportSettings().enabled
		? IMAGE_IMPORT.maxSourceBytes
		: Math.min(MAX_IMAGE_BYTES, remainingBytes);
}

function renamed(name: string, mime: string): string {
	const extension = EXTENSIONS[mime];
	if (!extension) return name;
	const dot = name.lastIndexOf('.');
	const stem = dot > 0 ? name.slice(0, dot) : name || 'image';
	return `${stem}.${extension}`;
}

// ---------------------------------------------------------------------------
// Worker client: one worker for the session, one job at a time.

let worker: Worker | null = null;
let workerUnavailable = false;
let nextId = 0;
let queue: Promise<unknown> = Promise.resolve();
const pending = new Map<
	number,
	{ resolve: (value: ImageOptimizeResponse) => void; reject: (error: unknown) => void }
>();

class WorkerUnavailable extends Error {}

const WORKER_TIMEOUT_MS = 60_000;

function failWorker(error: unknown): void {
	workerUnavailable = true;
	worker?.terminate();
	worker = null;
	for (const entry of pending.values()) entry.reject(new WorkerUnavailable(String(error)));
	pending.clear();
}

function imageWorker(): Worker {
	if (worker) return worker;
	if (typeof Worker === 'undefined') throw new WorkerUnavailable('No Worker');
	const created = new Worker(new URL('../workers/image-optimize.worker.ts', import.meta.url), {
		type: 'module'
	});
	created.onmessage = (event: MessageEvent<ImageOptimizeResponse>) => {
		const entry = pending.get(event.data.id);
		if (!entry) return;
		pending.delete(event.data.id);
		entry.resolve(event.data);
	};
	created.onerror = (event) => failWorker(event.message || 'Image worker error');
	worker = created;
	return created;
}

async function inWorker(
	bytes: Uint8Array,
	mime: string,
	options: OptimizeOptions,
	signal?: AbortSignal
): Promise<OptimizedImage | null> {
	const target = imageWorker();
	const id = ++nextId;
	const copy = bytes.slice().buffer;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let onAbort: (() => void) | undefined;
	const response = await new Promise<ImageOptimizeResponse>((resolve, reject) => {
		// Stops the worker: the next job gets a new one.
		const stop = (error: unknown) => {
			if (!pending.delete(id)) return;
			target.terminate();
			if (worker === target) worker = null;
			reject(error);
		};
		pending.set(id, { resolve, reject });
		// A worker that stops without an error event must not block the queue.
		timer = setTimeout(() => stop(new Error('The image worker did not answer')), WORKER_TIMEOUT_MS);
		// A cancelled import must not keep the worker busy.
		onAbort = () => stop(new DOMException('Operation cancelled', 'AbortError'));
		signal?.addEventListener('abort', onAbort, { once: true });
		const request: ImageOptimizeRequest = { id, bytes: copy, mime, options };
		target.postMessage(request, [copy]);
	}).finally(() => {
		clearTimeout(timer);
		if (onAbort) signal?.removeEventListener('abort', onAbort);
	});
	if (response.ok) return response.result;
	if (response.unsupported) {
		failWorker(response.error);
		throw new WorkerUnavailable(response.error);
	}
	throw new Error(response.error);
}

// ---------------------------------------------------------------------------
// Main thread fallback for engines without OffscreenCanvas in a worker.

let mainEncoders: Promise<EncoderSupport> | null = null;

const mainEnv: CanvasEnv = {
	surface: (width, height) => {
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		return canvas as unknown as Surface;
	},
	encode: (surface, type, quality) =>
		new Promise((resolve) =>
			(surface as unknown as HTMLCanvasElement).toBlob(resolve, type, quality)
		),
	pause: () => new Promise((resolve) => setTimeout(resolve, 0))
};

async function decodeOnMain(
	blob: Blob
): Promise<{ image: CanvasImageSource; width: number; height: number; close(): void }> {
	if (typeof createImageBitmap === 'function') {
		const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' }).catch(() =>
			createImageBitmap(blob)
		);
		return {
			image: bitmap,
			width: bitmap.width,
			height: bitmap.height,
			close: () => bitmap.close()
		};
	}
	const url = URL.createObjectURL(blob);
	const image = new Image();
	image.decoding = 'async';
	image.src = url;
	try {
		await image.decode();
	} catch (error) {
		URL.revokeObjectURL(url);
		throw error;
	}
	return {
		image,
		width: image.naturalWidth,
		height: image.naturalHeight,
		close: () => URL.revokeObjectURL(url)
	};
}

async function onMainThread(
	bytes: Uint8Array<ArrayBuffer>,
	mime: string,
	options: OptimizeOptions
): Promise<OptimizedImage | null> {
	// A failed probe is not kept: the next import tries again.
	mainEncoders ??= probeEncoders(mainEnv).catch((error: unknown) => {
		mainEncoders = null;
		throw error;
	});
	const encoders = await mainEncoders;
	const decoded = await decodeOnMain(new Blob([bytes], { type: mime }));
	try {
		return await optimizeDecoded(decoded, options, encoders, mainEnv);
	} finally {
		decoded.close();
	}
}

async function optimizeBytes(
	bytes: Uint8Array<ArrayBuffer>,
	mime: string,
	options: OptimizeOptions,
	signal?: AbortSignal
): Promise<OptimizedImage | null> {
	const run = async () => {
		// A job that was cancelled while it waited does not start.
		checkAborted(signal);
		if (!workerUnavailable) {
			try {
				return await inWorker(bytes, mime, options, signal);
			} catch (error) {
				if (!(error instanceof WorkerUnavailable)) throw error;
			}
		}
		return onMainThread(bytes, mime, options);
	};
	// One job at a time bounds the decoded memory to one image.
	const job = queue.then(run, run);
	queue = job.catch(() => undefined);
	return job;
}

// ---------------------------------------------------------------------------

function withinDimensions(width: number, height: number): boolean {
	return (
		width <= MAX_IMAGE_DIMENSION &&
		height <= MAX_IMAGE_DIMENSION &&
		width * height <= MAX_IMAGE_PIXELS
	);
}

function tooLarge(limitBytes: number): ImageFileError {
	return new ImageFileError('too-large', `The image exceeds ${limitBytes} bytes`, limitBytes);
}

function unreadable(error?: unknown): ImageFileError {
	return new ImageFileError(
		'unreadable',
		error === undefined
			? 'The image cannot be decoded'
			: `The image cannot be decoded: ${String(error)}`
	);
}

/**
 * Prepares one imported image file. Returns the file to store: the optimized
 * result, the original without its metadata, or the file unchanged when the
 * setting is off or the format is not a candidate. No path keeps location or
 * other metadata of a candidate, except the orientation. The stored limit
 * (`MAX_IMAGE_BYTES`) still applies after this step.
 */
export async function prepareImportedImage(file: File, signal?: AbortSignal): Promise<File> {
	const settings = readImageImportSettings();
	const mime = normalizedMime(file);
	if (!settings.enabled || !mime || !OPTIMIZABLE.has(mime)) return file;
	if (file.size > IMAGE_IMPORT.maxSourceBytes) throw tooLarge(IMAGE_IMPORT.maxSourceBytes);

	const source = new Uint8Array(await blobBytes(file));
	checkAborted(signal);
	// The usual validation reports a wrong signature with its own message.
	if (!hasExpectedSignature(source, mime)) return file;
	// Null when the metadata cannot be removed without a re-encode.
	const stripped = stripImageMetadata(source, mime);
	const kept = (strippedBytes: Uint8Array<ArrayBuffer>) => {
		if (strippedBytes.byteLength > MAX_IMAGE_BYTES) throw tooLarge(MAX_IMAGE_BYTES);
		return new File([strippedBytes], file.name, { type: mime });
	};

	// An animation is never flattened: it keeps its frames and loses its
	// metadata. A canvas cannot encode an AVIF sequence, so an AVIF sequence
	// that the metadata parser cannot read is rejected.
	if (
		(mime === 'image/avif' && isAnimatedAvif(source)) ||
		(mime === 'image/png' && isAnimatedPng(source)) ||
		(mime === 'image/webp' && isAnimatedWebp(source))
	) {
		if (!stripped) throw unreadable();
		return kept(stripped);
	}
	const probed = probeImageDimensions(source, mime);
	// The usual preflight rejects an oversized header before a bitmap decode.
	if (probed && !withinDimensions(probed.width, probed.height)) return file;
	const options = optionsFor(settings);

	// A small image within the size cap gains little from a lossy encode. It
	// keeps its image data.
	const withinCap =
		probed !== null &&
		(options.maxEdge === null || Math.max(probed.width, probed.height) <= options.maxEdge);
	if (stripped && withinCap && source.byteLength <= IMAGE_IMPORT.keepBelowBytes)
		return kept(stripped);

	let result: OptimizedImage | null;
	try {
		result = await optimizeBytes(source, mime, options, signal);
	} catch (error) {
		checkAborted(signal);
		if (isAbortError(error)) throw error;
		// A source that the engine cannot decode keeps today's validation path,
		// without its metadata.
		if (stripped && stripped.byteLength <= MAX_IMAGE_BYTES) return kept(stripped);
		throw unreadable(error);
	}
	checkAborted(signal);
	if (!result) {
		if (stripped) return kept(stripped);
		throw unreadable();
	}
	if (!withinDimensions(result.sourceWidth, result.sourceHeight))
		throw new ImageFileError('dimensions', 'The image dimensions exceed the supported limit');
	if (stripped) {
		const smaller = result.resized
			? result.bytes.byteLength < source.byteLength
			: result.bytes.byteLength <= source.byteLength * IMAGE_IMPORT.keepRatio;
		if (!smaller) return kept(stripped);
	}
	if (result.bytes.byteLength > MAX_IMAGE_BYTES) throw tooLarge(MAX_IMAGE_BYTES);
	return new File([result.bytes], renamed(file.name, result.mime), { type: result.mime });
}
