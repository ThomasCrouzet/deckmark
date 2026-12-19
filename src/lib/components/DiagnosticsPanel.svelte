<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { i18n } from '#lib/i18n/index.js';
	import { ChevronDown, Download, TriangleAlert } from '@lucide/svelte';
	import { diagnosticsEn, type DiagnosticsMessageKey } from '#lib/i18n/messages/diagnostics-en.js';
	import { diagnosticsFr } from '#lib/i18n/messages/diagnostics-fr.js';
	import { version } from '../../../package.json';
	import { editionManifest } from '#lib/edition.js';
	import { isDesktop } from '#lib/desktop.js';
	import { offlineState } from '#lib/ui/offline.svelte.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { diagnosticEvents } from '#lib/report.js';
	import {
		buildDiagnosticReport,
		collectDocumentStats,
		downloadDiagnosticReport,
		type DiagnosticMetadata
	} from '#lib/diagnostics.js';

	const diagnosticsMessages: Record<string, Record<string, string>> = {
		en: diagnosticsEn,
		fr: diagnosticsFr
	};
	function td(key: DiagnosticsMessageKey): string {
		return diagnosticsMessages[i18n.locale]?.[key] ?? diagnosticsEn[key] ?? key;
	}

	let open = $state(false);
	let description = $state('');
	let includeStats = $state(false);
	let preview = $state('');
	let status = $state('');
	let section = $state<HTMLElement | null>(null);
	let buildController: AbortController | null = null;

	interface LibraryScanProbe {
		deferredBefore: number;
		deferredAfter: number;
		residentCharsBefore: number;
		residentCharsAfter: number;
		scanned: number;
		documents: number;
		complete: boolean;
		elapsedMs: number;
	}

	function residentChars(): number {
		return filesStore.library.reduce((total, file) => total + file.content.length, 0);
	}

	function publishScanProbe(probe: LibraryScanProbe): void {
		if (import.meta.env.VITE_SOURCE_FIDELITY_METRICS !== '1' || typeof window === 'undefined')
			return;
		(window as unknown as { __MDSH_DIAGNOSTICS__?: LibraryScanProbe }).__MDSH_DIAGNOSTICS__ = probe;
	}

	async function metadata(): Promise<DiagnosticMetadata> {
		const storage = navigator.storage;
		let usage: number | null = null;
		let quota: number | null = null;
		let persistent: boolean | null = null;
		try {
			const estimate = await storage?.estimate?.();
			usage = estimate?.usage ?? null;
			quota = estimate?.quota ?? null;
			persistent = (await storage?.persisted?.()) ?? null;
		} catch {
			// Keep unknown values as null.
		}
		return {
			version,
			edition: editionManifest().edition,
			host: location.host || null,
			userAgent: navigator.userAgent || null,
			platform: navigator.platform || null,
			language: navigator.language || null,
			serviceWorker: offlineState.status,
			displayMode: matchMedia('(display-mode: standalone)').matches ? 'standalone' : 'browser',
			storage: { usage, quota, persistent },
			capabilities: {
				serviceWorker: 'serviceWorker' in navigator,
				storageEstimate: typeof storage?.estimate === 'function',
				fileSystemAccess: 'showSaveFilePicker' in window,
				desktop: isDesktop(),
				clipboard: typeof navigator.clipboard?.writeText === 'function'
			}
		};
	}

	async function buildPreview(): Promise<void> {
		buildController?.abort();
		const controller = new AbortController();
		buildController = controller;
		const deferredBefore = filesStore.library.filter((file) => file.contentDeferred).length;
		const charsBefore = residentChars();
		const startedAt = performance.now();
		preview = '';
		status = '';
		try {
			// Pending edits must reach IndexedDB before the durable rows are read.
			await filesStore.flushPendingAwait();
			const savedAt = filesStore.lastSavedAt;
			const identity = new Set(filesStore.library.map((file) => `${file.id}:${file.updatedAt}`));
			const stats = includeStats
				? await collectDocumentStats({
						signal: controller.signal,
						onProgress: ({ scanned, documents }) => {
							if (controller.signal.aborted) return;
							status = `${td('settings.diagnosticsScanning')} ${scanned} / ${documents}`;
						},
						isStillCurrent: (documents) =>
							filesStore.lastSavedAt === savedAt &&
							filesStore.library.length === documents &&
							filesStore.library.every((file) => identity.has(`${file.id}:${file.updatedAt}`))
					})
				: null;
			if (controller.signal.aborted) return;
			if (stats?.cancelled) status = td('settings.diagnosticsCancelled');
			else if (stats && !stats.complete) status = td('settings.diagnosticsPartial');
			else status = '';
			preview = buildDiagnosticReport({
				metadata: await metadata(),
				events: diagnosticEvents(),
				stats,
				description
			});
			if (stats) {
				publishScanProbe({
					deferredBefore,
					deferredAfter: filesStore.library.filter((file) => file.contentDeferred).length,
					residentCharsBefore: charsBefore,
					residentCharsAfter: residentChars(),
					scanned: stats.documents,
					documents: filesStore.library.length,
					complete: stats.complete,
					elapsedMs: Math.round(performance.now() - startedAt)
				});
			}
		} catch {
			if (controller.signal.aborted) return;
			status = td('settings.diagnosticsFailed');
		} finally {
			if (buildController === controller) buildController = null;
		}
	}

	function cancel(): void {
		buildController?.abort();
		buildController = null;
		preview = '';
		status = '';
		open = false;
	}

	function download(): void {
		if (!preview) return;
		downloadDiagnosticReport(preview);
	}

	onMount(() => {
		const showReport = () => {
			open = true;
			// Settings shows the Diagnostics section. Scroll its heading into view.
			void tick().then(() =>
				(section?.closest('section') ?? section)?.scrollIntoView({ block: 'start' })
			);
		};
		window.addEventListener('mdsh:report-problem', showReport);
		return () => {
			window.removeEventListener('mdsh:report-problem', showReport);
			buildController?.abort();
		};
	});
