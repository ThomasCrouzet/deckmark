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

/** The bytes of one AV1 sample of a sequence track. */
const SAMPLE = Uint8Array.from({ length: 32 }, (_, index) => 0xa0 + index);

/** The fields of an `av01` sample entry as encoders write them, for a 16 x 16 picture. */
const SAMPLE_ENTRY = concat(
	zeros(6),
	u16(1),
	zeros(16),
	u16(16),
	u16(16),
	u32(0x480000),
	u32(0x480000),
	zeros(4),
	u16(1),
	zeros(32),
	u16(0x18),
	[0xff, 0xff]
);

/** The version of the movie, track and media headers, and the byte of their times. */
interface Header {
	version: 0 | 1;
	time: number;
}

const HEADER: Header = { version: 0, time: 0 };

/** The creation and the modification time: 32 bits each in version 0, 64 bits in version 1. */
const times = ({ version, time }: Header) => new Array<number>(version === 0 ? 8 : 16).fill(time);

interface TrackOptions {
	id: number;
	/** The file offset and the length of the one sample. */
	sample: [offset: number, length: number];
	tref?: Uint8Array;
	entry?: Uint8Array;
	header?: Header;
}

/** A picture track with one `av01` sample in one chunk. */
function track(options: TrackOptions) {
	const { id, sample, tref, entry = SAMPLE_ENTRY, header = HEADER } = options;
	const [offset, length] = sample;
	const v1 = header.version === 1;
	return box(
		'trak',
		fullBox('tkhd', header.version, 1, times(header), u32(id), zeros(v1 ? 72 : 68)),
		tref ?? [],
		box(
			'mdia',
			fullBox('mdhd', header.version, 0, times(header), zeros(v1 ? 16 : 12)),
			fullBox('hdlr', 0, 0, u32(0), 'pict', zeros(12), [0]),
			box(
				'minf',
				fullBox('vmhd', 0, 1, zeros(8)),
				box(
					'stbl',
					fullBox('stsd', 0, 0, u32(1), box('av01', entry)),
					fullBox('stts', 0, 0, u32(1), u32(1), u32(1)),
					fullBox('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1)),
					fullBox('stsz', 0, 0, u32(0), u32(1), u32(length)),
					fullBox('stco', 0, 0, u32(1), u32(offset))
				)
			)
		)
	);
}

function movie(children: Uint8Array[], header = HEADER): Uint8Array {
	const rest = zeros(header.version === 1 ? 92 : 88);
	return box('moov', fullBox('mvhd', header.version, 0, times(header), rest), ...children);
}

/** An AVIF sequence: a still item and a movie whose tracks use the bytes of SAMPLE. */
function sequence(tracks: (sample: [number, number]) => Uint8Array[], exif = false): Uint8Array {
	return avif({
		exif,
		samples: SAMPLE,
		boxes: (data) => [
			movie(tracks([data + IMAGE.length + (exif ? EXIF.length : 0), SAMPLE.length]))
		]
	});
}

/** The position of the first `text` in `bytes`. */
function find(bytes: Uint8Array, text: string): number {
	return String.fromCharCode(...bytes).indexOf(text);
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

	describe('auxiliary types', () => {
		it.each([
			'urn:mpeg:mpegB:cicp:systems:auxiliary:alpha',
			'urn:mpeg:hevc:2015:auxid:1',
			'urn:mpeg:mpegB:cicp:systems:auxiliary:depth',
			'urn:mpeg:hevc:2015:auxid:2'
		])('keeps the auxiliary type %s', (urn) => {
			expectKept(avif({ exif: true, properties: [fullBox('auxC', 0, 0, urn, [0])] }));
		});

		it('refuses an auxiliary type with free text', () => {
			expectRefused(avif({ properties: [fullBox('auxC', 0, 0, PRIVATE, [0])] }));
		});
	});

	describe('sequence tracks', () => {
		it('keeps a sequence with an alpha track and its samples', () => {
			const source = sequence(
				(sample) => [
					track({ id: 1, sample }),
					track({ id: 2, sample, tref: box('tref', box('auxl', u32(1))) })
				],
				true
			);
			const out = expectKept(source);
			expect(out.subarray(out.length - SAMPLE.length)).toEqual(SAMPLE);
		});

		it('writes the template values in the reserved fields of an av01 sample entry', () => {
			const entry = SAMPLE_ENTRY.slice();
			// All fields except the data reference index, the size, the name and the depth.
			for (const [start, end] of [
				[0, 6],
				[8, 24],
				[28, 42],
				[76, 78]
			] as const)
				entry.fill(0x55, start, end);
			const source = sequence((sample) => [track({ id: 1, sample, entry })]);
			const out = strip(source);
			expect(out).not.toBeNull();
			const at = find(source, 'stsd') + 4 + 8 + 8;
			expect(out!.subarray(at, at + SAMPLE_ENTRY.length)).toEqual(SAMPLE_ENTRY);
		});

		it('refuses a track reference to a track that does not exist', () => {
			const tref = box('tref', box('auxl', u32(1), PRIVATE));
			expectRefused(sequence((sample) => [track({ id: 1, sample, tref })]));
		});
	});

	describe('Exif item overlap', () => {
		it('refuses an Exif item in the samples of a track that comes after the meta box', () => {
			const source = avif({
				exif: true,
				boxes: (data) => [movie([track({ id: 1, sample: [data + IMAGE.length, EXIF.length] })])]
			});
			expectRefused(source);
		});
	});

	describe('fragmented sequences', () => {
		it('refuses a movie extends box in moov', () => {
			const mvex = box('mvex', fullBox('trex', 0, 0, u32(1), u32(1), zeros(12)));
			const source = sequence((sample) => [track({ id: 1, sample }), mvex]);
			expect(strip(source)).toBeNull();
		});

		it('refuses a top-level movie fragment box', () => {
			const moof = box('moof', fullBox('mfhd', 0, 0, u32(1)));
			const source = avif({ boxes: () => [moof] });
			expect(strip(source)).toBeNull();
		});
	});

	describe('sequence header times', () => {
		it.each([0, 1] as const)('clears the times of version %i headers', (version) => {
			const header: Header = { version, time: 0xde };
			const source = avif({
				samples: SAMPLE,
				boxes: (data) => [
					movie([track({ id: 1, sample: [data + IMAGE.length, SAMPLE.length], header })], header)
				]
			});
			const out = strip(source);
			expect(out).not.toBeNull();
			// Only the times change: the image data and the samples fill the mdat box.
			const expected = source.slice();
			for (const type of ['mvhd', 'tkhd', 'mdhd']) {
				const at = find(source, type) + 8;
				expected.fill(0, at, at + times(header).length);
			}
			expect(out).toEqual(expected);
		});
	});
});
