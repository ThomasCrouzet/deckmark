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
 * Finds the end of the image data: the byte after the first EOI marker that
 * follows the scan data at `start`. Returns null when there is no EOI, or when
 * an application segment comes after the first scan.
 */
function jpegImageEnd(bytes: Uint8Array, start: number): number | null {
	let at = start;
	for (;;) {
		const next = bytes.indexOf(0xff, at);
		if (next < 0 || next + 1 >= bytes.length) return null;
		const marker = bytes[next + 1]!;
		// A stuffed 0xFF, a fill byte or a restart marker is part of the scan data.
		if (marker === 0x00 || marker === 0xff || (marker >= 0xd0 && marker <= 0xd7)) {
			at = next + 1;
			continue;
		}
		if (marker === 0xd9) return next + 2;
		if (marker >= 0xe0 && marker <= 0xef) return null;
		// A table or a next scan of a progressive JPEG.
		if (next + 4 > bytes.length) return null;
		const length = (bytes[next + 2]! << 8) | bytes[next + 3]!;
		if (length < 2 || next + 2 + length > bytes.length) return null;
		at = next + 2 + length;
	}
}

/** True for a JFIF APP0 segment: `JFIF\0` and the 9 bytes of the header. */
function isJfifSegment(bytes: Uint8Array, segment: JpegSegment): boolean {
	return (
		segment.marker === 0xe0 &&
		segment.end - segment.start >= 18 &&
		ascii(bytes, segment.start + 4, 5) === 'JFIF\0'
	);
}

/**
 * A JFIF APP0 segment without its thumbnail: the same header, a thumbnail
 * size of 0x0 and a length of 16.
 */
function jfifWithoutThumbnail(bytes: Uint8Array, segment: JpegSegment): Uint8Array {
	const out = new Uint8Array(18);
	out.set(bytes.subarray(segment.start, segment.start + 16));
	out[2] = 0;
	out[3] = 16;
	return out;
}

/**
 * True for a segment that a kept JPEG keeps: all segments that are not
 * application segments, JFIF (APP0), the ICC profile (APP2) and the Adobe
 * color transform (APP14). Other APP2 blocks (for example the MPF index of a
 * second image) and maker blocks can hold a position. A JFXX APP0 segment
 * holds a thumbnail, which can be a complete JPEG with its own Exif block.
 */
function keptJpegSegment(bytes: Uint8Array, segment: JpegSegment): boolean {
	const { marker } = segment;
	if (marker < 0xe0 || marker > 0xef) return true;
	if (marker === 0xe0) return isJfifSegment(bytes, segment);
	if (marker === 0xee) return true;
	return marker === 0xe2 && ascii(bytes, segment.start + 4, 12) === 'ICC_PROFILE\0';
}

/**
 * Removes Exif, XMP, IPTC and other application data from a JPEG, and all
 * bytes after the end of the image (for example the second image of an MPO
 * file). An orientation other than 1 stays as a minimal Exif segment, so the
 * image does not turn.
 */
function stripJpeg(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
	const segments = jpegSegments(bytes);
	if (!segments) return null;
	const end = jpegImageEnd(bytes, segments.at(-1)!.end);
	if (end === null) return null;
	const orientation = jpegOrientation(bytes);
	const parts: Uint8Array[] = [bytes.subarray(0, 2)];
	let inserted = orientation === 1;
	for (const segment of segments) {
		if (keptJpegSegment(bytes, segment)) {
			// The Exif segment goes after a JFIF APP0 segment, before all others.
			if (!inserted && segment.marker !== 0xe0) {
				parts.push(orientationApp1(orientation));
				inserted = true;
			}
			// The RGB thumbnail of a JFIF segment does not stay.
			parts.push(
				segment.marker === 0xe0
					? jfifWithoutThumbnail(bytes, segment)
					: bytes.subarray(segment.start, segment.end)
			);
		}
	}
	parts.push(bytes.subarray(segments.at(-1)!.end, end));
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
