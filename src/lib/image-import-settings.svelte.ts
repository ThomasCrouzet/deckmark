// Settings for image optimization at import. The values persist in
// localStorage through `preferences.ts`. A blocked or empty storage gives the
// defaults and never blocks an import.

import { IMAGE_IMPORT } from './config';
import { readPreference, subscribePreference, writePreference } from './preferences';

export const IMAGE_OPTIMIZE_KEY = 'mdsh:image-optimize';
export const IMAGE_MAX_EDGE_KEY = 'mdsh:image-max-edge';
export const IMAGE_QUALITY_KEY = 'mdsh:image-quality';

export type ImageMaxEdge = (typeof IMAGE_IMPORT.maxEdgePresets)[number] | 'original';
export type ImageQuality = keyof typeof IMAGE_IMPORT.quality;

export interface ImageImportSettings {
	enabled: boolean;
	maxEdge: ImageMaxEdge;
	quality: ImageQuality;
}

export const IMAGE_MAX_EDGES: readonly ImageMaxEdge[] = [
	...IMAGE_IMPORT.maxEdgePresets,
	'original'
];
export const IMAGE_QUALITIES: readonly ImageQuality[] = ['small', 'balanced', 'high'];

function parseEnabled(value: string | null): boolean {
	return value !== '0';
}

function parseMaxEdge(value: string | null): ImageMaxEdge {
	if (value === 'original') return value;
	const edge = Number(value);
	return (IMAGE_IMPORT.maxEdgePresets as readonly number[]).includes(edge)
		? (edge as ImageMaxEdge)
		: IMAGE_IMPORT.defaultMaxEdge;
}

function parseQuality(value: string | null): ImageQuality {
	return IMAGE_QUALITIES.includes(value as ImageQuality) ? (value as ImageQuality) : 'balanced';
}

// Values that storage did not accept. They apply for this session, so the
// import uses the values that the settings show.
const unsaved: Record<string, string | undefined> = {};

function read(key: string): string | null {
	return unsaved[key] ?? readPreference(key);
}

function write(key: string, value: string): void {
	unsaved[key] = writePreference(key, value) ? undefined : value;
}

/** Reads the current values. Each import reads them again, so other tabs agree. */
export function readImageImportSettings(): ImageImportSettings {
	return {
		enabled: parseEnabled(read(IMAGE_OPTIMIZE_KEY)),
		maxEdge: parseMaxEdge(read(IMAGE_MAX_EDGE_KEY)),
		quality: parseQuality(read(IMAGE_QUALITY_KEY))
	};
}

class ImageImportSettingsStore {
	enabled = $state(true);
	maxEdge = $state<ImageMaxEdge>(IMAGE_IMPORT.defaultMaxEdge);
	quality = $state<ImageQuality>('balanced');
	private subscribed = false;

	load(): void {
		const current = readImageImportSettings();
		this.enabled = current.enabled;
		this.maxEdge = current.maxEdge;
		this.quality = current.quality;
		if (this.subscribed) return;
		this.subscribed = true;
		subscribePreference(IMAGE_OPTIMIZE_KEY, (value) => (this.enabled = parseEnabled(value)));
		subscribePreference(IMAGE_MAX_EDGE_KEY, (value) => (this.maxEdge = parseMaxEdge(value)));
		subscribePreference(IMAGE_QUALITY_KEY, (value) => (this.quality = parseQuality(value)));
	}

	setEnabled(enabled: boolean): void {
		this.enabled = enabled;
		write(IMAGE_OPTIMIZE_KEY, enabled ? '1' : '0');
	}

	setMaxEdge(maxEdge: ImageMaxEdge): void {
		this.maxEdge = maxEdge;
		write(IMAGE_MAX_EDGE_KEY, String(maxEdge));
	}

	setQuality(quality: ImageQuality): void {
		this.quality = quality;
		write(IMAGE_QUALITY_KEY, quality);
	}
}

export const imageImportSettings = new ImageImportSettingsStore();
