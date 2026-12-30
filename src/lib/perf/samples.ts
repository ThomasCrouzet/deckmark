// Local-only performance sampling for the dashboard of issue #945.
//
// The sampler records interaction times in this browser and stores them in a
// separate IndexedDB database (`mdsh-perf`), never in the document database.
// It is disabled by default, it makes no network request, and it sends no
// result anywhere. The export writes one local file that the user attaches to
// an issue by hand. The JSON export uses the `deckmark-interactions/1` report
// format of issue #993 so a benchmark report and a dashboard report can be
// read by the same consumer.
//
// Issue #945 asks for PerformanceObserver sampling. Long tasks come from a
// PerformanceObserver on `longtask` entries, the same source as
// scripts/benchmark-local.mjs and scripts/benchmark-stress-web.mjs, so a
// dashboard sample compares with the benchmark long-task numbers. The rAF gap
// loop stays as a fallback for engines without longtask support.
import { browser } from '$app/env';
import { isPerfEnabled, writePerfEnabled, PERF_SETTING_KEY } from './setting.js';

export { PERF_SETTING_KEY, isPerfEnabled };

export function setPerfEnabled(on: boolean): void {
	writePerfEnabled(on);
	if (on) void startSampling();
	else stopSampling();
}
export const PERF_DB_NAME = 'mdsh-perf';
const PERF_DB_VERSION = 1;
const SAMPLE_STORE = 'samples';
const MAX_SAMPLES = 2000;
const MAX_FRAME_SAMPLES = 500;
const MAX_LONGTASK_SAMPLES = 500;
// Two frames at 60 Hz. Shorter gaps are normal scheduling noise.
const FRAME_GAP_MS = 32;
// An interaction that does not reach its target content in 30 s is not
// recorded: the app was not usable, and the dashboard must not present it as
// a slow interaction.
const INTERACTION_TIMEOUT_MS = 30_000;

export type PerfKind =
	'startup' | 'modeSwitch' | 'documentSwitch' | 'search' | 'frame' | 'longtask';

export interface PerfSample {
	id?: number;
	kind: PerfKind;
	/** Epoch milliseconds of the sample. */
	at: number;
	/** Measured duration in milliseconds. */
	ms: number;
	/** Optional label such as the target mode or the timing metric name. */
	detail?: string | undefined;
}

export interface PerfSummary {
	kind: PerfKind;
	runs: number;
	p50: number;
	p95: number;
	max: number;
}

function openDb(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(PERF_DB_NAME, PERF_DB_VERSION);
		request.onupgradeneeded = () => {
			const db = request.result;
			if (!db.objectStoreNames.contains(SAMPLE_STORE)) {
				const store = db.createObjectStore(SAMPLE_STORE, { keyPath: 'id', autoIncrement: true });
				store.createIndex('kind', 'kind', { unique: false });
			}
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error('perf db open failed'));
	});
}

export async function addSample(sample: PerfSample): Promise<void> {
	const db = await openDb();
	try {
		await new Promise<void>((resolve, reject) => {
			const tx = db.transaction(SAMPLE_STORE, 'readwrite');
			const store = tx.objectStore(SAMPLE_STORE);
			store.add(sample);
			const countRequest = store.count();
			countRequest.onsuccess = () => {
				let excess = countRequest.result - MAX_SAMPLES;
				if (excess <= 0) return;
				const cursorRequest = store.openCursor();
				cursorRequest.onsuccess = () => {
					const cursor = cursorRequest.result;
					if (!cursor || excess <= 0) return;
					cursor.delete();
					excess -= 1;
					cursor.continue();
				};
			};
			tx.oncomplete = () => resolve();
			tx.onerror = () => reject(tx.error ?? new Error('perf sample write failed'));
			tx.onabort = () => reject(tx.error ?? new Error('perf sample write aborted'));
		});
	} finally {
		db.close();
	}
}

async function databaseExists(): Promise<boolean> {
	// Without indexedDB.databases a read cannot tell whether the database
	// exists without creating it. Answer with the opt-in state instead, so a
	// panel visit never creates the database before the user enables sampling.
	if (typeof indexedDB.databases !== 'function') return isPerfEnabled();
	const list = await indexedDB.databases();
	return list.some((db) => db.name === PERF_DB_NAME);
}

