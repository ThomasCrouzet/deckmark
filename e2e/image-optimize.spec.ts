import { readFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import {
	blockPreferenceStorage,
	createFirstFile,
	openPalette,
	resetAppState,
	switchToSource,
	writeSourceContent
} from './helpers';
import { createPresentation } from './presentation-helpers';

// Image optimization at import. A new image that a user brings into a document
// is resized and recompressed; the source file is only read. The fixtures are
// generated here (canvas in the page, EXIF, GIF and APNG bytes in Node), so the
// repository holds no binary fixture.
// A service worker that controls the page serves the worker script from its
// cache, and page.route does not see that request, so the stubs below would not
// load. Block it in this file.
test.use({ reducedMotion: 'reduce', serviceWorkers: 'block' });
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

/** An animated GIF (four frames, 96x64 by default) with a fixed 9-bit LZW code width. */
function animatedGif(width = 96, height = 64, frames = 4): Buffer {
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
	for (let f = 0; f < frames; f++) {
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

/** The TIFF part of an Exif block: IFD0 with Orientation and, if asked, a GPS IFD. */
function exifTiff(orientation: number, gps: boolean): Buffer {
	return exifApp1(orientation, gps).subarray(10);
}

/** Reads the IFD0 tags of a TIFF block. An optional `Exif\0\0` prefix is skipped. */
function tiffTags(block: Buffer): { tag: number; value: number }[] {
	const tiff = block.subarray(0, 6).toString('binary') === 'Exif\0\0' ? block.subarray(6) : block;
	const little = tiff.subarray(0, 2).toString('binary') === 'II';
	const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
	const u32 = (at: number) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
	const ifd = u32(4);
	return Array.from({ length: u16(ifd) }, (_, index) => {
		const at = ifd + 2 + index * 12;
		return { tag: u16(at), value: u16(at + 8) };
	});
}

/** Lists the chunks of a PNG file. */
function pngChunks(png: Buffer): { type: string; data: Buffer }[] {
	const chunks: { type: string; data: Buffer }[] = [];
	let at = 8;
	while (at + 12 <= png.length) {
		const length = png.readUInt32BE(at);
		chunks.push({
			type: png.subarray(at + 4, at + 8).toString('ascii'),
			data: png.subarray(at + 8, at + 8 + length)
		});
		at += 12 + length;
	}
	return chunks;
}

/** Puts chunks after the IHDR chunk of a PNG file. */
function withPngChunks(png: Buffer, chunks: Buffer[]): Buffer {
	const ihdrEnd = 8 + 12 + png.readUInt32BE(8);
	return Buffer.concat([png.subarray(0, ihdrEnd), ...chunks, png.subarray(ihdrEnd)]);
}

function webpChunk(type: string, data: Buffer): Buffer {
	const head = Buffer.alloc(8);
	head.write(type, 0, 'ascii');
	head.writeUInt32LE(data.length, 4);
	return Buffer.concat([head, data, Buffer.alloc(data.length & 1)]);
}

function riffWebp(chunks: Buffer[]): Buffer {
	const body = Buffer.concat([Buffer.from('WEBP', 'ascii'), ...chunks]);
	const head = Buffer.alloc(8);
	head.write('RIFF', 0, 'ascii');
	head.writeUInt32LE(body.length, 4);
	return Buffer.concat([head, body]);
}

/** Lists the top-level chunks of a WebP file. */
function webpChunks(webp: Buffer): { type: string; data: Buffer }[] {
	const chunks: { type: string; data: Buffer }[] = [];
	let at = 12;
	while (at + 8 <= webp.length) {
		const size = webp.readUInt32LE(at + 4);
		chunks.push({
			type: webp.subarray(at, at + 4).toString('ascii'),
			data: webp.subarray(at + 8, at + 8 + size)
		});
		at += 8 + size + (size & 1);
	}
	return chunks;
}

function uint24le(value: number): Buffer {
	return Buffer.from([value & 255, (value >> 8) & 255, (value >> 16) & 255]);
}

/** A VP8X chunk for an extended WebP file. */
function vp8x(flags: number, width: number, height: number): Buffer {
	return webpChunk(
		'VP8X',
		Buffer.concat([Buffer.from([flags, 0, 0, 0]), uint24le(width - 1), uint24le(height - 1)])
	);
}

/** The simple lossy `VP8 ` chunk of a canvas WebP and its size. */
function lossyFrame(webp: Buffer): { chunk: Buffer; width: number; height: number } {
	const frame = webpChunks(webp).find((chunk) => chunk.type === 'VP8 ');
	if (!frame) throw new Error('The engine did not give a simple lossy WebP');
	return {
		chunk: webpChunk('VP8 ', frame.data),
		width: frame.data.readUInt16LE(6) & 0x3fff,
		height: frame.data.readUInt16LE(8) & 0x3fff
	};
}

/** True when the bytes hold the Exif GPS IFD pointer tag (0x8825) in either byte order. */
function hasGpsPointer(bytes: Buffer): boolean {
	return (
		bytes.includes(Buffer.from([0x25, 0x88, 4, 0])) ||
		bytes.includes(Buffer.from([0x88, 0x25, 0, 4]))
	);
}

// Two AVIF fixtures. No browser engine can encode AVIF, so they are inline.
// Static, 64x48, with an Exif item (Artist "MDSH-PRIVATE" and a GPS position):
//   ffmpeg -f lavfi -i "color=c=0x3070c0:s=64x48:d=1,format=yuv420p" -frames:v 1 \
//     -c:v libaom-av1 -still-picture 1 -crf 40 static.avif
//   exiftool -o static-exif.avif -Artist=MDSH-PRIVATE -GPSLatitude=48.85 \
//     -GPSLatitudeRef=N -GPSLongitude=2.35 -GPSLongitudeRef=E static.avif
const AVIF_WITH_EXIF = Buffer.from(
	'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAAE2bWV0YQAAAAAAAAAvaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAFBpY3R1cmVIYW5kbGVyAAAAAA5waXRtAAAAAAABAAAALGlsb2MAAAAARAAAAgABAAAAAQAAAhoAAAAbAAIAAAABAAABXgAAALwAAAA9aWluZgAAAAAAAgAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAFWluZmUCAAABAAIAAEV4aWYAAAAAGmlyZWYAAAAAAAAADmNkc2MAAgABAAEAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAAQAAAADAAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBAAwAAAAAE2NvbHJuY2x4AAIAAgACAAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAA321kYXQAAAAGRXhpZgAATU0AKgAAAAgAAwE7AAIAAAANAAAAMgITAAMAAAABAAEAAIglAAQAAAABAAAAQAAAAABNRFNILVBSSVZBVEUAAAAFAAAAAQAAAAQCAwAAAAEAAgAAAAJOAAAAAAIABQAAAAMAAACCAAMAAgAAAAJFAAAAAAQABQAAAAMAAACaAAAAAAAAADAAAAABAAAAMwAAAAEAAAAAAAAAAQAAAAIAAAABAAAAFQAAAAEAAAAAAAAAAQoGGBV/vaAIMhEaAAAAUAAACgWJcSKPjfQqYA==',
	'base64'
);
// Animated (brand avis), 2000x16, four frames:
//   ffmpeg -f lavfi -i "color=c=red:s=2000x16:r=2:d=1[a];color=c=blue:s=2000x16:r=2:d=1[b];\
//     [a][b]concat=n=2:v=1:a=0,format=yuv420p" -c:v libaom-av1 -crf 50 -g 1 anim.avif
const ANIMATED_AVIF = Buffer.from(
	'AAAALGZ0eXBhdmlzAAAAAGF2aXNhdmlmbXNmMWlzbzhtaWYxbWlhZk1BMUIAAAD5bWV0YQAAAAAAAAAvaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAFBpY3R1cmVIYW5kbGVyAAAAAA5waXRtAAAAAAABAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAA8wAAAAwAAAAKGlpbmYAAAAAAAEAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAAGppcHJwAAAAS2lwY28AAAAUaXNwZQAAAAAAAAfQAAAAEAAAABBwaXhpAAAAAAMICAgAAAAMYXYxQ4EADAAAAAATY29scm5jbHgAAgACAAIAAAAAF2lwbWEAAAAAAAAAAQABBAECgwQAAAKfbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAB9AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAit0cmFrAAAAaHRraGQBAAADAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAf/////////8AAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAB9AAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAQAAAAEAAAfQAAAAAAABAAAAAAGXbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAgABVxAAAAAAAL2hkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAABQaWN0dXJlSGFuZGxlcgAAAAFAbWluZgAAABR2bWhkAAAAAQAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAABAHN0YmwAAACcc3RzZAAAAAAAAAABAAAAjGF2MDEAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAH0AAQAEgAAABIAAAAAAAAAAEYTGF2YzYxLjE5LjEwMSBsaWJhb20tYXYxAAAAAAAAAAAY//8AAAAMYXYxQ4EADAAAAAAKZmllbAEAAAAAEHBhc3AAAAABAAAAAQAAABBjY3N0AAAAAHwAAAAAAAAYc3R0cwAAAAAAAAABAAAABAAAIAAAAAAcc3RzYwAAAAAAAAABAAAAAQAAAAQAAAABAAAAFHN0c3oAAAAAAAAAMAAAAAQAAAAUc3RjbwAAAAAAAAABAAADzAAAAMhtZGF0CgoAAAAFH8/za+QBMiIQALIAAAFgAEACD4bKZiiml/L3KeJKQJzaUBObVIJ2L5BACgoAAAAFH8/za+QBMiIQALIAAAFgAEACD4bKZiiml/L3KeJKQJzaUBObVIJ2L5BACgoAAAAFH8/za+QBMiIQALIAAAFgAEACD3vbCGbgGE1VJOLFOos5GRhJ7jmuHXaACgoAAAAFH8/za+QBMiIQALIAAAFgAEACD3vbCGbgGE1VJOLFOos5GRhJ7jmuHXaA',
	'base64'
);

// Static, 4000x3000, a smooth gradient: AV1 stores it in about 1 KB, and each
// canvas encode at 1920 px is larger. It has the Exif item of AVIF_WITH_EXIF:
//   ffmpeg -f lavfi -i "gradients=s=4000x3000:c0=0x3070c0:c1=0xe0b070:x0=0:y0=0:\
//     x1=4000:y1=3000:nb_colors=2,format=yuv420p" -frames:v 1 -c:v libaom-av1 \
//     -still-picture 1 -crf 50 -cpu-used 6 gradient.avif
//   exiftool -o gradient-exif.avif -Artist=MDSH-PRIVATE -GPSLatitude=48.85 \
//     -GPSLatitudeRef=N -GPSLongitude=2.35 -GPSLongitudeRef=E gradient.avif
const LARGE_AVIF_WITH_EXIF = Buffer.from(
	'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAAE2bWV0YQAAAAAAAAAvaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAFBpY3R1cmVIYW5kbGVyAAAAAA5waXRtAAAAAAABAAAALGlsb2MAAAAARAAAAgABAAAAAQAAAhoAAAJLAAIAAAABAAABXgAAALwAAAA9aWluZgAAAAAAAgAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAFWluZmUCAAABAAIAAEV4aWYAAAAAGmlyZWYAAAAAAAAADmNkc2MAAgABAAEAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAPoAAAC7gAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBEAwAAAAAE2NvbHJuY2x4AAIAAgACAAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAADD21kYXQAAAAGRXhpZgAATU0AKgAAAAgAAwE7AAIAAAANAAAAMgITAAMAAAABAAEAAIglAAQAAAABAAAAQAAAAABNRFNILVBSSVZBVEUAAAAFAAAAAQAAAAQCAwAAAAEAAgAAAAJOAAAAAAIABQAAAAMAAACCAAMAAgAAAAJFAAAAAAQABQAAAAMAAACaAAAAAAAAADAAAAABAAAAMwAAAAEAAAAAAAAAAQAAAAIAAAABAAAAFQAAAAEAAAAAAAAAAQoIHC7+fu36AIAyvgRGhyAAQQgRZdcAAIkBA60wUR6gRm+u1zi7YjtJ4c+W9+oUBN6+EiFvvYjF1i0mCxzvgJKEqenoNNPFE6Bbnrn6/mCUv1WOyDbGVtOUqCbISjPpgstAcLvMKl/4yPXzGKniL/b6mwOejpP7gd/aubqbjrlfCZfwxJgA9WMqRJQRy3h3KOlhB5GdnKxrkNyI6DqnmIQZgyU5rAQJ7t0SjmebVNjewui/oi1oEb5tMUwRl8kr2r4rlJgB1rKpFh0/2odKmIcAH+PuFfunv6fOF0mAmJsfEbO2dlV+5lcSZl+EBB/wU0gj14vYCTAdxYGH6GpnmvmgyLS9m1nRLtKP2jS6/Gj3h/8ediw+ZMbWzkBEZSjmnrQTeGmhfxmxt9352Umn/Kokefn5ijsECXtVYtR/E5V8CHJu4RIk1pGrnp2a+TzIlb8BtY9tnp57Z7pvAs7PUmOHobgyRWLPIQx/8D4D9555LlYgLlbJgJ4/S30NpYUc3bIqWa3M+u7Z2vgRw0pk0+3WENgSwPqDdKS+rnrwZReq1jZcgEAAA6utF4XGDrPGDAKsv6qyQu0bX0hlvjJcZfTjivJ4a8TNRwKsCtR47Cdpw5VV886s6uliuo9GXcsslZ0iZ1P2DoA8AAVmxUWautlNETbsPAbjFLK9huhBpn0asImtHEbD2431jvVOdMWqdln9Mr1qtg+SxPYIpGvgjetK2OL64ZwDq57bQSagdwTCFwu4fqF2eexdQE8ky5DX2SJ+qkng5PWZsmaA',
	'base64'
);

function isoBox(type: string, ...parts: Buffer[]): Buffer {
	const body = Buffer.concat(parts);
	const head = Buffer.alloc(8);
	head.writeUInt32BE(8 + body.length);
	head.write(type, 4, 'latin1');
	return Buffer.concat([head, body]);
}

/** Lists the boxes of an ISO BMFF file from `start` to `end`. */
function isoBoxes(bytes: Buffer, start = 0, end = bytes.length) {
	const boxes: { type: string; start: number; end: number; data: Buffer }[] = [];
	for (let at = start; at + 8 <= end;) {
		const size = bytes.readUInt32BE(at);
		boxes.push({
			type: bytes.subarray(at + 4, at + 8).toString('latin1'),
			start: at,
			end: at + size,
			data: bytes.subarray(at, at + size)
		});
		at += size;
	}
	return boxes;
}

function uint16be(value: number): Buffer {
	const bytes = Buffer.alloc(2);
	bytes.writeUInt16BE(value);
	return bytes;
}

function uint32be(value: number): Buffer {
	const bytes = Buffer.alloc(4);
	bytes.writeUInt32BE(value);
	return bytes;
}

const XMP_WITH_GPS = Buffer.from(
	'<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
		'<rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/"' +
		' exif:GPSLatitude="48,51.0N" exif:GPSLongitude="2,21.0E" dc:creator="MDSH-PRIVATE"/>' +
		'</rdf:RDF></x:xmpmeta>'
);

/**
 * Adds the metadata that a phone or an editor can write to the AVIF sequence
 * of ffmpeg: an Exif item with a GPS position (data in a second `mdat` box), an
 * XMP item (data in `idat`), a QuickTime location atom in the movie user data
 * and an XMP `uuid` box. The item and sample offsets are moved to match.
 */
function taggedAnimatedAvif(source: Buffer): Buffer {
	const exif = Buffer.concat([Buffer.alloc(4), exifTiff(1, true), Buffer.from('MDSH-PRIVATE')]);
	const top = isoBoxes(source);
	const find = (list: typeof top, type: string) => list.find((box) => box.type === type)!;
	const meta = find(top, 'meta');
	const moov = find(top, 'moov');
	const children = isoBoxes(source, meta.start + 12, meta.end);
	// ffmpeg writes `iloc` version 0 with 4 byte offsets and lengths and no base offset.
	const iloc = find(children, 'iloc').data;
	const items: { id: number; extents: [number, number][] }[] = [];
	for (let at = 16, index = 0; index < iloc.readUInt16BE(14); index++) {
		const count = iloc.readUInt16BE(at + 4);
		items.push({
			id: iloc.readUInt16BE(at),
			extents: Array.from({ length: count }, (_, extent) => [
				iloc.readUInt32BE(at + 6 + extent * 8),
				iloc.readUInt32BE(at + 10 + extent * 8)
			])
		});
		at += 6 + count * 8;
	}
	const iinf = find(children, 'iinf').data;
	const infe = (id: number, type: string, extra: string) =>
		isoBox(
			'infe',
			Buffer.from([2, 0, 0, 0]),
			uint16be(id),
			uint16be(0),
			Buffer.from(`${type}\0${extra}`, 'latin1')
		);
	const location = Buffer.from('+48.8500+002.3500/', 'latin1');
	const build = (shift: number, exifAt: number) => {
		const extent = (offset: number, length: number) =>
			Buffer.concat([uint32be(offset), uint32be(length)]);
		const newMeta = isoBox(
			'meta',
			Buffer.alloc(4),
			find(children, 'hdlr').data,
			find(children, 'pitm').data,
			// Version 1: 4 byte offsets, lengths and base offsets, and a construction method.
			isoBox(
				'iloc',
				Buffer.from([1, 0, 0, 0, 0x44, 0x40]),
				uint16be(items.length + 2),
				...items.map((item) =>
					Buffer.concat([
						uint16be(item.id),
						uint16be(0),
						uint16be(0),
						uint32be(0),
						uint16be(item.extents.length),
						...item.extents.map(([offset, length]) => extent(offset + shift, length))
					])
				),
				Buffer.concat([uint16be(0xe1), uint16be(0), uint16be(0), uint32be(0), uint16be(1)]),
				extent(exifAt, exif.length),
				Buffer.concat([uint16be(0xe2), uint16be(1), uint16be(0), uint32be(0), uint16be(1)]),
				extent(0, XMP_WITH_GPS.length)
			),
			isoBox(
				'iinf',
				Buffer.alloc(4),
				uint16be(iinf.readUInt16BE(12) + 2),
				iinf.subarray(14),
				infe(0xe1, 'Exif', ''),
				infe(0xe2, 'mime', 'application/rdf+xml\0')
			),
			isoBox(
				'iref',
				Buffer.alloc(4),
				isoBox('cdsc', uint16be(0xe1), uint16be(1), uint16be(items[0]!.id)),
				isoBox('cdsc', uint16be(0xe2), uint16be(1), uint16be(items[0]!.id))
			),
			find(children, 'iprp').data,
			isoBox('idat', XMP_WITH_GPS)
		);
		const udta = isoBox(
			'udta',
			isoBox('\u00a9xyz', uint16be(location.length), uint16be(0x15c7), location)
		);
		const newMoov = Buffer.concat([moov.data, udta]);
		newMoov.writeUInt32BE(newMoov.length);
		const stco = newMoov.indexOf('stco');
		for (let index = 0; index < newMoov.readUInt32BE(stco + 8); index++) {
			const at = stco + 12 + index * 4;
			newMoov.writeUInt32BE(newMoov.readUInt32BE(at) + shift, at);
		}
		return { newMeta, newMoov };
	};
	const draft = build(0, 0);
	const shift = draft.newMeta.length - meta.data.length + draft.newMoov.length - moov.data.length;
	const uuid = isoBox('uuid', Buffer.from('be7acfcb97a942e89c71999491e3afac', 'hex'), XMP_WITH_GPS);
	const rest = top.filter((box) => box.start > moov.start).map((box) => box.data);
	const exifAt =
		top[0]!.data.length +
		draft.newMeta.length +
		draft.newMoov.length +
		Buffer.concat(rest).length +
		uuid.length +
		8;
	const { newMeta, newMoov } = build(shift, exifAt);
	return Buffer.concat([top[0]!.data, newMeta, newMoov, ...rest, uuid, isoBox('mdat', exif)]);
}

/** True when the bytes hold a position or a private marker of the fixtures. */
function hasPrivateData(bytes: Buffer): boolean {
	return (
		hasGpsPointer(bytes) ||
		['MDSH-PRIVATE', 'GPSLatitude', '+48.8500'].some((marker) =>
			bytes.includes(Buffer.from(marker))
		)
	);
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

// Stand-ins for the image worker script. They make a worker failure
// repeatable: the real worker only fails on rare engines or inputs.
const WORKER_FAILS = `self.onmessage = (event) => self.postMessage({ id: event.data.id, ok: false, unsupported: false, error: 'Test decode failure' });`;
const WORKER_UNSUPPORTED = `self.onmessage = (event) => self.postMessage({ id: event.data.id, ok: false, unsupported: true, error: 'Test: no OffscreenCanvas' });`;
const WORKER_SILENT = `self.onmessage = () => {};`;

/**
 * Serves `scripts[n]` for the n-th load of the image worker. Later loads get
 * the real worker. Returns the load count.
 */
async function stubImageWorker(page: Page, scripts: string[]): Promise<() => number> {
	let loads = 0;
	await page.route('**/image-optimize.worker-*.js', async (route) => {
		const script = scripts[loads++];
		if (script === undefined) return route.continue();
		return route.fulfill({ contentType: 'text/javascript', body: script });
	});
	return () => loads;
}

/** Counts the image decode decisions of `readDimensions` (E2E builds emit them). */
async function countImageDecodes(page: Page): Promise<() => Promise<number>> {
	await page.evaluate(() => {
		const state = window as unknown as { __imageDecodes: number };
		state.__imageDecodes = 0;
		window.addEventListener('deckmark:editor-perf', (event) => {
			const detail = (event as CustomEvent<{ kind: string; name: string }>).detail;
			if (
				detail.kind === 'counter' &&
				(detail.name === 'imageBitmapDecode' || detail.name === 'imageElementDecode')
			)
				state.__imageDecodes += 1;
		});
	});
	return () =>
		page.evaluate(() => (window as unknown as { __imageDecodes: number }).__imageDecodes);
}

/** True when this engine can decode the image bytes. */
async function canDecode(page: Page, mime: string, bytes: Buffer): Promise<boolean> {
	return page.evaluate(
		async ({ mime, base64 }) => {
			const image = new Image();
			image.src = `data:${mime};base64,${base64}`;
			return image.decode().then(
				() => image.naturalWidth > 0,
				() => false
			);
		},
		{ mime, base64: bytes.toString('base64') }
	);
}

/** Drops one file of `size` bytes: the image bytes, then zero bytes after its end. */
async function dropPadded(page: Page, name: string, image: Buffer, size: number) {
	await page.evaluate(
		({ name, base64, size }) => {
			const bytes = new Uint8Array(size);
			bytes.set(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
			const transfer = new DataTransfer();
			transfer.items.add(new File([bytes], name, { type: 'image/jpeg' }));
			window.dispatchEvent(
				new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer })
			);
		},
		{ name, base64: image.toString('base64'), size }
	);
}

function dataUri(mime: string, bytes: Buffer): string {
	return `data:${mime};base64,${bytes.toString('base64')}`;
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

interface ShownFrames {
	method: 'ImageDecoder' | 'img';
	frames: number;
	colors: string[];
}

/**
 * Lists the frames of an animated image as this engine shows them: the color
 * (red, blue or other) of the center pixel. ImageDecoder gives each frame.
 * Without it, an `<img>` element is drawn on a canvas every 100 ms for 2.5 s.
 */
async function shownFrames(page: Page, mime: string, bytes: Buffer): Promise<ShownFrames> {
	return page.evaluate(
		async ({ mime, base64 }) => {
			const data = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
			const canvas = document.createElement('canvas');
			const context = canvas.getContext('2d', { willReadFrequently: true })!;
			const color = (width: number, height: number) => {
				const [red, , blue] = context.getImageData(width >> 1, height >> 1, 1, 1).data;
				if (red! > 150 && blue! < 100) return 'red';
				if (blue! > 150 && red! < 100) return 'blue';
				return 'other';
			};
			const Decoder = (window as unknown as { ImageDecoder?: typeof ImageDecoder }).ImageDecoder;
			if (Decoder && (await Decoder.isTypeSupported(mime))) {
				const decoder = new Decoder({ data, type: mime });
				await decoder.tracks.ready;
				await decoder.completed;
				const track = decoder.tracks.selectedTrack!;
				const colors: string[] = [];
				for (let index = 0; index < track.frameCount; index++) {
					const { image } = await decoder.decode({ frameIndex: index });
					canvas.width = image.displayWidth;
					canvas.height = image.displayHeight;
					context.drawImage(image, 0, 0);
					colors.push(color(canvas.width, canvas.height));
					image.close();
				}
				decoder.close();
				return { method: 'ImageDecoder' as const, frames: track.frameCount, colors };
			}
			const url = URL.createObjectURL(new Blob([data], { type: mime }));
			const image = new Image();
			image.src = url;
			document.body.append(image);
			try {
				await image.decode();
				canvas.width = image.naturalWidth;
				canvas.height = image.naturalHeight;
				const seen = new Set<string>();
				const start = performance.now();
				while (performance.now() - start < 2500) {
					context.clearRect(0, 0, canvas.width, canvas.height);
					context.drawImage(image, 0, 0);
					seen.add(color(canvas.width, canvas.height));
					await new Promise((resolve) => setTimeout(resolve, 100));
				}
				return { method: 'img' as const, frames: seen.size, colors: [...seen].sort() };
			} finally {
				image.remove();
				URL.revokeObjectURL(url);
			}
		},
		{ mime, base64: bytes.toString('base64') }
	);
}

/** Exports the active note as HTML after the consent to remote images. Returns the HTML. */
async function exportHtmlWithRemoteImages(page: Page, path: string): Promise<string> {
	await openPalette(page);
	await page.getByRole('combobox').fill('Exporter en HTML');
	const download = page.waitForEvent('download');
	await page.keyboard.press('Enter');
	const consent = page.getByRole('dialog', { name: 'Incorporer les images externes ?' });
	await consent.getByRole('button', { name: 'Autoriser et exporter' }).click();
	await (await download).saveAs(path);
	return readFile(path, 'utf8');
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

// ---------------------------------------------------------------------------
// Review round 2: metadata on every path, orientation, AVIF, worker failures,
// budget and limits.

test.describe('Image optimization at import: privacy and failure paths', () => {
	test('a worker failure keeps the original without its GPS position', async ({ page }) => {
		await openNote(page);
		const loads = await stubImageWorker(page, [WORKER_FAILS]);
		const plain = await canvasBytes(page, {
			kind: 'photo',
			width: 2400,
			height: 1600,
			type: 'image/jpeg',
			quality: 0.9,
			noise: 30
		});
		const source = withApp1(plain, exifApp1(1, true));
		expect(source.length).toBeLessThan(2 * MB);
		await dropFiles(page, [{ name: 'failed.jpg', type: 'image/jpeg', bytes: source }]);
		const [image] = await storedImages(page);
		expect(loads()).toBe(1);
		expect(image!.mime).toBe('image/jpeg');
		expect(hasGpsPointer(image!.bytes)).toBe(false);
		expect(image!.bytes.equals(withoutApp1(source))).toBe(true);
	});

	test('a worker with no answer times out and the original loses its GPS position', async ({
		page
	}) => {
		await openNote(page);
		const loads = await stubImageWorker(page, [WORKER_SILENT]);
		const plain = await canvasBytes(page, {
			kind: 'photo',
			width: 2400,
			height: 1600,
			type: 'image/jpeg',
			quality: 0.9,
			noise: 30
		});
		const source = withApp1(plain, exifApp1(1, true));
		// The 60 s worker limit runs on a controlled clock: no real wait.
		await page.clock.install();
		await dropFiles(page, [{ name: 'slow.jpg', type: 'image/jpeg', bytes: source }]);
		await expect.poll(loads).toBe(1);
		await page.clock.fastForward('01:05');
		const [image] = await storedImages(page);
		expect(hasGpsPointer(image!.bytes)).toBe(false);
		expect(image!.bytes.equals(withoutApp1(source))).toBe(true);
	});

	test('a kept WebP keeps its rotation and loses GPS and XMP', async ({ page }) => {
		await openNote(page);
		test.skip(!(await encodesWebp(page)), 'This engine cannot make the WebP fixture.');
		const plain = await canvasBytes(page, {
			kind: 'oriented',
			width: 600,
			height: 400,
			type: 'image/webp',
			quality: 0.5
		});
		const frame = lossyFrame(plain);
		const source = riffWebp([
			vp8x(0x08 | 0x04, frame.width, frame.height),
			frame.chunk,
			webpChunk('EXIF', exifTiff(6, true)),
			webpChunk('XMP ', Buffer.from('<x:xmpmeta>MDSH-PRIVATE</x:xmpmeta>'))
		]);
		expect(source.length).toBeLessThan(100 * 1024);
		await dropFiles(page, [{ name: 'turned.webp', type: 'image/webp', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/webp');
		const chunks = webpChunks(image!.bytes);
		expect(chunks.map((chunk) => chunk.type)).toEqual(['VP8X', 'VP8 ', 'EXIF']);
		// VP8X flags: Exif (bit 3) stays, XMP (bit 2) is cleared.
		expect(chunks[0]!.data[0]! & 0x0c).toBe(0x08);
		expect(tiffTags(chunks[2]!.data)).toEqual([{ tag: 0x0112, value: 6 }]);
		expect(image!.bytes.includes(Buffer.from('MDSH-PRIVATE'))).toBe(false);
		// The image data is the source data.
		expect(webpChunk('VP8 ', chunks[1]!.data).equals(frame.chunk)).toBe(true);
		// The stored image shows as the source shows in this engine.
		const shown = await decode(page, image!.uri);
		const original = await decode(page, dataUri('image/webp', source));
		expect([shown.width, shown.height]).toEqual([original.width, original.height]);
		expect(shown.topCenter[0]! - original.topCenter[0]!).toBeLessThan(40);
	});

	test('a kept PNG keeps its rotation and loses eXIf GPS, tEXt and iTXt', async ({ page }) => {
		await openNote(page);
		const plain = await canvasBytes(page, {
			kind: 'oriented',
			width: 240,
			height: 160,
			type: 'image/png'
		});
		const source = withPngChunks(plain, [
			pngChunk('eXIf', exifTiff(6, true)),
			pngChunk('tEXt', Buffer.from('Comment\0MDSH-PRIVATE', 'latin1')),
			pngChunk(
				'iTXt',
				Buffer.from('XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta>MDSH-PRIVATE</x:xmpmeta>')
			)
		]);
		expect(source.length).toBeLessThan(100 * 1024);
		await dropFiles(page, [{ name: 'turned.png', type: 'image/png', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/png');
		const chunks = pngChunks(image!.bytes);
		// Only a minimal eXIf chunk stays of the metadata chunks.
		const metadata = chunks.filter((chunk) =>
			['eXIf', 'tEXt', 'zTXt', 'iTXt'].includes(chunk.type)
		);
		expect(metadata.map((chunk) => chunk.type)).toEqual(['eXIf']);
		expect(tiffTags(metadata[0]!.data)).toEqual([{ tag: 0x0112, value: 6 }]);
		expect(image!.bytes.includes(Buffer.from('MDSH-PRIVATE'))).toBe(false);
		// The image data is the source data.
		const idat = (png: Buffer) =>
			Buffer.concat(
				pngChunks(png)
					.filter((c) => c.type === 'IDAT')
					.map((c) => c.data)
			);
		expect(idat(image!.bytes).equals(idat(source))).toBe(true);
		const shown = await decode(page, image!.uri);
		const original = await decode(page, dataUri('image/png', source));
		expect([shown.width, shown.height]).toEqual([original.width, original.height]);
		expect(shown.topCenter).toEqual(original.topCenter);
	});

	test('an animated WebP keeps its frames and loses its Exif chunk', async ({ page }) => {
		await openNote(page);
		test.skip(!(await encodesWebp(page)), 'This engine cannot make the WebP fixture.');
		const frames = await Promise.all(
			[0.4, 0.6].map(async (quality) =>
				lossyFrame(
					await canvasBytes(page, {
						kind: 'photo',
						width: 320,
						height: 200,
						type: 'image/webp',
						quality
					})
				)
			)
		);
		const anmf = (frame: (typeof frames)[number]) =>
			webpChunk(
				'ANMF',
				Buffer.concat([
					uint24le(0),
					uint24le(0),
					uint24le(frame.width - 1),
					uint24le(frame.height - 1),
					uint24le(200),
					Buffer.from([0]),
					frame.chunk
				])
			);
		const source = riffWebp([
			vp8x(0x02 | 0x08, 320, 200),
			webpChunk('ANIM', Buffer.from([255, 255, 255, 255, 0, 0])),
			anmf(frames[0]!),
			anmf(frames[1]!),
			webpChunk('EXIF', exifTiff(1, true))
		]);
		await dropFiles(page, [{ name: 'motion.webp', type: 'image/webp', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/webp');
		const chunks = webpChunks(image!.bytes);
		expect(chunks.map((chunk) => chunk.type)).toEqual(['VP8X', 'ANIM', 'ANMF', 'ANMF']);
		expect(chunks[0]!.data[0]! & 0x0e).toBe(0x02);
		expect(chunks[2]!.data.equals(webpChunks(source)[2]!.data)).toBe(true);
		expect(chunks[3]!.data.equals(webpChunks(source)[3]!.data)).toBe(true);
		expect(hasGpsPointer(image!.bytes)).toBe(false);
	});

	test('a static AVIF loses its Exif item', async ({ page }) => {
		await openNote(page);
		test.skip(
			!(await canDecode(page, 'image/avif', AVIF_WITH_EXIF)),
			'This engine cannot decode AVIF.'
		);
		await dropFiles(page, [{ name: 'tagged.avif', type: 'image/avif', bytes: AVIF_WITH_EXIF }]);
		const [image] = await storedImages(page);
		expect(image!.mime).not.toBe('image/avif');
		expect(image!.bytes.includes(Buffer.from('MDSH-PRIVATE'))).toBe(false);
		expect(hasGpsPointer(image!.bytes)).toBe(false);
		const decoded = await decode(page, image!.uri);
		expect([decoded.width, decoded.height]).toEqual([64, 48]);
	});

	test('an animated AVIF above the size cap stays as it is', async ({ page }) => {
		await openNote(page);
		test.skip(
			!(await canDecode(page, 'image/avif', ANIMATED_AVIF)),
			'This engine cannot decode AVIF.'
		);
		await dropFiles(page, [{ name: 'motion.avif', type: 'image/avif', bytes: ANIMATED_AVIF }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/avif');
		// Only the text fields change: the handler names and the item name become
		// `_`, and the compressor name of the av01 sample entry becomes zero bytes.
		const expected = Buffer.from(ANIMATED_AVIF);
		const itemName = expected.indexOf('av01Color') + 4;
		expected.fill('_', itemName, itemName + 5);
		for (
			let at = expected.indexOf('PictureHandler');
			at >= 0;
			at = expected.indexOf('PictureHandler')
		)
			expected.fill('_', at, at + 14);
		const entryBody = expected.indexOf('stsd') - 4 + 16 + 8;
		expect(expected.subarray(entryBody - 4, entryBody).toString('latin1')).toBe('av01');
		expected.fill(0, entryBody + 42, entryBody + 74);
		expect(image!.bytes.equals(expected)).toBe(true);
	});

	test('a JPEG that the metadata parser cannot read is re-encoded without GPS', async ({
		page
	}) => {
		await openNote(page);
		const plain = await canvasBytes(page, {
			kind: 'photo',
			width: 400,
			height: 300,
			type: 'image/jpeg',
			quality: 0.5,
			noise: 30
		});
		const tagged = withApp1(plain, exifApp1(1, true));
		// Two stray bytes after the Exif segment. Decoders skip them; the segment parser stops.
		const app1End = jpegSegments(tagged).find((segment) => segment.marker === 0xe1)!.end;
		const source = Buffer.concat([
			tagged.subarray(0, app1End),
			Buffer.from([0x00, 0x00]),
			tagged.subarray(app1End)
		]);
		test.skip(!(await canDecode(page, 'image/jpeg', source)), 'This engine rejects the fixture.');
		expect(source.length).toBeLessThan(100 * 1024);
		await dropFiles(page, [{ name: 'odd.jpg', type: 'image/jpeg', bytes: source }]);
		const [image] = await storedImages(page);
		expect(hasGpsPointer(image!.bytes)).toBe(false);
		expect(image!.bytes.includes(Buffer.from('Exif\0\0', 'binary'))).toBe(false);
		const decoded = await decode(page, image!.uri);
		expect([decoded.width, decoded.height]).toEqual([400, 300]);
	});

	test('a corrupt Exif block does not give a kept JPEG a rotation', async ({ page }) => {
		await openNote(page);
		const plain = await canvasBytes(page, {
			kind: 'oriented',
			width: 600,
			height: 400,
			type: 'image/jpeg',
			quality: 0.5,
			noise: 30
		});
		// TIFF magic 43 instead of 42: the Orientation entry is not valid Exif.
		const app1 = exifApp1(6, true);
		app1.writeUInt16LE(43, 10 + 2);
		const source = withApp1(plain, app1);
		await dropFiles(page, [{ name: 'corrupt.jpg', type: 'image/jpeg', bytes: source }]);
		const [image] = await storedImages(page);
		expect(exifTags(image!.bytes)).toEqual([]);
		expect(hasGpsPointer(image!.bytes)).toBe(false);
		const shown = await decode(page, image!.uri);
		const original = await decode(page, dataUri('image/jpeg', source));
		expect([shown.width, shown.height]).toEqual([original.width, original.height]);
	});

	test('a failed main thread encoder probe is tried again at the next import', async ({ page }) => {
		await openNote(page);
		await stubImageWorker(page, [WORKER_UNSUPPORTED]);
		const source = await canvasBytes(page, {
			kind: 'photo',
			width: 2400,
			height: 1800,
			type: 'image/jpeg',
			quality: 0.9,
			noise: 30
		});
		expect(source.length).toBeLessThan(2 * MB);
		// The first 2x2 probe canvas of the main thread gets no 2d context.
		await page.evaluate(() => {
			const original = HTMLCanvasElement.prototype.getContext;
			let failed = false;
			HTMLCanvasElement.prototype.getContext = function (
				this: HTMLCanvasElement,
				...args: Parameters<typeof original>
			) {
				if (!failed && this.width === 2 && this.height === 2) {
					failed = true;
					return null;
				}
				return original.apply(this, args);
			} as typeof original;
		});
		await dropFiles(page, [{ name: 'first.jpg', type: 'image/jpeg', bytes: source }]);
		await storedImages(page, 1);
		await dropFiles(page, [{ name: 'second.jpg', type: 'image/jpeg', bytes: source }]);
		const images = await storedImages(page, 2);
		// The main thread fallback resizes the second image.
		const second = await decode(page, images[1]!.uri);
		expect([second.width, second.height]).toEqual([1920, 1440]);
		expect(hasGpsPointer(images[0]!.bytes)).toBe(false);
	});

	test('blocked storage: the settings shown are the settings used', async ({ page }) => {
		await openNote(page);
		await blockPreferenceStorage(page, [
			'mdsh:image-optimize',
			'mdsh:image-max-edge',
			'mdsh:image-quality'
		]);
		const source = await canvasBytes(page, {
			kind: 'photo',
			width: 2400,
			height: 1800,
			type: 'image/jpeg',
			quality: 0.9,
			noise: 30
		});
		expect(source.length).toBeLessThan(2 * MB);
		const { group } = await openImageSettings(page);
		const toggle = group.getByRole('button', { name: 'Optimiser les images importées' });
		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-pressed', 'false');
		await closeSettings(page);
		await switchToSource(page);
		await dropFiles(page, [{ name: 'off.jpg', type: 'image/jpeg', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.bytes.equals(source)).toBe(true);
	});

	test('the 16 MB source limit', async ({ page }) => {
		await openNote(page);
		const image = await canvasBytes(page, {
			kind: 'photo',
			width: 2400,
			height: 1600,
			type: 'image/jpeg',
			quality: 0.9,
			noise: 30
		});
		await dropPadded(page, 'over.jpg', image, 16 * MB + 1);
		await expect(page.getByText('Image « over.jpg » ignorée : dépasse 16 Mo.')).toBeVisible();
		await dropPadded(page, 'under.jpg', image, 16 * MB - 1024);
		const [stored] = await storedImages(page);
		expect(stored!.mime).toBe('image/jpeg');
		const decoded = await decode(page, stored!.uri);
		expect([decoded.width, decoded.height]).toEqual([1920, 1280]);
		const { contents } = await storage(page);
		expect(contents.join('\n')).not.toContain('![over]');
	});

	test('Original size keeps the pixel size, and a result above 2 MB is rejected', async ({
		page
	}, info) => {
		await openNote(page);
		await page.evaluate(() => localStorage.setItem('mdsh:image-max-edge', 'original'));
		const photo = await canvasBytes(page, {
			kind: 'photo',
			width: 2400,
			height: 1600,
			type: 'image/jpeg',
			quality: 0.95,
			noise: 30
		});
		await dropFiles(page, [{ name: 'full.jpg', type: 'image/jpeg', bytes: photo }]);
		const [image] = await storedImages(page);
		const decoded = await decode(page, image!.uri);
		expect(image!.mime).toBe('image/jpeg');
		expect([decoded.width, decoded.height]).toEqual([2400, 1600]);
		expect(image!.bytes.length).toBeLessThan(photo.length * 0.9);

		const noisy = await canvasBytes(page, {
			kind: 'photo',
			width: 4000,
			height: 3000,
			type: 'image/jpeg',
			quality: 0.95,
			noise: 160
		});
		await info.attach('original-size.json', {
			body: JSON.stringify({
				photo: photo.length,
				stored: image!.bytes.length,
				noisy: noisy.length
			}),
			contentType: 'application/json'
		});
		expect(noisy.length).toBeLessThan(16 * MB);
		await dropFiles(page, [{ name: 'noisy.jpg', type: 'image/jpeg', bytes: noisy }]);
		await expect(page.getByText('Image « noisy.jpg » ignorée : dépasse 2 Mo.')).toBeVisible({
			timeout: 45_000
		});
		expect((await storedImages(page)).length).toBe(1);
	});

	test('Read mode embeds a remote photo above 2 MB in optimized form', async ({
		page,
		isMobile
	}) => {
		test.skip(isMobile, 'Desktop layout path.');
		await openNote(page);
		const source = await canvasBytes(page, {
			kind: 'photo',
			width: 3200,
			height: 2400,
			type: 'image/jpeg',
			quality: 0.95,
			noise: 40
		});
		expect(source.length).toBeGreaterThan(2 * MB);
		await page.route('https://images.example.test/**', (route) =>
			route.fulfill({
				status: 200,
				headers: { 'access-control-allow-origin': '*' },
				contentType: 'image/jpeg',
				body: source
			})
		);
		await writeSourceContent(page, '![Remote](https://images.example.test/big.jpg)\n');
		await page.locator('button[data-mode="read"]').click();
		await page.getByRole('button', { name: 'Charger les images distantes', exact: true }).click();
		const [image] = await storedImages(page);
		const decoded = await decode(page, image!.uri);
		expect(image!.mime).toBe('image/jpeg');
		expect([decoded.width, decoded.height]).toEqual([1920, 1440]);
	});

	test('leaving Read mode stops its image job and frees the worker', async ({ page, isMobile }) => {
		test.skip(isMobile, 'Desktop layout path.');
		await openNote(page);
		// The first worker never answers. A new worker is the real one.
		const loads = await stubImageWorker(page, [WORKER_SILENT]);
		await writeSourceContent(page, '![Figure](images/figure.jpg)\n');
		const source = await canvasBytes(page, {
			kind: 'photo',
			width: 2400,
			height: 1800,
			type: 'image/jpeg',
			quality: 0.9,
			noise: 30
		});
		await page.locator('button[data-mode="read"]').click();
		const chooser = page.waitForEvent('filechooser');
		await page.getByRole('button', { name: 'Sélectionner les images', exact: true }).click();
		await (await chooser).setFiles({ name: 'figure.jpg', mimeType: 'image/jpeg', buffer: source });
		await expect.poll(loads).toBe(1);
		await switchToSource(page);
		await dropFiles(page, [{ name: 'next.jpg', type: 'image/jpeg', bytes: source }]);
		// Without the stop, this import waits for the 60 s worker limit.
		let found: { mime: string; uri: string }[] = [];
		await expect
			.poll(
				async () => {
					const { contents } = await storage(page);
					found = contents.flatMap((content) =>
						[...content.matchAll(DATA_URI)].map((match) => ({ mime: match[1]!, uri: match[0] }))
					);
					return found.length;
				},
				{ timeout: 20_000 }
			)
			.toBe(1);
		const decoded = await decode(page, found[0]!.uri);
		expect([decoded.width, decoded.height]).toEqual([1920, 1440]);
		const { contents } = await storage(page);
		expect(contents.join('\n')).toContain('](images/figure.jpg)');
	});

	test('Read mode does not decode a file that cannot fit the remaining budget', async ({
		page,
		isMobile
	}) => {
		test.skip(isMobile, 'Desktop layout path.');
		await openNote(page);
		// GIF files are stored as they are. Four large files fill most of the 8 MB budget.
		const large = animatedGif(1300, 1300, 1);
		const small = animatedGif(900, 900, 1);
		expect(large.length).toBeLessThan(2 * MB);
		expect(4 * large.length + small.length).toBeGreaterThan(8 * MB);
		const names = ['a.gif', 'b.gif', 'c.gif', 'd.gif', 'e.gif'];
		await writeSourceContent(page, names.map((name) => `![${name}](images/${name})`).join('\n\n'));
		await page.locator('button[data-mode="read"]').click();
		const decodes = await countImageDecodes(page);
		const chooser = page.waitForEvent('filechooser');
		await page.getByRole('button', { name: 'Sélectionner les images', exact: true }).click();
		await (
			await chooser
		).setFiles(
			names.map((name, index) => ({
				name,
				mimeType: 'image/gif',
				buffer: index < 4 ? large : small
			}))
		);
		await expect(page.getByText('4 image(s) incorporée(s) dans le document.')).toBeVisible({
			timeout: 45_000
		});
		await expect(
			page.getByText(/1 image\(s\) n’ont pas pu être préparées : images\/e\.gif/)
		).toBeVisible();
		expect(await decodes()).toBe(4);
	});
});

// ---------------------------------------------------------------------------
// Review round 3: animated AVIF metadata, JPEG trailer and application blocks,
// static AVIF size, export of remote images.

test.describe('Image optimization at import: review round 3', () => {
	test('an animated AVIF keeps its frames and loses its Exif, XMP and location', async ({
		page
	}, info) => {
		await openNote(page);
		const source = taggedAnimatedAvif(ANIMATED_AVIF);
		test.skip(!(await canDecode(page, 'image/avif', source)), 'This engine cannot decode AVIF.');
		expect(hasPrivateData(source)).toBe(true);
		await dropFiles(page, [{ name: 'motion.avif', type: 'image/avif', bytes: source }]);
		const [image] = await storedImages(page);
		const stored = image!.bytes;
		expect(image!.mime).toBe('image/avif');
		expect(hasPrivateData(stored)).toBe(false);
		// No byte moved: same size, same boxes, same frame data.
		expect(stored.length).toBe(source.length);
		const boxes = (bytes: Buffer) => isoBoxes(bytes).map((box) => [box.start, box.end]);
		expect(boxes(stored)).toEqual(boxes(source));
		const frames = (bytes: Buffer) => isoBoxes(bytes).find((box) => box.type === 'mdat')!.data;
		expect(frames(stored).equals(frames(source))).toBe(true);
		expect(isoBoxes(stored).map((box) => box.type)).toEqual([
			'ftyp',
			'meta',
			'moov',
			'mdat',
			'free',
			'mdat'
		]);
		// The stored file plays as the source plays in this engine.
		const shownSource = await shownFrames(page, 'image/avif', source);
		const shownStored = await shownFrames(page, 'image/avif', stored);
		await info.attach('animated-avif.json', {
			body: JSON.stringify({ sourceBytes: source.length, shownSource, shownStored }),
			contentType: 'application/json'
		});
		expect(shownStored).toEqual(shownSource);
		expect(shownSource.colors).toEqual(
			shownSource.method === 'ImageDecoder' ? ['red', 'red', 'blue', 'blue'] : ['blue', 'red']
		);
	});

	test('an animated AVIF that the metadata parser cannot read is rejected', async ({ page }) => {
		await openNote(page);
		const source = taggedAnimatedAvif(ANIMATED_AVIF);
		// The Exif item points after the end of the file. Decoders do not read it.
		const iloc = source.indexOf('iloc') - 4;
		source.writeUInt32BE(0x7fffffff, iloc + 48);
		test.skip(!(await canDecode(page, 'image/avif', source)), 'This engine rejects the fixture.');
		await dropFiles(page, [{ name: 'broken.avif', type: 'image/avif', bytes: source }]);
		await expect(page.getByText('1 image(s) illisible(s) ignorée(s).')).toBeVisible({
			timeout: 45_000
		});
		const { contents } = await storage(page);
		expect(contents.join('\n')).not.toContain('data:image/avif');
	});

	test('a kept JPEG loses the bytes after its end, such as a second MPO image', async ({
		page
	}) => {
		await openNote(page);
		const plain = await canvasBytes(page, {
			kind: 'photo',
			width: 600,
			height: 400,
			type: 'image/jpeg',
			quality: 0.5,
			noise: 30
		});
		const second = Buffer.concat([withApp1(plain, exifApp1(1, true)), Buffer.from('MDSH-PRIVATE')]);
		const source = Buffer.concat([withApp1(plain, exifApp1(1, true)), second]);
		expect(source.length).toBeLessThan(100 * 1024);
		await dropFiles(page, [{ name: 'pair.jpg', type: 'image/jpeg', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/jpeg');
		expect(hasPrivateData(image!.bytes)).toBe(false);
		expect(image!.bytes.equals(plain)).toBe(true);
	});

	test('a kept JPEG keeps its ICC profile and loses the other application blocks', async ({
		page
	}) => {
		await openNote(page);
		// The canvas JPEG of some engines has its own ICC profile. Only one profile can stay.
		const plain = withoutSegments(
			await canvasBytes(page, {
				kind: 'photo',
				width: 600,
				height: 400,
				type: 'image/jpeg',
				quality: 0.5,
				noise: 30
			}),
			(segment) => segment.marker === 0xe2
		);
		const segment = (marker: number, body: Buffer) => {
			const head = Buffer.from([0xff, marker, 0, 0]);
			head.writeUInt16BE(body.length + 2, 2);
			return Buffer.concat([head, body]);
		};
		const icc = segment(
			0xe2,
			Buffer.concat([
				Buffer.from('ICC_PROFILE\0', 'latin1'),
				Buffer.from([1, 1]),
				Buffer.alloc(128)
			])
		);
		// A Multi-Picture index and a maker block with a position.
		const mpf = segment(0xe2, Buffer.concat([Buffer.from('MPF\0', 'latin1'), exifTiff(1, true)]));
		const maker = segment(0xe6, Buffer.from('MDSH-PRIVATE +48.8500+002.3500/', 'latin1'));
		const source = withApp1(plain, Buffer.concat([icc, mpf, maker]));
		test.skip(!(await canDecode(page, 'image/jpeg', source)), 'This engine rejects the fixture.');
		await dropFiles(page, [{ name: 'blocks.jpg', type: 'image/jpeg', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/jpeg');
		expect(hasPrivateData(image!.bytes)).toBe(false);
		expect(image!.bytes.equals(withApp1(plain, icc))).toBe(true);
	});

	test('a static AVIF that each canvas encode makes larger stays AVIF without metadata', async ({
		page
	}, info) => {
		await openNote(page);
		const source = LARGE_AVIF_WITH_EXIF;
		test.skip(!(await canDecode(page, 'image/avif', source)), 'This engine cannot decode AVIF.');
		expect(hasPrivateData(source)).toBe(true);
		await dropFiles(page, [{ name: 'gradient.avif', type: 'image/avif', bytes: source }]);
		const [image] = await storedImages(page);
		await info.attach('large-avif.json', {
			body: JSON.stringify({
				sourceBytes: source.length,
				storedBytes: image!.bytes.length,
				mime: image!.mime
			}),
			contentType: 'application/json'
		});
		expect(image!.mime).toBe('image/avif');
		expect(image!.bytes.length).toBe(source.length);
		expect(hasPrivateData(image!.bytes)).toBe(false);
		const shown = await decode(page, image!.uri);
		const original = await decode(page, dataUri('image/avif', source));
		expect(shown).toEqual(original);
		expect([shown.width, shown.height]).toEqual([4000, 3000]);
	});

	test('an HTML export embeds a remote photo without its GPS position', async ({
		page,
		browserName,
		isMobile
	}, info) => {
		// The iPhone project runs no export spec, and there the palette command starts no
		// export in this test setup. The other four projects prove this path.
		test.skip(isMobile && browserName === 'webkit', 'No export workflow on the iPhone project.');
		await openNote(page);
		const plain = await canvasBytes(page, {
			kind: 'oriented',
			width: 600,
			height: 400,
			type: 'image/jpeg',
			quality: 0.6,
			noise: 30
		});
		const source = withApp1(plain, exifApp1(6, true));
		await page.route('https://images.example.test/**', (route) =>
			route.fulfill({
				status: 200,
				headers: { 'access-control-allow-origin': '*' },
				contentType: 'image/jpeg',
				body: source
			})
		);
		await writeSourceContent(
			page,
			'# Export\n\n![Remote](https://images.example.test/tagged.jpg)\n'
		);
		const html = await exportHtmlWithRemoteImages(page, info.outputPath('export.html'));
		const match = /data:image\/jpeg;base64,([A-Za-z0-9+/=]+)/.exec(html);
		expect(match).not.toBeNull();
		const embedded = Buffer.from(match![1]!, 'base64');
		expect(hasGpsPointer(embedded)).toBe(false);
		// The rotation stays as a minimal Exif block, and the image data is the source data.
		expect(exifTags(embedded)).toEqual([[{ tag: 0x0112, value: 6 }]]);
		expect(withoutApp1(embedded).equals(withoutApp1(source))).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// Review round 4 fixtures

// Two files of the third review (built with Pillow and Python, outside this
// repository). A JPEG of 64x48 with, in this order: an APP0 JFXX segment that
// holds a complete JPEG thumbnail with an Exif block (GPS pointer and the text
// "GPSLatitude 48.85"), an Exif APP1 with orientation 6 and a GPS pointer, and
// a JFIF APP0 segment. SHA-256 67c15831...3f3e.
const JPEG_WITH_JFXX_THUMBNAIL = Buffer.from(
	'/9j/4ALySkZYWAAQ/9j/4QBDRXhpZgAASUkqAAgAAAACABIBAwABAAAAAQAAACWIBAABAAAAGgAAAAAAAABHUFMhR1BTTGF0aXR1ZGUgNDguODX/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAwAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDnKKKK+6PkgooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/9n/4QBDRXhpZgAASUkqAAgAAAACABIBAwABAAAABgAAACWIBAABAAAAGgAAAAAAAABHUFMhR1BTTGF0aXR1ZGUgNDguODX/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAwAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDnKKKK+6PkgooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/9k=',
	'base64'
);
// LARGE_AVIF_WITH_EXIF with an XMP `uuid` box (GPSLatitude, MDSH-PRIVATE) at
// the end of its `meta` box, and the item offsets moved to match.
// SHA-256 4170640e...3ce7.
const AVIF_WITH_UUID_IN_META = Buffer.from(
	'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAAHZbWV0YQAAAAAAAAAvaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAFBpY3R1cmVIYW5kbGVyAAAAAA5waXRtAAAAAAABAAAALGlsb2MAAAAARAAAAgABAAAAAQAAAr0AAAJLAAIAAAABAAACAQAAALwAAAA9aWluZgAAAAAAAgAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAFWluZmUCAAABAAIAAEV4aWYAAAAAGmlyZWYAAAAAAAAADmNkc2MAAgABAAEAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAPoAAAC7gAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBEAwAAAAAE2NvbHJuY2x4AAIAAgACAAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAAo3V1aWS+es/Ll6lC6JxxmZSR46+sPHg6eG1wbWV0YSB4bWxuczp4PSdhZG9iZTpuczptZXRhLyc+PHJkZjpSREY+PHJkZjpEZXNjcmlwdGlvbiBleGlmOkdQU0xhdGl0dWRlPSc0OCw1MS4wTicgZGM6Y3JlYXRvcj0nTURTSC1QUklWQVRFJy8+PC9yZGY6UkRGPjwveDp4bXBtZXRhPgAAAw9tZGF0AAAABkV4aWYAAE1NACoAAAAIAAMBOwACAAAADQAAADICEwADAAAAAQABAACIJQAEAAAAAQAAAEAAAAAATURTSC1QUklWQVRFAAAABQAAAAEAAAAEAgMAAAABAAIAAAACTgAAAAACAAUAAAADAAAAggADAAIAAAACRQAAAAAEAAUAAAADAAAAmgAAAAAAAAAwAAAAAQAAADMAAAABAAAAAAAAAAEAAAACAAAAAQAAABUAAAABAAAAAAAAAAEKCBwu/n7t+gCAMr4ERocgAEEIEWXXAACJAQOtMFEeoEZvrtc4u2I7SeHPlvfqFATevhIhb72IxdYtJgsc74CShKnp6DTTxROgW565+v5glL9Vjsg2xlbTlKgmyEoz6YLLQHC7zCpf+Mj18xip4i/2+psDno6T+4Hf2rm6m465XwmX8MSYAPVjKkSUEct4dyjpYQeRnZysa5DciOg6p5iEGYMlOawECe7dEo5nm1TY3sLov6ItaBG+bTFMEZfJK9q+K5SYAdayqRYdP9qHSpiHAB/j7hX7p7+nzhdJgJibHxGztnZVfuZXEmZfhAQf8FNII9eL2AkwHcWBh+hqZ5r5oMi0vZtZ0S7Sj9o0uvxo94f/HnYsPmTG1s5ARGUo5p60E3hpoX8Zsbfd+dlJp/yqJHn5+Yo7BAl7VWLUfxOVfAhybuESJNaRq56dmvk8yJW/AbWPbZ6ee2e6bwLOz1Jjh6G4MkVizyEMf/A+A/eeeS5WIC5WyYCeP0t9DaWFHN2yKlmtzPru2dr4EcNKZNPt1hDYEsD6g3Skvq568GUXqtY2XIBAAAOrrReFxg6zxgwCrL+qskLtG19IZb4yXGX044ryeGvEzUcCrArUeOwnacOVVfPOrOrpYrqPRl3LLJWdImdT9g6APAAFZsVFmrrZTRE27DwG4xSyvYboQaZ9GrCJrRxGw9uN9Y71TnTFqnZZ/TK9arYPksT2CKRr4I3rStji+uGcA6ue20EmoHcEwhcLuH6hdnnsXUBPJMuQ19kifqpJ4OT1mbJmgA==',
	'base64'
);

function jpegSegment(marker: number, body: Buffer): Buffer {
	const head = Buffer.from([0xff, marker, 0, 0]);
	head.writeUInt16BE(body.length + 2, 2);
	return Buffer.concat([head, body]);
}

/** A JFIF APP0 segment, version 1.01, with an RGB thumbnail of `width` x `height`. */
function jfifApp0(width: number, height: number, thumbnail = Buffer.alloc(0)): Buffer {
	return jpegSegment(
		0xe0,
		Buffer.concat([
			Buffer.from('JFIF\0', 'latin1'),
			Buffer.from([1, 1, 0, 0, 1, 0, 1, width, height]),
			thumbnail
		])
	);
}

/** Removes the segments that `drop` selects from a JPEG. */
function withoutSegments(jpeg: Buffer, drop: (segment: JpegSegment) => boolean): Buffer {
	const parts: Buffer[] = [jpeg.subarray(0, 2)];
	let cursor = 2;
	for (const segment of jpegSegments(jpeg)) {
		if (!drop(segment)) continue;
		parts.push(jpeg.subarray(cursor, segment.start));
		cursor = segment.end;
	}
	parts.push(jpeg.subarray(cursor));
	return Buffer.concat(parts);
}

/** Adds `extra` at the end of the box at `path` in `box`. The box sizes grow to match. */
function appendedBox(box: Buffer, header: number, path: string[], extra: Buffer): Buffer {
	const children = isoBoxes(box, header).map((child) =>
		path.length > 0 && child.type === path[0]
			? appendedBox(child.data, 8, path.slice(1), extra)
			: child.data
	);
	const out = Buffer.concat([
		box.subarray(0, header),
		...children,
		...(path.length ? [] : [extra])
	]);
	out.writeUInt32BE(out.length);
	return out;
}

type Extent = [offset: number, length: number];

/**
 * Changes a static AVIF of ffmpeg and exiftool (`iloc` version 0, 4 byte
 * offsets and lengths, no base offset). `extents` changes or removes (null) the
 * `iloc` entry of an item, in source offsets. `meta` changes the `meta` box.
 * The item offsets then move with the size change of `meta`.
 */
function editedStaticAvif(
	source: Buffer,
	edit: {
		extents?: (id: number, extents: Extent[]) => Extent[] | null;
		meta?: (meta: Buffer) => Buffer;
	}
): Buffer {
	const top = isoBoxes(source);
	const meta = top.find((box) => box.type === 'meta')!;
	const children = isoBoxes(source, meta.start + 12, meta.end);
	const iloc = children.find((box) => box.type === 'iloc')!.data;
	const entries: Buffer[] = [];
	for (let at = 16, index = 0; index < iloc.readUInt16BE(14); index++) {
		const id = iloc.readUInt16BE(at);
		const count = iloc.readUInt16BE(at + 4);
		const extents = Array.from({ length: count }, (_, extent): Extent => [
			iloc.readUInt32BE(at + 6 + extent * 8),
			iloc.readUInt32BE(at + 10 + extent * 8)
		]);
		at += 6 + count * 8;
		const edited = edit.extents ? edit.extents(id, extents) : extents;
		if (!edited) continue;
		entries.push(
			Buffer.concat([
				uint16be(id),
				uint16be(0),
				uint16be(edited.length),
				...edited.flatMap(([offset, length]) => [uint32be(offset), uint32be(length)])
			])
		);
	}
	const newIloc = isoBox('iloc', iloc.subarray(8, 14), uint16be(entries.length), ...entries);
	let newMeta = isoBox(
		'meta',
		Buffer.alloc(4),
		...children.map((box) => (box.type === 'iloc' ? newIloc : box.data))
	);
	if (edit.meta) newMeta = edit.meta(newMeta);
	const shift = newMeta.length - meta.data.length;
	const ilocAt = newMeta.indexOf('iloc') - 4;
	for (let at = ilocAt + 16, index = 0; index < newMeta.readUInt16BE(ilocAt + 14); index++) {
		const count = newMeta.readUInt16BE(at + 4);
		for (let extent = 0; extent < count; extent++) {
			const offsetAt = at + 6 + extent * 8;
			newMeta.writeUInt32BE(newMeta.readUInt32BE(offsetAt) + shift, offsetAt);
		}
		at += 6 + count * 8;
	}
	return Buffer.concat([
		...top.filter((box) => box.start < meta.start).map((box) => box.data),
		newMeta,
		...top.filter((box) => box.start > meta.start).map((box) => box.data)
	]);
}

/** The Exif item of LARGE_AVIF_WITH_EXIF (item 2): its offset and length. */
function exifItemExtent(source: Buffer): Extent {
	const found: Extent[] = [];
	editedStaticAvif(source, {
		extents: (id, extents) => {
			if (id === 2) found.push(extents[0]!);
			return extents;
		}
	});
	return found[0]!;
}

/**
 * Drops an AVIF whose structure the metadata parser must refuse. An engine
 * that decodes it stores a re-encode. An engine that cannot decode it rejects
 * it as unreadable. No engine stores AVIF bytes.
 */
async function expectRefusedAvif(page: Page, name: string, source: Buffer) {
	const decodes = await canDecode(page, 'image/avif', source);
	await dropFiles(page, [{ name, type: 'image/avif', bytes: source }]);
	if (decodes) {
		const [image] = await storedImages(page);
		expect(image!.mime).not.toBe('image/avif');
		expect(hasPrivateData(image!.bytes)).toBe(false);
		return;
	}
	await expect(page.getByText('1 image(s) illisible(s) ignorée(s).')).toBeVisible({
		timeout: 45_000
	});
	const { contents } = await storage(page);
	expect(contents.join('\n')).not.toContain('data:image/avif');
}

const XMP_UUID = isoBox(
	'uuid',
	Buffer.from('be7acfcb97a942e89c71999491e3afac', 'hex'),
	XMP_WITH_GPS
);

test.describe('Image optimization at import: review round 4', () => {
	test('a kept JPEG loses an APP0 JFXX thumbnail and its Exif block', async ({ page }) => {
		await openNote(page);
		const source = JPEG_WITH_JFXX_THUMBNAIL;
		test.skip(!(await canDecode(page, 'image/jpeg', source)), 'This engine rejects the fixture.');
		expect(hasPrivateData(source)).toBe(true);
		await dropFiles(page, [{ name: 'thumbnail.jpg', type: 'image/jpeg', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/jpeg');
		expect(hasPrivateData(image!.bytes)).toBe(false);
		expect(image!.bytes.includes(Buffer.from('JFXX'))).toBe(false);
		// The rotation stays as a minimal Exif block. The JFIF segment and the image data stay.
		expect(exifTags(image!.bytes)).toEqual([[{ tag: 0x0112, value: 6 }]]);
		const expected = withoutSegments(
			source,
			(segment) =>
				segment.marker === 0xe1 ||
				(segment.marker === 0xe0 &&
					source.subarray(segment.start + 4, segment.start + 8).toString('latin1') === 'JFXX')
		);
		expect(withoutApp1(image!.bytes).equals(expected)).toBe(true);
	});

	test('a kept JPEG loses the thumbnail of its JFIF segment', async ({ page }) => {
		await openNote(page);
		const plain = await canvasBytes(page, {
			kind: 'photo',
			width: 600,
			height: 400,
			type: 'image/jpeg',
			quality: 0.5,
			noise: 30
		});
		const body = withoutSegments(plain, (segment) => segment.marker === 0xe0).subarray(2);
		const soi = plain.subarray(0, 2);
		// A 2x2 RGB thumbnail is 12 bytes: the private marker of the fixtures.
		const source = Buffer.concat([soi, jfifApp0(2, 2, Buffer.from('MDSH-PRIVATE')), body]);
		test.skip(!(await canDecode(page, 'image/jpeg', source)), 'This engine rejects the fixture.');
		await dropFiles(page, [{ name: 'jfif.jpg', type: 'image/jpeg', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/jpeg');
		expect(hasPrivateData(image!.bytes)).toBe(false);
		expect(image!.bytes.equals(Buffer.concat([soi, jfifApp0(0, 0), body]))).toBe(true);
	});

	test('a static AVIF loses a uuid box in its meta box', async ({ page }) => {
		await openNote(page);
		const source = AVIF_WITH_UUID_IN_META;
		test.skip(!(await canDecode(page, 'image/avif', source)), 'This engine cannot decode AVIF.');
		expect(hasPrivateData(source)).toBe(true);
		await dropFiles(page, [{ name: 'uuid.avif', type: 'image/avif', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/avif');
		expect(image!.bytes.length).toBe(source.length);
		expect(hasPrivateData(image!.bytes)).toBe(false);
		expect(await decode(page, image!.uri)).toEqual(
			await decode(page, dataUri('image/avif', source))
		);
	});

	test('a static AVIF loses a uuid box in its item properties', async ({ page }) => {
		await openNote(page);
		const source = editedStaticAvif(LARGE_AVIF_WITH_EXIF, {
			meta: (meta) => appendedBox(meta, 12, ['iprp', 'ipco'], XMP_UUID)
		});
		test.skip(!(await canDecode(page, 'image/avif', source)), 'This engine cannot decode AVIF.');
		expect(hasPrivateData(source)).toBe(true);
		await dropFiles(page, [{ name: 'iprp.avif', type: 'image/avif', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/avif');
		expect(image!.bytes.length).toBe(source.length);
		expect(hasPrivateData(image!.bytes)).toBe(false);
		expect(await decode(page, image!.uri)).toEqual(
			await decode(page, dataUri('image/avif', source))
		);
	});

	test('a static AVIF with an Exif item and no item location is not stored as AVIF', async ({
		page
	}) => {
		await openNote(page);
		// The `iinf` box lists the Exif item, but `iloc` has no entry for it. Its data stays in `mdat`.
		const source = editedStaticAvif(LARGE_AVIF_WITH_EXIF, {
			extents: (id, extents) => (id === 2 ? null : extents)
		});
		expect(hasPrivateData(source)).toBe(true);
		await expectRefusedAvif(page, 'no-iloc.avif', source);
	});

	test('a static AVIF with an Exif item shorter than an empty Exif block is not stored as AVIF', async ({
		page
	}) => {
		await openNote(page);
		const [offset, length] = exifItemExtent(LARGE_AVIF_WITH_EXIF);
		const source = editedStaticAvif(LARGE_AVIF_WITH_EXIF, {
			extents: (id, extents) => (id === 2 ? [[offset, 10]] : extents)
		});
		// No byte of the old Exif data stays after the 10 byte item.
		source.fill(0, offset + 10, offset + length);
		await expectRefusedAvif(page, 'short-exif.avif', source);
	});

	test('a static AVIF whose Exif item points at its box tree is not stored as AVIF', async ({
		page
	}) => {
		await openNote(page);
		const [, length] = exifItemExtent(LARGE_AVIF_WITH_EXIF);
		// The Exif extent covers `ftyp` and the start of `meta`. Its real data stays in `mdat`.
		const source = editedStaticAvif(LARGE_AVIF_WITH_EXIF, {
			extents: (id, extents) => (id === 2 ? [[0, length]] : extents)
		});
		expect(hasPrivateData(source)).toBe(true);
		await expectRefusedAvif(page, 'overlap.avif', source);
	});
});

// ---------------------------------------------------------------------------
// Review round 5 fixtures

const PRIVATE_TEXT = Buffer.from('MDSH-PRIVATE GPSLatitude 48.85', 'latin1');

/** Puts segments after the JFIF APP0 segment (or after SOI) of a JPEG. */
function withSegments(jpeg: Buffer, ...segments: Buffer[]): Buffer {
	return withApp1(jpeg, Buffer.concat(segments));
}

/** An Adobe APP14 segment: version, two flag words and the color transform. */
function adobeApp14(version: number, flags0: number, flags1: number, transform: number): Buffer {
	const body = Buffer.alloc(12);
	body.write('Adobe', 0, 'latin1');
	body.writeUInt16BE(version, 5);
	body.writeUInt16BE(flags0, 7);
	body.writeUInt16BE(flags1, 9);
	body[11] = transform;
	return jpegSegment(0xee, body);
}

/**
 * Adds `extra` at the end of the box at `path` in the `moov` box of an AVIF
 * sequence of ffmpeg. The chunk offsets (`stco`) and the item offsets (`iloc`
 * version 0, 4 byte fields) of the data after `moov` move to match.
 */
function grownMoovAvif(source: Buffer, path: string[], extra: Buffer): Buffer {
	const top = isoBoxes(source);
	const moov = top.find((box) => box.type === 'moov')!;
	const newMoov = appendedBox(moov.data, 8, path, extra);
	const shift = newMoov.length - moov.data.length;
	const stco = newMoov.indexOf('stco');
	for (let index = 0; index < newMoov.readUInt32BE(stco + 8); index++) {
		const at = stco + 12 + index * 4;
		newMoov.writeUInt32BE(newMoov.readUInt32BE(at) + shift, at);
	}
	const parts = top.map((box) => {
		if (box === moov) return newMoov;
		if (box.type !== 'meta') return box.data;
		const meta = Buffer.from(box.data);
		const ilocAt = meta.indexOf('iloc') - 4;
		for (let at = ilocAt + 16, index = 0; index < meta.readUInt16BE(ilocAt + 14); index++) {
			const count = meta.readUInt16BE(at + 4);
			for (let extent = 0; extent < count; extent++) {
				const offsetAt = at + 6 + extent * 8;
				const offset = meta.readUInt32BE(offsetAt);
				if (offset > moov.start) meta.writeUInt32BE(offset + shift, offsetAt);
			}
			at += 6 + count * 8;
		}
		return meta;
	});
	return Buffer.concat(parts);
}

test.describe('Image optimization at import: review round 5', () => {
	test('a kept JPEG loses its comment and the APP14 segments that are not Adobe blocks', async ({
		page
	}) => {
		await openNote(page);
		const plain = await canvasBytes(page, {
			kind: 'photo',
			width: 600,
			height: 400,
			type: 'image/jpeg',
			quality: 0.5,
			noise: 30
		});
		// An APP14 block with another name, an Adobe block with a tail, and a comment.
		const source = withSegments(
			plain,
			jpegSegment(0xee, PRIVATE_TEXT),
			jpegSegment(0xee, Buffer.concat([adobeApp14(100, 0, 0, 1).subarray(4), PRIVATE_TEXT])),
			jpegSegment(0xfe, PRIVATE_TEXT)
		);
		test.skip(!(await canDecode(page, 'image/jpeg', source)), 'This engine rejects the fixture.');
		expect(hasPrivateData(source)).toBe(true);
		await dropFiles(page, [{ name: 'com.jpg', type: 'image/jpeg', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/jpeg');
		expect(hasPrivateData(image!.bytes)).toBe(false);
		expect(image!.bytes.equals(plain)).toBe(true);
	});

	test('a kept JPEG loses a reserved JPGn segment', async ({ page }) => {
		await openNote(page);
		const plain = await canvasBytes(page, {
			kind: 'photo',
			width: 600,
			height: 400,
			type: 'image/jpeg',
			quality: 0.5,
			noise: 30
		});
		const source = withSegments(plain, jpegSegment(0xf3, PRIVATE_TEXT));
		test.skip(!(await canDecode(page, 'image/jpeg', source)), 'This engine rejects the fixture.');
		await dropFiles(page, [{ name: 'jpgn.jpg', type: 'image/jpeg', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/jpeg');
		expect(hasPrivateData(image!.bytes)).toBe(false);
		expect(image!.bytes.equals(plain)).toBe(true);
	});

	test('a kept JPEG loses a comment and an application block after its scan data', async ({
		page
	}) => {
		await openNote(page);
		const plain = await canvasBytes(page, {
			kind: 'photo',
			width: 600,
			height: 400,
			type: 'image/jpeg',
			quality: 0.5,
			noise: 30
		});
		// The segments go between the entropy data and EOI.
		const eoi = plain.length - 2;
		expect(plain.subarray(eoi).equals(Buffer.from([0xff, 0xd9]))).toBe(true);
		const source = Buffer.concat([
			plain.subarray(0, eoi),
			jpegSegment(0xfe, PRIVATE_TEXT),
			jpegSegment(0xe5, PRIVATE_TEXT),
			plain.subarray(eoi)
		]);
		test.skip(!(await canDecode(page, 'image/jpeg', source)), 'This engine rejects the fixture.');
		expect(hasPrivateData(source)).toBe(true);
		await dropFiles(page, [{ name: 'tail.jpg', type: 'image/jpeg', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/jpeg');
		expect(hasPrivateData(image!.bytes)).toBe(false);
		expect(image!.bytes.equals(plain)).toBe(true);
	});

	test('a kept JPEG keeps an Adobe block and an ICC profile in two chunks', async ({ page }) => {
		await openNote(page);
		const plain = await canvasBytes(page, {
			kind: 'photo',
			width: 600,
			height: 400,
			type: 'image/jpeg',
			quality: 0.5,
			noise: 30
		});
		const chunk = (index: number) =>
			jpegSegment(
				0xe2,
				Buffer.concat([
					Buffer.from('ICC_PROFILE\0', 'latin1'),
					Buffer.from([index, 2]),
					Buffer.alloc(64)
				])
			);
		// The canvas JPEG of some engines has its own ICC profile. Only one profile can stay.
		const withoutIcc = withoutSegments(plain, (segment) => segment.marker === 0xe2);
		const source = withSegments(withoutIcc, chunk(1), chunk(2), adobeApp14(100, 0, 0, 1));
		test.skip(!(await canDecode(page, 'image/jpeg', source)), 'This engine rejects the fixture.');
		await dropFiles(page, [{ name: 'adobe.jpg', type: 'image/jpeg', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/jpeg');
		expect(image!.bytes.equals(source)).toBe(true);
	});

	test('a static AVIF with two location entries for its Exif item is not stored as AVIF', async ({
		page
	}) => {
		await openNote(page);
		// 18 zero bytes that no item uses go at the end of `mdat`. A second entry
		// of item 2 points at them. A reader that takes the first entry finds the
		// GPS position.
		const top = isoBoxes(LARGE_AVIF_WITH_EXIF);
		const mdat = top.at(-1)!;
		expect(mdat.type).toBe('mdat');
		const padded = Buffer.concat([mdat.data, Buffer.alloc(18)]);
		padded.writeUInt32BE(padded.length);
		const base = Buffer.concat([LARGE_AVIF_WITH_EXIF.subarray(0, mdat.start), padded]);
		const decoy = Buffer.concat([
			uint16be(2),
			uint16be(0),
			uint16be(1),
			uint32be(mdat.end),
			uint32be(18)
		]);
		const source = editedStaticAvif(base, {
			meta: (meta) => {
				const children = isoBoxes(meta, 12).map((child) => {
					if (child.type !== 'iloc') return child.data;
					const iloc = Buffer.concat([child.data, decoy]);
					iloc.writeUInt32BE(iloc.length);
					iloc.writeUInt16BE(iloc.readUInt16BE(14) + 1, 14);
					return iloc;
				});
				const grown = Buffer.concat([meta.subarray(0, 12), ...children]);
				grown.writeUInt32BE(grown.length);
				return grown;
			}
		});
		expect(hasPrivateData(source)).toBe(true);
		await expectRefusedAvif(page, 'duplicate.avif', source);
	});

	test('a static AVIF loses udta and xml boxes in its meta box', async ({ page }) => {
		await openNote(page);
		const source = editedStaticAvif(LARGE_AVIF_WITH_EXIF, {
			meta: (meta) =>
				appendedBox(
					appendedBox(meta, 12, [], isoBox('udta', XMP_UUID)),
					12,
					[],
					isoBox('xml ', Buffer.alloc(4), XMP_WITH_GPS)
				)
		});
		test.skip(!(await canDecode(page, 'image/avif', source)), 'This engine cannot decode AVIF.');
		expect(hasPrivateData(source)).toBe(true);
		await dropFiles(page, [{ name: 'xml.avif', type: 'image/avif', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/avif');
		expect(image!.bytes.length).toBe(source.length);
		expect(hasPrivateData(image!.bytes)).toBe(false);
		expect(await decode(page, image!.uri)).toEqual(
			await decode(page, dataUri('image/avif', source))
		);
	});

	test('a static AVIF with a second item property box is not stored as AVIF', async ({ page }) => {
		await openNote(page);
		const source = editedStaticAvif(LARGE_AVIF_WITH_EXIF, {
			meta: (meta) => appendedBox(meta, 12, [], isoBox('iprp', isoBox('ipco', XMP_UUID)))
		});
		expect(hasPrivateData(source)).toBe(true);
		await expectRefusedAvif(page, 'second-iprp.avif', source);
	});

	test('a static AVIF loses a free box payload and the data that no item uses', async ({
		page
	}) => {
		await openNote(page);
		// The bytes at the end of `mdat` belong to no item. The `free` box is after `mdat`.
		const top = isoBoxes(LARGE_AVIF_WITH_EXIF);
		const mdat = top.at(-1)!;
		expect(mdat.type).toBe('mdat');
		const grown = Buffer.concat([mdat.data, PRIVATE_TEXT]);
		grown.writeUInt32BE(grown.length);
		const source = Buffer.concat([
			LARGE_AVIF_WITH_EXIF.subarray(0, mdat.start),
			grown,
			isoBox('free', XMP_WITH_GPS)
		]);
		test.skip(!(await canDecode(page, 'image/avif', source)), 'This engine cannot decode AVIF.');
		expect(hasPrivateData(source)).toBe(true);
		await dropFiles(page, [{ name: 'free.avif', type: 'image/avif', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/avif');
		expect(image!.bytes.length).toBe(source.length);
		expect(hasPrivateData(image!.bytes)).toBe(false);
		expect(await decode(page, image!.uri)).toEqual(
			await decode(page, dataUri('image/avif', source))
		);
	});

	test('an animated AVIF loses uuid and udta boxes deep in its track', async ({ page }) => {
		await openNote(page);
		const udta = isoBox(
			'udta',
			isoBox('\u00a9xyz', uint16be(18), uint16be(0x15c7), Buffer.from('+48.8500+002.3500/'))
		);
		const source = grownMoovAvif(
			grownMoovAvif(ANIMATED_AVIF, ['trak', 'mdia', 'minf', 'stbl'], XMP_UUID),
			['trak', 'mdia'],
			udta
		);
		test.skip(!(await canDecode(page, 'image/avif', source)), 'This engine cannot decode AVIF.');
		expect(hasPrivateData(source)).toBe(true);
		await dropFiles(page, [{ name: 'deep.avif', type: 'image/avif', bytes: source }]);
		const [image] = await storedImages(page);
		expect(image!.mime).toBe('image/avif');
		expect(image!.bytes.length).toBe(source.length);
		expect(hasPrivateData(image!.bytes)).toBe(false);
		expect(await shownFrames(page, 'image/avif', image!.bytes)).toEqual(
			await shownFrames(page, 'image/avif', source)
		);
	});
});
