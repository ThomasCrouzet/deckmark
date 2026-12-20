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
 * True when a table, frame or scan header segment has exactly the length of
 * its fields. Other bytes in it could hold any data.
 */
function exactJpegHeader(bytes: Uint8Array, segment: JpegSegment): boolean {
	const body = segment.start + 4;
	const { end, marker } = segment;
	const length = end - body;
	if (marker === 0xdb) {
		// DQT: precision and table number, then 64 values of 1 or 2 bytes.
		let at = body;
		while (at < end) {
			const precision = bytes[at]! >> 4;
			if (precision > 1) return false;
			at += 1 + 64 * (precision + 1);
		}
		return at === end;
	}
	if (marker === 0xc4) {
		// DHT: class and table number, 16 code counts, then the code values.
		let at = body;
		while (at < end) {
			if (at + 17 > end) return false;
			let values = 0;
			for (let index = 1; index <= 16; index++) values += bytes[at + index]!;
			at += 17 + values;
		}
		return at === end;
	}
	if (marker === 0xdd) return length === 2;
	if (marker === 0xcc) return length > 0 && length % 2 === 0;
	if (marker === 0xda) return length >= 1 && length === 4 + 2 * bytes[body]!;
	// SOF: precision, height, width, component count, 3 bytes per component.
	return length >= 6 && length === 6 + 3 * bytes[body + 5]!;
}

/**
 * Finds the next marker after the entropy-coded data at `start`: the index of
 * its 0xFF byte. Stuffed bytes, fill bytes and restart markers are part of the
 * data. Returns null when the file ends first.
 */
function jpegScanEnd(bytes: Uint8Array, start: number): number | null {
	let at = start;
	for (;;) {
		const next = bytes.indexOf(0xff, at);
		if (next < 0 || next + 1 >= bytes.length) return null;
		const marker = bytes[next + 1]!;
		if (marker === 0x00 || marker === 0xff || (marker >= 0xd0 && marker <= 0xd7)) {
			at = next + 1;
			continue;
		}
		return next;
	}
}

/**
 * A JFIF APP0 segment without its thumbnail: the same header, a thumbnail
 * size of 0x0 and a length of 16. Null for an APP0 segment that is not JFIF.
 */
function jfifWithoutThumbnail(bytes: Uint8Array, segment: JpegSegment): Uint8Array | null {
	if (segment.end - segment.start < 18 || ascii(bytes, segment.start + 4, 5) !== 'JFIF\0')
		return null;
	const out = new Uint8Array(18);
	out.set(bytes.subarray(segment.start, segment.start + 16));
	out[2] = 0;
	out[3] = 16;
	return out;
}

/**
 * An Adobe APP14 segment made again from its color transform. The version
 * becomes 100, and of the flags only the blend bit stays. Null for an APP14
 * segment that is not exactly the 12 byte Adobe block.
 */
function adobeSegment(bytes: Uint8Array, segment: JpegSegment): Uint8Array | null {
	const body = segment.start + 4;
	if (segment.end - body !== 12 || ascii(bytes, body, 5) !== 'Adobe') return null;
	const transform = bytes[body + 11]!;
	if (transform > 2) return null;
	const out = new Uint8Array(16);
	out.set([0xff, 0xee, 0, 14, 0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100]);
	out[11] = bytes[body + 7]! & 0x80;
	out[15] = transform;
	return out;
}

/**
 * Makes a JPEG again from an allow list of segments. It keeps SOI, the frame
 * header (SOF0 to SOF15 without DHT, JPG and DAC), DHT, DQT, DRI, DAC, each
 * SOS with its entropy-coded data and restart markers, and EOI. Of the
 * application segments it keeps a JFIF APP0 without thumbnail, the ICC profile
 * chunks (APP2) in order and the 12 byte Adobe block (APP14), each made again
 * from its fields. An orientation other than 1 stays as a minimal Exif APP1
 * segment, so the image does not turn. COM, the other application segments
 * and JPG0 to JPG13 go, before and between the scans. All bytes after EOI go
 * (for example the second image of an MPO file). Each other marker, a header
 * segment with bytes after its fields, or ICC chunks out of order give null.
 */
