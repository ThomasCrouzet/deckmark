<script lang="ts">
	import { tick } from 'svelte';
	import { filesStore } from '#lib/files.svelte.js';
	import { sameNamePaths } from '#lib/same-name-paths.js';
	import { documentKindForFile, documentKindLabelKey } from '#lib/document-kind.js';
	import { t, i18n } from '#lib/i18n/index.js';
	import { normalizeCommandSearch } from '#lib/ui/commands.js';
	import { focusTrap, visualViewportPanel } from '#lib/a11y/focusTrap.js';
	import { isComposingKey, isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { promptStore } from '#lib/prompt.svelte.js';
	import {
		X,
		Search,
		Trash2,
		FileText,
		Presentation,
		Code2,
		Image,
		ChevronRight
	} from '@lucide/svelte';
	import Toasts from './Toasts.svelte';
	import FileStatusBadge from './FileStatusBadge.svelte';
	let { onClose }: { onClose: () => void } = $props();
	let root: HTMLDivElement | undefined = $state();
	let input: HTMLInputElement | undefined = $state();
	let query = $state('');
	let scope = $state('all');
	let selectedIds = $state<string[]>([]);
	// Return focus to the dialog after a confirmation so Escape still closes it.
	$effect(() => {
		if (promptStore.open) return;
		void tick().then(() => {
			if (root && !root.contains(document.activeElement)) root.focus();
		});
	});
	const openIds = $derived(new Set(filesStore.files.map((file) => file.id)));
	const unresolved = $derived(
		filesStore.library.flatMap((file) =>
			filesStore
				.wikiLinkTargets(file.id)
				.filter((target) => !filesStore.resolveWikiLink(target, file.id))
				.map((target) => ({ file, target }))
		)
	);
	const matches = $derived(
		filesStore.library
			.filter((file) => {
				if (scope === 'open' && !openIds.has(file.id)) return false;
				if (scope === 'closed' && openIds.has(file.id)) return false;
				return normalizeCommandSearch(
					`${file.name} ${file.relativePath ?? ''} ${filesStore.documentTitle(file.id)} ${filesStore.getTags(file.id).join(' ')}`
				).includes(normalizeCommandSearch(query.trim()));
			})
			.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name))
	);
	const selected = $derived(new Set(selectedIds));
	const paths = $derived(sameNamePaths(filesStore.library));
	const selectedMatches = $derived(matches.filter((file) => selected.has(file.id)));
	$effect(() => {
		const visibleIds = new Set(matches.map((file) => file.id));
		const retained = selectedIds.filter((id) => visibleIds.has(id));
		if (retained.length !== selectedIds.length) selectedIds = retained;
	});
	$effect(() => {
		void tick().then(() => input?.focus());
	});
	function open(id: string) {
		if (filesStore.trashBusy) return;
		filesStore.openDocument(id);
		onClose();
	}
	async function remove(id: string) {
		if (filesStore.trashBusy) return;
		if (
			await promptStore.confirm({
				title: t('sidebar.deleteConfirm'),
				message: t('sidebar.deleteMessage'),
				danger: true
			})
		) {
			await filesStore.deleteMany([id]);
			await tick();
			input?.focus();
		}
	}
	async function removeMany(all: boolean) {
		const ids = (all ? filesStore.library : selectedMatches).map((file) => file.id);
		if (filesStore.trashBusy || ids.length === 0) return;
		if (
			!(await promptStore.confirm({
				title: t(all ? 'bulkDelete.libraryAllConfirm' : 'bulkDelete.librarySelectedConfirm', {
					n: ids.length
				}),
				message: t(all ? 'bulkDelete.libraryAllMessage' : 'bulkDelete.librarySelectedMessage'),
				confirmLabel: t(all ? 'bulkDelete.deleteAll' : 'bulkDelete.deleteSelected'),
				danger: true
			}))
		)
			return;
		if (await filesStore.deleteMany(ids)) selectedIds = [];
		await tick();
		input?.focus();
	}
</script>

<svelte:window
	onkeydown={(event) => {
		if (isComposingKey(event) || event.defaultPrevented) return;
		if (!isClosingEscape(event) || filesStore.trashBusy) return;
		if (root?.contains(event.target as Node)) return;
		if (event.target instanceof Element && event.target.closest('[role="dialog"]')) return;
		onClose();
	}}
/>
<div
	class="mdsh-sheet-host fixed inset-0 z-[var(--z-dialog)] flex items-start justify-center bg-scrim p-4 pt-[max(env(safe-area-inset-top),8vh)]"
	role="dialog"
	aria-modal="true"
	aria-label={t('library.title')}
	inert={promptStore.open}
	aria-hidden={promptStore.open ? 'true' : undefined}
	tabindex="-1"
	bind:this={root}
	use:focusTrap
	use:visualViewportPanel
	onclick={(event) => {
		if (event.target === event.currentTarget && !filesStore.trashBusy) onClose();
	}}
	onkeydown={(event) => {
		if (isComposingKey(event) || event.defaultPrevented) return;
		if (isClosingEscape(event) && !filesStore.trashBusy) onClose();
	}}
