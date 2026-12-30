// Loaded with the lazy performance panel, not with the startup catalog.
export const performanceEn = {
	'settings.performance': 'Performance',
	'settings.performanceHint': 'Record local interaction times. Nothing is sent.',
	'performance.description':
		'The dashboard records interaction times in this browser only. The samples stay in IndexedDB on this device. The app makes no network request for them and sends no result automatically.',
	'performance.enable': 'Record local performance samples',
	'performance.enabled': 'Recording is on. The samples stay on this device.',
	'performance.disabled': 'Recording is off. No sample is recorded.',
	'performance.samples': 'Recorded samples',
	'performance.noSamples':
		'No sample yet. Use the app with recording on, then open this panel again.',
	'performance.interaction': 'Interaction',
	'performance.runs': 'Runs',
	'performance.p50': 'p50 (ms)',
	'performance.p95': 'p95 (ms)',
	'performance.max': 'Max (ms)',
	'performance.startup': 'App start',
	'performance.modeSwitch': 'Mode switch',
	'performance.documentSwitch': 'Document switch',
	'performance.search': 'Search',
	'performance.longestFrame': 'Longest frame gap',
	'performance.longtask': 'Long task',
	'performance.clear': 'Delete all samples',
	'performance.cleared': 'All samples are deleted.',
	'performance.exportJson': 'Download JSON report',
	'performance.exportMarkdown': 'Download Markdown report',
	'performance.exported': 'The report was downloaded. Attach it to an issue yourself.',
	'performance.import': 'Read a benchmark report',
	'performance.importHint':
		'Select a deckmark-interactions/1 JSON report written by scripts/benchmark-interactions.mjs.',
	'performance.imported': 'The report was read.',
	'performance.importRejected': 'The file is not a deckmark-interactions/1 report.',
	'performance.importCorpus': 'Corpus: {id} version {version}, sha256 {sha}.',
	'performance.importEnvironment': 'Machine class: {machineClass}. Browser: {browser} {version}.',
	'performance.metric': 'Metric',
	'performance.reportP50': 'Report p50 (ms)',
	'performance.reportP95': 'Report p95 (ms)',
	'performance.comparable':
		'The corpus, machine class and browser match the local samples. The values can be compared.',
	'performance.notComparable':
		'The report uses a different corpus, machine class or browser. Do not compare the values.',
	'performance.budgetNote':
		'No budget applies to a personal library. The budgets in docs/PERFORMANCE.md apply to the library-900 corpus on a desktop-browser-4core machine.',
	'performance.storageError': 'The samples could not be stored in IndexedDB.'
} as const;

export type PerformanceMessageKey = keyof typeof performanceEn;