export async function listSamples(): Promise<PerfSample[]> {
	// A read must not create the database: with the feature disabled there is
	// nothing to read and no `mdsh-perf` database may appear.
	if (!(await databaseExists())) return [];
	const db = await openDb();
	try {
		return await new Promise<PerfSample[]>((resolve, reject) => {
			const tx = db.transaction(SAMPLE_STORE, 'readonly');
			const request = tx.objectStore(SAMPLE_STORE).getAll() as IDBRequest<PerfSample[]>;
			request.onsuccess = () => resolve((request.result ?? []).sort((a, b) => a.at - b.at));
			request.onerror = () => reject(request.error ?? new Error('perf sample read failed'));
		});
	} finally {
		db.close();
	}
}

export async function clearSamples(): Promise<void> {
	if (!(await databaseExists())) return;
	const db = await openDb();
	try {
		await new Promise<void>((resolve, reject) => {
			const tx = db.transaction(SAMPLE_STORE, 'readwrite');
			tx.objectStore(SAMPLE_STORE).clear();
			tx.oncomplete = () => resolve();
			tx.onerror = () => reject(tx.error ?? new Error('perf sample clear failed'));
		});
	} finally {
		db.close();
	}
}

/** Nearest-rank percentile, the same statistic as scripts/benchmark-shared.mjs. */
function percentile(sorted: number[], ratio: number): number {
	if (sorted.length === 0) return 0;
	const rank = Math.ceil(ratio * sorted.length);
	return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))]!;
}

export function summarizeSamples(samples: PerfSample[]): PerfSummary[] {
	const kinds: PerfKind[] = [
		'startup',
		'modeSwitch',
		'documentSwitch',
		'search',
		'frame',
		'longtask'
	];
	return kinds
		.map((kind) => {
			const values = samples
				.filter((sample) => sample.kind === kind)
				.map((sample) => sample.ms)
				.sort((a, b) => a - b);
			if (values.length === 0) return null;
			return {
				kind,
				runs: values.length,
				p50: Math.round(percentile(values, 0.5) * 10) / 10,
				p95: Math.round(percentile(values, 0.95) * 10) / 10,
				max: Math.round(values[values.length - 1]! * 10) / 10
			};
		})
		.filter((row): row is PerfSummary => row !== null);
}

// --- Sampling ---------------------------------------------------------------

let active = false;
let cleanups: Array<() => void> = [];
let frameHandle = 0;
let lastFrameAt = 0;
let frameSamples = 0;
let longTaskSamples = 0;
let searchGeneration = 0;
let longTaskObserver: PerformanceObserver | null = null;

/** Record the first animation frame that shows `readiness` after `startedAt`. */
function recordWhenReady(
	kind: PerfKind,
	startedAt: number,
	detail: string | undefined,
	readiness: () => boolean,
	generation?: () => boolean
): void {
	const deadline = startedAt + INTERACTION_TIMEOUT_MS;
	const check = () => {
		if (!active) return;
		if (generation && !generation()) return;
		const now = performance.now();
		if (readiness()) {
			void addSample({
				kind,
				at: Date.now(),
				ms: Math.round((now - startedAt) * 10) / 10,
				detail
			});
			return;
		}
		if (now > deadline) return;
		requestAnimationFrame(check);
	};
	requestAnimationFrame(check);
}

function modeContentReady(mode: string): () => boolean {
	return () => {
		if (mode === 'read') {
			const preview = document.querySelector('.mdsh-preview');
			return !!preview && preview.getAttribute('aria-busy') === 'false';
		}
		if (mode === 'source') return !!document.querySelector('.cm-content');
		return !!document.querySelector('.ProseMirror');
	};
}

