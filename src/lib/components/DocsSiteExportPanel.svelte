<script lang="ts">
	import { onMount } from 'svelte';
	import { ChevronRight, CircleAlert, Download, X } from '@lucide/svelte';
	import { db, type ProjectRow } from '#lib/db.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { i18n } from '#lib/i18n/index.js';
	import { interpolate, type Locale } from '#lib/i18n/locale.js';
	import { docsSiteEn, type DocsSiteMessageKey } from '#lib/i18n/messages/docs-site-en.js';
	import { docsSiteFr } from '#lib/i18n/messages/docs-site-fr.js';
	import { focusTrap, visualViewportPanel } from '#lib/a11y/focusTrap.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { notify } from '#lib/notify.svelte.js';
	import { reportError } from '#lib/report.js';
	import { projectSiteSnapshot } from '#lib/projects.js';
	import type { DocsSiteIssue, DocsSiteReport } from '#lib/services/docs-site-export.js';
	import { buildDocsSite, serializeDocsSiteReport } from '#lib/services/docs-site-export.js';
	import { sanitizeFilename, triggerDownload } from '#lib/services/export.js';

	interface Props {
		onClose: () => void;
		initialProjectId?: string | null;
	}

	let { onClose, initialProjectId = null }: Props = $props();

	const MESSAGES: Record<Locale, Record<DocsSiteMessageKey, string>> = {
		en: docsSiteEn,
		fr: docsSiteFr
	};
	function td(key: DocsSiteMessageKey, params?: Record<string, string | number>): string {
		const dictionary = MESSAGES[i18n.locale] ?? docsSiteEn;
		return interpolate(dictionary[key] ?? docsSiteEn[key] ?? key, params, i18n.locale);
	}

	let projects = $state<ProjectRow[]>([]);
	let selected = $state<string | null>(null);
	let includeSearchIndex = $state(true);
	let busy = $state(false);
	let error = $state(false);
	let cancelled = $state(false);
	let progress = $state(0);
	let closeButton = $state<HTMLButtonElement | null>(null);
	let activeController: AbortController | null = null;
	let runToken = 0;

	interface BoundReport {
		report: DocsSiteReport;
		projectId: string;
		projectName: string;
		includeSearchIndex: boolean;
	}

	// A report belongs to the project and options that produced it. It is never
	// a property of whatever the selector shows later.
	let reportBinding = $state<BoundReport | null>(null);
	const report = $derived(reportBinding?.report ?? null);

	function resetReport(): void {
		if (busy) return;
		reportBinding = null;
		error = false;
		cancelled = false;
	}

	onMount(() => {
		if (initialProjectId) selected = initialProjectId;
		void load();
		closeButton?.focus();
		return () => {
			runToken++;
			activeController?.abort();
		};
	});

	async function load(): Promise<void> {
		try {
			projects = await db.projects.orderBy('updatedAt').reverse().toArray();
			const activeProject = filesStore.active?.projectId ?? null;
			if (!projects.some((project) => project.id === selected)) {
				selected =
					projects.find((project) => project.id === activeProject)?.id ?? projects[0]?.id ?? null;
			}
		} catch (failure) {
			error = true;
			reportError('documentation site projects', failure);
		}
	}

	function updateSearchIndex(event: Event): void {
		includeSearchIndex = (event.currentTarget as HTMLInputElement).checked;
		resetReport();
	}

	function errorReport(failure: unknown): DocsSiteReport | null {
		if (!failure || typeof failure !== 'object' || !('report' in failure)) return null;
		return (failure as { report?: DocsSiteReport }).report ?? null;
	}

	function isAbort(failure: unknown): boolean {
		return (
			(failure instanceof DOMException && failure.name === 'AbortError') ||
			(failure instanceof Error && failure.name === 'AbortError')
		);
	}

	async function runExport(): Promise<void> {
		const projectId = selected;
		if (!projectId || busy) return;
		const token = ++runToken;
		const controller = new AbortController();
		activeController = controller;
		busy = true;
		error = false;
		cancelled = false;
		progress = 0;
		reportBinding = null;
		const originSearchIndex = includeSearchIndex;
		let originName = projects.find((project) => project.id === projectId)?.name ?? 'project';
		try {
			const snapshot = await projectSiteSnapshot(projectId);
			if (token !== runToken) return;
			originName = snapshot.project.name;
			if (token !== runToken) return;
			const result = await buildDocsSite(
				{
					name: snapshot.project.name,
					documents: snapshot.documents,
					assets: snapshot.assets,
					locale: i18n.locale,
					includeSearchIndex
				},
				{
					signal: controller.signal,
					onProgress: (event) => (progress = event.percent)
				}
			);
			if (token !== runToken) return;
			reportBinding = {
				report: result.report,
				projectId,
				projectName: originName,
				includeSearchIndex: originSearchIndex
			};
			const saved = await triggerDownload(
				result.blob,
				sanitizeFilename(`${snapshot.project.name}-site.zip`)
			);
			if (token !== runToken) return;
			if (saved) notify.success(td('docsSite.exported'));
		} catch (failure) {
			if (token !== runToken) return;
			const failureReport = errorReport(failure);
			if (failureReport) {
				reportBinding = {
					report: failureReport,
					projectId,
					projectName: originName,
					includeSearchIndex: originSearchIndex
				};
				error = true;
			} else if (isAbort(failure) || controller.signal.aborted) {
				cancelled = true;
			} else {
				error = true;
				reportError('documentation site export', failure, { notifyUser: td('docsSite.failed') });
			}
		} finally {
			if (token === runToken) {
				busy = false;
				activeController = null;
			}
		}
	}

	function cancel(): void {
		if (!busy) return;
		runToken++;
		activeController?.abort();
		activeController = null;
		busy = false;
		cancelled = true;
	}

	function close(): void {
		cancel();
		onClose();
	}

	function issueMessage(issue: DocsSiteIssue): string {
		return td(`docsSite.issue.${issue.code}` as DocsSiteMessageKey, { target: issue.target });
	}

	async function exportReport(): Promise<void> {
		const binding = reportBinding;
		if (!binding) return;
		try {
			const { sanitizeFilename, triggerDownload } = await import('#lib/services/export.js');
			const saved = await triggerDownload(
				new Blob([serializeDocsSiteReport(binding.report)], { type: 'application/json' }),
				sanitizeFilename(`${binding.projectName || 'project'}-site-report.json`)
			);
			if (saved) notify.success(td('docsSite.reportExported'));
		} catch (failure) {
			reportError('documentation site report export', failure, {
				notifyUser: td('docsSite.reportFailed')
			});
		}
	}
