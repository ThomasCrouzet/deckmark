<script lang="ts">
	// Desktop Complete automatic backup controls. SettingsPanel loads this panel
	// only in the desktop edition, so the Web build never imports the scheduler.

	import { onMount } from 'svelte';
	import { Folder, RefreshCw } from '@lucide/svelte';
	import { t, i18n } from '#lib/i18n/index.js';
	import type { MessageKey } from '#lib/i18n/index.js';
	import { parseBackupWithReport } from '#lib/services/backup.js';
	import type { BackupFile } from '#lib/services/backup.js';
	import {
		chooseBackupFolder,
		disableDesktopBackup,
		enableDesktopBackup,
		getDesktopBackupState,
		listBackupSnapshots,
		readBackupSnapshot,
		setBackupIntervalHours,
		setBackupRetention,
		subscribeDesktopBackup,
		writeBackupNow,
		type BackupEntry,
		type BackupWrite
	} from '#lib/desktop-backup.js';
	import { formatStorageBytes } from '#lib/storage.js';
	import { notify } from '#lib/notify.svelte.js';
	import { reportError } from '#lib/report.js';
	import { nativeErrorMessage } from '#lib/native-error.js';

	interface Props {
		onRestore: (text: string) => Promise<void>;
	}

	interface Preview {
		rootId: string;
		path: string;
		fileName: string;
		text: string;
		backup: BackupFile;
	}

	interface RetentionResult {
		removed: number;
		failed: number;
		error?: string | null;
	}

	interface RetentionWarning {
		path: string;
		fileName: string;
		size: number;
		createdAtMs: number;
		removed: number;
		failed: number;
		error: string;
	}

	let { onRestore }: Props = $props();

	let backupState = $state(getDesktopBackupState());
	let snapshots = $state<BackupEntry[]>([]);
	let preview = $state<Preview | null>(null);
	let retentionWarning = $state<RetentionWarning | null>(null);
	let busy = $state(false);
	let listBusy = $state(false);
	let errorText = $state('');
	// A list or read result belongs to the folder that started it. The epoch
	// changes with the selected root; the serials reject an older request of
	// the same root. Only the active request may publish state or clear busy.
	let rootEpoch = 0;
	let listSerial = 0;
	let previewSerial = 0;
	let lastRootId = getDesktopBackupState().rootId;

	function formatDate(value: number): string {
		return new Intl.DateTimeFormat(i18n.locale, {
			dateStyle: 'medium',
			timeStyle: 'short'
		}).format(value);
	}

	function describeError(error: unknown): string {
		return nativeErrorMessage(error);
	}

	function showError(error: unknown, fallbackKey: MessageKey): void {
		errorText = `${t(fallbackKey)} ${describeError(error)}`;
		reportError('desktop backup', error);
	}

	function syncBackupState(): void {
		const next = getDesktopBackupState();
		const rootChanged = next.rootId !== lastRootId;
		backupState = next;
		if (rootChanged) {
			lastRootId = next.rootId;
			invalidateRoot();
		}
	}

	/**
	 * Drops every row and preview that belongs to the previous root before the
	 * new list starts. The loading and error text also belong to the old root.
	 */
	function invalidateRoot(): void {
		rootEpoch += 1;
		snapshots = [];
		preview = null;
		retentionWarning = null;
		errorText = '';
		listBusy = false;
	}

	async function refreshSnapshots(): Promise<void> {
		const rootId = backupState.rootId;
		if (!rootId) {
			snapshots = [];
			listBusy = false;
			return;
		}
		const epoch = rootEpoch;
		const request = ++listSerial;
		listBusy = true;
		errorText = '';
		try {
			const entries = await listBackupSnapshots(rootId);
			if (epoch !== rootEpoch || request !== listSerial || backupState.rootId !== rootId) {
				return;
			}
			snapshots = entries;
			errorText = '';
		} catch (error) {
			if (epoch !== rootEpoch || request !== listSerial || backupState.rootId !== rootId) {
				return;
			}
			snapshots = [];
			showError(error, 'settings.desktopBackupReadFailed');
		} finally {
			if (request === listSerial) listBusy = false;
		}
	}

	async function chooseFolder(): Promise<void> {
		if (busy) return;
		busy = true;
		try {
			const selected = await chooseBackupFolder(t('settings.desktopBackupChooseTitle'));
			if (selected) {
				preview = null;
				retentionWarning = null;
				await refreshSnapshots();
			}
		} catch (error) {
			showError(error, 'settings.desktopBackupFailed');
		} finally {
			busy = false;
		}
	}

	async function toggleSchedule(): Promise<void> {
		if (busy) return;
		errorText = '';
		try {
			if (backupState.enabled) {
				disableDesktopBackup();
				return;
			}
			if (!backupState.root) {
				const selected = await chooseBackupFolder(t('settings.desktopBackupChooseTitle'));
				if (!selected) return;
			}
			enableDesktopBackup();
			await refreshSnapshots();
		} catch (error) {
			showError(error, 'settings.desktopBackupFolderRequired');
		}
	}

	async function backupNow(): Promise<void> {
		if (busy) return;
		busy = true;
		errorText = '';
		try {
			if (!backupState.root) throw new Error(t('settings.desktopBackupFolderRequired'));
			const result = (await writeBackupNow()) as BackupWrite & {
				retention?: RetentionResult;
			};
			if (result.retention && result.retention.failed > 0) {
				retentionWarning = {
					path: result.path,
					fileName: result.fileName,
					size: result.size,
					createdAtMs: result.createdAtMs,
					removed: result.retention.removed,
					failed: result.retention.failed,
					error: result.retention.error ?? ''
				};
			} else {
				retentionWarning = null;
			}
			notify.success(t('settings.desktopBackupSaved'));
			preview = null;
			await refreshSnapshots();
		} catch (error) {
			showError(error, 'settings.desktopBackupFailed');
		} finally {
			busy = false;
		}
	}

	async function retryCleanup(): Promise<void> {
		if (!retentionWarning || busy || !backupState.rootId) return;
		busy = true;
		errorText = '';
		try {
			const { invoke } = await import('@tauri-apps/api/core');
			const result = await invoke<RetentionResult>('desktop_backup_cleanup', {
				rootId: backupState.rootId,
				keep: backupState.retention
			});
			if (result.failed > 0) {
				retentionWarning = {
					...retentionWarning,
					removed: retentionWarning.removed + result.removed,
					failed: result.failed,
					error: result.error ?? ''
				};
				return;
			}
			retentionWarning = null;
			notify.success(t('settings.desktopBackupCleanupDone'));
			await refreshSnapshots();
		} catch (error) {
			showError(error, 'settings.desktopBackupFailed');
		} finally {
			busy = false;
		}
	}

	async function previewSnapshot(entry: BackupEntry): Promise<void> {
		if (busy) return;
		const rootId = backupState.rootId;
		if (!rootId || entry.rootId !== rootId) return;
		const epoch = rootEpoch;
		const request = ++previewSerial;
		busy = true;
		errorText = '';
		try {
			const text = await readBackupSnapshot(rootId, entry.fileName);
			if (epoch !== rootEpoch || request !== previewSerial || backupState.rootId !== rootId) {
				return;
			}
			const { backup } = parseBackupWithReport(text);
			preview = { rootId, path: entry.path, fileName: entry.fileName, text, backup };
		} catch (error) {
			if (epoch !== rootEpoch || request !== previewSerial || backupState.rootId !== rootId) {
				return;
			}
			preview = null;
			showError(error, 'settings.desktopBackupReadFailed');
		} finally {
			if (request === previewSerial) busy = false;
		}
	}

	async function restorePreview(): Promise<void> {
		if (!preview || busy || preview.rootId !== backupState.rootId) return;
		busy = true;
		errorText = '';
		try {
			await onRestore(preview.text);
			preview = null;
		} catch (error) {
			showError(error, 'settings.desktopBackupRestoreFailed');
		} finally {
			busy = false;
		}
	}

	function changeInterval(event: Event): void {
		setBackupIntervalHours(Number((event.currentTarget as HTMLInputElement).value));
	}

	function changeRetention(event: Event): void {
		setBackupRetention(Number((event.currentTarget as HTMLInputElement).value));
	}

	onMount(() => {
		const unsubscribe = subscribeDesktopBackup(syncBackupState);
		void refreshSnapshots();
		return unsubscribe;
	});
