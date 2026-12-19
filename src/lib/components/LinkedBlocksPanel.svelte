<script lang="ts">
	import { Plus, X } from '@lucide/svelte';
	import { focusTrap } from '#lib/a11y/focusTrap.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { documentKindForFile } from '#lib/document-kind.js';
	import {
		buildLinkReport,
		currentLinkReport,
		detachInclude,
		freezeInclude,
		insertInclude,
		sameSourceScope,
		sourceBlocksFor,
		updateInclude,
		type LinkedBlock,
		type LinkReport
	} from '#lib/linked-blocks.js';
	import { notify } from '#lib/notify.svelte.js';
	import { t } from '#lib/i18n/index.js';

	let { open, onClose }: { open: boolean; onClose: () => void } = $props();

	let blocks = $state<LinkedBlock[]>([]);
	let reports = $state<LinkReport[]>([]);
	let sourceKey = $state('');
	const active = $derived(filesStore.active);
	const activePath = $derived(active ? (active.relativePath ?? active.name) : '');
	let refreshedFor: string | null = null;

	$effect(() => {
		if (!open) {
			refreshedFor = null;
			return;
		}
		const id = filesStore.activeId;
		if (refreshedFor === id) return;
		refreshedFor = id;
		sourceKey = '';
		void refresh();
	});

	async function refresh() {
		const needed = filesStore.library
			.filter(
				(file) =>
					file.contentDeferred &&
					documentKindForFile(file) === 'note' &&
					(file.derivedMetadata?.hasBlocks ||
						file.derivedMetadata?.hasIncludes ||
						!file.derivedMetadata)
			)
			.map((file) => file.id);
		await filesStore.ensureContent(needed, 'project');
		blocks = active ? sourceBlocksFor(filesStore.library, active) : [];
		reports = buildLinkReport(filesStore.library);
		if (!blocks.some((block) => block.key === sourceKey))
			sourceKey = sourceKey ? '' : (blocks[0]?.key ?? '');
	}

	function insert() {
		const target = active;
		if (!target || !sourceKey) return;
		const block = sourceBlocksFor(filesStore.library, target).find(
			(entry) => entry.key === sourceKey
		);
		if (!block || block.fileId === target.id) return;
		const source = filesStore.library.find((entry) => entry.id === block.fileId);
		if (!source || !sameSourceScope(source, target)) return;
		filesStore.updateContent(
			target.id,
			insertInclude(target.content, block.path, block.id, block.hash, block.body)
		);
		void refresh();
	}

	function current(report: LinkReport): LinkReport | null {
		const next = currentLinkReport(filesStore.library, report.include.fileId, report.include);
		if (!next) {
			notify.error(t('blocks.stale'));
			void refresh();
		}
		return next;
	}

	function apply(report: LinkReport, content: string | null): void {
		if (!content) {
			notify.error(t('blocks.stale'));
			void refresh();
			return;
		}
		filesStore.updateContent(report.include.fileId, content);
		void refresh();
	}

	function update(report: LinkReport) {
		const next = current(report);
		if (!next) return;
		if (next.state === 'missing' || next.state === 'cycle' || next.state === 'ambiguous') {
			notify.error(t('blocks.stale'));
			return;
		}
		const file = filesStore.library.find((entry) => entry.id === next.include.fileId);
		if (!file) return;
		apply(next, updateInclude(file.content, next.include, next.sourceBody));
	}

	function freeze(report: LinkReport) {
		const next = current(report);
		if (!next) return;
		const file = filesStore.library.find((entry) => entry.id === next.include.fileId);
		if (!file) return;
		apply(next, freezeInclude(file.content, next.include));
	}

	function detach(report: LinkReport) {
		const next = current(report);
		if (!next) return;
		const file = filesStore.library.find((entry) => entry.id === next.include.fileId);
		if (!file) return;
		apply(next, detachInclude(file.content, next.include));
	}

	function stateLabel(state: LinkReport['state']): string {
		return t(`blocks.state_${state}` as 'blocks.state_current');
	}
</script>

