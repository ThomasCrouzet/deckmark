<script lang="ts">
	import { onMount } from 'svelte';
	import { FileText, RefreshCw, Search, X } from '@lucide/svelte';
	import { focusTrap, visualViewportPanel } from '#lib/a11y/focusTrap.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { db } from '#lib/db.js';
	import {
		clearScope,
		compatibleRows,
		corpusRevision,
		featureModel,
		indexFiles,
		revisionHash,
		scopeKey,
		scopedRows,
		search,
		SEMANTIC_MODELS,
		type Embedder,
		type SemanticHit,
		type SemanticModelId,
		cachedCooccurrenceEmbedder
	} from '#lib/semantic-search.js';
	import { LatestOnly } from '#lib/semantic-search-query.js';
	import { readPreference, writePreference } from '#lib/misc-2.js';
	import { reportError } from '#lib/report.js';
	import { t } from '#lib/i18n/index.js';
	import type { FileItem } from '#lib/types.js';

	let {
		open,
		onClose,
		onOpenHit
	}: {
		open: boolean;
		onClose: () => void;
		onOpenHit?: (draftId: string, line: number) => void;
	} = $props();

	const KEY = 'mdsh:semantic-enabled';
	let enabled = $state(false);
	let indexing = $state(false);
	let query = $state('');
	let results = $state<SemanticHit[]>([]);
	let count = $state(0);
	let projectId = $state<string | null>(null);
	let modelId = $state<SemanticModelId>('feature-hash-v1');
	let incompatibleRows = $state(0);
	let staleRows = $state(0);
	let clearFailed = $state(false);
	let preferenceWarning = $state(false);
	let countError = $state(false);
	let indexError = $state(false);
	let searchError = $state(false);

	/** Latest query and latest count read. An older read cannot publish. */
	const searchJob = new LatestOnly();
	const countJob = new LatestOnly();
	const indexJob = new LatestOnly();
	let trainedEmbedder: { key: string; embedder: Embedder } | null = null;
	// Wide source revisions keyed by content identity, so repeated queries do
	// not rescan every loaded body.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- Non-reactive query cache.
	const contentRevisions = new Map<string, { content: string; revision: string }>();

	onMount(() => {
		enabled = readPreference(KEY) === '1';
		const savedModel = readPreference('mdsh:semantic-model');
		modelId = savedModel === 'cooccurrence-v1' ? 'cooccurrence-v1' : 'feature-hash-v1';
		projectId = filesStore.active?.projectId ?? null;
		if (enabled) void loadCount();
		return () => {
			searchJob.invalidate();
			countJob.invalidate();
			indexJob.invalidate();
		};
	});

	$effect(() => {
		// A closed panel must not publish a late read when it opens again.
		if (!open) {
			searchJob.invalidate();
			countJob.invalidate();
			indexJob.invalidate();
			countError = false;
			indexError = false;
			searchError = false;
		}
	});

	function inScope(file: FileItem, scope: string | null): boolean {
		return scope ? file.projectId === scope : !file.projectId;
	}

	function scopeFiles(scope: string | null): FileItem[] {
		return filesStore.library.filter((file) => inScope(file, scope));
	}

	function fileRevision(file: FileItem): string {
		const cached = contentRevisions.get(file.id);
		if (cached && cached.content === file.content) return cached.revision;
		const revision = revisionHash(file.content);
		contentRevisions.set(file.id, { content: file.content, revision });
		return revision;
	}

	/**
	 * Cheap scope revision. A document edit or cross-tab reload changes
	 * `updatedAt`, so an in-flight query can detect that its snapshot is old
	 * without hashing every body on each keystroke.
	 */
	function scopeSignature(scope: string | null): string {
		return `${scopeKey(scope)}|${scopeFiles(scope)
			.map((file) => `${file.id}:${file.updatedAt}`)
			.join(',')}`;
	}

	async function hydrate(files: readonly FileItem[]): Promise<void> {
		await filesStore.ensureContent(
			files.filter((file) => file.contentDeferred).map((file) => file.id),
			'search'
		);
	}

	async function resolveEmbedder(
		scope: string | null,
		signature: string,
		model: SemanticModelId
	): Promise<Embedder> {
		if (model === 'feature-hash-v1') return featureModel;
		const key = `${model}|${signature}`;
		if (trainedEmbedder?.key === key) return trainedEmbedder.embedder;
		const files = scopeFiles(scope);
		await hydrate(files);
		const corpusKey = corpusRevision(scopeKey(scope), files);
		const trained = cachedCooccurrenceEmbedder(
			corpusKey,
			files.map((file) => file.content)
		);
		trainedEmbedder = { key, embedder: trained };
		return trained;
	}

	function isCurrentSource(
		row: { draftId: string; sourceRevision?: string; updatedAt: number },
		file: FileItem | undefined,
		scope: string | null
	): boolean {
		if (!file || !inScope(file, scope)) return false;
		// Rows written before the wide revision existed cannot prove reuse.
		if (!row.sourceRevision) return false;
		// A loaded body gives the exact wide source revision. A deferred body is
		// in storage: its write time must not be later than the index row.
		if (!file.contentDeferred) return fileRevision(file) === row.sourceRevision;
		return file.updatedAt <= row.updatedAt;
	}

	async function loadCount() {
		const token = countJob.begin();
		const scope = projectId;
		try {
			const rows = await scopedRows(db.semanticIndex, scope);
			if (!countJob.isCurrent(token) || scope !== projectId) return;
			count = rows.length;
			countError = false;
		} catch (failure) {
			// A superseded read must not publish its failure.
			if (!countJob.isCurrent(token) || scope !== projectId) return;
			countError = true;
			reportError('semantic index count', failure);
		}
	}

	function setEnabled(value: boolean) {
		enabled = value;
		preferenceWarning = !writePreference(KEY, value ? '1' : '0');
		searchJob.invalidate();
		countJob.invalidate();
		indexJob.invalidate();
		clearFailed = false;
		countError = false;
		indexError = false;
		searchError = false;
		if (!value) {
			results = [];
			count = 0;
			staleRows = 0;
			incompatibleRows = 0;
		} else {
			void loadCount();
		}
	}

	function changeScope() {
		searchJob.invalidate();
		countJob.invalidate();
		indexJob.invalidate();
		results = [];
		staleRows = 0;
		incompatibleRows = 0;
		clearFailed = false;
		countError = false;
		indexError = false;
		searchError = false;
		// Retain the saved trained model if the scope corpus did not change.
		void loadCount();
		if (query.trim()) void runSearch();
	}

	function changeModel() {
		preferenceWarning = !writePreference('mdsh:semantic-model', modelId);
		searchJob.invalidate();
		indexJob.invalidate();
		staleRows = 0;
		incompatibleRows = 0;
		indexError = false;
		searchError = false;
		void runSearch();
	}

	async function buildIndex() {
		if (!enabled || indexing) return;
		const token = indexJob.begin();
		const scope = projectId;
		const model = modelId;
		const signature = scopeSignature(scope);
		const current = () =>
			indexJob.isCurrent(token) &&
			enabled &&
			open &&
			scope === projectId &&
			model === modelId &&
			signature === scopeSignature(scope);
		indexing = true;
		indexError = false;
		// A search that started before the rebuild must not republish.
		searchJob.invalidate();
		countJob.invalidate();
		try {
			const files = scopeFiles(scope);
			await hydrate(files);
			if (!current()) return;
			const embedder = await resolveEmbedder(scope, signature, model);
			if (!current()) return;
			const existing = await scopedRows(db.semanticIndex, scope);
			if (!current()) return;
			const rows = indexFiles(files, existing, scope, embedder);
			await db.transaction('rw', db.semanticIndex, async () => {
				if (!current()) throw new Error('Semantic index build superseded');
				await clearScope(db.semanticIndex, scope);
				if (!current()) throw new Error('Semantic index build superseded');
				if (rows.length) await db.semanticIndex.bulkPut($state.snapshot(rows));
				if (!current()) throw new Error('Semantic index build superseded');
			});
			if (!current()) return;
			searchJob.invalidate();
			countJob.invalidate();
			if (scope === projectId) {
				count = rows.length;
				staleRows = 0;
				incompatibleRows = 0;
				searchError = false;
				if (query.trim()) void runSearch();
			}
		} catch (failure) {
			// The transaction rolls back the clear, so committed rows survive.
			if (current()) {
				indexError = true;
				reportError('semantic index build', failure);
			}
		} finally {
			indexing = false;
		}
	}

	async function runSearch() {
		if (!enabled) return;
		const token = searchJob.begin();
		const scope = projectId;
		const text = query;
		const model = modelId;
		const signature = scopeSignature(scope);
		try {
			const embedder = await resolveEmbedder(scope, signature, model);
			if (!searchJob.isCurrent(token)) return;
			if (
				scope !== projectId ||
				text !== query ||
				model !== modelId ||
				signature !== scopeSignature(projectId)
			)
				return;
			const rows = await scopedRows(db.semanticIndex, scope);
			if (!searchJob.isCurrent(token)) return;
			if (
				scope !== projectId ||
				text !== query ||
				model !== modelId ||
				signature !== scopeSignature(projectId)
			)
				return;
			const files = new Map(scopeFiles(scope).map((file) => [file.id, file]));
			const compatible = compatibleRows(rows, embedder, (row) =>
				isCurrentSource(row, files.get(row.draftId), scope)
			);
			incompatibleRows = compatible.incompatible;
			staleRows = compatible.stale;
			results = search(compatible.rows, text, embedder);
			searchError = false;
		} catch (failure) {
			// Keep the last usable results. Publish the failure only when this
			// query is still the current one.
			if (!searchJob.isCurrent(token)) return;
			if (
				scope !== projectId ||
				text !== query ||
				model !== modelId ||
				signature !== scopeSignature(projectId)
			)
				return;
			searchError = true;
			reportError('semantic search', failure);
		}
	}

	async function clearIndex() {
		if (!enabled || indexing) return;
		const scope = projectId;
		clearFailed = false;
		// Pending reads may still return rows that this action deletes.
		searchJob.invalidate();
		countJob.invalidate();
		try {
			await clearScope(db.semanticIndex, scope);
		} catch {
			if (scope === projectId) clearFailed = true;
			return;
		}
		if (scope === projectId) {
			results = [];
			count = 0;
			staleRows = 0;
			incompatibleRows = 0;
			searchError = false;
		}
		// A query started during the delete read the old rows.
		searchJob.invalidate();
		countJob.invalidate();
		void loadCount();
		if (query.trim()) void runSearch();
	}

	function openHit(hit: SemanticHit) {
		onOpenHit?.(hit.draftId, hit.line);
		onClose();
	}
