import { deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { createFirstFile, resetAppState, switchToSource, writeSourceContent } from './helpers';
import { createPresentation } from './presentation-helpers';

// Image optimization at import. A new image that a user brings into a document
// is resized and recompressed; the source file is only read. The fixtures are
// generated here (canvas in the page, EXIF, GIF and APNG bytes in Node), so the
// repository holds no binary fixture.
test.use({ reducedMotion: 'reduce' });
test.describe.configure({ timeout: 90_000 });

const MB = 1024 * 1024;

// ---------------------------------------------------------------------------
// Node byte helpers

function crc32(buffer: Buffer): number {
	let crc = 0xffffffff;
	for (const byte of buffer) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
	const length = Buffer.alloc(4);
	length.writeUInt32BE(data.length);
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const checksum = Buffer.alloc(4);
	checksum.writeUInt32BE(crc32(body));
	return Buffer.concat([length, body, checksum]);
}

/** A two-frame animated PNG, 64x64 RGBA. */
function animatedPng(): Buffer {
	const width = 64;
	const height = 64;
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8;
	header[9] = 6;
	const frame = (shade: number) => {
		const row = Buffer.alloc(1 + width * 4);
		for (let x = 0; x < width; x++) row.writeUInt32BE(((shade << 24) | 0x40a0ff) >>> 0, 1 + x * 4);
		return deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
	};
	const control = (sequence: number) => {
		const data = Buffer.alloc(26);
		data.writeUInt32BE(sequence, 0);
		data.writeUInt32BE(width, 4);
		data.writeUInt32BE(height, 8);
		data.writeUInt16BE(1, 20);
		data.writeUInt16BE(4, 22);
		return data;
	};
	const actl = Buffer.alloc(8);
	actl.writeUInt32BE(2, 0);
	const second = frame(0x30);
	const sequence = Buffer.alloc(4);
	sequence.writeUInt32BE(2);
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		pngChunk('IHDR', header),
		pngChunk('acTL', actl),
		pngChunk('fcTL', control(0)),
		pngChunk('IDAT', frame(0xff)),
		pngChunk('fcTL', control(1)),
		pngChunk('fdAT', Buffer.concat([sequence, second])),
		pngChunk('IEND', Buffer.alloc(0))
	]);
}

/** A four-frame animated GIF, 96x64, with a fixed 9-bit LZW code width. */
function animatedGif(): Buffer {
	const width = 96;
	const height = 64;
	const parts: Buffer[] = [];
	const header = Buffer.alloc(13);
	header.write('GIF89a', 0);
	header.writeUInt16LE(width, 6);
	header.writeUInt16LE(height, 8);
	header[10] = 0xf7;
	parts.push(header);
	const palette = Buffer.alloc(768);
	for (let i = 0; i < 256; i++) {
		palette[i * 3] = i;
		palette[i * 3 + 1] = (i * 3) & 255;
		palette[i * 3 + 2] = 255 - i;
	}
	parts.push(
		palette,
		Buffer.from([0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0])
	);
	for (let f = 0; f < 4; f++) {
		parts.push(Buffer.from([0x21, 0xf9, 4, 0, 10, 0, 0, 0]));
		const descriptor = Buffer.alloc(10);
		descriptor[0] = 0x2c;
		descriptor.writeUInt16LE(width, 5);
		descriptor.writeUInt16LE(height, 7);
		parts.push(descriptor, Buffer.from([8]));
		const bytes: number[] = [];
		let accumulator = 0;
		let bits = 0;
		const emit = (code: number) => {
			accumulator |= code << bits;
			bits += 9;
			while (bits >= 8) {
				bytes.push(accumulator & 255);
				accumulator >>>= 8;
				bits -= 8;
			}
		};
		emit(256);
		let since = 0;
		for (let y = 0; y < height; y++)
			for (let x = 0; x < width; x++) {
				emit(((x + y * 2 + f * 40) >> 2) & 255);
				if (++since === 250) {
					emit(256);
					since = 0;
				}
			}
		emit(257);
		if (bits > 0) bytes.push(accumulator & 255);
		const data = Buffer.from(bytes);
		for (let i = 0; i < data.length; i += 255) {
			const chunk = data.subarray(i, i + 255);
			parts.push(Buffer.from([chunk.length]), chunk);
		}
		parts.push(Buffer.from([0]));
	}
	parts.push(Buffer.from([0x3b]));
	return Buffer.concat(parts);
}

