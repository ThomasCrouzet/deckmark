<script lang="ts">
	// Local-only performance dashboard (issue #945). Loaded on demand from
	// SettingsPanel, so the panel and the sampler stay out of the startup
	// graph. Everything here is local: samples live in the `mdsh-perf`
	// IndexedDB database, exports are files the user downloads by hand, and
	// no network request is made.
	import { onMount } from 'svelte';
	import { i18n } from '#lib/i18n/index.js';
	import { interpolate } from '#lib/i18n/locale.js';
	import { Download, FileDown, Trash2, Upload } from '@lucide/svelte';
	import { IS_DESKTOP_EDITION } from '#lib/edition.js';
	import { performanceDesktopEn } from '#lib/i18n/messages/desktop-en.js';
	import { performanceDesktopFr } from '#lib/i18n/messages/desktop-fr.js';
	import { performanceEn, type PerformanceMessageKey } from '#lib/i18n/messages/performance-en.js';
	import { performanceFr } from '#lib/i18n/messages/performance-fr.js';
	import { filesStore } from '#lib/files.svelte.js';
	import {
		isPerfEnabled,
		setPerfEnabled,
		isSamplingActive,
		startSampling,
		listSamples,
		clearSamples,
		summarizeSamples,
		type PerfSample
	} from '#lib/perf/samples.js';
	import {
		buildJsonReport,
		buildMarkdownReport,
		computeCorpus,
		detectEnvironment,
		parseExternalReport,
		comparability,
		importedRows,
		type InteractionReport
	} from '#lib/perf/report.js';

	const messages: Record<string, Record<string, string>> = {
		en: IS_DESKTOP_EDITION ? { ...performanceEn, ...performanceDesktopEn } : performanceEn,
		fr: IS_DESKTOP_EDITION ? { ...performanceFr, ...performanceDesktopFr } : performanceFr
	};
	function td(key: PerformanceMessageKey, params?: Record<string, string | number>): string {
		return interpolate(
			messages[i18n.locale]?.[key] ?? performanceEn[key] ?? key,
			params,
			i18n.locale
		);
	}

	const KIND_LABELS: Record<string, PerformanceMessageKey> = {
		startup: 'performance.startup',
		modeSwitch: 'performance.modeSwitch',
		documentSwitch: 'performance.documentSwitch',
		search: 'performance.search',
		frame: 'performance.longestFrame',
		longtask: 'performance.longtask'
	};

	let enabled = $state(isPerfEnabled());
	let samples = $state<PerfSample[]>([]);
	let status = $state('');
	let storageError = $state(false);
	let importState = $state<'idle' | 'comparable' | 'not-comparable' | 'rejected'>('idle');
	let imported = $state<InteractionReport | null>(null);
	let importReason = $state('');
	let fileInput = $state<HTMLInputElement | null>(null);

	const summaries = $derived(summarizeSamples(samples));
	const importedSummaryRows = $derived(imported ? importedRows(imported) : []);
	// filesStore.files holds the open documents; library holds every document.
	const openCount = $derived(filesStore.files.length);

	onMount(async () => {
		if (isPerfEnabled() && !isSamplingActive()) await startSampling();
		await refresh();
	});

	async function refresh(): Promise<void> {
		try {
			samples = await listSamples();
			storageError = false;
		} catch {
			storageError = true;
		}
	}

	async function toggle(): Promise<void> {
		enabled = !enabled;
		setPerfEnabled(enabled);
		status = enabled ? td('performance.enabled') : td('performance.disabled');
		await refresh();
	}

	async function clear(): Promise<void> {
		await clearSamples();
		await refresh();
		status = td('performance.cleared');
	}

	function download(text: string, filename: string, type: string): void {
		const url = URL.createObjectURL(new Blob([text], { type }));
		const link = document.createElement('a');
		link.href = url;
		link.download = filename;
		document.body.append(link);
		link.click();
		link.remove();
		setTimeout(() => URL.revokeObjectURL(url), 0);
	}

	async function exportJson(): Promise<void> {
		const corpus = await computeCorpus(openCount);
		const report = buildJsonReport(samples, corpus, detectEnvironment(), openCount);
		download(JSON.stringify(report, null, 2), 'deckmark-performance.json', 'application/json');
		status = td('performance.exported');
	}

	async function exportMarkdown(): Promise<void> {
		const corpus = await computeCorpus(openCount);
		const report = buildJsonReport(samples, corpus, detectEnvironment(), openCount);
		download(buildMarkdownReport(report), 'deckmark-performance.md', 'text/markdown');
		status = td('performance.exported');
	}

	async function importReport(event: Event): Promise<void> {
		const input = event.target as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		const result = parseExternalReport(await file.text());
		if (!result.ok) {
			imported = null;
			importReason = '';
			importState = 'rejected';
			status = td('performance.importRejected');
			return;
		}
		imported = result.report;
		const corpus = await computeCorpus(openCount);
		const comparable = comparability(result.report, corpus, detectEnvironment());
		importReason = comparable.reason;
		importState = comparable.comparable ? 'comparable' : 'not-comparable';
		status = comparable.comparable ? td('performance.comparable') : td('performance.notComparable');
		if (fileInput) fileInput.value = '';
	}

	async function onImportClick(): Promise<void> {
		fileInput?.click();
	}
