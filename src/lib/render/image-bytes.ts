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

interface ByteRange {
	start: number;
	end: number;
}

interface ItemLocation {
	/** 0: offsets in the file, 1: offsets in the `idat` box, 2: offsets in other items. */
	method: number;
	reference: number;
	extents: { offset: number; length: number }[];
}

/** Reads all entries of an `iloc` box. Null for an unknown entry or an item ID that comes twice. */
function itemLocations(bytes: Uint8Array, iloc: IsoBox): Map<number, ItemLocation> | null {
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
	const found = new Map<number, ItemLocation>();
	for (let index = 0; index < count; index++) {
		const id = version < 2 ? u16() : read(4);
		const method = version === 0 ? 0 : u16();
		const reference = u16();
		const base = read(baseSize);
		const extentCount = u16();
		if (id === null || method === null || reference === null || base === null) return null;
		if (extentCount === null || found.has(id)) return null;
		const extents: ItemLocation['extents'] = [];
		for (let extent = 0; extent < extentCount; extent++) {
			if (indexSize && read(indexSize) === null) return null;
			const offset = read(offsetSize);
			const length = read(lengthSize);
			if (offset === null || length === null) return null;
			extents.push({ offset: base + offset, length });
		}
		found.set(id, { method: method & 15, reference, extents });
	}
	// Bytes after the last entry could hold any data.
	return at === iloc.end ? found : null;
}

/** Item types whose data a decoder needs. An alpha or depth item is an `av01` item. */
const IMAGE_ITEMS = new Set(['av01', 'grid', 'iovl']);

/** The URNs of alpha and depth planes in HEIF and in MIAF (AVIF). */
const AUXILIARY_TYPES = new Set([
	'urn:mpeg:mpegB:cicp:systems:auxiliary:alpha',
	'urn:mpeg:mpegB:cicp:systems:auxiliary:depth',
	'urn:mpeg:hevc:2015:auxid:1',
	'urn:mpeg:hevc:2015:auxid:2'
]);

/** Item properties with a fixed box size. */
const PROPERTY_SIZES: Record<string, number> = {
	ispe: 20,
	irot: 9,
	imir: 9,
	pasp: 16,
	clap: 40,
	a1op: 9,
	lsel: 10,
	clli: 12,
	mdcv: 32,
	btrt: 20,
	ccst: 16,
	fiel: 10
};

/** Child box rules: a handler, or null for a box that stays as it is. */
type BoxRules = Record<string, ((box: IsoBox) => boolean) | null>;

/** A full box whose size is `sizes[version]`. */
function versionSize(bytes: Uint8Array, box: IsoBox, sizes: readonly number[]): boolean {
	return box.body < box.end && box.end - box.start === sizes[bytes[box.body]!];
}

/**
 * A movie, track or media header box whose size is `sizes[version]`. Its
 * creation and modification times (32 bits each in version 0, 64 bits each
 * in version 1) become zero. The other fields stay.
 */
function timedHeader(bytes: Uint8Array, box: IsoBox, sizes: readonly number[]): boolean {
	if (!versionSize(bytes, box, sizes)) return false;
	bytes.fill(0, box.body + 4, box.body + (bytes[box.body] === 1 ? 20 : 12));
	return true;
}

/**
 * A full box with a 32-bit entry count after `skip` bytes, then exactly that
 * count of entries of `size` bytes.
 */
function exactTable(bytes: Uint8Array, box: IsoBox, size: number, skip = 0): boolean {
	const count = box.body + 4 + skip;
	return count + 4 <= box.end && count + 4 + u32be(bytes, count) * size === box.end;
}

/** Brands of AVIF, HEIF, MIAF and ISO BMFF files. Other compatible brands become zero bytes. */
const KNOWN_BRANDS = new Set([
	'avif',
	'avis',
	'avio',
	'av01',
	'mif1',
	'mif2',
	'mif3',
	'msf1',
	'miaf',
	'MA1A',
	'MA1B',
	'MiPr',
	'MiAn',
	'MiAC',
	'MiCm',
	'MiHA',
	'MiHB',
	'MiHE',
	'tmap',
	'isom',
	'iso2',
	'iso3',
	'iso4',
	'iso5',
	'iso6',
	'iso7',
	'iso8',
	'iso9',
	'mp41',
	'mp42'
]);

/**
 * Writes the `ftyp` box again: a known major brand, a minor version of 0 and
 * the known compatible brands. False for an unknown major brand.
 */