{#if open}
	<div class="blocks-backdrop panel-sheet-host">
		<div
			class="blocks-panel panel-sheet"
			role="dialog"
			aria-modal="true"
			aria-labelledby="blocks-title"
			tabindex="-1"
			use:focusTrap
			onkeydown={(event) => {
				if (isClosingEscape(event)) onClose();
			}}
			data-testid="linked-blocks-panel"
		>
			<span class="panel-grabber" aria-hidden="true"></span>
			<header class="ui-dialog-head blocks-head">
				<h2 id="blocks-title" class="ui-dialog-title">{t('blocks.title')}</h2>
				<button
					type="button"
					class="ui-icon-btn"
					onclick={onClose}
					aria-label={t('settings.close')}
				>
					<X aria-hidden="true" />
				</button>
			</header>
			<div class="blocks-body">
				<section class="insert">
					<h3>{t('blocks.insert')}</h3>
					<p class="help">{t('blocks.insertHelp')}</p>
					<div class="insert-row">
						<select
							class="ui-select"
							bind:value={sourceKey}
							aria-label={t('blocks.source')}
							data-testid="blocks-source"
						>
							{#each blocks as block (block.key)}
								<option value={block.key}>{block.path} · {block.id}</option>
							{/each}
						</select>
						<button
							type="button"
							class="ui-btn"
							disabled={!active ||
								!sourceKey ||
								blocks.find((block) => block.key === sourceKey)?.fileId === active?.id}
							onclick={insert}
							data-testid="blocks-insert"
						>
							<Plus aria-hidden="true" />
							{t('blocks.insertAction')}
						</button>
					</div>
					{#if active}<p class="note">{t('blocks.activeTarget', { path: activePath })}</p>{/if}
				</section>
				<section class="links" aria-labelledby="blocks-links-title">
					<h3 id="blocks-links-title" class="ui-group-title">{t('blocks.links')}</h3>
					{#each reports as report (report.include.fileId + report.include.from)}
						<article class="link" data-state={report.state} data-testid={`link-${report.state}`}>
							<header>
								<strong>{report.include.sourcePath} · {report.include.blockId}</strong>
								<em
									class="ui-badge"
									class:ui-badge--warning={report.state !== 'current' && report.state !== 'frozen'}
								>
									{stateLabel(report.state)}
								</em>
							</header>
							<p class="path">{report.include.path}</p>
							<pre>{report.include.body}</pre>
							<div class="actions">
								<button
									type="button"
									class="ui-btn ui-btn--ghost"
									disabled={report.state === 'missing' ||
										report.state === 'cycle' ||
										report.state === 'ambiguous'}
									onclick={() => update(report)}
								>
									{t('blocks.update')}
								</button>
								<button type="button" class="ui-btn ui-btn--ghost" onclick={() => freeze(report)}>
									{t('blocks.freeze')}
								</button>
								<button type="button" class="ui-btn ui-btn--ghost" onclick={() => detach(report)}>
									{t('blocks.detach')}
								</button>
							</div>
						</article>
					{:else}
						<p class="note empty">{t('blocks.empty')}</p>
					{/each}
				</section>
				<p class="note">{t('blocks.portable')}</p>
			</div>
		</div>
	</div>
{/if}

<style>
	/* DeckMark 4 Linked content blocks (op/screens/panels/links.jsx): the
	   product dialog with the frame's insert section, link cards (radius 8,
	   Line, a state badge, a snapshot box) and ghost actions. The cards
	   keep their 8 px spacing (O6). The frame draws the snapshot box Raised on
	   the Chrome inspector; on the Raised dialog it uses Chrome. */
	.blocks-backdrop {
		position: fixed;
		inset: 0;
		z-index: var(--z-dialog-top);
		display: grid;
		place-items: center;
		padding: 16px;
		background: var(--color-scrim);
	}
	.blocks-panel {
		display: flex;
		max-height: calc(100dvh - 32px);
		width: min(100%, 760px);
		flex-direction: column;
		overflow: hidden;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-surface);
		background: var(--color-raised);
		color: var(--color-ink);
		box-shadow: var(--shadow-float);
	}
	.blocks-head {
		flex: none;
	}
	.blocks-body {
		display: flex;
		min-height: 0;
		flex: 1;
		flex-direction: column;
		gap: 8px;
		overflow-y: auto;
		padding: 8px 20px 20px;
	}
	.insert {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding-bottom: 4px;
	}
	h3 {
		margin: 0;
		color: var(--color-ink);
		font-size: 13px;
		font-weight: 500;
		line-height: 1.4;
	}
	.links h3 {
		padding: 0;
		color: var(--color-dim);
		font-size: 12px;
	}
	.help,
	.path,
	.note {
		margin: 0;
		color: var(--color-dim);
		font-size: 12px;
		line-height: 1.5;
	}
	.insert-row {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 6px;
	}
	.insert-row select {
		width: 100%;
		min-width: 0;
	}
	.insert-row select:focus-visible {
		outline: none;
	}
	.link {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin: 0 0 8px;
		padding: 8px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-surface);
	}
	.link header {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 6px;
	}
	.link strong {
		max-width: 100%;
		overflow: hidden;
		color: var(--color-ink);
		font-family: var(--font-mono);
		font-size: 12px;
		font-weight: 400;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.link em {
		font-style: normal;
	}
	.path {
		overflow: hidden;
		font-family: var(--font-mono);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.link pre {
		max-height: 120px;
		margin: 0;
		padding: 8px;
		overflow: auto;
		border-radius: var(--radius-control);
		background: var(--color-chrome);
		color: var(--color-muted);
		font-family: var(--font-sans);
		font-size: 12px;
		line-height: 1.5;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 2px;
	}
	.actions .ui-btn {
		padding-inline: 8px;
	}
	.empty {
		padding: 4px 0;
	}
	@media (max-width: 599.98px) {
		:global(:root[data-touch-capable='true']) .blocks-body {
			padding: 0 16px calc(16px + var(--mdsh-safe-bottom));
		}
	}
</style>
