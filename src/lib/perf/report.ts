// Report building and reading for the performance dashboard (issue #945).
//
// The JSON export uses the `deckmark-interactions/1` format of issue #993, so
// scripts/benchmark-interactions.mjs and this dashboard produce reports that
// one consumer can read. A report from another source is compared with the
// local samples only when corpus.version, corpus.sha256, machineClass and
// browser are equal, as docs/PERFORMANCE.md requires. Nothing here makes a
// network request: the export writes a local file and the import reads a file
// the user selected.
import { editionManifest, EDITION } from '#lib/edition.js';
import { isDesktop } from '#lib/desktop.js';
import { version } from '../../../package.json';
import type { PerfSample } from './samples.js';
import { summarizeSamples } from './samples.js';

export const REPORT_SCHEMA = 'deckmark-interactions/1';
export const USER_CORPUS_ID = 'user-library';
export const USER_CORPUS_VERSION = 1;

export interface PerfCorpus {
	id: string;
	version: number;
	documents: number;
	openDocuments: number;
	bytes: number;
	sha256: string;
	features: string[];
}

export interface PerfEnvironment {
	environmentClass: 'desktop-browser' | 'installed-pwa' | 'native-webview' | 'physical-device';
	browser: { name: string; version: string; headless: boolean };
	processor: number | null;
	memoryGb: number | null;
	platform: string;
}

export interface MetricSummary {
	runs: number;
	unit: string;
	measured: boolean;
	complete: boolean;
	p50: number;
	p95: number;
	min: number;
	max: number;
}

export interface InteractionReport {
	schema: string;
	environmentClass: string;
	machineClass: string;
	device: null | { model: string; os: string; webview: string; build: string };
	command: string[];
	corpus: PerfCorpus;
	build: {
		mode: string;
		edition: string;
		version: string;
		source: string | null;
		files: number | null;
		sha256: string | null;
	};
	browser: { name: string; version: string; headless: boolean };
	environment: Record<string, unknown>;
	/** Interaction, then metric, then the summary fields of docs/PERFORMANCE.md. */
	summary: Record<string, Record<string, MetricSummary>>;
	/** Interaction, then one row of raw values per sample. */
	samples: Record<string, Array<{ at: number; ms: number; detail?: string }>>;
	budget: {
		status: string;
		problems: string[];
		interactions: Record<string, { status: string }>;
	};
}

export function detectEnvironment(): PerfEnvironment {
	const ua = navigator.userAgent;
	const standalone = matchMedia('(display-mode: standalone)').matches;
	const environmentClass = isDesktop()
		? 'native-webview'
		: standalone
			? 'installed-pwa'
			: 'desktop-browser';
	let name = 'unknown';
	let version = '';
	const firefox = ua.match(/Firefox\/([\d.]+)/);
	const chrome = ua.match(/Chrome\/([\d.]+)/);
	const safari = ua.match(/Version\/([\d.]+).*Safari/);
	if (firefox) {
		name = 'firefox';
		version = firefox[1]!;
	} else if (chrome) {
		name = ua.includes('Edg/') ? 'edge' : 'chromium';
		version = chrome[1]!;
	} else if (safari) {
		name = 'webkit';
		version = safari[1]!;
	}
	const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
	return {
		environmentClass,
		browser: { name, version, headless: false },
		processor: navigator.hardwareConcurrency ?? null,
		memoryGb: typeof memory === 'number' ? memory : null,
		platform: navigator.platform
	};
}

/** UTF-8 byte length without building the encoded copy. */
function utf8Length(text: string): number {
	let bytes = 0;
	for (let index = 0; index < text.length; index += 1) {
		const code = text.charCodeAt(index);
		if (code < 0x80) bytes += 1;
		else if (code < 0x800) bytes += 2;
		else if (code >= 0xd800 && code <= 0xdbff) {
			bytes += 4;
			index += 1;
		} else bytes += 3;
	}
	return bytes;
}

async function sha256Hex(text: string): Promise<string> {
	const bytes = new TextEncoder().encode(text);
	const digest = await crypto.subtle.digest('SHA-256', bytes);
	return Array.from(new Uint8Array(digest))
		.map((byte) => byte.toString(16).padStart(2, '0'))
		.join('');
}

/**
 * Describe the user library as a corpus. The hash covers the shape of the
 * library (one entry per document: id, kind and byte length), never the text
 * itself, so two exports of the same library compare equal and a changed
 * library does not.
 */