function fileType(bytes: Uint8Array, ftyp: IsoBox): boolean {
	if (ftyp.body + 8 > ftyp.end || (ftyp.end - ftyp.body) % 4 !== 0) return false;
	if (!KNOWN_BRANDS.has(ascii(bytes, ftyp.body, 4))) return false;
	bytes.fill(0, ftyp.body + 4, ftyp.body + 8);
	for (let at = ftyp.body + 8; at < ftyp.end; at += 4)
		if (!KNOWN_BRANDS.has(ascii(bytes, at, 4))) bytes.fill(0, at, at + 4);
	return true;
}

/**
 * Walks the child boxes from `start` to `end`. A box without a rule becomes a
 * `free` box of the same size with zero bytes. A box type that comes twice
 * gives false, except the types in `repeated`.
 */
function allowedChildren(
	bytes: Uint8Array,
	start: number,
	end: number,
	rules: BoxRules,
	repeated: readonly string[] = []
): boolean {
	const boxes = isoBoxes(bytes, start, end);
	if (!boxes) return false;
	const seen = new Set<string>();
	for (const box of boxes) {
		// A size of 0 ("to the end of the file") is only valid for a top-level box.
		if (u32be(bytes, box.start) === 0) return false;
		const rule = Object.hasOwn(rules, box.type) ? rules[box.type] : undefined;
		if (rule === undefined) {
			freeBox(bytes, box);
			continue;
		}
		if (seen.has(box.type) && !repeated.includes(box.type)) return false;
		seen.add(box.type);
		if (rule && !rule(box)) return false;
	}
	return true;
}

/** Replaces each byte of the text strings in a range with `_`. The 0 terminators stay. */
function blankText(bytes: Uint8Array, start: number, end: number): void {
	for (let at = start; at < end; at++) if (bytes[at] !== 0) bytes[at] = 0x5f;
}

/** Checks the handler type of an `hdlr` box and blanks its name. */
function handler(bytes: Uint8Array, box: IsoBox, types: readonly string[]): boolean {
	// Full box header, pre-defined, handler type, three reserved words, then the name.
	const name = box.body + 24;
	if (name > box.end || !types.includes(ascii(bytes, box.body + 8, 4))) return false;
	blankText(bytes, name, box.end);
	return true;
}

/** A property with a fixed size must have that size. */
function fixedSize(box: IsoBox): boolean {
	return box.end - box.start === PROPERTY_SIZES[box.type];
}

/** `colr`: an `nclx` box of 19 bytes or an ICC profile stay. Other types become `free`. */
function colorBox(bytes: Uint8Array, box: IsoBox): boolean {
	const type = box.body + 4 <= box.end ? ascii(bytes, box.body, 4) : '';
	if (type === 'nclx') return box.end - box.start === 19;
	if (type !== 'rICC' && type !== 'prof') freeBox(bytes, box);
	return true;
}

/**
 * A data reference box: only `url ` entries with the self-contained flag and no
 * location. Entries that do not parse or do not agree with the entry count give false.
 */
function dataReferences(bytes: Uint8Array, dinf: IsoBox): boolean {
	return allowedChildren(bytes, dinf.body, dinf.end, {
		dref: (dref) => {
			if (dref.body + 8 > dref.end) return false;
			const entries = isoBoxes(bytes, dref.body + 8, dref.end);
			return (
				entries !== null &&
				entries.length === u32be(bytes, dref.body + 4) &&
				entries.every(
					(entry) =>
						entry.type === 'url ' &&
						entry.end - entry.start === 12 &&
						(bytes[entry.body + 3]! & 1) === 1
				)
			);
		}
	});
}

interface AvifState {
	bytes: Uint8Array;
	/** The top-level `mdat` boxes. */
	mdats: IsoBox[];
	idat?: IsoBox;
	/** Ranges that a decoder needs: image item data and samples. */
	kept: ByteRange[];
	/** Ranges of Exif items: they become an empty Exif block. */
	exif: ByteRange[][];
	/** Ranges of items that are not image items: they become zero bytes. */
	cleared: ByteRange[];
	/** The track IDs of the `tkhd` boxes. */
	tracks: number[];
	/** The track IDs in the `tref` boxes. */
	trackReferences: number[];
}

/** True when the range is fully in the body of one of the boxes. */
function inside(range: ByteRange, boxes: IsoBox[]): boolean {
	return boxes.some((box) => box.body <= range.start && range.end <= box.end);
}