/** An Exif APP1 segment: IFD0 with Orientation and, if asked, a GPS IFD. */
function exifApp1(orientation: number, gps: boolean): Buffer {
	const tiff = Buffer.alloc(128);
	let o = 0;
	tiff.write('II', o);
	tiff.writeUInt16LE(42, o + 2);
	tiff.writeUInt32LE(8, o + 4);
	o = 8;
	const entries = gps ? 2 : 1;
	tiff.writeUInt16LE(entries, o);
	o += 2;
	tiff.writeUInt16LE(0x0112, o);
	tiff.writeUInt16LE(3, o + 2);
	tiff.writeUInt32LE(1, o + 4);
	tiff.writeUInt16LE(orientation, o + 8);
	o += 12;
	const gpsOffset = 8 + 2 + entries * 12 + 4;
	if (gps) {
		tiff.writeUInt16LE(0x8825, o);
		tiff.writeUInt16LE(4, o + 2);
		tiff.writeUInt32LE(1, o + 4);
		tiff.writeUInt32LE(gpsOffset, o + 8);
		o += 12;
	}
	tiff.writeUInt32LE(0, o);
	o += 4;
	if (gps) {
		tiff.writeUInt16LE(2, o);
		o += 2;
		const rationals = gpsOffset + 2 + 24 + 4;
		tiff.writeUInt16LE(1, o);
		tiff.writeUInt16LE(2, o + 2);
		tiff.writeUInt32LE(2, o + 4);
		tiff.write('N\0', o + 8, 'binary');
		o += 12;
		tiff.writeUInt16LE(2, o);
		tiff.writeUInt16LE(5, o + 2);
		tiff.writeUInt32LE(3, o + 4);
		tiff.writeUInt32LE(rationals, o + 8);
		o += 12;
		tiff.writeUInt32LE(0, o);
		o += 4;
		for (const value of [48, 51, 24]) {
			tiff.writeUInt32LE(value, o);
			tiff.writeUInt32LE(1, o + 4);
			o += 8;
		}
	}
	const body = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), tiff.subarray(0, o)]);
	const head = Buffer.from([0xff, 0xe1, 0, 0]);
	head.writeUInt16BE(body.length + 2, 2);
	return Buffer.concat([head, body]);
}

interface JpegSegment {
	marker: number;
	start: number;
	end: number;
}

/** Lists the JPEG marker segments before the scan data. */
function jpegSegments(bytes: Buffer): JpegSegment[] {
	const segments: JpegSegment[] = [];
	let offset = 2;
	while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
		const marker = bytes[offset + 1]!;
		const length = bytes.readUInt16BE(offset + 2);
		segments.push({ marker, start: offset, end: offset + 2 + length });
		if (marker === 0xda) break;
		offset += 2 + length;
	}
	return segments;
}

/** Puts an APP1 segment after SOI and after a JFIF APP0 segment. */
function withApp1(jpeg: Buffer, app1: Buffer): Buffer {
	const app0 = jpegSegments(jpeg).find((segment) => segment.marker === 0xe0 && segment.start === 2);
	const at = app0 ? app0.end : 2;
	return Buffer.concat([jpeg.subarray(0, at), app1, jpeg.subarray(at)]);
}

function withoutApp1(jpeg: Buffer): Buffer {
	const parts: Buffer[] = [jpeg.subarray(0, 2)];
	let cursor = 2;
	for (const segment of jpegSegments(jpeg)) {
		if (segment.marker === 0xe1) {
			parts.push(jpeg.subarray(cursor, segment.start));
			cursor = segment.end;
		}
	}
	parts.push(jpeg.subarray(cursor));
	return Buffer.concat(parts);
}

/** Reads the IFD0 tags of each Exif APP1 segment. */
function exifTags(jpeg: Buffer): { tag: number; value: number }[][] {
	return jpegSegments(jpeg)
		.filter((segment) => segment.marker === 0xe1)
		.map((segment) => {
			const body = jpeg.subarray(segment.start + 4, segment.end);
			if (body.subarray(0, 6).toString('binary') !== 'Exif\0\0') return [];
			const tiff = body.subarray(6);
			const little = tiff.subarray(0, 2).toString('binary') === 'II';
			const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
			const u32 = (at: number) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
			const ifd = u32(4);
			const count = u16(ifd);
			return Array.from({ length: count }, (_, index) => {
				const at = ifd + 2 + index * 12;
				return { tag: u16(at), value: u16(at + 8) };
			});
		});
}

