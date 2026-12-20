import {
	optimizeDecoded,
	probeEncoders,
	type CanvasEnv,
	type EncoderSupport,
	type OptimizedImage,
	type OptimizeOptions,
	type Surface
} from '#lib/render/image-optimize-core.js';

// Decodes, resizes and encodes one imported image off the main thread. The
// main thread validates the source before and the result after this step.

export interface ImageOptimizeRequest {
	id: number;
	bytes: ArrayBuffer;
	mime: string;
	options: OptimizeOptions;
}

export type ImageOptimizeResponse =
	| { id: number; ok: true; result: OptimizedImage | null }
	| { id: number; ok: false; unsupported: boolean; error: string };

const env: CanvasEnv = {
	surface: (width, height) => new OffscreenCanvas(width, height) as unknown as Surface,
	encode: (surface, type, quality) =>
		(surface as unknown as OffscreenCanvas)
			.convertToBlob(quality === undefined ? { type } : { type, quality })
			.catch(() => null),
	pause: async () => {}
};

let encoders: EncoderSupport | null = null;

function supported(): boolean {
	if (typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function')
		return false;
	try {
		return new OffscreenCanvas(1, 1).getContext('2d') !== null;
	} catch {
		return false;
	}
}

async function decode(blob: Blob): Promise<ImageBitmap> {
	try {
		return await createImageBitmap(blob, { imageOrientation: 'from-image' });
	} catch (error) {
		// An engine without the options argument still applies the EXIF orientation.
		if (error instanceof TypeError) return createImageBitmap(blob);
		throw error;
	}
}

function reply(message: ImageOptimizeResponse, transfer: Transferable[] = []) {
	(self as unknown as Worker).postMessage(message, transfer);
}

self.onmessage = async (event: MessageEvent<ImageOptimizeRequest>) => {
	const { id, bytes, mime, options } = event.data;
	if (!supported()) {
		reply({ id, ok: false, unsupported: true, error: 'OffscreenCanvas 2d is not available' });
		return;
	}
	let bitmap: ImageBitmap | null = null;
	try {
		encoders ??= await probeEncoders(env);
		bitmap = await decode(new Blob([bytes], { type: mime }));
		const result = await optimizeDecoded(
			{ image: bitmap, width: bitmap.width, height: bitmap.height },
			options,
			encoders,
			env
		);
		bitmap.close();
		bitmap = null;
		reply({ id, ok: true, result }, result ? [result.bytes] : []);
	} catch (error) {
		bitmap?.close();
		reply({ id, ok: false, unsupported: false, error: String(error) });
	}
};
