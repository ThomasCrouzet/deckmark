<script lang="ts">
	import { onDestroy } from 'svelte';
	import { Download, ExternalLink, FileText } from '@lucide/svelte';
	import type { FileItem } from '#lib/types.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import { planBinaryView, type BinaryViewSnapshot } from '#lib/services/binary-view-plan.js';
	import { createBinaryRenderGate, createObjectUrlSlot } from '#lib/services/binary-view-render.js';

	let { file }: { file: FileItem } = $props();
	let url = $state('');
	// A frame does not report a document that it cannot show, so ask the
	// browser whether it has an inline PDF viewer. An older browser without
	// the property keeps the frame.
	const inlineViewer = typeof navigator === 'undefined' || navigator.pdfViewerEnabled !== false;
	let failed = $state(false);
	let replacing = $state(false);
	let payload: BinaryViewSnapshot | null = null;
	const decodeGate = createBinaryRenderGate();
	const urlSlot = createObjectUrlSlot();

	$effect(() => {
		const plan = planBinaryView(payload, { data: file.data, mime: file.mime });
		payload = plan.snapshot;
		if (plan.empty) {
			decodeGate.invalidate();
			urlSlot.clear();
			url = '';
			failed = true;
			replacing = false;
			return;
		}
		if (!plan.decode) return;
		const token = decodeGate.begin();
		replacing = true;
		failed = false;
		const data = plan.snapshot.data!;
		const mime = plan.snapshot.mime ?? undefined;
		void import('#lib/data-url.js')
			.then(({ decodeBinaryDataUrl }) =>
				decodeBinaryDataUrl(data, { expectedKind: 'pdf', expectedMime: mime })
			)
			.then((blob) => {
				if (!decodeGate.isCurrent(token)) return;
				const next = URL.createObjectURL(blob);
				urlSlot.replace(next);
				url = next;
				replacing = false;
			})
			.catch(() => {
				if (!decodeGate.isCurrent(token)) return;
				urlSlot.clear();
				url = '';
				failed = true;
				replacing = false;
			});
	});

	onDestroy(() => {
		decodeGate.invalidate();
		urlSlot.clear();
	});

	function open() {
		if (url && !replacing) window.open(url, '_blank', 'noopener');
	}
</script>

<div class="pdf-document" data-testid="pdf-document">
	<div class="pdf-toolbar">
		<span class="pdf-kind"><FileText size={16} aria-hidden="true" />{t('documents.pdf')}</span>
		<span class="pdf-meta">{file.name}</span>
		<span class="pdf-spacer" aria-hidden="true"></span>
		<button type="button" class="ui-btn" onclick={open} disabled={!url || replacing}>
			<ExternalLink size={16} aria-hidden="true" />
			{t('documents.openPdf')}
		</button>
		<button type="button" class="ui-btn" onclick={() => filesStore.export(file.id)}>
			<Download size={16} aria-hidden="true" />
			{t('toolbar.export')}
		</button>
	</div>
	<div class="pdf-viewport">
		{#if replacing}
			<p class="pdf-status" role="status" data-testid="pdf-replacing">
				{t('documents.pdfReplacing')}
			</p>
		{/if}
		{#if !file.data || failed}
			<p role="alert">{t('documents.pdfUnavailable')}</p>
		{:else if url}
			{#if !inlineViewer}
				<p class="pdf-status" role="status">{t('documents.pdfFallback')}</p>
			{/if}
			<!-- A sandbox attribute disables the Chromium PDF viewer, because
			     sandboxed frames block plugins. Keep the frame unsandboxed and
			     restrict it through the page CSP frame-src blob: rule. -->
			<iframe src={url} title={file.name} data-testid="pdf-frame"></iframe>
		{/if}
	</div>
</div>

<style>
	.pdf-document {
		display: flex;
		height: 100%;
		min-height: 0;
		flex-direction: column;
	}
	/* PDF header: a 48 px Page bar, the kind on the start side and the two
	   actions (`.ui-btn`) on the end side. */
	.pdf-toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		min-height: 48px;
		padding: 8px 12px 8px 16px;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-page);
		font-size: 13px;
		line-height: 1.4;
		color: var(--color-muted);
	}
	.pdf-kind {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		color: var(--color-ink);
		font-weight: 500;
	}
	.pdf-kind :global(svg) {
		color: var(--color-muted);
	}
	.pdf-meta {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--color-dim);
		font-family: var(--font-mono);
		font-size: 12px;
	}
	.pdf-spacer {
		flex: 1;
	}
	.pdf-viewport {
		display: flex;
		min-height: 0;
		flex: 1;
		flex-direction: column;
		padding-top: 24px;
		background: var(--color-hover);
	}
	.pdf-status {
		margin: 0;
		padding: 8px 12px;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-warning-tint);
		font-size: 13px;
		color: var(--color-ink);
	}
	iframe {
		width: 100%;
		height: 100%;
		border: 0;
		flex: 1;
	}
</style>