// ---------------------------------------------------------------------------
// Page helpers

type CanvasKind = 'photo' | 'alpha' | 'oriented';

/** Draws a deterministic picture and encodes it in the page. */
async function canvasBytes(
	page: Page,
	opts: {
		kind: CanvasKind;
		width: number;
		height: number;
		type: string;
		quality?: number;
		noise?: number;
	}
): Promise<Buffer> {
	const base64 = await page.evaluate(async ({ kind, width, height, type, quality, noise }) => {
		let seed = 42;
		const random = () => {
			seed = (seed * 1664525 + 1013904223) >>> 0;
			return seed / 4294967296;
		};
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const context = canvas.getContext('2d')!;
		if (kind === 'alpha') {
			const gradient = context.createRadialGradient(
				width / 2,
				height / 2,
				40,
				width / 2,
				height / 2,
				height * 0.46
			);
			gradient.addColorStop(0, 'rgba(220,120,40,1)');
			gradient.addColorStop(0.8, 'rgba(90,40,160,0.9)');
			gradient.addColorStop(1, 'rgba(90,40,160,0)');
			context.fillStyle = gradient;
			context.beginPath();
			context.arc(width / 2, height / 2, height * 0.46, 0, Math.PI * 2);
			context.fill();
		} else {
			const gradient = context.createLinearGradient(0, 0, width, height);
			gradient.addColorStop(0, '#3a6ea5');
			gradient.addColorStop(0.5, '#e0b070');
			gradient.addColorStop(1, '#2d4a22');
			context.fillStyle = gradient;
			context.fillRect(0, 0, width, height);
			for (let i = 0; i < 60; i++) {
				context.fillStyle = `rgba(${(random() * 255) | 0},${(random() * 255) | 0},${(random() * 255) | 0},0.4)`;
				context.beginPath();
				context.arc(
					random() * width,
					random() * height,
					20 + random() * width * 0.15,
					0,
					Math.PI * 2
				);
				context.fill();
			}
			if (kind === 'oriented') {
				// Stored landscape. The red band on the left edge is on top after a turn of 90 degrees.
				context.fillStyle = '#d00000';
				context.fillRect(0, 0, Math.round(width * 0.1), height);
			}
		}
		if (noise) {
			const data = context.getImageData(0, 0, width, height);
			const pixels = data.data;
			for (let i = 0; i < pixels.length; i += 4) {
				if (pixels[i + 3] === 0) continue;
				const value = (random() - 0.5) * noise;
				pixels[i] += value;
				pixels[i + 1] += value;
				pixels[i + 2] += value;
			}
			context.putImageData(data, 0, 0);
		}
		const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
		if (!blob) throw new Error('Canvas encode failed');
		const bytes = new Uint8Array(await blob.arrayBuffer());
		let binary = '';
		for (let i = 0; i < bytes.length; i += 0x8000)
			binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
		return btoa(binary);
	}, opts);
	return Buffer.from(base64, 'base64');
}

/** Dispatches an operating system file drop on the window. */
async function dropFiles(page: Page, files: { name: string; type: string; bytes: Buffer }[]) {
	await page.evaluate(
		(entries) => {
			const transfer = new DataTransfer();
			for (const entry of entries) {
				const bytes = Uint8Array.from(atob(entry.base64), (c) => c.charCodeAt(0));
				transfer.items.add(new File([bytes], entry.name, { type: entry.type }));
			}
			window.dispatchEvent(
				new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer })
			);
		},
		files.map((file) => ({
			name: file.name,
			type: file.type,
			base64: file.bytes.toString('base64')
		}))
	);
}