</script>

<div class="set-flow" data-testid="performance-panel">
	<p class="set-lead">{td('performance.description')}</p>

	<button
		type="button"
		class="set-row set-toggle"
		aria-pressed={enabled}
		aria-labelledby="perf-toggle-label"
		aria-describedby="perf-toggle-desc"
		onclick={toggle}
		data-testid="performance-toggle"
	>
		<span class="set-row-text">
			<span id="perf-toggle-label" class="set-row-label">{td('performance.enable')}</span>
			<span id="perf-toggle-desc" class="set-row-desc set-toggle-desc">
				{enabled ? td('performance.enabled') : td('performance.disabled')}
			</span>
		</span>
		<span class="set-switch" class:is-on={enabled} aria-hidden="true"></span>
	</button>

	<p class="set-hint" role="status" data-testid="performance-status">
		{storageError ? td('performance.storageError') : status}
	</p>

	{#if summaries.length === 0}
		<p class="set-hint" data-testid="performance-empty">{td('performance.noSamples')}</p>
	{:else}
		<table class="set-table" data-testid="performance-table">
			<caption class="set-row-label">{td('performance.samples')}</caption>
			<thead>
				<tr>
					<th scope="col">{td('performance.interaction')}</th>
					<th scope="col">{td('performance.runs')}</th>
					<th scope="col">{td('performance.p50')}</th>
					<th scope="col">{td('performance.p95')}</th>
					<th scope="col">{td('performance.max')}</th>
				</tr>
			</thead>
			<tbody>
				{#each summaries as row (row.kind)}
					<tr data-testid="performance-row-{row.kind}">
						<th scope="row">{td(KIND_LABELS[row.kind] ?? 'performance.interaction')}</th>
						<td>{row.runs}</td>
						<td>{row.p50}</td>
						<td>{row.p95}</td>
						<td>{row.max}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}

	<div class="set-actions">
		<button type="button" class="ui-btn" onclick={clear} data-testid="performance-clear">
			<Trash2 size={16} aria-hidden="true" />
			{td('performance.clear')}
		</button>
		<button
			type="button"
			class="ui-btn"
			onclick={exportJson}
			disabled={samples.length === 0}
			data-testid="performance-export-json"
		>
			<Download size={16} aria-hidden="true" />
			{td('performance.exportJson')}
		</button>
		<button
			type="button"
			class="ui-btn"
			onclick={exportMarkdown}
			disabled={samples.length === 0}
			data-testid="performance-export-markdown"
		>
			<FileDown size={16} aria-hidden="true" />
			{td('performance.exportMarkdown')}
		</button>
	</div>

	<div class="set-group">
		<h4 class="set-group-title">{td('performance.import')}</h4>
		<p class="set-hint">{td('performance.importHint')}</p>
		<button type="button" class="ui-btn" onclick={onImportClick} data-testid="performance-import">
			<Upload size={16} aria-hidden="true" />
			{td('performance.import')}
		</button>
		<input
			bind:this={fileInput}
			type="file"
			accept="application/json,.json"
			class="hidden"
			onchange={importReport}
			data-testid="performance-import-input"
			aria-label={td('performance.import')}
		/>
		{#if importState === 'comparable'}
			<p class="set-hint" role="status" data-testid="performance-import-result">
				{td('performance.comparable')}
			</p>
		{:else if importState === 'not-comparable'}
			<p class="set-hint" role="status" data-testid="performance-import-result">
				{td('performance.notComparable')}
			</p>
		{:else if importState === 'rejected'}
			<p class="set-hint" role="status" data-testid="performance-import-result">
				{td('performance.importRejected')}
			</p>
		{/if}
		{#if imported}
			<div class="set-group" data-testid="performance-import-detail" data-reason={importReason}>
				<p class="set-hint" data-testid="performance-import-corpus">
					{td('performance.importCorpus', {
						id: imported.corpus.id,
						version: imported.corpus.version,
						sha: imported.corpus.sha256
					})}
				</p>
				<p class="set-hint" data-testid="performance-import-environment">
					{td('performance.importEnvironment', {
						machineClass: imported.machineClass,
						browser: imported.browser.name,
						version: imported.browser.version
					})}
				</p>
				<table class="set-table" data-testid="performance-import-table">
					<caption class="set-row-label">{td('performance.imported')}</caption>
					<thead>
						<tr>
							<th scope="col">{td('performance.interaction')}</th>
							<th scope="col">{td('performance.metric')}</th>
							<th scope="col">{td('performance.runs')}</th>
							<th scope="col">{td('performance.reportP50')}</th>
							<th scope="col">{td('performance.reportP95')}</th>
						</tr>
					</thead>
					<tbody>
						{#each importedSummaryRows as row (row.interaction + ':' + row.metric)}
							<tr data-testid="performance-import-row-{row.interaction}-{row.metric}">
								<th scope="row">{row.interaction}</th>
								<td>{row.metric}</td>
								<td>{row.runs}</td>
								<td>{row.p50}</td>
								<td>{row.p95}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</div>

	<p class="set-hint set-hint--wide">{td('performance.budgetNote')}</p>
</div>