function onClickCapture(event: MouseEvent): void {
	const target = event.target as HTMLElement | null;
	if (!target?.closest) return;
	const modeButton = target.closest<HTMLElement>('button[data-mode]');
	if (modeButton) {
		const mode = modeButton.dataset.mode ?? '';
		if (mode === 'wysiwyg' || mode === 'source' || mode === 'read') {
			recordWhenReady('modeSwitch', performance.now(), mode, modeContentReady(mode));
		}
		return;
	}
	const fileButton = target.closest<HTMLElement>('button[data-file-id]');
	if (fileButton) {
		const before = document.querySelector<HTMLInputElement>('header input')?.value ?? '';
		recordWhenReady('documentSwitch', performance.now(), undefined, () => {
			const current = document.querySelector<HTMLInputElement>('header input')?.value ?? '';
			return current !== before && current.length > 0;
		});
	}
}

function onSearchInput(event: Event): void {
	const target = event.target as HTMLElement | null;
	if (!target?.matches?.('input.search-input')) return;
	// One sample per query burst: each keystroke starts a new generation and
	// the recorders of the earlier keystrokes stop.
	searchGeneration += 1;
	const generation = searchGeneration;
	const startedAt = performance.now();
	recordWhenReady(
		'search',
		startedAt,
		undefined,
		() => !!document.querySelector('[role="listbox"] [role="option"]:not([aria-disabled="true"])'),
		() => generation === searchGeneration
	);
}

function frameLoop(now: number): void {
	if (!active) return;
	if (lastFrameAt > 0) {
		const gap = now - lastFrameAt;
		if (gap >= FRAME_GAP_MS && frameSamples < MAX_FRAME_SAMPLES) {
			frameSamples += 1;
			void addSample({ kind: 'frame', at: Date.now(), ms: Math.round(gap * 10) / 10 });
		}
	}
	lastFrameAt = now;
	frameHandle = requestAnimationFrame(frameLoop);
}

function recordStartup(): void {
	const entries = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
	const navigation = entries[0];
	if (!navigation) return;
	const metrics: Array<[string, number]> = [
		['domContentLoadedEventEnd', navigation.domContentLoadedEventEnd],
		['loadEventEnd', navigation.loadEventEnd]
	];
	for (const [detail, ms] of metrics) {
		if (ms > 0) {
			void addSample({ kind: 'startup', at: Date.now(), ms: Math.round(ms * 10) / 10, detail });
		}
	}
}

export async function startSampling(): Promise<void> {
	if (!browser || active) return;
	active = true;
	frameSamples = 0;
	longTaskSamples = 0;
	lastFrameAt = 0;
	document.addEventListener('click', onClickCapture, true);
	document.addEventListener('input', onSearchInput, true);
	cleanups.push(() => document.removeEventListener('click', onClickCapture, true));
	cleanups.push(() => document.removeEventListener('input', onSearchInput, true));
	frameHandle = requestAnimationFrame(frameLoop);
	cleanups.push(() => cancelAnimationFrame(frameHandle));
	// Issue #945: sample long tasks through PerformanceObserver, the same
	// source as the benchmark scripts. Long tasks are their own series: the
	// rAF gap loop above measures frame gaps, and one stall must not count
	// twice or mix two quantities in one summary. Engines without longtask
	// support keep the rAF gap loop as the only frame signal.
	try {
		longTaskObserver = new PerformanceObserver((list) => {
			if (!active) return;
			for (const entry of list.getEntries()) {
				if (longTaskSamples >= MAX_LONGTASK_SAMPLES) break;
				longTaskSamples += 1;
				void addSample({
					kind: 'longtask',
					at: Date.now(),
					ms: Math.round(entry.duration * 10) / 10
				});
			}
		});
		longTaskObserver.observe({ entryTypes: ['longtask'] });
		cleanups.push(() => {
			longTaskObserver?.disconnect();
			longTaskObserver = null;
		});
	} catch {
		// PerformanceObserver or the longtask entry type is unavailable.
		longTaskObserver = null;
	}
	recordStartup();
}

export function stopSampling(): void {
	if (!active) return;
	active = false;
	for (const cleanup of cleanups) cleanup();
	cleanups = [];
	if (frameHandle) cancelAnimationFrame(frameHandle);
	frameHandle = 0;
	longTaskObserver?.disconnect();
	longTaskObserver = null;
}

export function isSamplingActive(): boolean {
	return active;
}