/** Reads every draft body and every project asset from IndexedDB. */
async function storage(page: Page): Promise<{
	contents: string[];
	assets: { path: string; mime: string; base64: string }[];
}> {
	return page.evaluate(
		() =>
			new Promise((resolve, reject) => {
				const request = indexedDB.open('mdsh');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const stores = ['drafts', 'projectAssets'].filter((name) =>
						database.objectStoreNames.contains(name)
					);
					const transaction = database.transaction(stores);
					const drafts = transaction.objectStore('drafts').getAll();
					const assets = stores.includes('projectAssets')
						? transaction.objectStore('projectAssets').getAll()
						: null;
					transaction.oncomplete = () => {
						database.close();
						const encode = (data: Uint8Array) => {
							let binary = '';
							for (let i = 0; i < data.length; i += 0x8000)
								binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
							return btoa(binary);
						};
						resolve({
							contents: (drafts.result as { content?: string }[]).map((row) => row.content ?? ''),
							assets: (
								(assets?.result ?? []) as { path: string; mime: string; data: Uint8Array }[]
							).map((row) => ({
								path: row.path,
								mime: row.mime,
								base64: encode(new Uint8Array(row.data))
							}))
						});
					};
					transaction.onerror = () => reject(transaction.error);
				};
			})
	);
}

const DATA_URI = /data:(image\/[a-z+.-]+);base64,([A-Za-z0-9+/=]+)/g;

/** Waits for stored data URI images and returns them with their bytes. */
async function storedImages(page: Page, count = 1) {
	let found: { mime: string; bytes: Buffer; uri: string }[] = [];
	await expect
		.poll(
			async () => {
				const { contents } = await storage(page);
				found = contents.flatMap((content) =>
					[...content.matchAll(DATA_URI)].map((match) => ({
						mime: match[1]!,
						bytes: Buffer.from(match[2]!, 'base64'),
						uri: match[0]
					}))
				);
				return found.length;
			},
			{ timeout: 45_000 }
		)
		.toBeGreaterThanOrEqual(count);
	return found;
}

interface Decoded {
	width: number;
	height: number;
	topCenter: number[];
	corner: number[];
	center: number[];
}

/** Decodes an image in the page as an `<img>` element shows it. */
async function decode(page: Page, uri: string): Promise<Decoded> {
	return page.evaluate(async (source) => {
		const image = new Image();
		image.src = source;
		await image.decode();
		const canvas = document.createElement('canvas');
		canvas.width = image.naturalWidth;
		canvas.height = image.naturalHeight;
		const context = canvas.getContext('2d')!;
		context.drawImage(image, 0, 0);
		const at = (x: number, y: number) => Array.from(context.getImageData(x, y, 1, 1).data);
		return {
			width: image.naturalWidth,
			height: image.naturalHeight,
			topCenter: at(Math.floor(canvas.width / 2), 4),
			corner: at(1, 1),
			center: at(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2))
		};
	}, uri);
}

/** Probes the real WebP encoder of this engine. */
async function encodesWebp(page: Page): Promise<boolean> {
	return page.evaluate(async () => {
		const canvas = document.createElement('canvas');
		canvas.width = 2;
		canvas.height = 2;
		canvas.getContext('2d')!.fillRect(0, 0, 2, 2);
		const blob = await new Promise<Blob | null>((resolve) =>
			canvas.toBlob(resolve, 'image/webp', 0.8)
		);
		if (!blob) return false;
		const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
		return String.fromCharCode(...head.subarray(8, 12)) === 'WEBP';
	});
}

async function openNote(page: Page) {
	await resetAppState(page);
	await createFirstFile(page);
	await switchToSource(page);
}

async function openImageSettings(page: Page) {
	await page.keyboard.press('Control+,');
	const settings = page.getByRole('dialog', { name: 'Réglages', exact: true });
	await expect(settings).toBeVisible();
	await settings.locator('[data-settings-section="editor"]').click();
	const group = settings.getByTestId('image-import-settings');
	await expect(group).toBeVisible();
	return { settings, group };
}

async function closeSettings(page: Page) {
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog', { name: 'Réglages', exact: true })).toBeHidden();
}

// ---------------------------------------------------------------------------
// Cases