>
	<!-- D13: the dialog is wide enough for the frame columns
	     (op/screens/panels/library-documents.jsx). A narrow dialog stacks each row. -->
	<section
		class="mdsh-dialog-panel mdsh-sheet library-panel flex max-h-[84dvh] w-full flex-col overflow-hidden bg-raised"
		aria-busy={filesStore.trashBusy}
	>
		<span class="mdsh-sheet-grabber" aria-hidden="true"></span>
		<header class="ui-dialog-head library-head">
			<h2 class="ui-dialog-title library-title">
				{t('library.title')} <span class="library-count">({filesStore.library.length})</span>
			</h2>
			<label class="library-filter">
				<Search size={16} aria-hidden="true" /><input
					bind:this={input}
					bind:value={query}
					oninput={() => (selectedIds = [])}
					disabled={filesStore.trashBusy}
					class="ui-field"
					aria-label={t('library.filter')}
					placeholder={t('library.filter')}
					onkeydown={(event) => {
						if (isComposingKey(event) || event.defaultPrevented) return;
						if (event.key === 'Enter' && matches[0]) {
							event.preventDefault();
							open(matches[0].id);
						}
					}}
				/>
			</label>
			<button
				type="button"
				class="ui-icon-btn"
				onclick={onClose}
				disabled={filesStore.trashBusy}
				aria-label={t('settings.close')}
			>
				<X size={16} aria-hidden="true" />
			</button>
		</header>
		{#if !promptStore.open}<Toasts embedded />{/if}
		<div class="library-bar" role="group" aria-label={t('bulkDelete.libraryActions')}>
			<label class="library-check-all">
				<input
					type="checkbox"
					class="ui-check"
					checked={matches.length > 0 && selectedMatches.length === matches.length}
					indeterminate={selectedMatches.length > 0 && selectedMatches.length < matches.length}
					disabled={filesStore.trashBusy || matches.length === 0}
					onchange={(event) =>
						(selectedIds = event.currentTarget.checked ? matches.map((file) => file.id) : [])}
				/>
				{t('bulkDelete.selectResults')}
			</label>
			<span class="library-divider" aria-hidden="true"></span>
			<div class="ui-seg" role="group" aria-label={t('library.scope')}>
				{#each ['all', 'open', 'closed'] as value (value)}<button
						type="button"
						aria-pressed={scope === value}
						disabled={filesStore.trashBusy}
						onclick={() => {
							scope = value;
							selectedIds = [];
						}}
					>
						{t(
							value === 'all' ? 'library.all' : value === 'open' ? 'library.open' : 'library.closed'
						)}
					</button>{/each}
			</div>
			<span class="library-grow" aria-hidden="true"></span>
			<span class="library-status" role="status" aria-live="polite" aria-atomic="true">
				{t('bulkDelete.selectedCount', { n: selectedMatches.length })}
			</span>
			<button
				type="button"
				class="ui-btn ui-btn--danger-ghost"
				disabled={filesStore.trashBusy || selectedMatches.length === 0}
				onclick={() => void removeMany(false)}
			>
				<Trash2 size={16} aria-hidden="true" />
				{t('bulkDelete.deleteSelected')}
			</button>
			<button
				type="button"
				class="ui-btn ui-btn--danger-ghost"
				disabled={filesStore.trashBusy || filesStore.library.length === 0}
				onclick={() => void removeMany(true)}
			>
				{t('bulkDelete.deleteAll')}
			</button>
		</div>
		<div class="library-scroll">
			{#if unresolved.length}
				<details class="library-unresolved">
					<summary>
						<ChevronRight size={16} class="library-chevron" aria-hidden="true" />
						{t('library.unresolved', { n: unresolved.length })}
					</summary>
					<p>{t('library.repairHint')}</p>
					{#each unresolved.slice(0, 200) as link (link.file.id + ':' + link.target)}<button
							type="button"
							class="library-unresolved-link"
							disabled={filesStore.trashBusy}
							onclick={() => open(link.file.id)}
						>
							{link.file.name} → [[{link.target}]]
						</button>{/each}
				</details>
			{/if}
			<ul class="library-list">
				{#each matches as file (file.id)}
					{@const kind = documentKindForFile(file)}
					{@const path = paths.get(file.id) ?? file.relativePath ?? ''}
					{@const typeLabel = t(documentKindLabelKey(kind))}
					{@const TypeIcon =
						kind === 'note'
							? FileText
							: kind === 'presentation'
								? Presentation
								: kind === 'code'
									? Code2
									: kind === 'image'
										? Image
										: FileText}
					<li
						class="library-row"
						class:is-checked={selected.has(file.id)}
						data-document-id={file.id}
					>
						<label class="library-row-check">
							<input
								type="checkbox"
								class="ui-check"
								aria-label={t('bulkDelete.selectDocument', { name: file.name })}
								checked={selected.has(file.id)}
								disabled={filesStore.trashBusy}
								onchange={(event) => {
									selectedIds = event.currentTarget.checked
										? [...selectedIds, file.id]
										: selectedIds.filter((id) => id !== file.id);
								}}
							/>
						</label>
						<!-- The open control is an empty overlay. The card text stays
							 visible and not interactive, so the accessible name holds only
							 the document label and the whole card stays one click target. -->
						<button
							type="button"
							class="library-row-open"
							onclick={() => open(file.id)}
							disabled={filesStore.trashBusy}
							aria-label={t('library.openDocument', {
								name: path || file.name
							})}
							aria-describedby={`library-type-${file.id}`}
						></button>
						<span class="library-cell library-name">
							<TypeIcon size={16} aria-hidden="true" />
							<span class="truncate">{file.name}</span>
							<FileStatusBadge {file} />
						</span>
						<span id={`library-type-${file.id}`} class="library-cell library-type">
							{typeLabel}
						</span>
						<span class="library-cell library-path path-tail" class:is-empty={!path} title={path}>
							<bdi>{path}</bdi>
						</span>
						<span class="library-cell library-meta">
							{filesStore.documentTitle(file.id)} · {new Intl.DateTimeFormat(i18n.locale, {
								dateStyle: 'medium',
								timeStyle: 'short'
							}).format(file.updatedAt)}
						</span>
						<span class="library-cell library-state">
							{t(
								openIds.has(file.id) ? 'library.open' : 'library.closed'
							)}{#each filesStore.getTags(file.id) as tag (tag)}<span class="library-tag">
									{` · #${tag}`}
								</span>{/each}
						</span>
						<button
							type="button"
							class="ui-icon-btn library-trash"
							onclick={() => void remove(file.id)}
							disabled={filesStore.trashBusy}
							aria-label={`${t('palette.deleteFile')}: ${file.name}`}
						>
							<Trash2 size={16} aria-hidden="true" />
						</button>
					</li>
				{:else}<li class="library-empty">{t('library.empty')}</li>{/each}
			</ul>
		</div>
	</section>
</div>

<style>
	/* op/screens/panels/library-documents.jsx: header with the filter field,
	   deletion bar h 48 px 24, unresolved band h 36 Chrome, table rows h 40
	   px 24 with a bottom hairline (O6: no gap between rows). */
	.library-panel {
		max-width: 1176px;
		container-type: inline-size;
	}
	.library-head {
		flex-wrap: wrap;
		padding-bottom: 12px;
		border-bottom: 1px solid var(--color-line);
	}
	/* A whole pixel line height: a wrapped French title then keeps the rows
	   below it on whole pixels, and a scrolled control is not clipped. */
	.library-head :global(.ui-dialog-title) {
		line-height: 22px;
	}
	.library-title {
		flex: 1 1 auto;
	}
	.library-count {
		color: var(--color-muted);
		font-weight: 400;
	}
	.library-filter {
		position: relative;
		display: flex;
		flex: 0 1 300px;
		min-width: 180px;
		align-items: center;
		color: var(--color-dim);
	}
	.library-filter :global(svg) {
		position: absolute;
		left: 10px;
		pointer-events: none;
	}
	.library-filter input {
		padding-left: 32px;
	}
	.library-bar {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		min-height: 48px;
		padding: 8px 24px;
		border-bottom: 1px solid var(--color-line);
		color: var(--color-ink);
	}
	.library-check-all {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 32px;
		cursor: pointer;
	}
	.library-check-all .ui-check {
		margin: 4px;
	}
	.library-divider {
		width: 1px;
		height: 20px;
		margin: 0 4px;
		background: var(--color-line);
	}
	.library-grow {
		flex: 1;
	}
	.library-status {
		color: var(--color-muted);
	}
	.library-scroll {
		min-height: 0;
		flex: 1;
		overflow-y: auto;
	}
	.library-unresolved {
		border-bottom: 1px solid var(--color-line);
		background: var(--color-chrome);
		color: var(--color-muted);
		font-size: 12px;
	}
	.library-unresolved summary {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 36px;
		padding: 0 24px;
		cursor: pointer;
		list-style: none;
	}
	.library-unresolved summary::-webkit-details-marker {
		display: none;
	}
	.library-unresolved summary :global(.library-chevron) {
		flex: none;
		color: var(--color-dim);
	}
	.library-unresolved[open] summary :global(.library-chevron) {
		transform: rotate(90deg);
	}
	.library-unresolved summary:focus-visible {
		outline-offset: -2px;
	}
	.library-unresolved p {
		margin: 0;
		padding: 0 24px 8px;
	}
	.library-unresolved-link {
		display: block;
		width: 100%;
		max-height: 12rem;
		overflow: hidden;
		padding: 6px 24px;
		border: 0;
		background: transparent;
		color: var(--color-muted);
		text-align: left;
		text-decoration: underline;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.library-list {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.library-row {
		position: relative;
		display: grid;
		grid-template-areas: 'check name type path meta state trash';
		grid-template-columns: 28px minmax(0, 1fr) 104px 208px 300px 258px 32px;
		align-items: center;
		min-height: 40px;
		padding: 0 24px;
		border-bottom: 1px solid var(--color-line);
		color: var(--color-muted);
	}
	.library-row:hover {
		background: var(--color-hover);
	}
	.library-row.is-checked {
		background: var(--color-selected);
	}
	.library-row-check {
		position: relative;
		z-index: var(--z-control);
		display: flex;
		grid-area: check;
		align-self: stretch;
		align-items: center;
		cursor: pointer;
	}
	.library-row-open {
		position: absolute;
		inset: 0;
		z-index: var(--z-base);
		border: 0;
		background: transparent;
		cursor: pointer;
	}
	.library-row-open:focus-visible {
		z-index: var(--z-menu);
		outline-offset: -2px;
	}
	.library-row-open:disabled {
		cursor: default;
	}
	.library-cell {
		position: relative;
		min-width: 0;
		overflow: hidden;
		padding-right: 12px;
		pointer-events: none;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.library-name {
		display: flex;
		grid-area: name;
		align-items: center;
		gap: 8px;
		color: var(--color-ink);
		font-weight: 500;
	}
	.library-name :global(svg) {
		flex: none;
		color: var(--color-muted);
	}
	.library-type {
		grid-area: type;
	}
	.library-path {
		grid-area: path;
		color: var(--color-dim);
		font-family: var(--font-mono);
		font-size: 12px;
	}
	.library-meta {
		grid-area: meta;
		font-size: 12px;
	}
	.library-state {
		grid-area: state;
		font-size: 12px;
	}
	.library-tag {
		color: var(--color-dim);
		white-space: pre;
		font-family: var(--font-mono);
	}
	.library-trash {
		position: relative;
		z-index: var(--z-control);
		grid-area: trash;
	}
	.library-trash:hover:not(:disabled) {
		color: var(--color-danger);
	}
	.library-empty {
		padding: 24px;
		color: var(--color-muted);
		text-align: center;
	}

	/* Stacked fallback: a narrow dialog shows each document as a card. */
	@container (max-width: 1000px) {
		.library-row {
			grid-template-areas:
				'check name trash'
				'check type trash'
				'check path trash'
				'check meta trash'
				'check state trash';
			grid-template-columns: 32px minmax(0, 1fr) 32px;
			row-gap: 2px;
			padding: 8px 12px 8px 16px;
		}
		.library-cell {
			font-size: 12px;
		}
		.library-name {
			font-size: var(--text-ui);
		}
		.library-path.is-empty {
			display: none;
		}
	}
	@container (max-width: 520px) {
		.library-head {
			padding-left: 16px;
		}
		.library-filter {
			flex: 1 1 100%;
			order: 3;
		}
		.library-bar {
			padding-inline: 16px;
		}
		.library-divider,
		.library-grow {
			display: none;
		}
	}
	:global(:root[data-touch-capable='true']) .library-row-check {
		min-width: 44px;
		justify-content: center;
	}
	:global(:root[data-touch-capable='true']) .library-row {
		grid-template-columns: 44px minmax(0, 1fr) 104px 208px 300px 258px 44px;
		min-height: 48px;
	}
	@container (max-width: 1000px) {
		:global(:root[data-touch-capable='true']) .library-row {
			grid-template-columns: 44px minmax(0, 1fr) 44px;
		}
	}
	/* A short window scrolls the whole dialog, so the list keeps a height. */
	/* On a short or narrow screen the notices and the action bar can fill the
	   panel. The whole panel then scrolls, as before the redesign, so that each
	   row stays reachable. */
	@media (max-height: 520px), (max-width: 640px) {
		.library-panel {
			overflow-y: auto;
			/* WebKit rounds the scroll position. Without this space it cuts one
			   pixel of a control that a late notice moves to the edge. */
			scroll-padding-block: 4px;
		}
		.library-scroll {
			flex: none;
			overflow: visible;
		}
	}
</style>
