import { presentationContentStart } from '../presentation/detect';

export type Settings = Record<string, unknown>;

/** A larger header is not a slide header. The limit bounds the YAML work. */
const MAX_YAML_CHARS = 64 * 1024;

export function isSettings(value: unknown): value is Settings {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

type Yaml = typeof import('js-yaml');
let yaml: Yaml | undefined;

/** Loads the YAML parser. Call it before the synchronous functions below. */
export async function prepareSettings(): Promise<void> {
	yaml ??= await import('js-yaml');
}

/** Parses a YAML map. Text that is not a map returns null. */
export function parseSettings(source: string): Settings | null {
	if (source.length > MAX_YAML_CHARS || !source.includes(':')) return null;
	if (!yaml) throw new Error('The YAML parser is not loaded');
	try {
		// The slide tools accept `color: #fff`, which strict YAML reads as a comment.
		const value = yaml.load(source.replace(/^([ \t]*[\w-]+:[ \t]+)(#[\w-]+)[ \t]*$/gm, '$1"$2"'), {
			schema: yaml.JSON_SCHEMA
		});
		return isSettings(value) ? value : null;
	} catch {
		return null;
	}
}

/**
 * Splits the front matter from the slides. A deck that starts with a separator
 * has no front matter, so its first slide stays in the body.
 */
export function readFrontMatter(source: string): { raw: string; data: Settings; body: string } {
	const end = presentationContentStart(source);
	const raw = source.slice(0, end);
	const data = parseSettings(raw.replace(/^\uFEFF?---[ \t]*\r?\n/, '').replace(/\r?\n---\s*$/, ''));
	return data ? { raw, data, body: source.slice(end) } : { raw: '', data: {}, body: source };
}

export function text(value: unknown): string {
	return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}