test.describe('Image optimization at import', () => {
	test('a large phone photo is resized to 1920 px and stored as JPEG', async ({ page }, info) => {
		await openNote(page);
		const source = await canvasBytes(page, {
			kind: 'photo',
			width: 4000,
			height: 3000,
			type: 'image/jpeg',
			quality: 0.95,
			noise: 40
		});
		expect(source.length).toBeGreaterThan(2 * MB);
		await dropFiles(page, [{ name: 'phone photo.jpg', type: 'image/jpeg', bytes: source }]);
		const [image] = await storedImages(page);
		const decoded = await decode(page, image!.uri);
		await info.attach('large-photo.json', {
			body: JSON.stringify({
				sourceBytes: source.length,
				storedBytes: image!.bytes.length,
				mime: image!.mime,
				decoded
			}),
			contentType: 'application/json'
		});
		expect(image!.mime).toBe('image/jpeg');
		expect([decoded.width, decoded.height]).toEqual([1920, 1440]);
		expect(image!.bytes.length).toBeLessThan(1 * MB);
		const { contents } = await storage(page);
		expect(contents.join('\n')).toContain('![phone photo](data:image/jpeg;base64,');
	});

	test('EXIF orientation is applied in the pixels and the GPS position is removed', async ({
		page
	}) => {
		await openNote(page);
		const plain = await canvasBytes(page, {
			kind: 'oriented',
			width: 2400,
			height: 1600,
			type: 'image/jpeg',
			quality: 0.95,
			noise: 30
		});
		const source = withApp1(plain, exifApp1(6, true));
		await dropFiles(page, [{ name: 'turned.jpg', type: 'image/jpeg', bytes: source }]);
		const [image] = await storedImages(page);
		const decoded = await decode(page, image!.uri);
		expect(image!.mime).toBe('image/jpeg');
		expect([decoded.width, decoded.height]).toEqual([1280, 1920]);
		// The red band is on top: the turn is in the pixels.
		expect(decoded.topCenter[0]).toBeGreaterThan(150);
		expect(decoded.topCenter[1]).toBeLessThan(90);
		expect(image!.bytes.includes(Buffer.from('Exif\0\0', 'binary'))).toBe(false);
	});

	test('a kept JPEG with orientation 6 keeps only the Orientation tag', async ({ page }) => {
		await openNote(page);
		// A small, low quality source: a re-encode is not smaller, so the original stays.
		const plain = await canvasBytes(page, {
			kind: 'oriented',
			width: 900,
			height: 600,
			type: 'image/jpeg',
			quality: 0.5,
			noise: 30
		});
		const source = withApp1(plain, exifApp1(6, true));
		await dropFiles(page, [{ name: 'kept turned.jpg', type: 'image/jpeg', bytes: source }]);
		const [image] = await storedImages(page);
		const stored = image!.bytes;
		expect(image!.mime).toBe('image/jpeg');
		expect(exifTags(stored)).toEqual([[{ tag: 0x0112, value: 6 }]]);
		// No GPS pointer tag and no GPS data: the full APP1 of the source is gone.
		expect(exifTags(source)[0]!.map((entry) => entry.tag)).toContain(0x8825);
		expect(stored.length).toBeLessThan(source.length);
		// The image data is the source data, with no re-encode.
		expect(withoutApp1(stored).equals(withoutApp1(source))).toBe(true);
		const decoded = await decode(page, image!.uri);
		expect([decoded.width, decoded.height]).toEqual([600, 900]);
		expect(decoded.topCenter[0]).toBeGreaterThan(150);
		expect(decoded.topCenter[1]).toBeLessThan(90);
	});

	test('a kept original loses its metadata and keeps its image data', async ({ page }) => {
		await openNote(page);
		const plain = await canvasBytes(page, {
			kind: 'photo',
			width: 800,
			height: 600,
			type: 'image/jpeg',
			quality: 0.6,
			noise: 30
		});
		const source = withApp1(plain, exifApp1(1, true));
		await dropFiles(page, [{ name: 'small.jpg', type: 'image/jpeg', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/jpeg');
		expect(image!.bytes.equals(withoutApp1(source))).toBe(true);
	});

	test('an alpha PNG above 2 MB keeps its transparency', async ({ page }, info) => {
		await openNote(page);
		const source = await canvasBytes(page, {
			kind: 'alpha',
			width: 1600,
			height: 1200,
			type: 'image/png',
			noise: 40
		});
		expect(source.length).toBeGreaterThan(2 * MB);
		await dropFiles(page, [{ name: 'cutout.png', type: 'image/png', bytes: source }]);
		const [image] = await storedImages(page);
		const webp = await encodesWebp(page);
		const decoded = await decode(page, image!.uri);
		await info.attach('alpha.json', {
			body: JSON.stringify({
				sourceBytes: source.length,
				storedBytes: image!.bytes.length,
				mime: image!.mime,
				webp
			}),
			contentType: 'application/json'
		});
		expect(image!.mime).toBe(webp ? 'image/webp' : 'image/png');
		expect(image!.bytes.length).toBeLessThanOrEqual(2 * MB);
		expect([decoded.width, decoded.height]).toEqual([1600, 1200]);
		expect(decoded.corner[3]).toBe(0);
		expect(decoded.center[3]).toBeGreaterThan(240);
	});

	test('animated GIF, animated PNG and SVG stay as they are', async ({ page }) => {
		await openNote(page);
		const gif = animatedGif();
		const apng = animatedPng();
		const svg = Buffer.from(
			'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#fdf6e3"/><circle cx="100" cy="100" r="60" fill="#268bd2"/></svg>'
		);
		await dropFiles(page, [
			{ name: 'motion.gif', type: 'image/gif', bytes: gif },
			{ name: 'motion.png', type: 'image/png', bytes: apng },
			{ name: 'shape.svg', type: 'image/svg+xml', bytes: svg }
		]);
		const images = await storedImages(page, 3);
		expect(images.map((image) => image.mime)).toEqual(['image/gif', 'image/png', 'image/svg+xml']);
		expect(images[0]!.bytes.equals(gif)).toBe(true);
		expect(images[1]!.bytes.equals(apng)).toBe(true);
		expect(images[2]!.bytes.toString()).toContain('<circle');
	});

	test('a paste in Edit mode stores the optimized image', async ({ page, browserName }) => {
		test.skip(
			browserName !== 'chromium',
			'A synthetic paste event with files is a Chromium feature.'
		);
		await resetAppState(page, { mode: 'wysiwyg' });
		await createFirstFile(page);
		await page.locator('[data-mode=wysiwyg]').click();
		await page.locator('.ProseMirror[contenteditable="true"]').click();
		const source = await canvasBytes(page, {
			kind: 'photo',
			width: 2400,
			height: 1800,
			type: 'image/jpeg',
			quality: 0.92,
			noise: 30
		});
		expect(source.length).toBeLessThan(2 * MB);
		await page.evaluate((base64) => {
			const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
			const transfer = new DataTransfer();
			transfer.items.add(new File([bytes], 'pasted.jpg', { type: 'image/jpeg' }));
			document
				.querySelector('.ProseMirror')!
				.dispatchEvent(
					new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer })
				);
		}, source.toString('base64'));
		const [image] = await storedImages(page);
		const decoded = await decode(page, image!.uri);
		expect(image!.mime).toBe('image/jpeg');
		expect([decoded.width, decoded.height]).toEqual([1920, 1440]);
		expect(image!.bytes.length).toBeLessThan(source.length * 0.6);
	});

	test('the image block file picker stores the optimized image', async ({ page, browserName }) => {
		// WebKit 4.0.0 defect, outside this feature: after an image block upload, the stored
		// Markdown ends inside the data URI, with or without optimization. Reported to wave 1.
		test.skip(browserName === 'webkit', 'WebKit stores a truncated image block upload.');
		await resetAppState(page, { mode: 'wysiwyg' });
		await createFirstFile(page);
		await page.locator('[data-mode=wysiwyg]').click();
		const source = await canvasBytes(page, {
			kind: 'photo',
			width: 2400,
			height: 1800,
			type: 'image/jpeg',
			quality: 0.92,
			noise: 30
		});
		await page.locator('.ProseMirror').click();
		await page.keyboard.insertText('/');
		await page.locator('.milkdown-slash-menu').getByText('Image', { exact: true }).click();
		const chooser = page.waitForEvent('filechooser');
		await page
			.locator('.milkdown-image-block')
			.getByText('Importer une image', { exact: true })
			.click();
		await (await chooser).setFiles({ name: 'picked.jpg', mimeType: 'image/jpeg', buffer: source });
		const [image] = await storedImages(page);
		const decoded = await decode(page, image!.uri);
		expect(image!.mime).toBe('image/jpeg');
		expect([decoded.width, decoded.height]).toEqual([1920, 1440]);
	});

	test('the slide editor stores the optimized image', async ({ page }) => {
		await resetAppState(page);
		const editor = await createPresentation(page);
		const source = await canvasBytes(page, {
			kind: 'photo',
			width: 2400,
			height: 1600,
			type: 'image/jpeg',
			quality: 0.92,
			noise: 30
		});
		const chooser = page.waitForEvent('filechooser');
		await editor.getByTestId('slide-add-image').click();
		await (await chooser).setFiles({ name: 'slide.jpg', mimeType: 'image/jpeg', buffer: source });
		const [image] = await storedImages(page);
		const decoded = await decode(page, image!.uri);
		expect(image!.mime).toBe('image/jpeg');
		expect([decoded.width, decoded.height]).toEqual([1920, 1280]);
	});

	test('Read mode embeds a selected local image in optimized form', async ({ page, isMobile }) => {
		// The phone layout puts this control in a drawer. The desktop projects prove this path.
		test.skip(isMobile, 'Desktop layout path.');
		await openNote(page);
		await writeSourceContent(page, '![Figure](images/figure.jpg)\n');
		const source = await canvasBytes(page, {
			kind: 'photo',
			width: 2400,
			height: 1600,
			type: 'image/jpeg',
			quality: 0.92,
			noise: 30
		});
		await page.locator('button[data-mode="read"]').click();
		const chooser = page.waitForEvent('filechooser');
		await page.getByRole('button', { name: 'Sélectionner les images', exact: true }).click();
		await (await chooser).setFiles({ name: 'figure.jpg', mimeType: 'image/jpeg', buffer: source });
		const [image] = await storedImages(page);
		const decoded = await decode(page, image!.uri);
		expect(image!.mime).toBe('image/jpeg');
		expect([decoded.width, decoded.height]).toEqual([1920, 1280]);
	});

	test('a project note gets an optimized asset with a matching name', async ({
		page,
		isMobile
	}) => {
		// The phone layout puts this control in a drawer. The desktop projects prove this path.
		test.skip(isMobile, 'Desktop layout path.');
		await resetAppState(page);
		const zip = new (await import('jszip')).default();
		zip.file('notes/index.md', '# Field notes\n');
		const input = await zip.generateAsync({ type: 'nodebuffer' });
		await page.getByTestId('projects-open').click();
		const panel = page.getByRole('dialog', { name: 'Projets Markdown' });
		await panel
			.locator('input[type=file][accept=".zip"]')
			.setInputFiles({ name: 'Field.zip', mimeType: 'application/zip', buffer: input });
		await panel.getByRole('button', { name: 'Ouvrir notes/index.md', exact: true }).click();
		await switchToSource(page);
		// A photo saved as PNG: larger than 2 MB, so 4.0.0 rejects it.
		const source = await canvasBytes(page, {
			kind: 'photo',
			width: 1800,
			height: 1200,
			type: 'image/png',
			noise: 40
		});
		expect(source.length).toBeGreaterThan(2 * MB);
		await dropFiles(page, [{ name: 'site photo.png', type: 'image/png', bytes: source }]);
		let asset: { path: string; mime: string; base64: string } | undefined;
		await expect
			.poll(
				async () => {
					asset = (await storage(page)).assets.find((row) => row.path.includes('site'));
					return asset?.path ?? '';
				},
				{ timeout: 45_000 }
			)
			.toMatch(/^assets\/.+-site[ _-]?photo\.jpg$/);
		expect(asset!.mime).toBe('image/jpeg');
		const bytes = Buffer.from(asset!.base64, 'base64');
		expect(bytes.length).toBeLessThan(source.length / 2);
		const decoded = await decode(page, `data:image/jpeg;base64,${asset!.base64}`);
		expect([decoded.width, decoded.height]).toEqual([1800, 1200]);
		// The link reaches Dexie after the 400 ms save delay.
		await expect
			.poll(async () => (await storage(page)).contents.join('\n'), { timeout: 10_000 })
			.toMatch(/!\[site photo\]\(<?\.\.\/assets\/[^)]+\.jpg>?\)/);
	});

	test('Settings control the optimization and persist', async ({ page }, info) => {
		await openNote(page);
		const source = await canvasBytes(page, {
			kind: 'photo',
			width: 2400,
			height: 1800,
			type: 'image/jpeg',
			quality: 0.9,
			noise: 30
		});
		// The off case stores the source, so it must be within the 2 MB stored limit.
		expect(source.length).toBeLessThan(2 * MB);

		// French labels, defaults: on, 1920, Balanced.
		let { group } = await openImageSettings(page);
		await expect(group.getByRole('heading', { name: 'Images' })).toBeVisible();
		const toggle = group.getByRole('button', { name: 'Optimiser les images importées' });
		await expect(toggle).toHaveAttribute('aria-pressed', 'true');
		const edge = group.getByRole('group', { name: 'Taille maximale' });
		const quality = group.getByRole('group', { name: 'Qualité' });
		await expect(edge.getByRole('button', { name: '1920' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await expect(quality.getByRole('button', { name: 'Équilibrée' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);

		// Long edge 1280 and Smaller quality.
		await edge.getByRole('button', { name: '1280' }).click();
		await quality.getByRole('button', { name: 'Réduite' }).click();
		await closeSettings(page);
		await dropFiles(page, [{ name: 'a.jpg', type: 'image/jpeg', bytes: source }]);
		const [small] = await storedImages(page, 1);
		expect((await decode(page, small!.uri)).width).toBe(1280);

		// Higher quality at the same size gives more bytes.
		({ group } = await openImageSettings(page));
		await group
			.getByRole('group', { name: 'Qualité' })
			.getByRole('button', { name: 'Élevée' })
			.click();
		await closeSettings(page);
		await dropFiles(page, [{ name: 'b.jpg', type: 'image/jpeg', bytes: source }]);
		const images = await storedImages(page, 2);
		expect((await decode(page, images[1]!.uri)).width).toBe(1280);
		expect(images[1]!.bytes.length).toBeGreaterThan(small!.bytes.length);

		// The values persist after a reload.
		await page.reload();
		await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
		({ group } = await openImageSettings(page));
		await expect(
			group.getByRole('group', { name: 'Taille maximale' }).getByRole('button', { name: '1280' })
		).toHaveAttribute('aria-pressed', 'true');
		await expect(
			group.getByRole('group', { name: 'Qualité' }).getByRole('button', { name: 'Élevée' })
		).toHaveAttribute('aria-pressed', 'true');

		// Off: the controls are disabled and the source bytes are stored.
		await group.getByRole('button', { name: 'Optimiser les images importées' }).click();
		await expect(
			group.getByRole('button', { name: 'Optimiser les images importées' })
		).toHaveAttribute('aria-pressed', 'false');
		await expect(
			group.getByRole('group', { name: 'Taille maximale' }).getByRole('button', { name: '1280' })
		).toBeDisabled();
		await expect(
			group.getByRole('group', { name: 'Qualité' }).getByRole('button', { name: 'Élevée' })
		).toBeDisabled();
		await closeSettings(page);
		await switchToSource(page);
		await dropFiles(page, [{ name: 'c.jpg', type: 'image/jpeg', bytes: source }]);
		const all = await storedImages(page, 3);
		expect(all[2]!.bytes.equals(source)).toBe(true);

		// English labels.
		await page.evaluate(() => localStorage.setItem('mdsh:locale', 'en'));
		await page.reload();
		await page.locator('.mdsh-shell[aria-busy="false"]:not([inert])').waitFor();
		await page.keyboard.press('Control+,');
		const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
		await settings.locator('[data-settings-section="editor"]').click();
		const english = settings.getByTestId('image-import-settings');
		await expect(english.getByRole('button', { name: 'Optimize imported images' })).toHaveAttribute(
			'aria-pressed',
			'false'
		);
		await expect(english.getByRole('group', { name: 'Maximum size' })).toBeVisible();
		await expect(
			english.getByRole('group', { name: 'Quality' }).getByRole('button', { name: 'Higher' })
		).toBeVisible();
		await info.attach('settings.json', {
			body: JSON.stringify({
				sourceBytes: source.length,
				smallBytes: small!.bytes.length,
				higherBytes: images[1]!.bytes.length,
				offBytes: all[2]!.bytes.length
			}),
			contentType: 'application/json'
		});
	});
});
