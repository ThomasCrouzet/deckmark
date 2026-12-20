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

/** Removes the optional `Exif\0\0` prefix in front of a TIFF block. */
function tiffBlock(block: Uint8Array): Uint8Array {
	return ascii(block, 0, 6) === 'Exif\0\0' ? block.subarray(6) : block;
}

/**
 * Reads the Orientation tag (1 to 8) of a TIFF block. Returns 1 when there is
 * none or when the block is not valid: byte order, magic 42, IFD0 offset and
 * a SHORT tag with one value.
 */
function tiffOrientation(tiff: Uint8Array): number {
	if (tiff.length < 8) return 1;
	const order = ascii(tiff, 0, 2);
	if (order !== 'II' && order !== 'MM') return 1;
	const little = order === 'II';
	const u16 = (at: number) =>
		little ? tiff[at]! | (tiff[at + 1]! << 8) : (tiff[at]! << 8) | tiff[at + 1]!;
	const u32 = (at: number) => (little ? u32le(tiff, at) : u32be(tiff, at));
	if (u16(2) !== 42) return 1;
	const ifd = u32(4);
	if (ifd < 8 || ifd + 2 > tiff.length) return 1;
	const count = u16(ifd);
	for (let index = 0; index < count; index++) {
		const at = ifd + 2 + index * 12;
		if (at + 12 > tiff.length) return 1;
		if (u16(at) !== 0x0112) continue;
		if (u16(at + 2) !== 3 || u32(at + 4) !== 1) return 1;
		const value = u16(at + 8);
		return value >= 1 && value <= 8 ? value : 1;
	}
	return 1;
}

/** Reads the Exif Orientation tag (1 to 8) of a JPEG. Returns 1 when there is none. */
export function jpegOrientation(bytes: Uint8Array): number {
	for (const segment of jpegSegments(bytes) ?? []) {
		if (segment.marker !== 0xe1) continue;
		const body = bytes.subarray(segment.start + 4, segment.end);
		if (ascii(body, 0, 6) === 'Exif\0\0') return tiffOrientation(body.subarray(6));
	}
	return 1;
}

/** A minimal big-endian TIFF block: IFD0 with the Orientation tag only. */
function orientationTiff(orientation: number): Uint8Array<ArrayBuffer> {
	const tiff = new Uint8Array(8 + 2 + 12 + 4);
	const view = new DataView(tiff.buffer);
	tiff.set([0x4d, 0x4d]);
	view.setUint16(2, 42);
	view.setUint32(4, 8);
	view.setUint16(8, 1);
	view.setUint16(10, 0x0112);
	view.setUint16(12, 3);
	view.setUint32(14, 1);
	view.setUint16(18, orientation);
	view.setUint32(22, 0);
	return tiff;
}

/** A minimal Exif APP1 segment: IFD0 with the Orientation tag only. */
function orientationApp1(orientation: number): Uint8Array {
	const tiff = orientationTiff(orientation);
	const segment = new Uint8Array(4 + 6 + tiff.length);
	segment.set([0xff, 0xe1]);
	new DataView(segment.buffer).setUint16(2, segment.length - 2);
	segment.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4);
	segment.set(tiff, 10);
	return segment;
}

function crc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (const byte of bytes) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
	}
	return (crc ^ 0xffffffff) >>> 0;
}

/** A PNG chunk with its length and CRC. */
function pngChunk(type: string, data: Uint8Array): Uint8Array {
	const chunk = new Uint8Array(12 + data.length);
	const view = new DataView(chunk.buffer);
	view.setUint32(0, data.length);
	for (let index = 0; index < 4; index++) chunk[4 + index] = type.charCodeAt(index);
	chunk.set(data, 8);
	view.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
	return chunk;
}