</script>

<section
	class="set-desktop-backup"
	aria-labelledby="desktop-backup-title"
	data-testid="desktop-backup-panel"
>
	<h3 id="desktop-backup-title" class="set-group-title">
		{t('settings.desktopBackupTitle')}
	</h3>
	<p class="set-hint set-desktop-backup-scope">{t('settings.desktopBackupScope')}</p>

	<div class="set-actions set-desktop-backup-actions">
		<button
			type="button"
			class="ui-btn"
			aria-pressed={backupState.enabled}
			disabled={busy}
			onclick={() => void toggleSchedule()}
		>
			{backupState.enabled ? t('settings.desktopBackupDisable') : t('settings.desktopBackupEnable')}
		</button>
		<button type="button" class="ui-btn" disabled={busy} onclick={() => void chooseFolder()}>
			<Folder aria-hidden="true" />
			<span>{t('settings.desktopBackupChooseFolder')}</span>
		</button>
		<span class="set-grow" aria-hidden="true"></span>
		<button
			type="button"
			class="ui-btn ui-btn--primary"
			disabled={busy || !backupState.root}
			onclick={() => void backupNow()}
		>
			{t('settings.desktopBackupNow')}
		</button>
	</div>

	<dl class="set-dl">
		<div>
			<dt>{t('settings.desktopBackupFolder')}</dt>
			<dd class="set-mono">
				{backupState.root ?? t('settings.desktopBackupNoFolder')}
			</dd>
		</div>
		<div>
			<dt>{t('settings.desktopBackupLast')}</dt>
			<dd class="set-mono">
				{backupState.lastSuccessAt
					? formatDate(backupState.lastSuccessAt)
					: t('settings.desktopBackupNever')}
			</dd>
		</div>
		<div>
			<dt>{t('settings.desktopBackupNext')}</dt>
			<dd class="set-mono">
				{#if backupState.enabled && backupState.nextRunAt}
					{formatDate(backupState.nextRunAt)}
				{:else}
					{t('settings.desktopBackupOff')}
				{/if}
			</dd>
		</div>
	</dl>

	<div class="set-numbers set-desktop-backup-schedule">
		<label>
			<span class="ui-field-label">{t('settings.desktopBackupInterval')}</span>
			<input
				type="number"
				min="1"
				max="168"
				step="1"
				class="ui-field"
				value={backupState.intervalHours}
				disabled={busy}
				onchange={changeInterval}
			/>
		</label>
		<label>
			<span class="ui-field-label">{t('settings.desktopBackupRetention')}</span>
			<input
				type="number"
				min="1"
				max="50"
				step="1"
				class="ui-field"
				value={backupState.retention}
				disabled={busy}
				onchange={changeRetention}
			/>
		</label>
	</div>
	<div class="set-desktop-backup-hints">
		<p class="set-hint">{t('settings.desktopBackupKeepHint')}</p>
		<p class="set-hint">{t('settings.desktopBackupFolderHint')}</p>
	</div>

	{#if errorText}
		<p class="set-status text-danger" role="alert">{errorText}</p>
	{/if}

	{#if retentionWarning}
		<div
			class="set-note set-note--warning set-note--stack"
			role="status"
			data-testid="desktop-backup-retention-warning"
		>
			<p class="break-words">
				{t('settings.desktopBackupRetentionWarning', {
					path: retentionWarning.path,
					size: formatStorageBytes(retentionWarning.size),
					date: formatDate(retentionWarning.createdAtMs),
					failed: retentionWarning.failed,
					error: retentionWarning.error
				})}
			</p>
			<button type="button" class="ui-btn" disabled={busy} onclick={() => void retryCleanup()}>
				{t('settings.desktopBackupRetryCleanup')}
			</button>
		</div>
	{/if}

	<div class="set-snapshots">
		<div class="set-snapshots-head">
			<h4>{t('settings.desktopBackupList')}</h4>
			<button
				type="button"
				class="ui-btn ui-btn--ghost"
				disabled={listBusy || busy || !backupState.root}
				onclick={() => void refreshSnapshots()}
			>
				<RefreshCw aria-hidden="true" />
				<span>{t('settings.desktopBackupRefresh')}</span>
			</button>
		</div>
		{#if listBusy}
			<p class="set-hint">{t('settings.desktopBackupLoading')}</p>
		{:else if snapshots.length === 0}
			<p class="set-hint">{t('settings.desktopBackupEmpty')}</p>
		{:else}
			<ul class="set-snapshot-list">
				{#each snapshots as entry (`${entry.rootId}:${entry.path}`)}
					<li>
						<span class="set-snapshot-file set-mono">{entry.fileName}</span>
						<span class="set-snapshot-meta">{formatStorageBytes(entry.size)}</span>
						<span class="set-snapshot-meta">{formatDate(entry.modifiedMs)}</span>
						<button
							type="button"
							class="ui-btn ui-btn--ghost"
							disabled={busy || entry.rootId !== backupState.rootId}
							onclick={() => void previewSnapshot(entry)}
						>
							{t('settings.desktopBackupPreview')}
						</button>
					</li>
				{/each}
			</ul>
		{/if}
	</div>

	{#if preview}
		<div class="set-card set-flow" aria-live="polite" data-testid="desktop-backup-preview">
			<p class="set-mono break-all">{preview.fileName}</p>
			<p class="set-body-text set-body-text--muted">
				{t('settings.desktopBackupPreviewSummary', {
					date: formatDate(preview.backup.exportedAt),
					drafts: preview.backup.drafts.length,
					workspaces: preview.backup.workspaces.length,
					templates: preview.backup.templates.length,
					snippets: preview.backup.snippets?.length ?? 0,
					projects: preview.backup.projects?.length ?? 0,
					assets: preview.backup.projectAssets?.length ?? 0
				})}
			</p>
			<p class="set-hint">{t('settings.desktopBackupPreviewHint')}</p>
			<div class="set-actions">
				<button type="button" class="ui-btn" disabled={busy} onclick={() => void restorePreview()}>
					{t('settings.desktopBackupRestore')}
				</button>
			</div>
		</div>
	{/if}
</section>