export async function computeCorpus(openDocuments: number): Promise<PerfCorpus> {
	const { db } = await import('#lib/db.js');
	const rows = await db.drafts.orderBy('id').toArray();
	const shape: string[] = [];
	let bytes = 0;
	for (const row of rows) {
		const length = typeof row.content === 'string' ? utf8Length(row.content) : 0;
		bytes += length;
		shape.push(`${row.id}:${row.kind ?? 'note'}:${length}`);
	}
	return {
		id: USER_CORPUS_ID,
		version: USER_CORPUS_VERSION,
		documents: rows.length,
		openDocuments,
		bytes,
		sha256: await sha256Hex(shape.join('\n')),
		features: []
	};
}

export function buildJsonReport(
	samples: PerfSample[],
	corpus: PerfCorpus,
	environment: PerfEnvironment,
	openDocuments: number
): InteractionReport {
	const summary = summarizeSamples(samples);
	// Group the raw samples by interaction, as docs/PERFORMANCE.md requires:
	// samples is interaction, then one row of raw values per sample.
	const samplesByKind: Record<string, Array<{ at: number; ms: number; detail?: string }>> = {};
	for (const sample of samples) {
		(samplesByKind[sample.kind] ??= []).push({
			at: sample.at,
			ms: sample.ms,
			...(sample.detail ? { detail: sample.detail } : {})
		});
	}
	// The dashboard records one metric (ms) per interaction. The summary nests
	// interaction then metric, with the full field set of docs/PERFORMANCE.md.
	const summaryByKind: Record<string, Record<string, MetricSummary>> = {};
	for (const row of summary) {
		const values = samples.filter((sample) => sample.kind === row.kind).map((sample) => sample.ms);
		summaryByKind[row.kind] = {
			ms: {
				runs: row.runs,
				unit: 'ms',
				measured: row.runs > 0,
				complete: true,
				p50: row.p50,
				p95: row.p95,
				min: values.length > 0 ? Math.round(Math.min(...values) * 10) / 10 : 0,
				max: row.max
			}
		};
	}
	const interactions: Record<string, { status: string }> = {};
	for (const row of summary) {
		interactions[row.kind] = { status: 'incomplete' };
	}
	return {
		schema: REPORT_SCHEMA,
		environmentClass: environment.environmentClass,
		// A personal library is not the library-900 corpus, so no machine class
		// budget applies. docs/PERFORMANCE.md: a result of one class is not
		// evidence for another class.
		machineClass: 'unclassified',
		device: null,
		command: ['deckmark performance dashboard', 'export'],
		corpus: { ...corpus, openDocuments },
		build: {
			mode: 'browser-session',
			edition: EDITION,
			version,
			// The browser cannot know its own source revision without a build
			// define; null is honest, not zero.
			source: null,
			files: null,
			sha256: null
		},
		browser: environment.browser,
		environment: {
			capturedAt: new Date().toISOString(),
			platform: environment.platform,
			processor: environment.processor,
			memoryGb: environment.memoryGb,
			editionFeatures: editionManifest().features
		},
		summary: summaryByKind,
		samples: samplesByKind,
		budget: {
			status: 'incomplete',
			problems: ['corpus-not-library-900', 'machine-class-unclassified'],
			interactions
		}
	};
}

const KIND_LABELS: Record<string, string> = {
	startup: 'App start',
	modeSwitch: 'Mode switch',
	documentSwitch: 'Document switch',
	search: 'Search',
	frame: 'Longest frame gap',
	longtask: 'Long task'
};

export function buildMarkdownReport(report: InteractionReport): string {
	const lines: string[] = [];
	lines.push('# DeckMark local performance report', '');
	lines.push(`- Schema: ${report.schema}`);
	lines.push(`- Environment class: ${report.environmentClass}`);
	lines.push(`- Machine class: ${report.machineClass}`);
	lines.push(`- Browser: ${report.browser.name} ${report.browser.version}`);
	lines.push(`- App version: ${report.build.version} (${report.build.edition} edition)`);
	lines.push(`- Captured: ${String(report.environment.capturedAt ?? '')}`);
	lines.push(
		`- Corpus: ${report.corpus.id} version ${report.corpus.version}, ${report.corpus.documents} documents, ${report.corpus.bytes} bytes`
	);
	lines.push(`- Corpus sha256: ${report.corpus.sha256}`);
	lines.push('');
	lines.push('No budget applies to a personal library. The budgets in docs/PERFORMANCE.md');
	lines.push('apply to the library-900 corpus on a desktop-browser-4core machine.');
	lines.push('');
	lines.push('| Interaction | Runs | p50 (ms) | p95 (ms) | Max (ms) |');
	lines.push('| --- | ---: | ---: | ---: | ---: |');
	for (const [kind, metrics] of Object.entries(report.summary)) {
		const row = metrics.ms;
		if (!row) continue;
		lines.push(
			`| ${KIND_LABELS[kind] ?? kind} | ${row.runs} | ${row.p50} | ${row.p95} | ${row.max} |`
		);
	}
	lines.push('');
	lines.push('Recorded locally in IndexedDB. No network request was made and no result');
	lines.push('was sent automatically.');
	return lines.join('\n') + '\n';
}