/** A RIFF chunk of a WebP file, with its pad byte. */
function webpChunk(type: string, data: Uint8Array): Uint8Array {
	const chunk = new Uint8Array(8 + data.length + (data.length & 1));
	for (let index = 0; index < 4; index++) chunk[index] = type.charCodeAt(index);
	new DataView(chunk.buffer).setUint32(4, data.length, true);
	chunk.set(data, 8);
	return chunk;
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

const PNG_TEXT = new Set(['tEXt', 'zTXt', 'iTXt']);

/**
 * Removes `tEXt`, `zTXt` and `iTXt` chunks from a PNG. An `eXIf` chunk with an
 * orientation other than 1 becomes a minimal `eXIf` chunk; others are removed.
 * Returns null when the chunk list does not end with `IEND`.
 */
function stripPng(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
	const parts: Uint8Array[] = [bytes.subarray(0, 8)];
	let at = 8;
	while (at + 12 <= bytes.length) {
		const end = at + 12 + u32be(bytes, at);
		if (end > bytes.length) return null;
		const type = ascii(bytes, at + 4, 4);
		if (type === 'eXIf') {
			const orientation = tiffOrientation(tiffBlock(bytes.subarray(at + 8, end - 4)));
			if (orientation !== 1) parts.push(pngChunk('eXIf', orientationTiff(orientation)));
		} else if (!PNG_TEXT.has(type)) {
			parts.push(bytes.subarray(at, end));
		}
		at = end;
		if (type === 'IEND') return concat(parts);
	}
	return null;
}

/**
 * Removes `XMP ` chunks from a WebP. An `EXIF` chunk with an orientation other
 * than 1 becomes a minimal `EXIF` chunk; others are removed. The VP8X flags and
 * the RIFF size are corrected.
 */
function stripWebp(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
	if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return null;
	const parts: Uint8Array[] = [];
	let exif = false;
	let at = 12;
	while (at + 8 <= bytes.length) {
		const size = u32le(bytes, at + 4);
		const end = at + 8 + size + (size & 1);
		if (at + 8 + size > bytes.length) return null;
		const type = ascii(bytes, at, 4);
		if (type === 'EXIF') {
			const payload = bytes.subarray(at + 8, at + 8 + size);
			const orientation = tiffOrientation(tiffBlock(payload));
			if (orientation !== 1) {
				// Keep the form of the source: some writers put `Exif\0\0` in front.
				const prefix = payload.length - tiffBlock(payload).length;
				const tiff = orientationTiff(orientation);
				const data = new Uint8Array(prefix + tiff.length);
				data.set(payload.subarray(0, prefix));
				data.set(tiff, prefix);
				parts.push(webpChunk('EXIF', data));
				exif = true;
			}
		} else if (type !== 'XMP ') {
			parts.push(bytes.slice(at, Math.min(end, bytes.length)));
		}
		at = end;
	}
	// VP8X flags: bit 3 Exif, bit 2 XMP.
	const extended = parts.find((chunk) => ascii(chunk, 0, 4) === 'VP8X');
	if (extended) extended[8] = (extended[8]! & ~0x0c) | (exif ? 0x08 : 0);
	const body = concat(parts);
	const header = new Uint8Array(12);
	header.set(bytes.subarray(0, 12));
	new DataView(header.buffer).setUint32(4, body.length + 4, true);
	return concat([header, body]);
}

/** True for an AVIF image sequence: the `avis` brand in the `ftyp` box. */
export function isAnimatedAvif(bytes: Uint8Array): boolean {
	if (bytes.length < 16 || ascii(bytes, 4, 4) !== 'ftyp') return false;
	const end = Math.min(u32be(bytes, 0), bytes.length);
	if (ascii(bytes, 8, 4) === 'avis') return true;
	for (let at = 16; at + 4 <= end; at += 4) if (ascii(bytes, at, 4) === 'avis') return true;
	return false;
}

/**
 * Removes location and other metadata from a kept original. ICC profiles stay.
 * Returns null for an unknown or incomplete structure, and for AVIF: an
 * ISO BMFF item cannot be removed without a rewrite of the item locations. The
 * caller must then not keep the source bytes.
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
