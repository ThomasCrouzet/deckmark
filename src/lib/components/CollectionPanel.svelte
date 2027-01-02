<script lang="ts">
	import { onMount } from 'svelte';
	import { ArrowDownUp, FileText, Info, Search, X } from '@lucide/svelte';
	import { focusTrap, visualViewportPanel } from '#lib/a11y/focusTrap.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { sameNamePaths } from '#lib/same-name-paths.js';
	import {
		buildCollection,
		collectionColumns,
		filterRows,
		groupRows,
		isCollectionAbort,
		readCollectionViews,
		saveCollectionViews,
		sortRows,
		type CollectionBuildStats,
		type CollectionRow,
		type CollectionView
	} from '#lib/collection.js';
	import { i18n, t } from '#lib/i18n/index.js';

	let { open, onClose }: { open: boolean; onClose: () => void } = $props();

	// Table rows are 40 high (op/screens/panels/_lib.jsx Tr). The windowing
	// maths and e2e/collection-views.spec.ts use the same value.
	const ROW_HEIGHT = 40;
	const COLUMN_WIDTH = 140;
	const TITLE_WIDTH = 220;
	const ROW_OVERSCAN = 8;
	const COLUMN_OVERSCAN = 2;
	const MAX_RENDERED_ROWS = 200;
	const MAX_RENDERED_COLUMNS = 30;
	const BOARD_GROUP_LIMIT = 20;
	const BOARD_CARD_LIMIT = 20;

	let rows = $state<CollectionRow[]>([]);
	let loadState = $state<'loading' | 'ready' | 'error'>('loading');
	let error = $state('');
	let progress = $state({ done: 0, total: 0 });
	let missingCount = $state(0);
	let query = $state('');
	let sortKey = $state('title');
	let sortDirection = $state<'asc' | 'desc'>('asc');
	let groupKey = $state('');
	let mode = $state<'table' | 'board'>('table');
	let viewName = $state('');
	let views = $state<CollectionView[]>([]);
	let selectedView = $state('');
	let viewsError = $state('');
	let viewsReadFailed = $state(false);
	let tableScroll = $state<HTMLElement | null>(null);
	let scrollTop = $state(0);
	let scrollLeft = $state(0);
	let viewportHeight = $state(0);
	let viewportWidth = $state(0);
	let boardGroupLimit = $state(BOARD_GROUP_LIMIT);
	let boardCardLimit = $state(BOARD_CARD_LIMIT);

	const columns = $derived(collectionColumns(rows));
	const titles = $derived(new Map(rows.map((row) => [row.id, row.title])));
	const paths = $derived(
		sameNamePaths(
			filesStore.library.filter((file) => titles.has(file.id)),
			(file) => titles.get(file.id)!
		)
	);
	const filtered = $derived(filterRows(rows, query));
	const sorted = $derived(sortRows(filtered, sortKey, sortDirection));
	const rowWindow = $derived.by(() => {
		const height = viewportHeight > 0 ? viewportHeight : ROW_HEIGHT * 20;
		const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - ROW_OVERSCAN);
		const count = Math.min(
			MAX_RENDERED_ROWS,
			Math.max(1, Math.ceil(height / ROW_HEIGHT) + ROW_OVERSCAN * 2)
		);
		const last = Math.min(sorted.length, first + count);
		return {
			first,
			last,
			rows: sorted.slice(first, last),
			top: first * ROW_HEIGHT,
			bottom: Math.max(0, (sorted.length - last) * ROW_HEIGHT)
		};
	});
	const columnWindow = $derived.by(() => {
		const width = viewportWidth > 0 ? viewportWidth : 800;
		const first = Math.max(
			0,
			Math.floor(Math.max(0, scrollLeft - TITLE_WIDTH) / COLUMN_WIDTH) - COLUMN_OVERSCAN
		);
		const count = Math.min(
			MAX_RENDERED_COLUMNS,
			Math.max(4, Math.ceil(width / COLUMN_WIDTH) + COLUMN_OVERSCAN * 2)
		);
		const last = Math.min(columns.length, first + count);
		return {
			first,
			last,
			columns: columns.slice(first, last),
			left: first * COLUMN_WIDTH,
			right: Math.max(0, (columns.length - last) * COLUMN_WIDTH)
		};
	});
	const allGroups = $derived(groupRows(sorted, groupKey));
	const visibleGroups = $derived(allGroups.slice(0, boardGroupLimit));
	const groups = $derived(
		visibleGroups.map((group) => ({ key: group.key, rows: group.rows.slice(0, boardCardLimit) }))
	);
	const hasMoreGroups = $derived(boardGroupLimit < allGroups.length);
	const hasMoreCards = $derived(
		allGroups.slice(0, boardGroupLimit).some((group) => group.rows.length > boardCardLimit)
	);

	$effect(() => {
		void query;
		void sortKey;
		void sortDirection;
		void groupKey;
		void mode;
		boardGroupLimit = BOARD_GROUP_LIMIT;
		boardCardLimit = BOARD_CARD_LIMIT;
		scrollTop = 0;
		scrollLeft = 0;
		if (tableScroll) {
			tableScroll.scrollTop = 0;
			tableScroll.scrollLeft = 0;
		}
	});

	$effect(() => {
		const element = tableScroll;
		if (!element) return;
		const measure = () => {
			viewportHeight = element.clientHeight;
			viewportWidth = element.clientWidth;
		};
		const update = () => {
			scrollTop = element.scrollTop;
			scrollLeft = element.scrollLeft;
		};
		let frame = 0;
		const schedule = () => {
			if (frame !== 0) return;
			frame = requestAnimationFrame(() => {
				frame = 0;
				update();
			});
		};
		measure();
		update();
		const observer = new ResizeObserver(() => {
			measure();
			update();
		});
		observer.observe(element);
		element.addEventListener('scroll', schedule, { passive: true });
		return () => {
			observer.disconnect();
			element.removeEventListener('scroll', schedule);
			if (frame !== 0) cancelAnimationFrame(frame);
		};
	});

	let loadJob = 0;
	let controller: AbortController | null = null;

	async function load() {
		const job = ++loadJob;
		controller?.abort();
		controller = new AbortController();
		const signal = controller.signal;
		const started = Date.now();
		loadState = 'loading';
		error = '';
		missingCount = 0;
		progress = { done: 0, total: filesStore.library.length };
		let lastStats: CollectionBuildStats | null = null;
		try {
			const value = await buildCollection(filesStore.library, {
				signal,
				onProgress: (done, total) => {
					if (job === loadJob) progress = { done, total };
				},
				onStats: (stats) => {
					lastStats = stats;
				}
			});
			if (job !== loadJob || signal.aborted) return;
			rows = value;
			loadState = 'ready';
			const stats = lastStats as CollectionBuildStats | null;
			missingCount = stats?.missing ?? 0;
			if (stats !== null)
				exposeProfile({
					...stats,
					notes: filesStore.library.length,
					rows: value.length,
					columns: collectionColumns(value).length,
					durationMs: Date.now() - started
				});
		} catch (reason) {
			if (job !== loadJob || signal.aborted || isCollectionAbort(reason)) return;
			rows = [];
			error = reason instanceof Error ? reason.message : String(reason);
			loadState = 'error';
		}
	}

	function exposeProfile(stats: CollectionBuildStats & Record<string, number>) {
		if (import.meta.env.VITE_SOURCE_FIDELITY_METRICS !== '1' || typeof window === 'undefined')
			return;
		(
			window as unknown as {
				__mdshCollectionProfile?: CollectionBuildStats & Record<string, number>;
			}
		).__mdshCollectionProfile = stats;
	}

	function refreshOnFocus() {
		if (!open || loadState === 'loading') return;
		void load();
	}

	onMount(() => {
		const stored = readCollectionViews();
		if (stored.ok) {
			views = stored.views;
		} else {
			viewsReadFailed = true;
			viewsError = t('collection.viewsStorageUnavailable');
		}
		void load();
		window.addEventListener('focus', refreshOnFocus);
		return () => {
			loadJob += 1;
			controller?.abort();
			controller = null;
			window.removeEventListener('focus', refreshOnFocus);
		};
	});

	function openRow(row: CollectionRow) {
		filesStore.openDocument(row.id);
		onClose();
	}

	function cell(row: CollectionRow, key: string): string {
		if (key === 'title') return row.title;
		if (key === 'updatedAt') return new Date(row.updatedAt).toLocaleString(i18n.locale);
		const value = row.values[key];
		if (value === undefined) return '';
		return Array.isArray(value) ? value.join(', ') : String(value);
	}

	function ensureViewsReadable(): boolean {
		if (!viewsReadFailed) return true;
		const stored = readCollectionViews();
		if (!stored.ok) {
			viewsError = t('collection.viewsStorageUnavailable');
			return false;
		}
		views = stored.views;
		viewsReadFailed = false;
		viewsError = '';
		return true;
	}

	function saveView() {
		const name = viewName.trim();
		if (!name) return;
		if (!ensureViewsReadable()) return;
		const view: CollectionView = {
			id: crypto.randomUUID(),
			name,
			filter: query,
			sortKey,
			sortDirection,
			groupKey,
			mode
		};
		const next = [...views, view];
		if (!saveCollectionViews(next)) {
			viewsError = t('collection.viewsStorageUnavailable');
			return;
		}
		views = next;
		selectedView = view.id;
		viewName = '';
		viewsError = '';
	}

	function applyView(id: string) {
		const view = views.find((entry) => entry.id === id);
		if (!view) return;
		query = view.filter;
		sortKey = view.sortKey;
		sortDirection = view.sortDirection;
		groupKey = view.groupKey;
		mode = view.mode;
	}

	function deleteView(id: string) {
		if (!ensureViewsReadable()) return;
		const next = views.filter((entry) => entry.id !== id);
		if (next.length === views.length) return;
		if (!saveCollectionViews(next)) {
			viewsError = t('collection.viewsStorageUnavailable');
			return;
		}
		views = next;
		if (selectedView === id) selectedView = '';
		viewsError = '';
	}
