// Resize, classification and encode of one decoded image. The same code runs
// in the image worker (OffscreenCanvas) and on the main thread (canvas
// element) when a worker cannot do the work. It has no DOM import.

export interface OptimizeOptions {
	/** Long edge cap in pixels; null keeps the size. */
	maxEdge: number | null;
	/** JPEG quality for photos. */
	quality: number;
	/** Minimum WebP quality for graphics and alpha images. */
	graphicQuality: number;
}

export interface EncoderSupport {
	jpeg: boolean;
	webp: boolean;
}

export interface OptimizedImage {
	bytes: ArrayBuffer;
	mime: string;
	width: number;
	height: number;
	/** Decoded size after the EXIF orientation. */
	sourceWidth: number;
	sourceHeight: number;
	resized: boolean;
}

type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface Surface {
	width: number;
	height: number;
	getContext(type: '2d', options?: { willReadFrequently?: boolean }): Context2D | null;
}

export interface CanvasEnv {
	surface(width: number, height: number): Surface;
	encode(surface: Surface, type: string, quality?: number): Promise<Blob | null>;
	/** Lets the main thread fallback give time to input between steps. */
	pause(): Promise<void>;
}

export interface DecodedImage {
	image: CanvasImageSource;
	width: number;
	height: number;
}

const SAMPLE_EDGE = 256;

function context(surface: Surface, willRead = false): Context2D {
	const value = surface.getContext('2d', willRead ? { willReadFrequently: true } : undefined);
	if (!value) throw new Error('No 2d canvas context');
	return value;
}

/** Reads the first bytes: an engine can silently return PNG for another type. */
async function encodedAs(blob: Blob | null, mime: string): Promise<boolean> {
	if (!blob || blob.size < 12) return false;
	const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
	if (mime === 'image/jpeg') return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
	if (mime === 'image/png') return head[0] === 0x89 && head[1] === 0x50;
	if (mime === 'image/webp')
		return (
			String.fromCharCode(...head.subarray(0, 4)) === 'RIFF' &&
			String.fromCharCode(...head.subarray(8, 12)) === 'WEBP'
		);
	return false;
}

/** Probes the real JPEG and WebP encoders of this context. */
export async function probeEncoders(env: CanvasEnv): Promise<EncoderSupport> {
	const surface = env.surface(2, 2);
	const draw = context(surface);
	draw.fillStyle = '#808080';
	draw.fillRect(0, 0, 2, 2);
	const [jpeg, webp] = await Promise.all([
		env.encode(surface, 'image/jpeg', 0.8).then((blob) => encodedAs(blob, 'image/jpeg')),
		env.encode(surface, 'image/webp', 0.8).then((blob) => encodedAs(blob, 'image/webp'))
	]);
	return { jpeg, webp };
}

export function targetSize(
	width: number,
	height: number,
	maxEdge: number | null
): { width: number; height: number } {
	const scale = maxEdge === null ? 1 : Math.min(1, maxEdge / Math.max(width, height));
	return {
		width: Math.max(1, Math.round(width * scale)),
		height: Math.max(1, Math.round(height * scale))
	};
}

/**
 * Scales in steps of one half, then draws the final size. One large step with
 * a low quality filter gives aliasing, and `resizeQuality` is not on every engine.
 */
async function scale(
	decoded: DecodedImage,
	width: number,
	height: number,
	env: CanvasEnv
): Promise<Surface> {
	let source: CanvasImageSource = decoded.image;
	let currentWidth = decoded.width;
	let currentHeight = decoded.height;
	while (currentWidth >= width * 2 && currentHeight >= height * 2) {
		currentWidth = Math.round(currentWidth / 2);
		currentHeight = Math.round(currentHeight / 2);
		const step = env.surface(currentWidth, currentHeight);
		const draw = context(step);
		draw.imageSmoothingEnabled = true;
		draw.imageSmoothingQuality = 'high';
		draw.drawImage(source, 0, 0, currentWidth, currentHeight);
		source = step as unknown as CanvasImageSource;
		await env.pause();
	}
	const target = env.surface(width, height);
	const draw = context(target, true);
	draw.imageSmoothingEnabled = true;
	draw.imageSmoothingQuality = 'high';
	draw.drawImage(source, 0, 0, width, height);
	return target;
}

const ALPHA_BAND_ROWS = 256;

/**
 * Reads the alpha of every pixel in bands of rows. One read of a 32 MP surface
 * would allocate a second copy of 128 MB.
 */
function hasAlpha(surface: Surface): boolean {
	const draw = context(surface, true);
	for (let top = 0; top < surface.height; top += ALPHA_BAND_ROWS) {
		const rows = Math.min(ALPHA_BAND_ROWS, surface.height - top);
		const { data } = draw.getImageData(0, top, surface.width, rows);
		for (let index = 3; index < data.length; index += 4) if (data[index]! < 255) return true;
	}
	return false;
}

/**
 * A graphic has few colors (a screenshot, a diagram, flat art). A photo has a
 * wide spread of colors. The test runs on a small sample of the scaled image.
 */
function isGraphic(surface: Surface, env: CanvasEnv): boolean {
	const size = targetSize(surface.width, surface.height, SAMPLE_EDGE);
	const sample = env.surface(size.width, size.height);
	const draw = context(sample, true);
	// No smoothing: a filtered sample makes new colors at each edge.
	draw.imageSmoothingEnabled = false;
	draw.drawImage(surface as unknown as CanvasImageSource, 0, 0, size.width, size.height);
	const { data } = draw.getImageData(0, 0, size.width, size.height);
	const counts = new Map<number, number>();
	for (let index = 0; index < data.length; index += 4) {
		const key = (data[index]! << 16) | (data[index + 1]! << 8) | data[index + 2]!;
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	if (counts.size <= 256) return true;
	const top = [...counts.values()].sort((a, b) => b - a).slice(0, 8);
	return top.reduce((total, value) => total + value, 0) > (data.length / 4) * 0.5;
}

/**
 * Resizes and encodes one decoded image. Returns the smallest valid candidate,
 * or null when this engine can encode no candidate format.
 */
export async function optimizeDecoded(
	decoded: DecodedImage,
	options: OptimizeOptions,
	encoders: EncoderSupport,
	env: CanvasEnv
): Promise<OptimizedImage | null> {
	const size = targetSize(decoded.width, decoded.height, options.maxEdge);
	const resized = size.width !== decoded.width || size.height !== decoded.height;
	const surface = await scale(decoded, size.width, size.height, env);
	const alpha = hasAlpha(surface);
	const graphic = !alpha && isGraphic(surface, env);
	await env.pause();

	const candidates: { type: string; quality?: number }[] = [];
	if (alpha || graphic) {
		if (encoders.webp)
			candidates.push({
				type: 'image/webp',
				quality: Math.max(options.quality, options.graphicQuality)
			});
		candidates.push({ type: 'image/png' });
	} else if (encoders.jpeg) {
		candidates.push({ type: 'image/jpeg', quality: options.quality });
	} else {
		candidates.push({ type: 'image/png' });
	}

	let best: { blob: Blob; type: string } | null = null;
	for (const candidate of candidates) {
		const blob = await env.encode(surface, candidate.type, candidate.quality);
		if (!blob || !(await encodedAs(blob, candidate.type))) continue;
		if (!best || blob.size < best.blob.size) best = { blob, type: candidate.type };
		await env.pause();
	}
	if (!best) return null;
	return {
		bytes: await best.blob.arrayBuffer(),
		mime: best.type,
		width: size.width,
		height: size.height,
		sourceWidth: decoded.width,
		sourceHeight: decoded.height,
		resized
	};
}