function stripJpeg(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
	if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
	const orientation = jpegOrientation(bytes);
	const parts: Uint8Array[] = [bytes.subarray(0, 2)];
	let inserted = orientation === 1;
	let jfif = false;
	let frame = false;
	let scanned = false;
	const icc: { index: number; count: number }[] = [];
	const keep = (part: Uint8Array) => {
		// The Exif segment goes after a JFIF APP0 segment, before all others.
		if (!inserted && part[1] !== 0xe0) {
			parts.push(orientationApp1(orientation));
			inserted = true;
		}
		parts.push(part);
	};
	let at = 2;
	for (;;) {
		if (at + 2 > bytes.length || bytes[at] !== 0xff) return null;
		const marker = bytes[at + 1]!;
		// Fill bytes can come before a marker.
		if (marker === 0xff) {
			at += 1;
			continue;
		}
		if (marker === 0xd9) {
			if (!scanned) return null;
			if (icc.some((chunk, index) => chunk.index !== index + 1 || chunk.count !== icc.length))
				return null;
			parts.push(bytes.subarray(at, at + 2));
			return concat(parts);
		}
		if (at + 4 > bytes.length) return null;
		const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;
		if (length < 2 || at + 2 + length > bytes.length) return null;
		const segment = { marker, start: at, end: at + 2 + length };
		const whole = bytes.subarray(segment.start, segment.end);
		at = segment.end;
		if (marker >= 0xe0 && marker <= 0xef) {
			// Application segments after the first scan go.
			if (scanned) continue;
			if (marker === 0xe0 && !jfif) {
				const app0 = jfifWithoutThumbnail(bytes, segment);
				if (app0) {
					jfif = true;
					keep(app0);
				}
			} else if (marker === 0xe2 && ascii(bytes, segment.start + 4, 12) === 'ICC_PROFILE\0') {
				if (length < 16) return null;
				icc.push({ index: bytes[segment.start + 16]!, count: bytes[segment.start + 17]! });
				keep(whole);
			} else if (marker === 0xee) {
				const app14 = adobeSegment(bytes, segment);
				if (app14) keep(app14);
			}
			continue;
		}
		// COM and JPG0 to JPG13.
		if (marker >= 0xf0 && marker <= 0xfe) continue;
		const table = marker === 0xc4 || marker === 0xcc || marker === 0xdb || marker === 0xdd;
		const sof = marker >= 0xc0 && marker <= 0xcf && !table && marker !== 0xc8;
		if (!table && !sof && marker !== 0xda) return null;
		if (!exactJpegHeader(bytes, segment)) return null;
		if (sof) {
			if (frame || scanned) return null;
			frame = true;
		}
		if (marker === 0xda) {
			if (!frame) return null;
			const end = jpegScanEnd(bytes, segment.end);
			if (end === null) return null;
			keep(bytes.subarray(segment.start, end));
			scanned = true;
			at = end;
			continue;
		}
		keep(whole);
	}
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

// ---------------------------------------------------------------------------
// AVIF (ISO BMFF). A metadata item cannot be removed without a rewrite of the
// item locations and the sample offsets. So its bytes are overwritten in place
// and no offset moves: the file keeps its structure, its frames and its size.

interface IsoBox {
	type: string;
	start: number;
	/** First byte after the box header (size, type, large size, `uuid` type). */
	body: number;
	end: number;
}

/** Lists the boxes from `start` to `end`. Returns null when they do not fill the range exactly. */
function isoBoxes(bytes: Uint8Array, start: number, end: number): IsoBox[] | null {
	const boxes: IsoBox[] = [];
	let at = start;
	while (at < end) {
		if (at + 8 > end) return null;
		let size = u32be(bytes, at);
		const type = ascii(bytes, at + 4, 4);
		let body = at + 8;
		if (size === 1) {
			if (at + 16 > end || u32be(bytes, at + 8) !== 0) return null;
			size = u32be(bytes, at + 12);
			body = at + 16;
		} else if (size === 0) {
			size = end - at;
		}
		if (type === 'uuid') body += 16;
		if (size < body - at || at + size > end) return null;
		boxes.push({ type, start: at, body, end: at + size });
		at += size;
	}
	return boxes;
}

/** Reads an unsigned big-endian value of 0, 4 or 8 bytes. Returns null above 2^53. */
function uintBe(bytes: Uint8Array, at: number, size: number): number | null {
	if (size === 0) return 0;
	if (size === 4) return u32be(bytes, at);
	if (size === 8) {
		const high = u32be(bytes, at);
		return high < 0x200000 ? high * 0x100000000 + u32be(bytes, at + 4) : null;
	}
	return null;
}

/** Overwrites a box with a `free` box of the same size. */
function freeBox(bytes: Uint8Array, box: IsoBox): void {
	bytes.set([0x66, 0x72, 0x65, 0x65], box.start + 4);
	const header = u32be(bytes, box.start) === 1 ? 16 : 8;
	bytes.fill(0, box.start + header, box.end);
}

/** An empty Exif item payload: a TIFF header offset of 0, then a TIFF block with no tag. */
const EMPTY_EXIF_ITEM = [0, 0, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0];

/**
 * The Exif, MIME (XMP) and URI items of an `iinf` box: item ID to item type.
 * Null for an unknown entry.
 */
function metadataItems(bytes: Uint8Array, iinf: IsoBox): Map<number, string> | null {
	if (iinf.body + 4 > iinf.end) return null;
	const version = bytes[iinf.body]!;
	const first = iinf.body + 4 + (version === 0 ? 2 : 4);
	const entries = isoBoxes(bytes, first, iinf.end);
	if (!entries) return null;
	const items = new Map<number, string>();
	for (const entry of entries) {
		if (entry.type !== 'infe') continue;
		const entryVersion = bytes[entry.body]!;
		// Versions 0 and 1 have no item type.
		if (entryVersion < 2) return null;
		const idSize = entryVersion === 2 ? 2 : 4;
		const typeAt = entry.body + 4 + idSize + 2;
		if (typeAt + 4 > entry.end) return null;
		const id =
			idSize === 2
				? (bytes[entry.body + 4]! << 8) | bytes[entry.body + 5]!
				: u32be(bytes, entry.body + 4);
		const type = ascii(bytes, typeAt, 4);
		if (type === 'Exif' || type === 'mime' || type === 'uri ') items.set(id, type);
	}
	return items;
}

interface ItemExtent {
	/** 0: offsets in the file, 1: offsets in the `idat` box. */
	method: number;
	offset: number;
	length: number;
}

/** Reads the extents of the given items from an `iloc` box. Null for an unknown entry. */
function itemExtents(
	bytes: Uint8Array,
	iloc: IsoBox,
	items: Map<number, string>
): Map<number, ItemExtent[]> | null {
	const version = bytes[iloc.body]!;
	if (version > 2) return null;
	let at = iloc.body + 4;
	const read = (size: number) => {
		if (at + size > iloc.end) return null;
		const value = uintBe(bytes, at, size);
		at += size;
		return value;
	};
	const u16 = () => {
		if (at + 2 > iloc.end) return null;
		const value = (bytes[at]! << 8) | bytes[at + 1]!;
		at += 2;
		return value;
	};
	if (at + 2 > iloc.end) return null;
	const offsetSize = bytes[at]! >> 4;
	const lengthSize = bytes[at]! & 15;
	const baseSize = bytes[at + 1]! >> 4;
	const indexSize = version === 0 ? 0 : bytes[at + 1]! & 15;
	// A length size of 0 means "to the end" for each extent. It also makes an
	// extent take no byte, so a hostile extent count would loop for a long time.
	if (lengthSize === 0) return null;
	at += 2;
	const count = version < 2 ? u16() : read(4);
	if (count === null) return null;
	const found = new Map<number, ItemExtent[]>();
	for (let index = 0; index < count; index++) {
		const id = version < 2 ? u16() : read(4);
		const method = version === 0 ? 0 : u16();
		const reference = u16();
		const base = read(baseSize);
		const extentCount = u16();
		if (id === null || method === null || reference === null || base === null) return null;
		if (extentCount === null) return null;
		const extents: ItemExtent[] = [];
		for (let extent = 0; extent < extentCount; extent++) {
			if (indexSize && read(indexSize) === null) return null;
			const offset = read(offsetSize);
			const length = read(lengthSize);
			if (offset === null || length === null) return null;
			extents.push({ method: method & 15, offset: base + offset, length });
		}
		if (!items.has(id)) continue;
		// Data in another file, from other items, or "to the end": not supported.
		if (reference !== 0 || (method & 15) > 1) return null;
		if (extents.some((extent) => extent.length === 0)) return null;
		found.set(id, extents);
	}
	return found;
}

/**
 * Overwrites the `uuid` boxes in `meta`, in `iprp` and in `ipco` (for example
 * XMP data) with `free` boxes of the same size. Returns false for an unknown
 * structure.
 */
function freeUuidBoxes(bytes: Uint8Array, metaChildren: IsoBox[]): boolean {
	const children = (list: IsoBox[], type: string): IsoBox[] | null => {
		const box = list.find((entry) => entry.type === type);
		return box ? isoBoxes(bytes, box.body, box.end) : [];
	};
	const iprp = children(metaChildren, 'iprp');
	const ipco = iprp && children(iprp, 'ipco');
	if (!iprp || !ipco) return false;
	for (const box of [...metaChildren, ...iprp, ...ipco])
		if (box.type === 'uuid') freeBox(bytes, box);
	return true;
}

/**
 * Overwrites the Exif, XMP and URI items of a `meta` box. The data of an item
 * must be in the body of a top-level `mdat` box (`mdats`) or of the `idat`
 * box. Returns false for an unknown structure.
 */
function neutralizeItems(bytes: Uint8Array, meta: IsoBox, mdats: IsoBox[]): boolean {
	// `meta` is a full box: version 0 and flags first.
	if (meta.body + 4 > meta.end || bytes[meta.body] !== 0) return false;
	const children = isoBoxes(bytes, meta.body + 4, meta.end);
	if (!children) return false;
	if (!freeUuidBoxes(bytes, children)) return false;
	const iinf = children.find((box) => box.type === 'iinf');
	if (!iinf) return true;
	const items = metadataItems(bytes, iinf);
	if (!items) return false;
	if (items.size === 0) return true;
	const iloc = children.find((box) => box.type === 'iloc');
	if (!iloc) return false;
	const extents = itemExtents(bytes, iloc, items);
	// A metadata item without a location has data that cannot be found and cleared.
	if (!extents || extents.size !== items.size) return false;
	const idat = children.find((box) => box.type === 'idat');
	// Check all ranges before the first write.
	const ranges: { id: number; start: number; end: number }[] = [];
	for (const [id, list] of extents) {
		// An Exif item must have room for the empty Exif block.
		const length = list.reduce((total, extent) => total + extent.length, 0);
		if (items.get(id) === 'Exif' && length < EMPTY_EXIF_ITEM.length) return false;
		for (const extent of list) {
			const base = extent.method === 1 ? idat?.body : 0;
			if (base === undefined) return false;
			const start = base + extent.offset;
			const end = start + extent.length;
			// A range outside the data boxes would overwrite the box tree or the file end.
			const regions = extent.method === 1 ? [idat!] : mdats;
			if (!regions.some((box) => box.body <= start && end <= box.end)) return false;
			ranges.push({ id, start, end });
		}
	}
	const written = new Map<number, number>();
	for (const range of ranges) {
		bytes.fill(0, range.start, range.end);
		if (items.get(range.id) !== 'Exif') continue;
		// A valid empty Exif block: a reader that parses it finds no tag.
		let at = written.get(range.id) ?? 0;
		for (let byte = range.start; byte < range.end && at < EMPTY_EXIF_ITEM.length; byte++)
			bytes[byte] = EMPTY_EXIF_ITEM[at++]!;
		written.set(range.id, at);
	}
	return true;
}

/** Overwrites the user data and metadata boxes of a movie or track box. */
function freeMovieMetadata(bytes: Uint8Array, box: IsoBox): boolean {
	const children = isoBoxes(bytes, box.body, box.end);
	if (!children) return false;
	for (const child of children) {
		if (child.type === 'udta' || child.type === 'meta' || child.type === 'uuid')
			freeBox(bytes, child);
		else if (child.type === 'trak' && !freeMovieMetadata(bytes, child)) return false;
	}
	return true;
}

/**
 * Removes metadata from an AVIF file (still image or sequence) without a move
 * of any byte: the payload of each Exif, XMP and URI item is overwritten (an
 * Exif item becomes an empty Exif block), and the user data, track metadata
 * and `uuid` boxes become `free` boxes of the same size. The image items, the
 * frames and all offsets stay the same. Returns null for an unknown structure.
 */
function stripAvif(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
	const out = new Uint8Array(bytes);
	const boxes = isoBoxes(out, 0, out.length);
	if (!boxes || boxes[0]?.type !== 'ftyp') return null;
	const mdats = boxes.filter((box) => box.type === 'mdat');
	let meta = false;
	for (const box of boxes) {
		if (box.type === 'meta' && !meta) {
			if (!neutralizeItems(out, box, mdats)) return null;
			meta = true;
		} else if (box.type === 'meta' || box.type === 'udta' || box.type === 'uuid') {
			freeBox(out, box);
		} else if (box.type === 'moov') {
			if (!freeMovieMetadata(out, box)) return null;
		}
	}
	return out;
}

/**
 * Removes location and other metadata from a kept original. ICC profiles stay.
 * Returns null for an unknown or incomplete structure. The caller must then
 * not keep the source bytes.
 */
export function stripImageMetadata(
	bytes: Uint8Array,
	mime: string
): Uint8Array<ArrayBuffer> | null {
	if (mime === 'image/jpeg') return stripJpeg(bytes);
	if (mime === 'image/png') return stripPng(bytes);
	if (mime === 'image/webp') return stripWebp(bytes);
	if (mime === 'image/avif') return stripAvif(bytes);
	return null;
}
