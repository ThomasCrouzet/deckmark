<script lang="ts">
	import { onMount } from 'svelte';
	import { ChevronRight, Download, Minus, X } from '@lucide/svelte';
	import { db, type ProjectRow } from '#lib/db.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { i18n } from '#lib/i18n/index.js';
	import { interpolate, type Locale } from '#lib/i18n/locale.js';
	import { docsCheckEn, type DocsCheckMessageKey } from '#lib/i18n/messages/docs-check-en.js';
	import { docsCheckFr } from '#lib/i18n/messages/docs-check-fr.js';
	import { focusTrap } from '#lib/a11y/focusTrap.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { notify } from '#lib/notify.svelte.js';
	import { reportError } from '#lib/report.js';
	import { projectDocumentSources } from '#lib/projects.js';
	import {
		serializeDocsCheckReport,
		type DocsCheckIssue,
		type DocsCheckReport
	} from '#lib/docs-check.js';
	import { runDocsCheckAsync, type DocsCheckRun } from '#lib/docs-check-runner.js';
	import { sanitizeFilename, triggerDownload } from '#lib/services/export.js';

	interface Props {
		onClose: () => void;
		onOpenIssue: (fileId: string, line: number) => void;
		initialProjectId?: string | null;
	}

	let { onClose, onOpenIssue, initialProjectId = null }: Props = $props();

	// Panel messages load with this lazy chunk. Keep the startup catalog small.
	const MESSAGES: Record<Locale, Record<DocsCheckMessageKey, string>> = {
		en: docsCheckEn,
		fr: docsCheckFr
	};
	function td(key: DocsCheckMessageKey, params?: Record<string, string | number>): string {
		const dictionary = MESSAGES[i18n.locale] ?? docsCheckEn;
		return interpolate(dictionary[key] ?? docsCheckEn[key] ?? key, params, i18n.locale);
	}

	let projects = $state<ProjectRow[]>([]);
	let selected = $state<string | null>(null);
	let busy = $state(false);
	let error = $state(false);
	let closeButton: HTMLButtonElement | null = $state(null);
	let activeRun: DocsCheckRun | null = null;
	let runToken = 0;
	let cancelRequested = false;

	interface BoundReport {
		report: DocsCheckReport;
		projectId: string;
		projectName: string;
	}

	// A report belongs to the project that produced it. It is never a property
	// of whatever the selector shows later.
	let reportBinding = $state<BoundReport | null>(null);
	const report = $derived(
		reportBinding && reportBinding.projectId === selected ? reportBinding.report : null
	);

	const selectedProject = $derived(projects.find((project) => project.id === selected) ?? null);

	function resetReport(): void {
		if (busy) return;
		reportBinding = null;
	}

	onMount(() => {
		selected = initialProjectId;
		void load();
		closeButton?.focus();
		return () => {
			runToken++;
			activeRun?.cancel();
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
			reportError('documentation check projects', failure);
		}
	}

	async function runCheck(): Promise<void> {
		const projectId = selected;
		if (!projectId) return;
		const projectName = selectedProject?.name ?? 'project';
		const token = ++runToken;
		busy = true;
		error = false;
		reportBinding = null;
		cancelRequested = false;
		try {
			const input = await projectDocumentSources(projectId);
			if (token !== runToken) return;
			activeRun = runDocsCheckAsync(input);
			const result = await activeRun.promise;
			if (token !== runToken) return;
			activeRun = null;
			if (result) reportBinding = { report: result, projectId, projectName };
			else if (!cancelRequested) error = true;
		} catch (failure) {
			if (token !== runToken) return;
			error = true;
			reportError('documentation check', failure);
		} finally {
			if (token === runToken) {
				busy = false;
				activeRun = null;
			}
		}
	}

	function cancel(): void {
		if (!busy) return;
		cancelRequested = true;
		runToken++;
		activeRun?.cancel();
		activeRun = null;
		busy = false;
	}

	function close(): void {
		cancel();
		onClose();
	}

	function openIssue(issue: DocsCheckIssue): void {
		cancel();
		onOpenIssue(issue.documentId, issue.line);
	}

	function issueMessage(issue: DocsCheckIssue): string {
		return td(`docsCheck.issue.${issue.code}` as DocsCheckMessageKey, {
			target: issue.target ?? ''
		});
	}

	function skippedMessage(check: string): string {
		return td(`docsCheck.skip.${check}` as DocsCheckMessageKey);
	}

	async function exportReport(): Promise<void> {
		const binding = reportBinding;
		if (!binding || binding.projectId !== selected) return;
		try {
			const name = `${binding.projectName || 'project'}-docs-check.json`;
			const saved = await triggerDownload(
				new Blob([serializeDocsCheckReport(binding.report)], { type: 'application/json' }),
				sanitizeFilename(name)
			);
			if (saved) notify.success(td('docsCheck.exported'));
		} catch (failure) {
			reportError('documentation check export', failure, {
				notifyUser: td('docsCheck.exportFailed')
			});
		}
	}
</script>

<div
	class="mdsh-sheet-host fixed inset-0 z-[var(--z-dialog)] flex items-center justify-center bg-scrim p-3"
	role="presentation"
>
	<!-- op/screens/panels/docs-check.jsx inside the product dialog (O6). -->
	<div
		class="mdsh-dialog-panel mdsh-sheet docs-check flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden bg-raised text-ink"
		role="dialog"
		aria-modal="true"
		aria-labelledby="docs-check-title"
		data-testid="docs-check-panel"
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
			<h2 id="docs-check-title" class="ui-dialog-title">{td('docsCheck.title')}</h2>
			<button
				bind:this={closeButton}
				type="button"
				class="ui-icon-btn"
				onclick={close}
				aria-label={td('docsCheck.close')}
			>
				<X size={16} aria-hidden="true" />
			</button>
		</header>

		<!-- Tab order follows the visual order: project, export, run, cancel. -->
		<div class="docs-toolbar">
			<label class="docs-project">
				<span class="docs-project-label">{td('docsCheck.project')}</span>
				<select
					data-testid="docs-check-project"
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
			<div class="docs-toolbar-actions">
				<button
					data-testid="docs-check-export"
					type="button"
					class="ui-btn"
					disabled={busy || !report}
					onclick={exportReport}
				>
					<Download size={16} aria-hidden="true" />
					{td('docsCheck.export')}
				</button>
				<button
					data-testid="docs-check-run"
					type="button"
					class="ui-btn ui-btn--primary docs-run"
					disabled={busy || !selected}
					onclick={runCheck}
				>
					{td('docsCheck.run')}
				</button>
				{#if busy}
					<button data-testid="docs-check-cancel" type="button" class="ui-btn" onclick={cancel}>
						{td('docsCheck.cancel')}
					</button>
				{/if}
			</div>
		</div>

		<div class="docs-scroll">
			{#if error}
				<p role="alert" class="docs-message docs-message--error">{td('docsCheck.failed')}</p>
			{/if}
			{#if !projects.length}
				<p class="docs-message">{td('docsCheck.empty')}</p>
			{:else if busy}
				<p role="status" class="docs-message">{td('docsCheck.running')}</p>
			{:else if report}
				<div class="docs-summary">
					<p data-testid="docs-check-report-origin" class="docs-summary-origin">
						{reportBinding?.projectName}
					</p>
					<p data-docs-check-summary data-testid="docs-check-summary" class="docs-summary-text">
						{td('docsCheck.summary', {
							documents: report.documents,
							errors: report.summary.errors,
							warnings: report.summary.warnings
						})}
					</p>
				</div>
				{#if !report.issues.length}
					<p class="docs-message">{td('docsCheck.noIssues')}</p>
				{:else}
					<ul data-docs-check-issues class="docs-issues space-y-1">
						{#each report.issues as issue, index (index)}
							<li>
								<button
									type="button"
									data-docs-check-issue
									data-code={issue.code}
									data-path={issue.path}
									data-line={issue.line}
									aria-label={td('docsCheck.openIssue', {
										path: issue.path,
										line: issue.line
									})}
									class="docs-issue"
									onclick={() => openIssue(issue)}
								>
									<span class="docs-issue-severity">
										<span
											class="ui-badge"
											class:ui-badge--danger={issue.severity === 'error'}
											class:ui-badge--warning={issue.severity === 'warning'}
										>
											{td(
												issue.severity === 'error'
													? 'docsCheck.severity.error'
													: 'docsCheck.severity.warning'
											)}
										</span>
									</span>
									<span class="docs-issue-where">
										{issue.path}:{issue.line}:{issue.column}
									</span>
									<span class="docs-issue-text">{issueMessage(issue)}</span>
								</button>
							</li>
						{/each}
					</ul>
				{/if}
				{#if report.skipped.length}
					<details class="docs-skipped">
						<summary>
							<ChevronRight size={16} class="docs-chevron" aria-hidden="true" />{td(
								'docsCheck.skipped'
							)}
						</summary>
						<ul>
							{#each report.skipped as entry (entry.check)}
								<li>
									<Minus size={16} class="docs-minus" aria-hidden="true" />
									<span>{skippedMessage(entry.check)}</span>
								</li>
							{/each}
						</ul>
					</details>
				{/if}
			{/if}
		</div>

		<footer class="docs-foot">
			<p>{td('docsCheck.limits')}</p>
		</footer>
	</div>
</div>

<style>
	.docs-toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
		min-height: 64px;
		padding: 12px 24px;
		border-top: 1px solid var(--color-line);
		border-bottom: 1px solid var(--color-line);
	}
	.docs-project {
		display: flex;
		min-width: 0;
		flex: 1 1 16rem;
		align-items: center;
		gap: 12px;
	}
	.docs-project-label {
		flex: none;
		color: var(--color-muted);
		font-size: var(--text-ui);
	}
	.docs-project select {
		min-width: 0;
		max-width: 280px;
		flex: 1;
	}
	.docs-toolbar-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	/* French labels are long: a button label can wrap before the row overflows. */
	.docs-toolbar-actions :global(.ui-btn) {
		flex-shrink: 1;
		height: auto;
		white-space: normal;
		text-align: center;
	}
	.docs-run {
		min-width: 104px;
	}
	.docs-scroll {
		min-height: 0;
		flex: 1;
		overflow: auto;
	}
	.docs-message {
		margin: 0;
		padding: 24px;
		color: var(--color-muted);
		font-size: var(--text-ui);
	}
	.docs-message--error {
		padding-bottom: 0;
		color: var(--color-danger);
	}
	.docs-summary {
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
	.docs-summary p {
		margin: 0;
	}
	.docs-summary-origin {
		font-weight: 500;
	}
	.docs-summary-text {
		color: var(--color-muted);
	}
	.docs-issues {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.docs-issue {
		display: grid;
		grid-template-columns: 72px minmax(0, 280px) minmax(0, 1fr);
		align-items: center;
		gap: 12px;
		width: 100%;
		min-height: 44px;
		padding: 6px 24px;
		border: 0;
		border-bottom: 1px solid var(--color-line);
		background: transparent;
		color: var(--color-ink);
		font-size: var(--text-ui);
		text-align: left;
	}
	.docs-issue:hover {
		background: var(--color-hover);
	}
	.docs-issue:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
	.docs-issue-where {
		overflow-wrap: anywhere;
		color: var(--color-muted);
		font-family: var(--font-mono);
		font-size: 12px;
	}
	.docs-issue-text {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.docs-skipped {
		padding: 12px 24px;
		font-size: var(--text-ui);
	}
	.docs-skipped summary {
		display: flex;
		align-items: center;
		gap: 6px;
		min-height: 28px;
		cursor: pointer;
		list-style: none;
		font-weight: 500;
	}
	.docs-skipped summary::-webkit-details-marker {
		display: none;
	}
	.docs-skipped :global(.docs-chevron) {
		flex: none;
		color: var(--color-dim);
		transition: transform 120ms ease;
	}
	.docs-skipped[open] :global(.docs-chevron) {
		transform: rotate(90deg);
	}
	.docs-skipped ul {
		margin: 2px 0 0;
		padding: 0;
		list-style: none;
	}
	.docs-skipped li {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 28px;
		color: var(--color-muted);
		font-size: 12px;
	}
	.docs-skipped :global(.docs-minus) {
		flex: none;
		color: var(--color-dim);
	}
	.docs-foot {
		flex: none;
		padding: 12px 24px;
		border-top: 1px solid var(--color-line);
		color: var(--color-dim);
		font-size: 12px;
	}
	.docs-foot p {
		margin: 0;
	}
	:global(:root[data-touch-capable='true']) .docs-skipped summary {
		min-height: 44px;
	}
	@media (max-width: 640px) {
		.docs-toolbar,
		.docs-summary,
		.docs-skipped,
		.docs-foot {
			padding-right: 16px;
			padding-left: 16px;
		}
		.docs-issue {
			grid-template-columns: minmax(0, 1fr);
			gap: 4px;
			padding: 8px 16px;
		}
		.docs-issue-severity {
			display: flex;
		}
	}
</style>