</script>

{#if open}
	<div class="semantic-backdrop panel-sheet-host" use:visualViewportPanel={'.semantic-panel'}>
		<div
			class="semantic-panel panel-sheet"
			role="dialog"
			aria-modal="true"
			aria-labelledby="semantic-title"
			tabindex="-1"
			use:focusTrap
			onkeydown={(event) => {
				if (isClosingEscape(event)) onClose();
			}}
			data-testid="semantic-panel"
		>
			<span class="panel-grabber" aria-hidden="true"></span>
			<header class="ui-dialog-head semantic-head">
				<h2 id="semantic-title" class="ui-dialog-title">{t('semantic.title')}</h2>
				<button
					type="button"
					class="ui-icon-btn"
					onclick={onClose}
					aria-label={t('settings.close')}
				>
					<X aria-hidden="true" />
				</button>
			</header>
			<div class="semantic-body">
				<div class="semantic-index">
					<div class="semantic-enable">
						<label class="toggle">
							<span class="toggle-text">{t('semantic.enable')}</span>
							<input
								type="checkbox"
								class="ui-switch"
								checked={enabled}
								onchange={(event) => setEnabled(event.currentTarget.checked)}
								data-testid="semantic-enabled"
							/>
						</label>
						<p class="note">{t('semantic.note')}</p>
					</div>
					{#if preferenceWarning}
						<p class="note" role="status" data-testid="semantic-preference-note">
							{t('semantic.preferenceNote')}
						</p>
					{/if}
					{#if enabled}
						<div class="semantic-settings">
							<label>
								<span>{t('semantic.scope')}</span>
								<select
									class="ui-select"
									bind:value={projectId}
									onchange={changeScope}
									data-testid="semantic-scope"
								>
									<option value={null}>{t('semantic.library')}</option>
									{#if filesStore.active?.projectId}
										<option value={filesStore.active.projectId}>{t('semantic.project')}</option>
									{/if}
								</select>
							</label>
							<label>
								<span>{t('semantic.model')}</span>
								<select
									class="ui-select"
									bind:value={modelId}
									onchange={changeModel}
									data-testid="semantic-model"
								>
									{#each SEMANTIC_MODELS as model (model.id)}
										<option value={model.id}>{model.name} · {model.dims}</option>
									{/each}
								</select>
							</label>
						</div>
						<p class="note">
							{SEMANTIC_MODELS.find((model) => model.id === modelId)?.description}
						</p>
						{#if incompatibleRows > 0}
							<p class="note" role="status">{t('semantic.rebuild')}</p>
						{:else if staleRows > 0}
							<p class="note" role="status">{t('semantic.stale')}</p>
						{/if}
						<div class="actions">
							<button
								type="button"
								class="ui-btn"
								disabled={indexing}
								onclick={() => void buildIndex()}
								data-testid="semantic-index"
							>
								<RefreshCw aria-hidden="true" />
								{t('semantic.build')}
							</button>
							<button
								type="button"
								class="ui-btn ui-btn--ghost"
								disabled={indexing}
								onclick={() => void clearIndex()}
								data-testid="semantic-clear"
							>
								{t('semantic.clear')}
							</button>
							<span class="count" role="status">{t('semantic.count', { n: count })}</span>
						</div>
						{#if clearFailed}
							<p class="note error" role="alert">{t('semantic.clearError')}</p>
						{/if}
						{#if countError}
							<div class="note error" data-testid="semantic-count-error" role="alert">
								<span>{t('semantic.countError')}</span>
								<button
									type="button"
									class="ui-btn"
									data-testid="semantic-count-retry"
									onclick={() => void loadCount()}
								>
									{t('semantic.countRetry')}
								</button>
							</div>
						{/if}
						{#if indexError}
							<p class="note error" role="alert" data-testid="semantic-index-error">
								{t('semantic.indexError')}
							</p>
						{/if}
					{/if}
				</div>
				{#if enabled}
					<div class="semantic-query">
						<label>
							<span>{t('semantic.query')}</span>
							<span class="query-field">
								<Search aria-hidden="true" />
								<input
									type="search"
									bind:value={query}
									oninput={() => void runSearch()}
									data-testid="semantic-query"
								/>
							</span>
						</label>
						{#if searchError}
							<p class="note error" role="alert" data-testid="semantic-search-error">
								{t('semantic.searchError')}
							</p>
						{/if}
					</div>
					<ul class="results" aria-label={t('semantic.results')}>
						{#each results as hit (hit.draftId)}
							<li>
								<button type="button" onclick={() => openHit(hit)} data-testid="semantic-hit">
									<span class="hit-head">
										<FileText aria-hidden="true" />
										<strong>{hit.path}</strong>
										<span class="hit-meta">
											{t('semantic.line', { line: hit.line, score: hit.score.toFixed(2) })}
										</span>
									</span>
									<small>{hit.text}</small>
								</button>
							</li>
						{:else}
							<li class="note empty">{query ? t('semantic.noResults') : t('semantic.prompt')}</li>
						{/each}
					</ul>
				{/if}
			</div>
			{#if enabled}
				<p class="semantic-footer">{t('semantic.offline')}</p>
			{/if}
		</div>
	</div>
{/if}

<style>
	/* DeckMark 4 Local search index (op/screens/panels/semantic-search.jsx):
	   a 720 px dialog with a 52 px header, the index band on Chrome (switch,
	   scope and model side by side, actions and count), the query field, the
	   result rows and a 36 px footer note. The results keep their 6 px gap. */
	.semantic-backdrop {
		position: fixed;
		inset: 0;
		z-index: var(--z-dialog-top);
		display: grid;
		place-items: center;
		padding: 16px;
		background: var(--color-scrim);
	}
	.semantic-panel {
		display: flex;
		max-height: calc(100dvh - 32px);
		width: min(100%, 720px);
		flex-direction: column;
		overflow: hidden;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-surface);
		background: var(--color-raised);
		color: var(--color-ink);
		box-shadow: var(--shadow-float);
	}
	.semantic-head {
		flex: none;
		min-height: 52px;
		padding: 0 8px 0 16px;
		border-bottom: 1px solid var(--color-line);
	}
	.semantic-body {
		display: flex;
		min-height: 0;
		flex: 1;
		flex-direction: column;
		overflow-y: auto;
	}
	.semantic-index {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 16px;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-chrome);
	}
	.semantic-enable {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		column-gap: 12px;
		row-gap: 2px;
	}
	label.toggle {
		display: contents;
	}
	.toggle-text {
		grid-column: 1;
		grid-row: 1;
		color: var(--color-ink);
		font-size: 13px;
		font-weight: 500;
	}
	.toggle :global(.ui-switch) {
		grid-column: 2;
		grid-row: 1 / span 2;
	}
	.semantic-enable .note {
		grid-column: 1;
		grid-row: 2;
		color: var(--color-dim);
	}
	.semantic-settings {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 12px;
	}
	.semantic-settings label,
	.semantic-query label {
		display: flex;
		min-width: 0;
		flex-direction: column;
		gap: 6px;
		color: var(--color-ink);
		font-size: 13px;
		font-weight: 500;
	}
	.semantic-settings select {
		font-weight: 400;
	}
	.semantic-settings select:focus-visible {
		outline: none;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.count {
		margin-left: auto;
		color: var(--color-muted);
		font-size: 12px;
	}
	.semantic-query {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 12px 16px 8px;
	}
	.query-field {
		display: flex;
		min-height: var(--control-h);
		align-items: center;
		gap: 8px;
		padding: 0 10px;
		border: 1px solid var(--color-edge);
		border-radius: var(--radius-control);
		background: var(--color-raised);
		color: var(--color-dim);
	}
	.query-field:focus-within {
		border-color: var(--color-focus);
		box-shadow: inset 0 0 0 1px var(--color-focus);
	}
	.query-field :global(svg) {
		flex: none;
		width: 16px;
		height: 16px;
	}
	.query-field input {
		min-width: 0;
		flex: 1;
		min-height: calc(var(--control-h) - 2px);
		border: 0;
		background: transparent;
		color: var(--color-ink);
		font-size: 13px;
		font-weight: 400;
	}
	.query-field input:focus-visible {
		outline: none;
	}
	.results {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin: 0;
		padding: 0 4px 4px;
		list-style: none;
	}
	.results button {
		display: flex;
		width: 100%;
		flex-direction: column;
		gap: 4px;
		padding: 10px 12px;
		border: 0;
		border-radius: var(--radius-control);
		background: transparent;
		color: var(--color-ink);
		text-align: left;
	}
	.results button:hover {
		background: var(--color-hover);
	}
	.results button:focus-visible {
		outline-offset: -2px;
		background: var(--color-selected);
	}
	.hit-head {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.hit-head :global(svg) {
		flex: none;
		width: 16px;
		height: 16px;
		color: var(--color-muted);
	}
	.hit-head strong {
		min-width: 0;
		flex: 1;
		overflow: hidden;
		font-family: var(--font-mono);
		font-size: 13px;
		font-weight: 400;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.hit-meta {
		flex: none;
		color: var(--color-dim);
		font-size: 12px;
	}
	.results small {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		color: var(--color-muted);
		font-size: 13px;
		line-height: 1.5;
		white-space: pre-wrap;
	}
	.note {
		margin: 0;
		color: var(--color-dim);
		font-size: 12px;
		line-height: 1.4;
	}
	.empty {
		padding: 10px 12px;
	}
	.note.error {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		color: var(--color-danger);
	}
	.semantic-footer {
		display: flex;
		flex: none;
		min-height: 36px;
		align-items: center;
		margin: 0;
		padding: 6px 16px;
		border-top: 1px solid var(--color-line);
		color: var(--color-dim);
		font-size: 12px;
	}
	@media (max-width: 599.98px) {
		.semantic-settings {
			grid-template-columns: minmax(0, 1fr);
		}
		:global(:root[data-touch-capable='true']) .semantic-head {
			border-bottom: 0;
		}
		:global(:root[data-touch-capable='true']) .semantic-footer {
			padding-bottom: calc(6px + var(--mdsh-safe-bottom));
		}
	}
</style>