</script>

<!-- The settings panel draws the section heading and the lead text
     (settings.diagnostics, settings.diagnosticsHint). -->
<div class="set-flow" data-testid="diagnostics-section" bind:this={section}>
	<div class="set-actions">
		<button
			type="button"
			class="ui-btn"
			aria-expanded={open}
			data-testid="diagnostics-open"
			onclick={() => (open = !open)}
		>
			<ChevronDown aria-hidden="true" />
			<span>{td('settings.reportProblem')}</span>
		</button>
	</div>
	{#if open}
		<label class="block">
			<span class="ui-field-label">{td('settings.diagnosticsDescription')}</span>
			<textarea
				class="ui-field set-diagnostics-text"
				bind:value={description}
				data-testid="diagnostics-description"></textarea>
		</label>
		<label class="set-check-line">
			<input
				type="checkbox"
				class="ui-check"
				bind:checked={includeStats}
				data-testid="diagnostics-include-stats"
			/>
			<span>{td('settings.diagnosticsIncludeStats')}</span>
		</label>
		<p class="set-note set-note--warning" role="note">
			<TriangleAlert aria-hidden="true" />
			<span>{td('settings.diagnosticsPrivacy')}</span>
		</p>
		<div class="set-actions">
			<button
				type="button"
				class="ui-btn"
				data-testid="diagnostics-build"
				onclick={() => void buildPreview()}
			>
				{td('settings.diagnosticsBuild')}
			</button>
			<button
				type="button"
				class="ui-btn ui-btn--primary"
				data-testid="diagnostics-download"
				disabled={!preview}
				onclick={download}
			>
				<Download aria-hidden="true" />
				<span>{td('settings.diagnosticsDownload')}</span>
			</button>
			<button
				type="button"
				class="ui-btn ui-btn--ghost"
				data-testid="diagnostics-cancel"
				onclick={cancel}
			>
				{td('settings.diagnosticsCancel')}
			</button>
		</div>
		{#if status}
			<p class="set-status" role="status" data-testid="diagnostics-status">{status}</p>
		{/if}
		{#if preview}
			<pre class="set-card set-preview" data-testid="diagnostics-preview">{preview}</pre>
		{/if}
	{/if}
</div>
