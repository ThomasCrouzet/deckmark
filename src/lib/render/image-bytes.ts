// Byte-level checks and metadata removal for imported images. No decode and
// no re-encode: the image data of a kept original stays the same.

function ascii(bytes: Uint8Array, start: number, length: number): string {
	return String.fromCharCode(...bytes.subarray(start, start + length));
}

function u32be(bytes: Uint8Array, at: number): number {
	return (
		((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0
	);
}

function u32le(bytes: Uint8Array, at: number): number {
	return (
		(bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16) | (bytes[at + 3]! << 24)) >>> 0
	);
}

/** True for an animated PNG: an `acTL` chunk comes before the first `IDAT`. */
export function isAnimatedPng(bytes: Uint8Array): boolean {
	let at = 8;
	while (at + 8 <= bytes.length) {
		const length = u32be(bytes, at);
		const type = ascii(bytes, at + 4, 4);
		if (type === 'acTL') return true;
		if (type === 'IDAT' || type === 'IEND') return false;
		at += 12 + length;
	}
	return false;
}

/** True for an animated WebP: the VP8X animation flag or an `ANIM` chunk. */
export function isAnimatedWebp(bytes: Uint8Array): boolean {
	if (bytes.length < 21 || ascii(bytes, 12, 4) !== 'VP8X') return false;
	if (bytes[20]! & 0x02) return true;
	let at = 12;
	while (at + 8 <= bytes.length) {
		if (ascii(bytes, at, 4) === 'ANIM') return true;
		at += 8 + u32le(bytes, at + 4) + (u32le(bytes, at + 4) & 1);
	}
	return false;
}

interface JpegSegment {
	marker: number;
	start: number;
	end: number;
}

/** Lists the marker segments from SOI to SOS. Returns null for an unknown structure. */
function jpegSegments(bytes: Uint8Array): JpegSegment[] | null {
	if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
	const segments: JpegSegment[] = [];
	let at = 2;
	while (at + 4 <= bytes.length) {
		if (bytes[at] !== 0xff) return null;
		const marker = bytes[at + 1]!;
		// Fill bytes can come before a marker.
		if (marker === 0xff) {
			at += 1;
			continue;
		}
		const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;
		if (length < 2 || at + 2 + length > bytes.length) return null;
		segments.push({ marker, start: at, end: at + 2 + length });
		if (marker === 0xda) return segments;
		at += 2 + length;
	}
	return null;
}

/** Reads the Exif Orientation tag (1 to 8) of a JPEG. Returns 1 when there is none. */
export function jpegOrientation(bytes: Uint8Array): number {
	for (const segment of jpegSegments(bytes) ?? []) {
		if (segment.marker !== 0xe1) continue;
		const body = bytes.subarray(segment.start + 4, segment.end);
		if (ascii(body, 0, 6) !== 'Exif\0\0') continue;
		const tiff = body.subarray(6);
		const little = ascii(tiff, 0, 2) === 'II';
		if (!little && ascii(tiff, 0, 2) !== 'MM') continue;
		const u16 = (at: number) =>
			little ? tiff[at]! | (tiff[at + 1]! << 8) : (tiff[at]! << 8) | tiff[at + 1]!;
		const u32 = (at: number) => (little ? u32le(tiff, at) : u32be(tiff, at));
		const ifd = u32(4);
		if (ifd + 2 > tiff.length) continue;
		const count = u16(ifd);
		for (let index = 0; index < count; index++) {
			const at = ifd + 2 + index * 12;
			if (at + 12 > tiff.length) break;
			if (u16(at) !== 0x0112) continue;
			const value = u16(at + 8);
			return value >= 1 && value <= 8 ? value : 1;
		}
	}
	return 1;
}

/** A minimal Exif APP1 segment: IFD0 with the Orientation tag only. */
function orientationApp1(orientation: number): Uint8Array {
	const segment = new Uint8Array(4 + 6 + 8 + 2 + 12 + 4);
	const view = new DataView(segment.buffer);
	segment.set([0xff, 0xe1]);
	view.setUint16(2, segment.length - 2);
	segment.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4);
	const tiff = 10;
	segment.set([0x4d, 0x4d], tiff);
	view.setUint16(tiff + 2, 42);
	view.setUint32(tiff + 4, 8);
	view.setUint16(tiff + 8, 1);
	view.setUint16(tiff + 10, 0x0112);
	view.setUint16(tiff + 12, 3);
	view.setUint32(tiff + 14, 1);
	view.setUint16(tiff + 18, orientation);
	view.setUint32(tiff + 22, 0);
	return segment;
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}

/**
 * Removes Exif, XMP and IPTC data from a JPEG. An orientation other than 1
 * stays as a minimal Exif segment, so the image does not turn.
 */
function stripJpeg(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
	const segments = jpegSegments(bytes);
	if (!segments) return null;
	const orientation = jpegOrientation(bytes);
	const parts: Uint8Array[] = [bytes.subarray(0, 2)];
	let inserted = orientation === 1;
	for (const segment of segments) {
		const metadata = segment.marker === 0xe1 || segment.marker === 0xed;
		if (!metadata) {
			// The Exif segment goes after a JFIF APP0 segment, before all others.
			if (!inserted && segment.marker !== 0xe0) {
				parts.push(orientationApp1(orientation));
				inserted = true;
			}
			parts.push(bytes.subarray(segment.start, segment.end));
		}
	}
	parts.push(bytes.subarray(segments.at(-1)!.end));
	return concat(parts);
}

/** Removes `eXIf`, `tEXt`, `zTXt` and `iTXt` chunks from a PNG. */
function stripPng(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
	const parts: Uint8Array[] = [bytes.subarray(0, 8)];
	let at = 8;
	while (at + 12 <= bytes.length) {
		const end = at + 12 + u32be(bytes, at);
		if (end > bytes.length) return null;
		const type = ascii(bytes, at + 4, 4);
		if (!['eXIf', 'tEXt', 'zTXt', 'iTXt'].includes(type)) parts.push(bytes.subarray(at, end));
		at = end;
		if (type === 'IEND') break;
	}
	return concat(parts);
}

/** Removes `EXIF` and `XMP ` chunks from a WebP and corrects the VP8X flags. */
function stripWebp(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
	if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return null;
	const parts: Uint8Array[] = [];
	let at = 12;
	while (at + 8 <= bytes.length) {
		const size = u32le(bytes, at + 4);
		const end = at + 8 + size + (size & 1);
		if (at + 8 + size > bytes.length) return null;
		const type = ascii(bytes, at, 4);
		if (type !== 'EXIF' && type !== 'XMP ') {
			const chunk = bytes.slice(at, Math.min(end, bytes.length));
			// VP8X flags: bit 3 Exif, bit 2 XMP.
			if (type === 'VP8X') chunk[8] = chunk[8]! & ~0x0c;
			parts.push(chunk);
		}
		at = end;
	}
	const body = concat(parts);
	const header = new Uint8Array(12);
	header.set(bytes.subarray(0, 12));
	new DataView(header.buffer).setUint32(4, body.length + 4, true);
	return concat([header, body]);
}

/**
 * Removes location and other metadata from a kept original. ICC profiles stay.
 * An unknown structure gives null; the caller then keeps the bytes as they are.
 */
export function stripImageMetadata(
	bytes: Uint8Array,
	mime: string
): Uint8Array<ArrayBuffer> | null {
	if (mime === 'image/jpeg') return stripJpeg(bytes);
	if (mime === 'image/png') return stripPng(bytes);
	if (mime === 'image/webp') return stripWebp(bytes);
	return null;
}
