<script lang="ts">
	// Backup age, restore check status, guided export and check result.
	// The panel shows local records only. A report leaves the device only when
	// the user saves the file and shares it.

	import { t, type MessageKey } from '#lib/i18n/index.js';
	import { backupAgeDays, backupStep, type BackupChecks } from '#lib/backup-status.js';
	import type { BackupVerifyReport, VerifyIssue } from '#lib/services/backup-verify.js';
	import { Download, FileCheck, ShieldCheck, TriangleAlert } from '@lucide/svelte';

	interface Props {
		lastBackupAt: number | null;
		checks: BackupChecks;
		report: BackupVerifyReport | null;
		busy: boolean;
		formatDate: (value: number) => string;
		onExport: () => void;
		onCheck: () => void;
		onSaveReport: () => void;
	}

	let { lastBackupAt, checks, report, busy, formatDate, onExport, onCheck, onSaveReport }: Props =
		$props();

	const MAX_VISIBLE_ISSUES = 5;
	const ITEM_LABELS: Record<NonNullable<VerifyIssue['collection']>, MessageKey> = {
		drafts: 'backup.itemDocument',
		workspaces: 'backup.itemWorkspace',
		templates: 'backup.itemTemplate',
		snippets: 'backup.itemSnippet',
		projects: 'backup.itemProject',
		projectAssets: 'backup.itemProjectAsset',
		comments: 'backup.itemComment',
		namedVersions: 'backup.itemNamedVersion'
	};

	const step = $derived(backupStep(lastBackupAt, checks));
	const hidden = $derived(
		report
			? Math.max(0, report.issues.length - MAX_VISIBLE_ISSUES) + report.summary.omittedIssues
			: 0
	);

	function place(issue: VerifyIssue): string {
		if (!issue.collection) return '';
		const kind = t(ITEM_LABELS[issue.collection]);
		return issue.position
			? `${t('backup.invalidItem', { kind, position: issue.position })} - `
			: `${kind} - `;
	}
</script>

<div class="set-card backup-status" data-testid="backup-status">
	<h4 class="set-health-title">{t('settings.backupGuideTitle')}</h4>
	<ul class="status-list">
		{#if lastBackupAt !== null}
			<li>{t('settings.backupAge', { days: backupAgeDays(lastBackupAt) })}</li>
		{/if}
		<li>
			{checks.check
				? t('settings.restoreCheckLast', {
						date: formatDate(checks.check.at),
						backup: formatDate(checks.check.exportedAt)
					})
				: t('settings.restoreCheckNone')}
		</li>
		{#if step === 'check'}<li>{t('settings.restoreCheckPending')}</li>{/if}
		{#if step === 'done'}<li>{t('settings.restoreCheckDone')}</li>{/if}
	</ul>
	<ol class="steps">
		<li aria-current={step === 'export' ? 'step' : undefined}>
			{t('settings.backupGuideExport')}
		</li>
		<li aria-current={step === 'check' ? 'step' : undefined}>{t('settings.backupGuideCopy')}</li>
		<li aria-current={step === 'check' ? 'step' : undefined}>{t('settings.backupGuideCheck')}</li>
	</ol>
	{#if step === 'export'}
		<button type="button" class="ui-btn" aria-disabled={busy} onclick={onExport}>
			<Download aria-hidden="true" />
			<span>{t('settings.backupGuideStart')}</span>
		</button>
	{:else if step === 'check'}
		<button type="button" class="ui-btn" aria-disabled={busy} onclick={onCheck}>
			<FileCheck aria-hidden="true" />
			<span>{t('settings.backupGuideVerify')}</span>
		</button>
	{/if}

	{#if report}
		<div
			class="set-note set-note--stack"
			class:set-note--warning={report.status !== 'passed'}
			role={report.status === 'failed' ? 'alert' : 'status'}
		>
			<p class="result">
				{#if report.status === 'passed'}
					<ShieldCheck aria-hidden="true" />
				{:else}
					<TriangleAlert aria-hidden="true" />
				{/if}
				<span>
					{t(
						report.status === 'failed'
							? 'settings.backupCheckFailed'
							: report.status === 'passed'
								? 'settings.backupCheckPassed'
								: 'settings.backupCheckWarnings'
					)}
				</span>
			</p>
			{#if report.issues.length}
				<ul class="status-list">
					{#each report.issues.slice(0, MAX_VISIBLE_ISSUES) as issue, index (index)}
						<li>{place(issue)}{t(`backupIssue.${issue.code}`)} <code>{issue.code}</code></li>
					{/each}
					{#if hidden}<li>{t('settings.backupCheckMore', { n: hidden })}</li>{/if}
				</ul>
			{/if}
		</div>
		<button type="button" class="ui-btn" onclick={onSaveReport}>
			<Download aria-hidden="true" />
			<span>{t('settings.backupReportSave')}</span>
		</button>
		<p class="set-hint">{t('settings.backupReportHint')}</p>
	{/if}
</div>

<style>
	.backup-status {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 12px;
		margin-top: 12px;
		margin-bottom: 12px;
	}
	.status-list,
	.steps {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin: 0;
		padding: 0;
		font-size: 12px;
		line-height: 1.5;
		list-style: none;
	}
	.steps {
		padding-left: 20px;
		color: var(--color-muted);
		list-style: decimal;
	}
	.steps li[aria-current] {
		color: var(--color-ink);
		font-weight: 500;
	}
	.result {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		margin: 0;
	}
	.result > :global(svg) {
		flex: none;
		width: 16px;
		height: 16px;
		margin-top: 1px;
	}
	code {
		overflow-wrap: anywhere;
	}
</style>