/**
 * Reads the `meta` box of an AVIF file with an allow list of boxes and item
 * types. The data of `av01`, `grid` and `iovl` items is kept. The data of all
 * other items will become zero bytes (an Exif item an empty Exif block).
 * Returns false for an unknown structure.
 */
function allowedMeta(state: AvifState, meta: IsoBox): boolean {
	const { bytes } = state;
	// `meta` is a full box: version 0 and flags first.
	if (meta.body + 4 > meta.end || bytes[meta.body] !== 0) return false;
	const types = new Map<number, string>();
	let iloc: IsoBox | undefined;
	let hasHandler = false;
	const infe = (entry: IsoBox) => {
		const version = bytes[entry.body]!;
		// Versions 0 and 1 have no item type.
		if (version < 2) return false;
		const idSize = version === 2 ? 2 : 4;
		const typeAt = entry.body + 4 + idSize + 2;
		if (typeAt + 4 > entry.end) return false;
		const id =
			idSize === 2
				? (bytes[entry.body + 4]! << 8) | bytes[entry.body + 5]!
				: u32be(bytes, entry.body + 4);
		if (types.has(id)) return false;
		types.set(id, ascii(bytes, typeAt, 4));
		// The item name, a content type or a URI type.
		blankText(bytes, typeAt + 4, entry.end);
		return true;
	};
	const references = (iref: IsoBox) => {
		const idSize = bytes[iref.body] === 0 ? 2 : 4;
		// From item ID, reference count, then the item IDs.
		const exact = (box: IsoBox) => {
			const countAt = box.body + idSize;
			if (countAt + 2 > box.end) return false;
			const count = (bytes[countAt]! << 8) | bytes[countAt + 1]!;
			return countAt + 2 + count * idSize === box.end;
		};
		const kinds = ['dimg', 'auxl', 'thmb', 'cdsc', 'prem'];
		const rules = Object.fromEntries(kinds.map((kind) => [kind, exact]));
		return allowedChildren(bytes, iref.body + 4, iref.end, rules, kinds);
	};
	const properties = (ipco: IsoBox) => {
		const rules: BoxRules = {
			// Version 0: channel count, then one bit depth per channel. Other versions give false.
			pixi: (box) =>
				box.body + 5 <= box.end &&
				bytes[box.body] === 0 &&
				box.body + 5 + bytes[box.body + 4]! === box.end,
			av1C: null,
			// The URN of the auxiliary type ends the box. Only known URNs stay.
			auxC: (box) =>
				box.body + 5 <= box.end &&
				bytes[box.end - 1] === 0 &&
				AUXILIARY_TYPES.has(ascii(bytes, box.body + 4, box.end - box.body - 5)),
			a1lx: (box) =>
				box.body < box.end && box.end - box.start === ((bytes[box.body]! & 1) === 0 ? 15 : 21),
			colr: (box) => colorBox(bytes, box)
		};
		for (const type of ['ispe', 'irot', 'imir', 'pasp', 'clap', 'a1op', 'lsel', 'clli', 'mdcv'])
			rules[type] = fixedSize;
		return allowedChildren(bytes, ipco.body, ipco.end, rules, Object.keys(rules));
	};
	const groups = (grpl: IsoBox) =>
		allowedChildren(
			bytes,
			grpl.body,
			grpl.end,
			{ altr: (box) => exactTable(bytes, box, 4, 4), ster: (box) => exactTable(bytes, box, 4, 4) },
			['altr', 'ster']
		);
	// Version 0 and 1: 16 or 32 bit item IDs. Flag 1: 15 bit property indexes.
	const associations = (ipma: IsoBox) => {
		if (ipma.body + 8 > ipma.end) return false;
		const idSize = bytes[ipma.body] === 0 ? 2 : 4;
		const indexSize = (bytes[ipma.body + 3]! & 1) === 1 ? 2 : 1;
		let at = ipma.body + 8;
		for (let entry = u32be(bytes, ipma.body + 4); entry > 0; entry--) {
			if (at + idSize + 1 > ipma.end) return false;
			at += idSize + 1 + bytes[at + idSize]! * indexSize;
		}
		return at === ipma.end;
	};
	const ok = allowedChildren(bytes, meta.body + 4, meta.end, {
		hdlr: (box) => (hasHandler = handler(bytes, box, ['pict'])),
		pitm: (box) => versionSize(bytes, box, [14, 16]),
		iloc: (box) => {
			iloc = box;
			return true;
		},
		iinf: (box) => {
			if (box.body + 4 > box.end) return false;
			const first = box.body + 4 + (bytes[box.body] === 0 ? 2 : 4);
			return allowedChildren(bytes, first, box.end, { infe }, ['infe']);
		},
		iref: (box) => box.body + 4 <= box.end && references(box),
		iprp: (box) =>
			allowedChildren(bytes, box.body, box.end, { ipco: properties, ipma: associations }, ['ipma']),
		idat: (box) => {
			state.idat = box;
			return true;
		},
		dinf: (box) => dataReferences(bytes, box),
		grpl: groups
	});
	if (!ok || !hasHandler) return false;
	if (types.size === 0) return true;
	if (!iloc) return false;
	const locations = itemLocations(bytes, iloc);
	if (!locations) return false;
	for (const [id, location] of locations) {
		// Data in another file, in other items, or "to the end": not supported.
		if (location.reference !== 0 || location.method > 1) return false;
		if (location.extents.some((extent) => extent.length === 0)) return false;
		const base = location.method === 1 ? state.idat?.body : 0;
		if (base === undefined) return false;
		const regions = location.method === 1 ? [state.idat!] : state.mdats;
		const ranges = location.extents.map((extent) => ({
			start: base + extent.offset,
			end: base + extent.offset + extent.length
		}));
		// A range outside the data boxes would be in the box tree or after the file end.
		if (!ranges.every((range) => inside(range, regions))) return false;
		const type = types.get(id);
		if (type && IMAGE_ITEMS.has(type)) {
			if (type === 'grid' && !gridSize(bytes, ranges)) return false;
			state.kept.push(...ranges);
			continue;
		}
		state.cleared.push(...ranges);
		if (type !== 'Exif') continue;
		// An Exif item must have room for the empty Exif block.
		const length = ranges.reduce((total, range) => total + range.end - range.start, 0);
		if (length < EMPTY_EXIF_ITEM.length) return false;
		state.exif.push(ranges);
	}
	// An item that is not an image item and has no location has data that cannot be found.
	for (const [id, type] of types) if (!IMAGE_ITEMS.has(type) && !locations.has(id)) return false;
	return true;
}