</script>

<div
	class="mdsh-sheet-host fixed inset-0 z-[var(--z-dialog)] flex items-center justify-center bg-scrim p-3"
	role="presentation"
	use:visualViewportPanel={'[role="dialog"]'}
>
	<!-- op/screens/panels/docs-site.jsx inside the product dialog (O6). -->
	<div
		class="mdsh-dialog-panel mdsh-sheet flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden bg-raised text-ink"
		role="dialog"
		aria-modal="true"
		aria-labelledby="docs-site-title"
		data-testid="docs-site-panel"
		tabindex="-1"
		use:focusTrap
		onkeydown={(event) => {
			if (isClosingEscape(event) && !busy) {
				event.stopPropagation();
				close();
			}
		}}
	>
		<span class="mdsh-sheet-grabber" aria-hidden="true"></span>
		<header class="ui-dialog-head">
			<h2 id="docs-site-title" class="ui-dialog-title">{td('docsSite.title')}</h2>
			<button
				bind:this={closeButton}
				type="button"
				class="ui-icon-btn"
				onclick={close}
				aria-label={td('docsSite.close')}
			>
				<X size={16} aria-hidden="true" />
			</button>
		</header>

		<!-- Tab order follows the visual order: project, search index, report,
		     export, cancel. -->
		<div class="site-toolbar">
			<label class="site-project">
				<span class="site-project-label">{td('docsSite.project')}</span>
				<select
					data-testid="docs-site-project"
					bind:value={selected}
					onchange={resetReport}
					disabled={busy}
					class="ui-select"
				>
					{#each projects as project (project.id)}<option value={project.id}>
							{project.name}
						</option>{/each}
				</select>
			</label>
			<label class="site-search">
				<input
					data-testid="docs-site-search-toggle"
					type="checkbox"
					class="ui-check"
					checked={includeSearchIndex}
					disabled={busy}
					onchange={updateSearchIndex}
				/>
				<span>{td('docsSite.searchIndex')}</span>
			</label>
			<div class="site-toolbar-actions">
				<button
					data-testid="docs-site-export-report"
					type="button"
					class="ui-btn"
					disabled={busy || !report}
					onclick={exportReport}
				>
					<Download size={16} aria-hidden="true" />
					{td('docsSite.report')}
				</button>
				<button
					data-testid="docs-site-run"
					type="button"
					class="ui-btn ui-btn--primary site-run"
					disabled={busy || !selected}
					onclick={runExport}
				>
					{td('docsSite.export')}
				</button>
				{#if busy}
					<button data-testid="docs-site-cancel" type="button" class="ui-btn" onclick={cancel}>
						{td('docsSite.cancel')}
					</button>
				{/if}
			</div>
		</div>

		<div class="site-scroll">
			{#if error}
				<p role="alert" class="site-message site-message--error">{td('docsSite.failed')}</p>
			{/if}
			{#if cancelled}
				<p role="status" data-testid="docs-site-cancelled" class="site-message">
					{td('docsSite.cancelled')}
				</p>
			{/if}
			{#if !projects.length}
				<p class="site-message">{td('docsSite.empty')}</p>
			{:else if busy}
				<p role="status" data-testid="docs-site-busy" class="site-message">
					{progress > 0
						? td('docsSite.exportingProgress', { percent: progress })
						: td('docsSite.exporting')}
				</p>
			{:else if report}
				<div class="site-summary">
					<p data-testid="docs-site-report-origin" class="site-summary-origin">
						{reportBinding?.projectName}
					</p>
					<p data-testid="docs-site-summary" class="site-summary-text">
						{td('docsSite.summary', {
							pages: report.summary.pages,
							assets: report.summary.assets,
							errors: report.summary.errors,
							warnings: report.summary.warnings
						})}
					</p>
					<p class="site-summary-search">
						{report.summary.searchIndex
							? td('docsSite.searchIncluded')
							: td('docsSite.searchOmitted')}
					</p>
				</div>
				{#if report.summary.errors}
					<p role="alert" class="site-blocked">
						<CircleAlert size={16} aria-hidden="true" />
						<span>{td('docsSite.blocked')}</span>
					</p>
				{/if}
				{#if report.issues.length}
					<h3 class="site-group-title">{td('docsSite.issues')}</h3>
					<ul data-testid="docs-site-issues" class="site-issues space-y-1">
						{#each report.issues as issue, index (index)}
							<li
								data-docs-site-issue
								data-code={issue.code}
								data-path={issue.path}
								class="site-issue"
							>
								<span class="site-issue-path">{issue.path}</span>
								<span class="site-issue-severity">
									<span
										class="ui-badge"
										class:ui-badge--danger={issue.severity === 'error'}
										class:ui-badge--warning={issue.severity !== 'error'}
									>
										{td(
											issue.severity === 'error'
												? 'docsSite.severity.error'
												: 'docsSite.severity.warning'
										)}
									</span>
								</span>
								<span class="site-issue-text">{issueMessage(issue)}</span>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="site-message">{td('docsSite.noIssues')}</p>
				{/if}
				<div class="site-lists">
					<details class="site-details">
						<summary>
							<ChevronRight size={16} class="site-chevron" aria-hidden="true" />{td(
								'docsSite.pages'
							)}
						</summary>
						<ul>
							{#each report.pages as page (page.path)}
								<li>
									<span class="site-entry-path">{page.path}</span>
									<span class="site-entry-title">{page.title}</span>
								</li>
							{/each}
						</ul>
					</details>
					<details class="site-details">
						<summary>
							<ChevronRight size={16} class="site-chevron" aria-hidden="true" />{td(
								'docsSite.assets'
							)}
						</summary>
						<ul>
							{#each report.assets as asset (asset.path)}
								<li><span class="site-entry-path">{asset.path}</span></li>
							{/each}
						</ul>
					</details>
				</div>
			{/if}
		</div>

		<footer class="site-foot">
			<p>{td('docsSite.limits')}</p>
		</footer>
	</div>
</div>

<style>
	.site-toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
		min-height: 64px;
		padding: 12px 24px;
		border-top: 1px solid var(--color-line);
		border-bottom: 1px solid var(--color-line);
	}
	.site-project {
		display: flex;
		min-width: 0;
		flex: 1 1 14rem;
		align-items: center;
		gap: 12px;
	}
	.site-project-label {
		flex: none;
		color: var(--color-muted);
		font-size: var(--text-ui);
	}
	.site-project select {
		min-width: 0;
		max-width: 240px;
		flex: 1;
	}
	.site-search {
		display: flex;
		min-width: 0;
		flex: 0 1 auto;
		align-items: center;
		gap: 6px;
		font-size: var(--text-ui);
	}
	.site-toolbar-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	/* French labels are long: a button label can wrap before the row overflows. */
	.site-toolbar-actions :global(.ui-btn) {
		flex-shrink: 1;
		height: auto;
		white-space: normal;
		text-align: center;
	}
	.site-run {
		min-width: 112px;
	}
	.site-scroll {
		min-height: 0;
		flex: 1;
		overflow: auto;
	}
	.site-message {
		margin: 0;
		padding: 16px 24px;
		color: var(--color-muted);
		font-size: var(--text-ui);
	}
	.site-message--error {
		color: var(--color-danger);
	}
	.site-summary {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
		min-height: 48px;
		padding: 8px 24px;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-chrome);
		font-size: var(--text-ui);
	}
	.site-summary p {
		margin: 0;
	}
	.site-summary-origin {
		font-weight: 500;
	}
	.site-summary-text {
		color: var(--color-muted);
	}
	.site-summary-search {
		margin-left: auto !important;
		color: var(--color-muted);
		font-size: 12px;
	}
	.site-blocked {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		margin: 0;
		padding: 8px 24px;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-danger-tint);
		color: var(--color-ink);
		font-size: var(--text-ui);
		font-weight: 500;
	}
	.site-blocked :global(svg) {
		flex: none;
		color: var(--color-danger);
	}
	.site-group-title {
		display: flex;
		align-items: center;
		min-height: 40px;
		margin: 0;
		padding: 0 24px;
		border-bottom: 1px solid var(--color-line);
		color: var(--color-dim);
		font-size: 12px;
		font-weight: 500;
	}
	.site-issues {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.site-issue {
		display: grid;
		grid-template-columns: minmax(0, 260px) 72px minmax(0, 1fr);
		align-items: center;
		gap: 12px;
		min-height: 44px;
		padding: 6px 24px;
		border-bottom: 1px solid var(--color-line);
		font-size: var(--text-ui);
	}
	.site-issue-path {
		overflow-wrap: anywhere;
		color: var(--color-muted);
		font-family: var(--font-mono);
		font-size: 12px;
	}
	.site-issue-text {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.site-lists {
		display: flex;
		flex-wrap: wrap;
	}
	.site-details {
		min-width: min(100%, 18rem);
		flex: 1 1 0;
		padding: 12px 24px;
		font-size: var(--text-ui);
	}
	.site-details summary {
		display: flex;
		align-items: center;
		gap: 6px;
		min-height: 28px;
		cursor: pointer;
		list-style: none;
		font-weight: 500;
	}
	.site-details summary::-webkit-details-marker {
		display: none;
	}
	.site-details :global(.site-chevron) {
		flex: none;
		color: var(--color-dim);
		transition: transform 120ms ease;
	}
	.site-details[open] :global(.site-chevron) {
		transform: rotate(90deg);
	}
	.site-details ul {
		margin: 2px 0 0;
		padding: 0;
		list-style: none;
	}
	.site-details li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 2px 12px;
		min-height: 28px;
		overflow-wrap: anywhere;
	}
	.site-entry-path {
		font-family: var(--font-mono);
		font-size: 12px;
	}
	.site-entry-title {
		color: var(--color-muted);
		font-size: 12px;
	}
	.site-foot {
		flex: none;
		padding: 12px 24px;
		border-top: 1px solid var(--color-line);
		color: var(--color-dim);
		font-size: 12px;
	}
	.site-foot p {
		margin: 0;
	}
	:global(:root[data-touch-capable='true']) .site-details summary,
	:global(:root[data-touch-capable='true']) .site-search {
		min-height: 44px;
	}
	@media (max-width: 640px) {
		.site-toolbar,
		.site-summary,
		.site-blocked,
		.site-group-title,
		.site-details,
		.site-foot {
			padding-right: 16px;
			padding-left: 16px;
		}
		.site-issue {
			grid-template-columns: minmax(0, 1fr);
			gap: 4px;
			padding: 8px 16px;
		}
		.site-summary-search {
			margin-left: 0 !important;
		}
	}
</style>
