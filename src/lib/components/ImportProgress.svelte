<script lang="ts">
	import { filesStore } from '#lib/files.svelte.js';
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import { formatStorageBytes } from '#lib/storage.js';
	import { tick } from 'svelte';
	import { ChevronRight, CircleAlert, CircleCheck, LoaderCircle } from '@lucide/svelte';
	import { toastAnchor, watchToastAnchor } from './Toast.svelte';
	let { blocked = false }: { blocked?: boolean } = $props();
	let dismissed = $state(false);
	let heading = $state<HTMLHeadingElement | null>(null);
	let focusedReport: unknown = null;
	const report = $derived(
		filesStore.importProgress ?? (!dismissed ? filesStore.lastImportReport : null)
	);
	$effect(() => {
		const completed = filesStore.lastImportReport;
		if (!completed) return;
		dismissed = false;
		if (!completed.failed && !completed.skipped && !completed.cancelled) {
			const timer = setTimeout(() => (dismissed = true), 6000);
			return () => clearTimeout(timer);
		}
	});
	// Move focus only to a finished report that needs attention. A clean import opens
	// its document and announces the summary through the status region instead.
	$effect(() => {
		const completed = filesStore.importProgress ? null : filesStore.lastImportReport;
		if (!completed || completed === focusedReport) return;
		if (!completed.failed && !completed.skipped && !completed.cancelled) return;
		focusedReport = completed;
		void tick().then(() => heading?.focus({ preventScroll: true }));
	});
	// The card sits at the end of the work column, left of the Contents
	// column (op/screens/panels/import-report.jsx), as the toasts do.
	$effect(() => {
		if (!report) return;
		return watchToastAnchor();
	});
	const reasons: Record<string, MessageKey> = {
		'file-size': 'import.fileSize',
		'batch-size': 'import.batchSize',
		'file-count': 'import.fileCount',
		encoding: 'import.encoding',
		binary: 'import.binary',
		read: 'import.read',
		depth: 'import.depth',
		frontmatter: 'import.frontmatter'
	};
</script>

{#if report}
	<!-- op/screens/panels/import.jsx and import-report.jsx: a 400 wide card. -->
	<section
		class="mdsh-safe-fixed-bottom mdsh-safe-fixed-right import-card fixed z-[var(--z-drawer)] max-h-[50dvh] w-[400px] max-w-[calc(100vw-1.5rem)] overflow-y-auto"
		style:--mdsh-safe-gap-bottom="2rem"
		style:--mdsh-safe-gap-right={toastAnchor.right ? `${toastAnchor.right + 16}px` : '0.75rem'}
		aria-label={t('import.title')}
		inert={blocked}
		aria-hidden={blocked ? 'true' : undefined}
	>
		<div role="status" aria-live="polite">
			<div class="import-head">
				{#if filesStore.importProgress}
					<LoaderCircle size={16} class="import-icon import-icon--busy" aria-hidden="true" />
				{:else if report.cancelled || report.failed > 0}
					<CircleAlert size={16} class="import-icon import-icon--warn" aria-hidden="true" />
				{:else}
					<CircleCheck size={16} class="import-icon import-icon--ok" aria-hidden="true" />
				{/if}
				<h2 id="import-report-heading" bind:this={heading} tabindex="-1" class="import-title">
					{t(
						filesStore.importProgress
							? 'import.running'
							: report.cancelled
								? 'import.cancelled'
								: 'import.complete'
					)}
				</h2>
			</div>
			<p class="import-summary">
				{t('import.summary', {
					processed: report.processed,
					imported: report.imported,
					skipped: report.skipped,
					failed: report.failed
				})}
			</p>
			<p class="import-size">{formatStorageBytes(report.bytes)}</p>
		</div>
		{#if report.issues.length > 0}
			<details
				class="import-details"
				open={report.issues.some((issue) => issue.reason === 'frontmatter')}
			>
				<summary>
					<ChevronRight size={14} class="import-chevron" aria-hidden="true" />{t('import.details')}
				</summary>
				<ul class="import-issues">
					{#each report.issues as issue, index (index)}
						<li class="break-words">
							<span class="import-issue-name">{issue.name}</span><span class="sr-only">:</span>
							<span class="import-issue-reason">{t(reasons[issue.reason] ?? 'import.read')}</span>
						</li>
					{/each}
				</ul>
			</details>
		{/if}
		<div class="import-actions">
			{#if filesStore.importProgress}
				<button class="ui-btn" onclick={() => filesStore.cancelImport()}>
					{t('import.cancel')}
				</button>
			{:else}
				<button class="ui-btn" onclick={() => (dismissed = true)}>
					{t('import.dismiss')}
				</button>
			{/if}
		</div>
	</section>
{/if}

<style>
	.import-card {
		padding: 16px;
		border: 1px solid var(--color-edge);
		border-radius: var(--radius-surface);
		background: var(--color-raised);
		box-shadow: var(--shadow-float);
		color: var(--color-ink);
		font-size: var(--text-ui);
	}
	.import-head {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.import-head :global(.import-icon) {
		flex: none;
		color: var(--color-muted);
	}
	.import-head :global(.import-icon--ok) {
		color: var(--color-success);
	}
	.import-head :global(.import-icon--warn) {
		color: var(--color-warning, var(--color-muted));
	}
	.import-head :global(.import-icon--busy) {
		animation: import-spin 1s linear infinite;
	}
	@keyframes import-spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.import-head :global(.import-icon--busy) {
			animation: none;
		}
	}
	.import-title {
		margin: 0;
		font-size: 16px;
		font-weight: 600;
	}
	.import-summary {
		margin: 8px 0 0;
		color: var(--color-muted);
	}
	.import-size {
		margin: 4px 0 0;
		color: var(--color-dim);
		font-family: var(--font-mono);
		font-size: 12px;
	}
	.import-details {
		margin-top: 12px;
	}
	.import-details summary {
		display: flex;
		align-items: center;
		gap: 4px;
		min-height: 28px;
		cursor: pointer;
		list-style: none;
		font-weight: 500;
	}
	.import-details summary::-webkit-details-marker {
		display: none;
	}
	.import-details :global(.import-chevron) {
		flex: none;
		color: var(--color-muted);
		transition: transform 120ms ease;
	}
	.import-details[open] :global(.import-chevron) {
		transform: rotate(90deg);
	}
	.import-issues {
		margin: 4px 0 0;
		padding: 0 0 0 18px;
		list-style: none;
	}
	.import-issues li + li {
		margin-top: 4px;
	}
	/* Each issue: the mono file name on its own line, the reason below it
	   in Muted (op/screens/panels/import-report.jsx). */
	.import-issue-name {
		display: block;
		font-family: var(--font-mono);
		font-size: 12px;
	}
	.import-issue-reason {
		display: block;
		color: var(--color-muted);
		font-size: 12px;
	}
	.import-actions {
		display: flex;
		justify-content: flex-end;
		margin-top: 12px;
	}
	:global(:root[data-touch-capable='true']) .import-details summary {
		min-height: 44px;
	}
</style>