/** A `grid` item has exactly 8 or 12 bytes: version, flags, rows, columns and the output size. */
function gridSize(bytes: Uint8Array, ranges: ByteRange[]): boolean {
	const first = ranges[0];
	if (!first || first.end - first.start < 2) return false;
	const length = ranges.reduce((total, range) => total + range.end - range.start, 0);
	return length === ((bytes[first.start + 1]! & 1) === 0 ? 8 : 12);
}

/** Reads a table of `count` unsigned values of `size` bytes after a full box header and a count. */
function boxTable(bytes: Uint8Array, box: IsoBox, size: number, skip = 0): number[] | null {
	const start = box.body + 4 + skip;
	if (start + 4 > box.end) return null;
	const count = u32be(bytes, start);
	if (start + 4 + count * size > box.end) return null;
	const values: number[] = [];
	for (let index = 0; index < count; index++) {
		const value = uintBe(bytes, start + 4 + index * size, size);
		if (value === null) return null;
		values.push(value);
	}
	return values;
}

/**
 * Adds the byte ranges of the samples of a track to the kept ranges, from its
 * `stsc`, `stsz` and `stco` or `co64` boxes. False for an unknown table or a
 * sample outside the `mdat` boxes.
 */
function keptSamples(state: AvifState, stbl: Map<string, IsoBox>): boolean {
	const { bytes } = state;
	const stsz = stbl.get('stsz');
	const stsc = stbl.get('stsc');
	const chunkBox = stbl.get('stco') ?? stbl.get('co64');
	if (!stsz || !stsc || !chunkBox || (stbl.has('stco') && stbl.has('co64'))) return false;
	if (stsz.body + 12 > stsz.end) return false;
	const sampleSize = u32be(bytes, stsz.body + 4);
	const sampleCount = u32be(bytes, stsz.body + 8);
	const sizes = sampleSize === 0 ? boxTable(bytes, stsz, 4, 4) : [];
	if (!sizes || (sampleSize === 0 && sizes.length !== sampleCount)) return false;
	const chunks = boxTable(bytes, chunkBox, chunkBox.type === 'co64' ? 8 : 4);
	if (!chunks || stsc.body + 8 > stsc.end) return false;
	// Each stsc entry has three values: first chunk, samples per chunk, sample description.
	const entries = u32be(bytes, stsc.body + 4);
	if (stsc.body + 8 + entries * 12 > stsc.end) return false;
	const runs: number[] = [];
	for (let index = 0; index < entries * 3; index++)
		runs.push(u32be(bytes, stsc.body + 8 + index * 4));
	let sample = 0;
	let run = 0;
	for (let chunk = 1; chunk <= chunks.length; chunk++) {
		while (run + 3 < runs.length && runs[run + 3]! <= chunk) run += 3;
		const perChunk = runs[run + 1] ?? 0;
		if (sample + perChunk > sampleCount) return false;
		let length = 0;
		if (sampleSize !== 0) length = perChunk * sampleSize;
		else for (let index = 0; index < perChunk; index++) length += sizes[sample + index]!;
		sample += perChunk;
		const start = chunks[chunk - 1]!;
		const range = { start, end: start + length };
		if (!inside(range, state.mdats)) return false;
		state.kept.push(range);
	}
	return true;
}