export type ExternalReportResult =
	| { ok: true; report: InteractionReport }
	| { ok: false; error: 'not-json' | 'unknown-schema' | 'missing-fields' };

/** Read a report file the user selected. Rejects an unknown schema. */
export function parseExternalReport(text: string): ExternalReportResult {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		return { ok: false, error: 'not-json' };
	}
	if (typeof parsed !== 'object' || parsed === null) return { ok: false, error: 'not-json' };
	const raw = parsed as Record<string, unknown>;
	if (raw.schema !== REPORT_SCHEMA) return { ok: false, error: 'unknown-schema' };
	if (!raw.corpus || !raw.browser || !raw.summary) {
		return { ok: false, error: 'missing-fields' };
	}
	// The summary must nest interaction then metric. A scalar or array value
	// is not a deckmark-interactions/1 summary and must not render as rows.
	// Each metric must also be a MetricSummary object, not a plain number or
	// string, so an imported report cannot show empty rows.
	const summary = raw.summary as Record<string, unknown>;
	for (const metrics of Object.values(summary)) {
		if (typeof metrics !== 'object' || metrics === null || Array.isArray(metrics)) {
			return { ok: false, error: 'missing-fields' };
		}
		for (const metric of Object.values(metrics as Record<string, unknown>)) {
			if (typeof metric !== 'object' || metric === null || Array.isArray(metric)) {
				return { ok: false, error: 'missing-fields' };
			}
			const record = metric as Record<string, unknown>;
			if (
				typeof record.runs !== 'number' ||
				typeof record.unit !== 'string' ||
				typeof record.measured !== 'boolean' ||
				typeof record.complete !== 'boolean' ||
				typeof record.p50 !== 'number' ||
				typeof record.p95 !== 'number' ||
				typeof record.min !== 'number' ||
				typeof record.max !== 'number'
			) {
				return { ok: false, error: 'missing-fields' };
			}
		}
	}
	return { ok: true, report: parsed as InteractionReport };
}

/**
 * docs/PERFORMANCE.md: compare two reports only when corpus.version,
 * corpus.sha256, machineClass and browser are equal.
 */
export function comparability(
	external: InteractionReport,
	localCorpus: PerfCorpus,
	localEnvironment: PerfEnvironment
): { comparable: boolean; reason: string } {
	if (external.corpus.version !== localCorpus.version) {
		return { comparable: false, reason: 'corpus-version' };
	}
	if (external.corpus.sha256 !== localCorpus.sha256) {
		return { comparable: false, reason: 'corpus-sha256' };
	}
	if (external.machineClass !== 'unclassified') {
		return { comparable: false, reason: 'machine-class' };
	}
	if (
		external.browser.name !== localEnvironment.browser.name ||
		external.browser.version !== localEnvironment.browser.version
	) {
		return { comparable: false, reason: 'browser' };
	}
	return { comparable: true, reason: 'match' };
}

export interface ImportedRow {
	interaction: string;
	metric: string;
	runs: number;
	p50: number;
	p95: number;
}

/**
 * One row per interaction and metric of an imported report, in file order.
 * The panel shows these rows next to the local samples; the comparability
 * verdict states whether the values may be compared at all.
 */
export function importedRows(report: InteractionReport): ImportedRow[] {
	const rows: ImportedRow[] = [];
	for (const [interaction, metrics] of Object.entries(report.summary)) {
		for (const [metric, summary] of Object.entries(metrics)) {
			rows.push({
				interaction,
				metric,
				runs: summary.runs,
				p50: summary.p50,
				p95: summary.p95
			});
		}
	}
	return rows;
}