</script>

{#if open}
	<div class="collection-backdrop mdsh-sheet-host" use:visualViewportPanel={'.collection-panel'}>
		<div
			class="collection-panel mdsh-sheet"
			role="dialog"
			aria-modal="true"
			aria-labelledby="collection-title"
			tabindex="-1"
			use:focusTrap
			onkeydown={(event) => {
				if (isClosingEscape(event)) onClose();
			}}
			data-testid="collection-panel"
		>
			<span class="mdsh-sheet-grabber" aria-hidden="true"></span>
			<header class="ui-dialog-head collection-head">
				<h2 id="collection-title" class="ui-dialog-title">{t('collection.title')}</h2>
				<button
					type="button"
					class="ui-icon-btn"
					onclick={onClose}
					aria-label={t('settings.close')}
				>
					<X size={16} aria-hidden="true" />
				</button>
			</header>
			<div class="collection-controls">
				<label class="collection-filter">
					<Search size={16} aria-hidden="true" />
					<input
						type="search"
						class="ui-field"
						bind:value={query}
						placeholder={t('collection.filter')}
						aria-label={t('collection.filter')}
						data-testid="collection-filter"
					/>
				</label>
				<label class="collection-labelled">
					<span>{t('collection.sort')}</span>
					<select
						class="ui-select collection-sort"
						bind:value={sortKey}
						data-testid="collection-sort"
					>
						<option value="title">{t('collection.titleColumn')}</option>
						<option value="updatedAt">{t('collection.updated')}</option>
						{#each columns as column (column)}<option value={column}>{column}</option>{/each}
					</select>
				</label>
				<button
					type="button"
					class="ui-btn collection-direction"
					onclick={() => (sortDirection = sortDirection === 'asc' ? 'desc' : 'asc')}
					data-testid="collection-direction"
				>
					<ArrowDownUp size={16} aria-hidden="true" />
					{sortDirection === 'asc' ? 'A-Z' : 'Z-A'}
				</button>
				<label class="collection-labelled">
					<span>{t('collection.group')}</span>
					<select
						class="ui-select collection-group"
						bind:value={groupKey}
						data-testid="collection-group"
					>
						<option value="">{t('collection.none')}</option>
						{#each columns as column (column)}<option value={column}>{column}</option>{/each}
					</select>
				</label>
				<span class="collection-grow" aria-hidden="true"></span>
				<div class="ui-seg" role="group" aria-label={t('collection.mode')}>
					<button type="button" aria-pressed={mode === 'table'} onclick={() => (mode = 'table')}>
						{t('collection.table')}
					</button>
					<button type="button" aria-pressed={mode === 'board'} onclick={() => (mode = 'board')}>
						{t('collection.board')}
					</button>
				</div>
			</div>
			<div class="collection-views">
				<select
					class="ui-select collection-view-select"
					bind:value={selectedView}
					aria-label={t('collection.savedViews')}
					onchange={(event) => applyView(event.currentTarget.value)}
					data-testid="collection-views"
				>
					<option value="">{t('collection.savedViews')}</option>
					{#each views as view (view.id)}<option value={view.id}>{view.name}</option>{/each}
				</select>
				<span class="collection-grow" aria-hidden="true"></span>
				<label for="collection-view-name">{t('collection.viewName')}</label>
				<input
					id="collection-view-name"
					type="text"
					class="ui-field collection-view-name"
					bind:value={viewName}
					data-testid="collection-view-name"
				/>
				<button type="button" class="ui-btn" onclick={saveView} data-testid="collection-save-view">
					{t('collection.saveView')}
				</button>
				{#if selectedView}
					<button
						type="button"
						class="ui-btn ui-btn--danger-ghost"
						onclick={() => deleteView(selectedView)}
					>
						{t('collection.deleteView')}
					</button>
				{/if}
			</div>
			{#if viewsError}
				<p class="collection-views-error" role="alert" data-testid="collection-views-error">
					{viewsError}
				</p>
			{/if}
			<div class="collection-body" bind:this={tableScroll}>
				{#if loadState === 'ready' && missingCount > 0}
					<p class="collection-warning" role="status" data-testid="collection-missing">
						{t('collection.missingBodies', { n: missingCount })}
					</p>
				{/if}
				{#if loadState === 'loading'}
					<p role="status" data-testid="collection-progress">
						{t('collection.loading')}
						{#if progress.total > 0}({progress.done}/{progress.total}){/if}
					</p>
				{:else if loadState === 'error'}
					<div class="collection-error" role="alert" data-testid="collection-error">
						<p>{t('panels.loadFailed')}</p>
						{#if error}<pre>{error}</pre>{/if}
						<button type="button" class="ui-btn" onclick={() => void load()}>
							{t('source.retry')}
						</button>
					</div>
				{:else if sorted.length === 0}
					<p>{t('collection.empty')}</p>
				{:else if mode === 'table'}
					<div class="table-scroll">
						<table
							data-testid="collection-table"
							aria-rowcount={sorted.length + 1}
							aria-colcount={columns.length + 1}
						>
							<thead>
								<tr aria-rowindex="1">
									<th scope="col" aria-colindex="1" style={`width:${TITLE_WIDTH}px`}>
										{t('collection.titleColumn')}
									</th>
									{#if columnWindow.left > 0}
										<th class="spacer" style={`width:${columnWindow.left}px`} aria-hidden="true"
										></th>
									{/if}
									{#each columnWindow.columns as column, columnOffset (column)}
										<th
											scope="col"
											aria-colindex={2 + columnWindow.first + columnOffset}
											style={`width:${COLUMN_WIDTH}px`}
											title={column}
										>
											{column}
										</th>
									{/each}
									{#if columnWindow.right > 0}
										<th class="spacer" style={`width:${columnWindow.right}px`} aria-hidden="true"
										></th>
									{/if}
								</tr>
							</thead>
							<tbody>
								{#if rowWindow.top > 0}
									<tr class="spacer" aria-hidden="true">
										<td
											colspan={columnWindow.columns.length + 3}
											style={`height:${rowWindow.top}px`}
										></td>
									</tr>
								{/if}
								{#each rowWindow.rows as row, index (row.id)}
									<tr style={`height:${ROW_HEIGHT}px`} aria-rowindex={rowWindow.first + index + 2}>
										<th scope="row" aria-colindex="1" style={`width:${TITLE_WIDTH}px`}>
											<button type="button" onclick={() => openRow(row)}>
												<FileText size={16} aria-hidden="true" />
												{#if paths.has(row.id)}
													<span class="row-title">
														<span>{row.title}</span>
														<span class="row-path path-tail" title={paths.get(row.id)}>
															<bdi>{paths.get(row.id)}</bdi>
														</span>
													</span>
												{:else}{row.title}{/if}
											</button>
										</th>
										{#if columnWindow.left > 0}
											<td class="spacer" style={`width:${columnWindow.left}px`} aria-hidden="true"
											></td>
										{/if}
										{#each columnWindow.columns as column, columnOffset (column)}
											<td
												aria-colindex={2 + columnWindow.first + columnOffset}
												style={`width:${COLUMN_WIDTH}px`}
												title={cell(row, column)}
											>
												{cell(row, column)}
											</td>
										{/each}
										{#if columnWindow.right > 0}
											<td class="spacer" style={`width:${columnWindow.right}px`} aria-hidden="true"
											></td>
										{/if}
									</tr>
								{/each}
								{#if rowWindow.bottom > 0}
									<tr class="spacer" aria-hidden="true">
										<td
											colspan={columnWindow.columns.length + 3}
											style={`height:${rowWindow.bottom}px`}
										></td>
									</tr>
								{/if}
							</tbody>
						</table>
					</div>
					<p class="collection-range">
						{rowWindow.first + 1}-{rowWindow.last} / {sorted.length}
						{#if columnWindow.first > 0 || columnWindow.last < columns.length}
							(columns {columnWindow.first + 1}-{columnWindow.last} / {columns.length})
						{/if}
					</p>
				{:else}
					<div class="board" data-testid="collection-board">
						{#each groups as group (group.key)}
							<section class="board-column">
								<h3>{group.key || (groupKey ? t('collection.noValue') : t('collection.all'))}</h3>
								{#each group.rows as row (row.id)}
									<button type="button" class="board-card" onclick={() => openRow(row)}>
										<strong>{row.title}</strong>
										{#if paths.has(row.id)}<span class="row-path">{paths.get(row.id)}</span>{/if}
										{#each columns.slice(0, 3) as column (column)}
											<span>{column}: {cell(row, column)}</span>
										{/each}
									</button>
								{/each}
							</section>
						{/each}
					</div>
					{#if hasMoreGroups}
						<button
							type="button"
							class="ui-btn collection-more"
							onclick={() => (boardGroupLimit += BOARD_GROUP_LIMIT)}
						>
							{t('library.loadMore', {
								n: Math.min(BOARD_GROUP_LIMIT, allGroups.length - boardGroupLimit)
							})}
						</button>
					{/if}
					{#if hasMoreCards}
						<button
							type="button"
							class="ui-btn collection-more"
							onclick={() => (boardCardLimit += BOARD_CARD_LIMIT)}
						>
							{t('library.loadMore', {
								n: Math.min(
									BOARD_CARD_LIMIT,
									Math.max(
										...allGroups.slice(0, boardGroupLimit).map((group) => group.rows.length)
									) - boardCardLimit
								)
							})}
						</button>
					{/if}
				{/if}
			</div>
			<p class="collection-note"><Info size={16} aria-hidden="true" />{t('collection.note')}</p>
		</div>
	</div>
{/if}

<style>
	/* op/screens/panels/collections.jsx inside the product dialog (O6):
	   controls band h 56 px 24, saved views band h 56 Chrome, table header
	   h 36 Chrome, rows h 40 with a bottom hairline, note band h 44. */
	.collection-backdrop {
		position: fixed;
		inset: 0;
		z-index: var(--z-dialog-top);
		display: grid;
		place-items: center;
		padding: 16px;
		background: var(--color-scrim);
	}
	.collection-panel {
		display: flex;
		max-height: calc(100dvh - 32px);
		width: min(100%, 980px);
		flex-direction: column;
		overflow: hidden;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-surface);
		background: var(--color-raised);
		color: var(--color-ink);
		box-shadow: var(--shadow-float);
	}
	.collection-head {
		padding-bottom: 12px;
		border-bottom: 1px solid var(--color-line);
	}
	.collection-controls,
	.collection-views {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		min-height: 56px;
		padding: 12px 24px;
		border-bottom: 1px solid var(--color-line);
		color: var(--color-muted);
	}
	.collection-views {
		gap: 8px;
		background: var(--color-chrome);
	}
	.collection-filter {
		position: relative;
		display: flex;
		flex: 0 1 240px;
		min-width: 160px;
		align-items: center;
		color: var(--color-dim);
	}
	.collection-filter :global(svg) {
		position: absolute;
		left: 10px;
		pointer-events: none;
	}
	.collection-filter input {
		padding-left: 32px;
	}
	.collection-labelled {
		display: inline-flex;
		align-items: center;
		gap: 8px;
	}
	.collection-sort {
		width: 132px;
	}
	.collection-group {
		width: 148px;
	}
	.collection-view-select {
		width: 200px;
	}
	.collection-view-name {
		width: 200px;
	}
	.collection-direction {
		font-family: var(--font-mono);
		font-size: 12px;
	}
	.collection-grow {
		flex: 1;
	}
	.collection-views-error {
		margin: 0;
		padding: 8px 24px;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-danger-tint);
		font-size: 12px;
		color: var(--color-danger);
	}
	.collection-body {
		min-height: 0;
		flex: 1;
		overflow: auto;
	}
	.collection-body > p {
		margin: 0;
		padding: 12px 24px;
		color: var(--color-muted);
	}
	.collection-error {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
		padding: 12px 24px;
		color: var(--color-danger);
	}
	.collection-error p {
		margin: 0;
	}
	.collection-body > .collection-warning {
		margin: 8px 24px;
		padding: 8px 12px;
		border-radius: var(--radius-control);
		background: var(--color-danger-tint);
		font-size: 12px;
		color: var(--color-danger);
	}
	.table-scroll {
		overflow: visible;
	}
	table {
		table-layout: fixed;
		width: max-content;
		min-width: 100%;
		border-collapse: collapse;
		font-size: var(--text-ui);
	}
	table td,
	table th {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.spacer {
		border: 0;
		padding: 0;
	}
	.collection-body > .collection-range {
		padding: 8px 24px;
		font-size: 12px;
		color: var(--color-dim);
	}
	.collection-more {
		display: flex;
		margin: 8px auto;
	}
	th,
	td {
		padding: 0 12px;
		border-bottom: 1px solid var(--color-line);
		color: var(--color-muted);
		font-weight: 400;
		text-align: left;
		white-space: nowrap;
	}
	th:first-child,
	td:first-child {
		padding-left: 24px;
	}
	tr > :last-child:not(.spacer) {
		padding-right: 24px;
	}
	thead th {
		position: sticky;
		top: 0;
		height: 36px;
		background: var(--color-chrome);
		color: var(--color-muted);
		font-size: 12px;
		font-weight: 500;
	}
	tbody tr:hover {
		background: var(--color-hover);
	}
	tbody th button {
		display: inline-flex;
		max-width: 100%;
		align-items: center;
		gap: 8px;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--color-ink);
		font-weight: 500;
		text-align: left;
	}
	tbody th button :global(svg) {
		flex: none;
		color: var(--color-muted);
	}
	.board {
		display: flex;
		gap: 12px;
		overflow-x: auto;
		padding: 12px 24px;
	}
	.board-column {
		min-width: 220px;
		flex: 0 0 240px;
	}
	.board-column h3 {
		display: flex;
		align-items: center;
		min-height: 28px;
		margin: 0 0 4px;
		color: var(--color-dim);
		font-size: 12px;
		font-weight: 500;
	}
	.row-title {
		display: flex;
		min-width: 0;
		flex-direction: column;
		line-height: 1.25;
	}
	.row-title > span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.row-title .row-path {
		color: var(--color-dim);
		font-size: 12px;
		font-weight: 400;
	}
	.board-card .row-path {
		overflow-wrap: anywhere;
	}
	.board-card {
		display: flex;
		width: 100%;
		flex-direction: column;
		gap: 2px;
		margin-bottom: 8px;
		padding: 8px 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-control);
		background: var(--color-raised);
		color: var(--color-ink);
		font-size: 12px;
		text-align: left;
	}
	.board-card:hover {
		background: var(--color-hover);
	}
	.board-card strong {
		font-size: var(--text-ui);
		font-weight: 500;
	}
	.board-card span {
		color: var(--color-muted);
	}
	.collection-note {
		display: flex;
		flex: none;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		margin: 0;
		padding: 8px 24px;
		border-top: 1px solid var(--color-line);
		font-size: 12px;
		color: var(--color-dim);
	}
	.collection-note :global(svg) {
		flex: none;
	}

	@media (max-width: 480px), (max-height: 640px) {
		.collection-panel {
			overflow-y: auto;
		}
		.collection-body {
			flex: 1 0 50dvh;
		}
	}
	@media (max-width: 599.98px) {
		.collection-controls,
		.collection-views {
			padding-inline: 16px;
		}
		.collection-filter {
			flex: 1 1 100%;
		}
	}
</style>