/** The template values from the resolution to the end of the compressor name. */
const SAMPLE_ENTRY_MIDDLE = (() => {
	const fields = new Uint8Array(46);
	fields.set([0, 0x48, 0, 0, 0, 0x48, 0, 0], 0);
	fields.set([0, 1], 12);
	return fields;
})();

/**
 * Reads a `trak` box with an allow list. A track that does not hold pictures
 * becomes a `free` box. A picture track must have `av01` sample entries.
 */
function allowedTrack(state: AvifState, trak: IsoBox): boolean {
	const { bytes } = state;
	const mdia = (isoBoxes(bytes, trak.body, trak.end) ?? []).find((box) => box.type === 'mdia');
	const hdlr =
		mdia && (isoBoxes(bytes, mdia.body, mdia.end) ?? []).find((box) => box.type === 'hdlr');
	const kind = hdlr && hdlr.body + 12 <= hdlr.end ? ascii(bytes, hdlr.body + 8, 4) : '';
	if (!['pict', 'auxv', 'vide'].includes(kind)) {
		freeBox(bytes, trak);
		return true;
	}
	const tables = new Map<string, IsoBox>();
	const sampleEntry = (entry: IsoBox) => {
		// Sample entry (8 bytes) and visual sample entry (70 bytes) fields, then the boxes.
		if (entry.body + 78 > entry.end) return false;
		// The reserved and pre-defined fields, the resolution, the frame count and the
		// compressor name get their template values. The data reference index, the
		// size and the depth stay.
		bytes.fill(0, entry.body, entry.body + 6);
		bytes.fill(0, entry.body + 8, entry.body + 24);
		bytes.set(SAMPLE_ENTRY_MIDDLE, entry.body + 28);
		bytes.set([0xff, 0xff], entry.body + 76);
		const rules: BoxRules = { av1C: null, colr: (box) => colorBox(bytes, box) };
		for (const type of ['pasp', 'clap', 'btrt', 'ccst', 'fiel', 'clli', 'mdcv'])
			rules[type] = fixedSize;
		return allowedChildren(bytes, entry.body + 78, entry.end, rules);
	};
	const table = (box: IsoBox) => {
		tables.set(box.type, box);
		return true;
	};
	const stbl = (box: IsoBox) =>
		allowedChildren(bytes, box.body, box.end, {
			stsd: (stsd) =>
				stsd.body + 8 <= stsd.end &&
				(isoBoxes(bytes, stsd.body + 8, stsd.end) ?? []).every((entry) => entry.type === 'av01') &&
				allowedChildren(bytes, stsd.body + 8, stsd.end, { av01: sampleEntry }, ['av01']),
			stts: (stts) => exactTable(bytes, stts, 8),
			stss: (stss) => exactTable(bytes, stss, 4),
			ctts: (ctts) => exactTable(bytes, ctts, 8),
			stsc: (stsc) => exactTable(bytes, stsc, 12) && table(stsc),
			stsz: (stsz) =>
				stsz.body + 12 <= stsz.end &&
				(u32be(bytes, stsz.body + 4) === 0
					? exactTable(bytes, stsz, 4, 4)
					: stsz.body + 12 === stsz.end) &&
				table(stsz),
			stco: (stco) => exactTable(bytes, stco, 4) && table(stco),
			co64: (co64) => exactTable(bytes, co64, 8) && table(co64)
		});
	const ok = allowedChildren(bytes, trak.body, trak.end, {
		tkhd: (tkhd) => {
			if (!timedHeader(bytes, tkhd, [92, 104])) return false;
			state.tracks.push(u32be(bytes, tkhd.body + (bytes[tkhd.body] === 0 ? 12 : 20)));
			return true;
		},
		tref: (tref) => {
			// Track ID lists. Each ID must be the ID of a track in the file.
			const ids = (box: IsoBox) => {
				if (box.body === box.end || (box.end - box.body) % 4 !== 0) return false;
				for (let at = box.body; at < box.end; at += 4) state.trackReferences.push(u32be(bytes, at));
				return true;
			};
			return allowedChildren(bytes, tref.body, tref.end, { auxl: ids, prem: ids, cdsc: ids });
		},
		edts: (edts) =>
			allowedChildren(bytes, edts.body, edts.end, {
				elst: (elst) => exactTable(bytes, elst, bytes[elst.body] === 1 ? 20 : 12)
			}),
		mdia: (box) =>
			allowedChildren(bytes, box.body, box.end, {
				mdhd: (mdhd) => timedHeader(bytes, mdhd, [32, 44]),
				hdlr: (hdlrBox) => handler(bytes, hdlrBox, ['pict', 'auxv', 'vide']),
				minf: (minf) =>
					allowedChildren(bytes, minf.body, minf.end, {
						vmhd: (vmhd) => vmhd.end - vmhd.start === 20,
						dinf: (dinf) => dataReferences(bytes, dinf),
						stbl
					})
			})
	});
	return ok && keptSamples(state, tables);
}

