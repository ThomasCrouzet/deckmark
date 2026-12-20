import { describe, expect, it } from 'vitest';
import { stripImageMetadata } from './image-bytes';

// The E2E tests cannot see these refusals: no browser decodes the crafted
// files, so a decode failure and a refusal give the same result there.

const PRIVATE = 'GPSLatitude=48.8566 MDSH-PRIVATE';

type Part = Uint8Array | readonly number[] | string;

function concat(...parts: Part[]): Uint8Array {
	const arrays = parts.map((part) =>
		typeof part === 'string'
			? Uint8Array.from(part, (character) => character.charCodeAt(0))
			: Uint8Array.from(part)
	);
	const out = new Uint8Array(arrays.reduce((total, array) => total + array.length, 0));
	let at = 0;
	for (const array of arrays) {
		out.set(array, at);
		at += array.length;
	}
	return out;
}

const u16 = (value: number) => [value >> 8, value & 0xff];
const u32 = (value: number) => [
	value >>> 24,
	(value >> 16) & 0xff,
	(value >> 8) & 0xff,
	value & 0xff
];
const zeros = (length: number) => new Array<number>(length).fill(0);

function box(type: string, ...parts: Part[]): Uint8Array {
	const body = concat(...parts);
	return concat(u32(8 + body.length), type, body);
}

function fullBox(type: string, version: number, flags: number, ...parts: Part[]): Uint8Array {
	return box(type, [version, ...u32(flags).slice(1)], ...parts);
}

function hasPrivate(bytes: Uint8Array): boolean {
	return String.fromCharCode(...bytes).includes(PRIVATE);
}

/** The AV1 data of the primary item. A decoder is not used, so any bytes do. */
const IMAGE = Uint8Array.from({ length: 64 }, (_, index) => index + 1);
/** An Exif item payload with private text after the TIFF header. */
const EXIF = concat(u32(0), 'MM', [0, 0x2a], u32(8), zeros(6), PRIVATE);

/** One `iloc` entry: item ID, then one (offset, length) pair per extent. */
type Location = [id: number, ...extents: number[]];

interface AvifOptions {
	/** Adds an Exif item (ID 2) after the image data. */
	exif?: boolean;
	/** Extra properties in `ipco`. */
	properties?: Uint8Array[];
	/** Extra boxes at the end of `meta`. */
	meta?: Uint8Array[];
	/** Changes the `iloc` entries. */
	locations?: (entries: Location[], data: number) => Location[];
	/** Extra bytes at the end of `mdat`. */
	samples?: Uint8Array;
	/** Top-level boxes between `meta` and `mdat`. `data` is the file offset of the `mdat` body. */
	boxes?: (data: number) => Uint8Array[];
}

/**
 * A small still AVIF: `ftyp`, `meta`, the optional top-level boxes, then one
 * `mdat` with the image data, the Exif data and the sample bytes.
 */
function avif(options: AvifOptions = {}): Uint8Array {
	const head = (data: number) => {
		const items: [number, string][] = [[1, 'av01']];
		let entries: Location[] = [[1, data, IMAGE.length]];
		if (options.exif) {
			items.push([2, 'Exif']);
			entries.push([2, data + IMAGE.length, EXIF.length]);
		}
		if (options.locations) entries = options.locations(entries, data);
		const iloc = fullBox(
			'iloc',
			0,
			0,
			[0x44, 0x00],
			u16(entries.length),
			...entries.map(([id, ...extents]) =>
				concat(u16(id), u16(0), u16(extents.length / 2), ...extents.map(u32))
			)
		);
		const iinf = fullBox(
			'iinf',
			0,
			0,
			u16(items.length),
			...items.map(([id, type]) => fullBox('infe', 2, 0, u16(id), u16(0), type, [0]))
		);
		const properties = [fullBox('ispe', 0, 0, u32(16), u32(16)), ...(options.properties ?? [])];
		const ipma = fullBox(
			'ipma',
			0,
			0,
			u32(1),
			u16(1),
			[properties.length],
			properties.map((_, index) => index + 1)
		);
		const meta = fullBox(
			'meta',
			0,
			0,
			fullBox('hdlr', 0, 0, u32(0), 'pict', zeros(12), [0]),
			fullBox('pitm', 0, 0, u16(1)),
			iloc,
			iinf,
			box('iprp', box('ipco', ...properties), ipma),
			...(options.meta ?? [])
		);
		return concat(
			box('ftyp', 'avif', u32(0), 'avifmif1miaf'),
			meta,
			...(options.boxes?.(data) ?? [])
		);
	};
	// The box sizes do not depend on the offsets, so a second pass gets the real offsets.
	const data = head(0).length + 8;
	const payload = concat(IMAGE, options.exif ? EXIF : [], options.samples ?? []);
	return concat(head(data), box('mdat', payload));
}

function strip(source: Uint8Array): Uint8Array | null {
	return stripImageMetadata(source, 'image/avif');
}

function expectKept(source: Uint8Array): Uint8Array {
	const out = strip(source);
	expect(out).not.toBeNull();
	expect(out!.length).toBe(source.length);
	expect(hasPrivate(out!)).toBe(false);
	return out!;
}

function expectRefused(source: Uint8Array): void {
	expect(hasPrivate(source)).toBe(true);
	expect(strip(source)).toBeNull();
}

describe('AVIF allow list', () => {
	it('keeps a still AVIF and replaces its Exif item with an empty Exif block', () => {
		const source = avif({ exif: true });
		expect(hasPrivate(source)).toBe(true);
		const out = expectKept(source);
		const data = out.length - IMAGE.length - EXIF.length;
		expect(out.subarray(data, data + IMAGE.length)).toEqual(IMAGE);
	});

	it('refuses two location entries for its Exif item', () => {
		const source = avif({
			exif: true,
			locations: (entries, data) => [...entries, [2, data + IMAGE.length, 18]]
		});
		expectRefused(source);
	});

	it('refuses a second item property box', () => {
		const source = avif({
			meta: [box('iprp', box('ipco', box('uuid', zeros(16), PRIVATE)))]
		});
		expectRefused(source);
	});

	describe('data references', () => {
		const dinf = (...entries: Part[]) => box('dinf', fullBox('dref', 0, 0, u32(1), ...entries));

		it('keeps one self-contained url entry', () => {
			expectKept(avif({ exif: true, meta: [dinf(fullBox('url ', 0, 1))] }));
		});

		it('refuses entries that do not parse', () => {
			// A box size larger than the dref box: the entry list does not parse.
			expectRefused(avif({ meta: [dinf(u32(0x7fffffff), 'url ', PRIVATE)] }));
		});

		it('refuses an entry count that does not agree with the entries', () => {
			const dref = fullBox('dref', 0, 0, u32(7), fullBox('url ', 0, 1));
			expect(strip(avif({ meta: [box('dinf', dref)] }))).toBeNull();
		});
	});

	describe('pixel information', () => {
		it('keeps a version 0 pixi box', () => {
			expectKept(avif({ exif: true, properties: [fullBox('pixi', 0, 0, [3, 8, 8, 8])] }));
		});

		it('refuses a pixi box of another version', () => {
			expectRefused(avif({ properties: [fullBox('pixi', 1, 0, [3, 8, 8, 8], PRIVATE)] }));
		});
	});
});