/**
 * Removes metadata from an AVIF file (still image or sequence) with an allow
 * list, without a move of any byte. Each box that is not on the list becomes a
 * `free` box of the same size with zero bytes. The item names and handler
 * names are blanked. In the `mdat` and `idat` boxes, only the data of the image
 * items and the samples of the picture tracks stay; all other bytes become
 * zero (an Exif item becomes an empty Exif block). All offsets stay the same.
 * Returns null for an unknown structure.
 */
function stripAvif(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
	const out = new Uint8Array(bytes);
	const boxes = isoBoxes(out, 0, out.length);
	if (!boxes || boxes[0]?.type !== 'ftyp') return null;
	const state: AvifState = {
		bytes: out,
		mdats: boxes.filter((box) => box.type === 'mdat'),
		kept: [],
		exif: [],
		cleared: [],
		tracks: [],
		trackReferences: []
	};
	let meta = false;
	let moov = false;
	for (const box of boxes) {
		if (box.type === 'mdat') continue;
		// A fragmented sequence has its sample tables in `moof` boxes. They are not
		// read, so all frame data would become zero bytes.
		if (box.type === 'moof') return null;
		if (box.type === 'ftyp') {
			if (box !== boxes[0] || !fileType(out, box)) return null;
			continue;
		}
		if (box.type === 'meta' && !meta) {
			if (!allowedMeta(state, box)) return null;
			meta = true;
		} else if (box.type === 'moov') {
			if (moov) return null;
			moov = true;
			const ok = allowedChildren(
				out,
				box.body,
				box.end,
				{
					mvhd: (mvhd) => timedHeader(out, mvhd, [108, 120]),
					// The movie of a fragmented sequence.
					mvex: () => false,
					trak: (trak) => allowedTrack(state, trak)
				},
				['trak']
			);
			if (!ok || !state.trackReferences.every((id) => state.tracks.includes(id))) return null;
		} else {
			// `free`, `skip`, `uuid`, `udta`, a second `meta` and all unknown boxes.
			freeBox(out, box);
		}
	}
	// A cleared range must not be in the data of an image item or in a sample. The
	// check comes after the last box, because a `moov` box can follow the `meta` box.
	const overlaps = state.cleared.some((range) =>
		state.kept.some((keep) => range.start < keep.end && keep.start < range.end)
	);
	if (overlaps) return null;
	// All bytes of the data boxes that no image item and no sample uses become zero.
	const kept = [...state.kept].sort((left, right) => left.start - right.start);
	for (const box of state.idat ? [...state.mdats, state.idat] : state.mdats) {
		let at = box.body;
		for (const range of kept) {
			if (range.end <= at || range.start >= box.end) continue;
			if (range.start > at) out.fill(0, at, range.start);
			at = Math.max(at, range.end);
		}
		if (at < box.end) out.fill(0, at, box.end);
	}
	// A valid empty Exif block: a reader that parses it finds no tag.
	for (const ranges of state.exif) {
		let at = 0;
		for (const range of ranges)
			for (let byte = range.start; byte < range.end && at < EMPTY_EXIF_ITEM.length; byte++)
				out[byte] = EMPTY_EXIF_ITEM[at++]!;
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
