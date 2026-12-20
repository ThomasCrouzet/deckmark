<script lang="ts">
	import { tick } from 'svelte';
	import { browser } from '$app/env';
	import { db, type ProjectRow, type SnippetRow } from '#lib/db.js';
	import { snippetsStore } from '#lib/snippets.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import { CODE_LANGUAGES, type CodeLanguageId } from '#lib/code/languages.js';
	import {
		parseSnippetExport,
		parseSnippetTags,
		resolveSnippetForCopy,
		searchSnippets,
		snippetLanguage,
		snippetLanguageFileName,
		snippetLanguageLabel,
		type SnippetCapture,
		type SnippetCopyContext,
		type SnippetSort
	} from '#lib/snippets.js';
	import { copyTextWithFallback } from '#lib/services/clipboard.js';
	import { triggerDownload } from '#lib/services/export.js';
	import { focusTrap, visualViewportPanel } from '#lib/a11y/focusTrap.js';
	import { isComposingKey, isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { notify } from '#lib/notify.svelte.js';
	import { promptStore } from '#lib/prompt.svelte.js';
	import { reportError } from '#lib/report.js';
	import { IMPORT_LIMITS } from '#lib/config.js';
	import { Copy, Download, Pencil, Plus, Search, Star, Trash2, Upload, X } from '@lucide/svelte';

	interface Props {
		open: boolean;
		capture?: SnippetCapture | null;
		context?: SnippetCopyContext;
		onClose: () => void;
	}

	let { open, capture = null, context = {}, onClose }: Props = $props();

	let query = $state('');
	let favoritesOnly = $state(false);
	let folderFilter = $state('');
	let projectFilter = $state('');
	let sort = $state<SnippetSort>('updated');
	let selectedId = $state<string | null>(null);
	let mode = $state<'detail' | 'create'>('detail');
	let editingId = $state<string | null>(null);
	let formTitle = $state('');
	let formCode = $state('');
	let formLanguage = $state<CodeLanguageId>('plain');
	let formTags = $state('');
	let formFolder = $state('');
	let formProjectId = $state('');
	let formError = $state('');
	let status = $state('');
	let loading = $state(false);
	let loadError = $state(false);
	let projects = $state<ProjectRow[]>([]);
	let inputEl = $state<HTMLInputElement>();
	let listEl = $state<HTMLDivElement>();
	let titleEl = $state<HTMLInputElement>();
	let importInput = $state<HTMLInputElement>();
	let initialized = false;

	const result = $derived(
		searchSnippets(snippetsStore.rows, {
			query,
			favoritesOnly,
			folder: folderFilter || null,
			projectId: projectFilter || null,
			sort
		})
	);
	const selected = $derived<SnippetRow | null>(
		result.rows.find((row) => row.id === selectedId) ?? result.rows[0] ?? null
	);
	const projectNames = $derived(new Map(projects.map((project) => [project.id, project.name])));
	const folders = $derived(
		[
			...new Set(
				snippetsStore.rows.map((row) => row.folder).filter((folder): folder is string => !!folder)
			)
		].toSorted((left, right) => left.localeCompare(right))
	);
	const copyProjectName = $derived<string | undefined>(
		selected?.projectId
			? (projectNames.get(selected.projectId) ?? '')
			: context.projectId
				? projectNames.get(context.projectId)
				: context.projectName
	);
	const copyContext = $derived<SnippetCopyContext>({
		...(copyProjectName ? { projectName: copyProjectName } : {}),
		...(context.fileName ? { fileName: context.fileName } : {}),
		...(context.documentTitle ? { documentTitle: context.documentTitle } : {})
	});
	const resolved = $derived(
		selected ? resolveSnippetForCopy(selected.code, copyContext) : { text: '', unresolved: [] }
	);
	const duplicate = $derived(
		mode === 'create' && editingId === null
			? snippetsStore.findDuplicateCandidate(formCode, formLanguage)
			: null
	);

	$effect(() => {
		if (selected?.contentDeferred) void snippetsStore.contentFor(selected.id);
	});

	$effect(() => {
		if (!open) {
			initialized = false;
			return;
		}
		if (initialized) return;
		initialized = true;
		void initialize();
	});

	$effect(() => {
		if (selected && selectedId !== selected.id) selectedId = selected.id;
	});

	$effect(() => {
		const active = selected;
		if (!active) return;
		// A filter or sort change can move the active row without a new row
		// object. Read its position so this effect also runs on that change.
		const position = result.rows.findIndex((row) => row.id === active.id);
		if (position < 0) return;
		const frame = requestAnimationFrame(() => {
			const scroller = listEl;
			const row = document.getElementById(`snippet-opt-${active.id}`);
			if (!scroller || !row || !scroller.contains(row)) return;
			const rowRect = row.getBoundingClientRect();
			const boxRect = scroller.getBoundingClientRect();
			// The list has an inner padding: keep it visible around the active row,
			// so the first row scrolls the list back to the top.
			const style = getComputedStyle(scroller);
			const top = boxRect.top + parseFloat(style.paddingTop || '0');
			const bottom = boxRect.bottom - parseFloat(style.paddingBottom || '0');
			if (rowRect.top < top) scroller.scrollTop += rowRect.top - top;
			else if (rowRect.bottom > bottom) scroller.scrollTop += rowRect.bottom - bottom;
		});
		return () => cancelAnimationFrame(frame);
	});

	async function initialize() {
		await loadData();
		if (capture) {
			startCreate(capture);
		} else {
			await tick();
			inputEl?.focus();
		}
	}

	async function loadData() {
		if (!browser) return;
		loading = true;
		loadError = false;
		try {
			await snippetsStore.load();
			projects = await db.projects.orderBy('updatedAt').reverse().toArray();
		} catch (error) {
			loadError = true;
			reportError('snippet load', error, { notifyUser: t('snippets.loadError') });
		} finally {
			loading = false;
		}
	}

	function stripExtension(name: string | undefined): string {
		return (name ?? '').replace(/\.[a-z0-9]{1,12}$/i, '');
	}

	function suggestedTitle(source: SnippetCapture['source']): string {
		const name = stripExtension(context.fileName);
		if (!name)
			return t(source === 'selection' ? 'snippets.selectionFallback' : 'snippets.fileFallback');
		return t(source === 'selection' ? 'snippets.selectionTitle' : 'snippets.fileTitle', {
			name
		});
	}

	function startCreate(source: SnippetCapture) {
		mode = 'create';
		editingId = null;
		formTitle = source.title || suggestedTitle(source.source);
		formCode = source.code;
		formLanguage = snippetLanguage(undefined, source.fileName ?? context.fileName);
		formTags = '';
		formFolder = '';
		formProjectId = source.projectId ?? context.projectId ?? '';
		formError = source.code ? '' : t('snippets.fileMissing');
		status = '';
		void tick().then(() => titleEl?.focus());
	}

	function startNew() {
		mode = 'create';
		editingId = null;
		formTitle = '';
		formCode = '';
		formLanguage = snippetLanguage(undefined, context.fileName);
		formTags = '';
		formFolder = '';
		formProjectId = context.projectId ?? '';
		formError = '';
		status = '';
		void tick().then(() => titleEl?.focus());
	}

	function startEdit(row: SnippetRow) {
		mode = 'create';
		editingId = row.id;
		formTitle = row.title;
		formCode = row.code;
		formLanguage = snippetLanguage(row.language);
		formTags = row.tags.join(', ');
		formFolder = row.folder ?? '';
		formProjectId = row.projectId ?? '';
		formError = '';
		status = '';
		void tick().then(() => titleEl?.focus());
	}

	async function cancelEdit() {
		mode = 'detail';
		editingId = null;
		formError = '';
		await tick();
		inputEl?.focus();
	}

	async function saveForm() {
		formError = '';
		if (!formTitle.trim()) {
			formError = t('snippets.untitled');
			titleEl?.focus();
			return;
		}
		try {
			const saved = await snippetsStore.save(
				{
					title: formTitle,
					code: formCode,
					language: formLanguage,
					tags: parseSnippetTags(formTags),
					folder: formFolder,
					projectId: formProjectId
				},
				editingId
			);
			if (!saved.ok) {
				formError = t('snippets.duplicate', { title: saved.duplicate.title });
				return;
			}
			selectedId = saved.row.id;
			mode = 'detail';
			editingId = null;
			status = saved.updated ? t('snippets.updated') : t('snippets.saved');
			notify.success(status);
			await tick();
			inputEl?.focus();
		} catch (error) {
			reportError('snippet save', error);
			formError = t('snippets.loadError');
		}
	}

	async function copySelected() {
		if (!selected) return;
		const text = resolveSnippetForCopy(selected.code, copyContext).text;
		const copied = await copyTextWithFallback(text);
		status = copied ? t('snippets.copied') : t('snippets.copyFailed');
		if (copied) notify.success(status);
		else notify.error(status);
	}

	async function toggleFavorite(row: SnippetRow) {
		await snippetsStore.toggleFavorite(row.id);
	}

	async function removeSelected() {
		if (!selected) return;
		const confirmed = await promptStore.confirm({
			title: t('snippets.deleteConfirm'),
			message: t('snippets.deleteMessage'),
			danger: true
		});
		if (!confirmed) return;
		if (await snippetsStore.delete(selected.id)) {
			selectedId = null;
			status = t('snippets.deleted');
			notify.success(status);
		}
		await tick();
		inputEl?.focus();
	}

	function moveSelection(step: number) {
		if (result.rows.length === 0) return;
		const current = Math.max(
			0,
			result.rows.findIndex((row) => row.id === selected?.id)
		);
		const next = Math.min(Math.max(current + step, 0), result.rows.length - 1);
		selectedId = result.rows[next]!.id;
	}

	function handleSearchKey(event: KeyboardEvent) {
		if (isComposingKey(event) || event.defaultPrevented) return;
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			moveSelection(1);
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			moveSelection(-1);
		} else if (event.key === 'Enter' && selected) {
			event.preventDefault();
			if (event.shiftKey) startEdit(selected);
			else void copySelected();
		}
	}

	async function exportSnippets() {
		const stamp = new Date().toISOString().slice(0, 10);
		const blob = new Blob([await snippetsStore.exportJson()], {
			type: 'application/json;charset=utf-8'
		});
		const exported = await triggerDownload(blob, `deckmark-snippets-${stamp}.json`);
		if (exported) {
			status = t('snippets.exported');
			notify.success(status);
		}
	}

	async function importSnippets(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		if (file.size > IMPORT_LIMITS.maxBatchBytes) {
			notify.error(t('snippets.exportTooLarge'));
			return;
		}
		try {
			const rows = parseSnippetExport(await file.text());
			const report = await snippetsStore.importRows(rows);
			status = t('snippets.importReport', {
				added: report.added,
				preserved: report.preserved,
				unchanged: report.unchanged
			});
			notify.success(status);
			await tick();
			inputEl?.focus();
		} catch (error) {
			notify.error(error instanceof Error ? error.message : t('snippets.importFailed'));
		}
	}

	function projectLabel(row: SnippetRow): string | null {
		if (!row.projectId) return null;
		return projectNames.get(row.projectId) ?? t('snippets.unknownProject');
	}

	function languageName(id: string): string {
		return CODE_LANGUAGES.find((language) => language.id === id)?.label ?? snippetLanguageLabel(id);
	}
</script>

{#if open}
	<div
		class="mdsh-sheet-host fixed inset-0 z-[var(--z-dialog)] flex items-stretch justify-center bg-scrim p-2 sm:items-start sm:p-4 sm:pt-[max(env(safe-area-inset-top),6vh)]"
		style:padding-left="max(env(safe-area-inset-left), 0.5rem)"
		style:padding-right="max(env(safe-area-inset-right), 0.5rem)"
		role="dialog"
		aria-modal="true"
		aria-labelledby="snippets-title"
		tabindex="-1"
		inert={promptStore.open}
		aria-hidden={promptStore.open ? 'true' : undefined}
		data-testid="snippets-dialog"
		use:focusTrap
		use:visualViewportPanel
		onclick={(event) => {
			if (event.target === event.currentTarget && !promptStore.open) onClose();
		}}
		onkeydown={(event) => {
			if (isComposingKey(event) || event.defaultPrevented) return;
			if (isClosingEscape(event) && !promptStore.open && mode === 'detail') {
				event.stopPropagation();
				onClose();
			} else if (isClosingEscape(event) && !promptStore.open && mode === 'create') {
				event.preventDefault();
				void cancelEdit();
			}
		}}
	>
		<!-- op/screens/panels/snippets.jsx inside the product dialog (O6): one
		     header band with the tools, a 420 list column and the detail. -->
		<section
			class="mdsh-dialog-panel mdsh-sheet flex h-full max-h-[96dvh] w-full max-w-5xl flex-col overflow-hidden bg-raised text-ink sm:h-auto sm:max-h-[86dvh]"
			aria-busy={loading}
		>
			<span class="mdsh-sheet-grabber" aria-hidden="true"></span>
			<header class="ui-dialog-head snippets-head">
				<h2 id="snippets-title" class="ui-dialog-title">
					{t('snippets.title')}
					<span class="snippets-count">({snippetsStore.rows.length})</span>
				</h2>
				<button
					type="button"
					class="ui-icon-btn"
					onclick={() => importInput?.click()}
					data-testid="snippet-import"
					title={t('snippets.importHint')}
					aria-label={t('snippets.import')}
				>
					<Upload size={16} aria-hidden="true" />
				</button>
				<button
					type="button"
					class="ui-icon-btn"
					onclick={() => void exportSnippets()}
					data-testid="snippet-export"
					title={t('snippets.exportHint')}
					aria-label={t('snippets.export')}
				>
					<Download size={16} aria-hidden="true" />
				</button>
				<button type="button" class="ui-btn" onclick={startNew} data-testid="snippet-new">
					<Plus size={16} aria-hidden="true" />
					{t('snippets.new')}
				</button>
				<button
					type="button"
					class="ui-icon-btn"
					onclick={onClose}
					aria-label={t('snippets.close')}
				>
					<X size={16} aria-hidden="true" />
				</button>
				<input
					bind:this={importInput}
					type="file"
					accept="application/json,.json"
					class="hidden"
					onchange={importSnippets}
				/>
			</header>

			{#if loadError}
				<div class="snippets-error" role="alert">
					{t('snippets.loadError')}
					<button type="button" class="underline" onclick={() => void loadData()}>
						{t('snippets.loading')}
					</button>
				</div>
			{/if}

			<div class="flex min-h-0 flex-1 flex-col md:flex-row">
				<div class="snippets-list-column flex min-h-0 min-w-0 flex-col">
					<div class="snippets-filters">
						<div class="snippets-search-row">
							<label class="snippets-search">
								<Search size={16} aria-hidden="true" />
								<input
									bind:this={inputEl}
									bind:value={query}
									onkeydown={handleSearchKey}
									type="text"
									class="ui-field"
									placeholder={t('snippets.search')}
									aria-label={t('snippets.searchLabel')}
									role="combobox"
									aria-controls="snippet-listbox"
									aria-expanded={result.rows.length > 0}
									aria-autocomplete="list"
									aria-activedescendant={selected ? `snippet-opt-${selected.id}` : undefined}
									autocomplete="off"
									spellcheck="false"
									data-testid="snippet-search"
								/>
							</label>
							<button
								type="button"
								class="ui-icon-btn snippets-favorites"
								aria-pressed={favoritesOnly}
								onclick={() => (favoritesOnly = !favoritesOnly)}
								data-testid="snippet-favorites-filter"
								aria-label={t('snippets.favoritesOnly')}
							>
								<Star size={16} aria-hidden="true" />
							</button>
						</div>
						<div class="snippets-selects" role="group" aria-label={t('snippets.filters')}>
							<select
								bind:value={folderFilter}
								class="ui-select"
								aria-label={t('snippets.folderFilter')}
								data-testid="snippet-folder-filter"
							>
								<option value="">{t('snippets.allFolders')}</option>
								{#each folders as folder (folder)}
									<option value={folder}>{folder}</option>
								{/each}
							</select>
							<select
								bind:value={projectFilter}
								class="ui-select"
								aria-label={t('snippets.projectFilter')}
								data-testid="snippet-project-filter"
							>
								<option value="">{t('snippets.allProjects')}</option>
								{#each projects as project (project.id)}
									<option value={project.id}>{project.name}</option>
								{/each}
							</select>
							<select
								bind:value={sort}
								class="ui-select snippets-sort"
								aria-label={t('snippets.sort')}
								data-testid="snippet-sort"
							>
								<option value="updated">{t('snippets.sortUpdated')}</option>
								<option value="title">{t('snippets.sortTitle')}</option>
								<option value="language">{t('snippets.sortLanguage')}</option>
							</select>
						</div>
					</div>

					<div bind:this={listEl} class="snippets-scroller min-h-0 flex-1 overflow-y-auto">
						{#if snippetsStore.rows.length === 0 && !loading}
							<p class="snippets-note" data-testid="snippet-empty">
								{t('snippets.empty')}
							</p>
						{:else if result.rows.length === 0}
							<p class="snippets-note" data-testid="snippet-no-match">
								{t('snippets.noMatch')}
							</p>
						{:else}
							<ul id="snippet-listbox" role="listbox" aria-label={t('snippets.listLabel')}>
								{#each result.rows as row, index (row.id)}
									<li
										id={`snippet-opt-${row.id}`}
										role="option"
										aria-selected={selected?.id === row.id}
										tabindex="-1"
										class="snippet-row"
										data-testid="snippet-row"
										onclick={() => (selectedId = row.id)}
										onkeydown={(event) => {
											if (event.key === 'Enter') {
												event.preventDefault();
												selectedId = row.id;
												void copySelected();
											}
										}}
										onmouseenter={() => (selectedId = row.id)}
									>
										<span class="snippet-index" aria-hidden="true">
											{(index + 1).toString().padStart(2, '0')}
										</span>
										<span class="min-w-0 flex-1">
											<span class="snippet-title">
												<span class="min-w-0 truncate">{row.title}</span>
												{#if row.favorite}
													<Star
														size={16}
														class="shrink-0 text-accent"
														aria-label={t('snippets.favorite')}
													/>
												{/if}
											</span>
											<span class="snippet-meta">
												<span>{languageName(row.language)}</span>
												{#if row.folder}<span>· {row.folder}</span>{/if}
												{#if projectLabel(row)}<span>· {projectLabel(row)}</span>{/if}
												{#each row.tags as tag (tag)}<span>· #{tag}</span>{/each}
											</span>
										</span>
									</li>
								{/each}
							</ul>
						{/if}
					</div>
					<p class="snippets-result-count" role="status">
						{t('snippets.resultCount', { shown: result.rows.length, total: result.total })}
					</p>
				</div>

				<div class="snippets-detail-column flex min-h-0 min-w-0 flex-1 flex-col">
					{#if mode === 'create'}
						<form
							class="flex min-h-0 flex-1 flex-col overflow-y-auto"
							onsubmit={(event) => {
								event.preventDefault();
								void saveForm();
							}}
							data-testid="snippet-form"
						>
							<div class="snippets-form-grid grid gap-3 sm:grid-cols-2">
								<label class="snippets-form-field sm:col-span-2">
									<span>{t('snippets.titleLabel')}</span>
									<input
										bind:this={titleEl}
										bind:value={formTitle}
										class="ui-field"
										placeholder={t('snippets.titlePlaceholder')}
										aria-label={t('snippets.titleLabel')}
										data-testid="snippet-title"
									/>
								</label>
								<label class="snippets-form-field">
									<span>{t('snippets.language')}</span>
									<select
										bind:value={formLanguage}
										class="ui-select"
										aria-label={t('snippets.language')}
										data-testid="snippet-language"
									>
										{#each CODE_LANGUAGES as language (language.id)}
											<option value={language.id}>{language.label}</option>
										{/each}
									</select>
								</label>
								<label class="snippets-form-field">
									<span>{t('snippets.tags')}</span>
									<input
										bind:value={formTags}
										class="ui-field"
										placeholder={t('snippets.tagsPlaceholder')}
										aria-label={t('snippets.tags')}
										data-testid="snippet-tags"
									/>
								</label>
								<label class="snippets-form-field">
									<span>{t('snippets.folder')}</span>
									<input
										bind:value={formFolder}
										class="ui-field"
										placeholder={t('snippets.folderPlaceholder')}
										aria-label={t('snippets.folder')}
										data-testid="snippet-folder"
									/>
								</label>
								<label class="snippets-form-field">
									<span>{t('snippets.project')}</span>
									<select
										bind:value={formProjectId}
										class="ui-select"
										aria-label={t('snippets.project')}
										data-testid="snippet-project"
									>
										<option value="">{t('snippets.noProject')}</option>
										{#each projects as project (project.id)}
											<option value={project.id}>{project.name}</option>
										{/each}
									</select>
								</label>
							</div>
							<div class="snippets-form-code flex min-h-0 flex-1 flex-col">
								<span class="ui-field-label">{t('snippets.code')}</span>
								<div
									class="snippets-code-box min-h-[220px] flex-1 overflow-hidden"
									data-testid="snippet-code"
								>
									{#key `${editingId ?? 'new'}-${formLanguage}`}
										{#await import('./CodeEditor.svelte') then module}
											<module.default
												fileId={`snippet-form-${editingId ?? 'new'}`}
												name={snippetLanguageFileName(formLanguage)}
												content={formCode}
												onChange={(text) => (formCode = text)}
											/>
										{:catch}
											<p class="p-3 text-sm text-danger" role="alert">
												{t('source.loadErrorTitle')}
											</p>
										{/await}
									{/key}
								</div>
								{#if formError || duplicate}
									<p class="ui-field-error" role="alert" data-testid="snippet-form-error">
										{formError || t('snippets.duplicate', { title: duplicate?.title ?? '' })}
									</p>
								{/if}
							</div>
							<div class="ui-dialog-actions snippets-form-actions">
								<button
									type="button"
									class="ui-btn ui-btn--ghost"
									onclick={() => void cancelEdit()}
									data-testid="snippet-cancel"
								>
									{t('snippets.cancel')}
								</button>
								<button type="submit" class="ui-btn ui-btn--primary" data-testid="snippet-save">
									{editingId ? t('snippets.update') : t('snippets.save')}
								</button>
							</div>
						</form>
					{:else if selected}
						<div class="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="snippet-detail">
							<header class="snippets-detail-head">
								<div class="min-w-0 flex-1">
									<h3 class="snippets-detail-title" data-testid="snippet-detail-title">
										{selected.title}
									</h3>
									<p class="snippet-meta">
										<span>{languageName(selected.language)}</span>
										{#if selected.folder}<span>· {selected.folder}</span>{/if}
										{#if projectLabel(selected)}<span>· {projectLabel(selected)}</span>{/if}
										{#if selected.tags.length === 0}<span>· {t('snippets.tagsNone')}</span>{/if}
										{#each selected.tags as tag (tag)}<span>· #{tag}</span>{/each}
									</p>
								</div>
								<div class="snippets-detail-tools">
									<button
										type="button"
										class="ui-icon-btn snippets-favorite"
										aria-pressed={selected.favorite}
										aria-label={t(selected.favorite ? 'snippets.unfavorite' : 'snippets.favorite')}
										onclick={() => void toggleFavorite(selected)}
										data-testid="snippet-favorite"
									>
										<Star size={16} aria-hidden="true" />
									</button>
									<button
										type="button"
										class="ui-icon-btn"
										aria-label={t('snippets.edit')}
										onclick={() => startEdit(selected)}
										data-testid="snippet-edit"
									>
										<Pencil size={16} aria-hidden="true" />
									</button>
									<button
										type="button"
										class="ui-icon-btn"
										aria-label={t('snippets.delete')}
										onclick={() => void removeSelected()}
										data-testid="snippet-delete"
									>
										<Trash2 size={16} aria-hidden="true" />
									</button>
									<button
										type="button"
										class="ui-btn"
										onclick={() => void copySelected()}
										data-testid="snippet-copy"
									>
										<Copy size={16} aria-hidden="true" />
										{t('snippets.copy')}
									</button>
								</div>
							</header>
							<div class="snippets-detail-body flex min-h-[220px] flex-1 flex-col">
								<div class="snippets-code-box min-h-0 flex-1 overflow-hidden">
									{#key selected.id}
										{#await import('./CodeEditor.svelte') then module}
											<module.default
												fileId={`snippet-preview-${selected.id}`}
												name={snippetLanguageFileName(selected.language)}
												content={selected.code}
												readonly
												onChange={() => {}}
											/>
										{:catch}
											<p class="p-3 text-sm text-danger" role="alert">
												{t('source.loadErrorTitle')}
											</p>
										{/await}
									{/key}
								</div>
								<h4 class="snippets-resolved-title">{t('snippets.placeholderPreview')}</h4>
								<pre class="snippets-resolved" data-testid="snippet-resolved">{resolved.text}</pre>
								<p class="snippets-help">{t('snippets.variables')}</p>
								{#if resolved.unresolved.length > 0}
									<p class="snippets-help text-danger" role="status">
										{t('snippets.unresolved', { names: resolved.unresolved.join(', ') })}
									</p>
								{/if}
								<p class="snippets-help">{t('snippets.escapeHint')}</p>
								{#if status}
									<p class="snippets-status" role="status" data-testid="snippet-status">
										{status}
									</p>
								{/if}
							</div>
						</div>
					{:else}
						<p class="snippets-note" data-testid="snippet-detail-empty">
							{t('snippets.empty')}
						</p>
					{/if}
					<p class="snippets-hint">{t('snippets.keyboardHint')}</p>
				</div>
			</div>
		</section>
	</div>
{/if}

<style>
	/* op/screens/panels/snippets.jsx inside the product dialog (O6). */
	.snippets-head {
		flex-wrap: wrap;
		padding-bottom: 12px;
		border-bottom: 1px solid var(--color-line);
	}
	.snippets-head .ui-dialog-title {
		flex-basis: 12rem;
	}
	/* On a phone the title has its own line and the tools share the next one. */
	@media (max-width: 599.98px) {
		.snippets-head .ui-dialog-title {
			flex-basis: 100%;
		}
	}
	.snippets-count {
		color: var(--color-muted);
		font-weight: 400;
	}
	.snippets-error {
		padding: 8px 24px;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-danger-tint);
		color: var(--color-danger);
		font-size: 12px;
	}
	.snippets-list-column {
		border-bottom: 1px solid var(--color-line);
	}
	@media (min-width: 768px) {
		.snippets-list-column {
			flex: none;
			width: 420px;
			border-right: 1px solid var(--color-line);
			border-bottom: 0;
		}
	}
	.snippets-filters {
		display: flex;
		flex: none;
		flex-direction: column;
		gap: 8px;
		padding: 12px;
		border-bottom: 1px solid var(--color-line);
	}
	.snippets-search-row,
	.snippets-selects {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.snippets-search {
		position: relative;
		display: flex;
		min-width: 0;
		flex: 1;
		align-items: center;
		color: var(--color-dim);
	}
	.snippets-search :global(svg) {
		position: absolute;
		left: 10px;
		pointer-events: none;
	}
	.snippets-search input {
		padding-left: 32px;
	}
	/* Each select is as wide as its longest choice, so no label is cut.
	   On a narrow panel the row wraps. */
	.snippets-selects {
		flex-wrap: wrap;
	}
	.snippets-selects select {
		width: auto;
		min-width: 0;
		flex: 1 0 auto;
		padding-inline: 8px 28px;
		background-position: right 8px center;
	}
	.snippets-favorites[aria-pressed='true'] {
		color: var(--color-accent);
	}
	.snippets-scroller {
		padding: 8px;
	}
	.snippets-scroller ul {
		display: flex;
		flex-direction: column;
		gap: 1px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.snippet-row {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 48px;
		padding: 4px 8px;
		border-radius: var(--radius-control);
		cursor: pointer;
	}
	.snippet-row:hover {
		background: var(--color-hover);
	}
	.snippet-row[aria-selected='true'] {
		background: var(--color-selected);
	}
	.snippet-row:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
	.snippet-index {
		flex: none;
		color: var(--color-dim);
		font-family: var(--font-mono);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}
	.snippet-title {
		display: flex;
		align-items: center;
		gap: 6px;
		color: var(--color-ink);
		font-weight: 500;
	}
	.snippet-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		margin: 0;
		color: var(--color-dim);
		font-size: 12px;
	}
	.snippets-note {
		margin: 0;
		padding: 24px;
		color: var(--color-muted);
		text-align: center;
	}
	.snippets-result-count {
		display: flex;
		flex: none;
		align-items: center;
		min-height: 36px;
		margin: 0;
		padding: 0 16px;
		border-top: 1px solid var(--color-line);
		color: var(--color-muted);
		font-size: 12px;
	}
	.snippets-detail-head {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
		min-height: 64px;
		padding: 8px 16px 8px 24px;
		border-bottom: 1px solid var(--color-line);
	}
	.snippets-detail-head > div:first-child {
		min-width: 0;
		flex: 1 1 12rem;
	}
	.snippets-detail-title {
		overflow: hidden;
		margin: 0;
		color: var(--color-ink);
		font-size: 16px;
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.snippets-detail-tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
	}
	.snippets-favorite[aria-pressed='true'] {
		background: transparent;
		color: var(--color-accent);
	}
	.snippets-detail-body {
		gap: 6px;
		padding: 24px;
	}
	.snippets-code-box {
		border: 1px solid var(--color-edge);
		border-radius: var(--radius-control);
		background: var(--color-raised);
	}
	.snippets-resolved-title {
		margin: 6px 0 0;
		color: var(--color-ink);
		font-size: var(--text-ui);
		font-weight: 500;
	}
	.snippets-resolved {
		max-height: 10rem;
		overflow: auto;
		margin: 0;
		padding: 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-control);
		background: var(--color-chrome);
		color: var(--color-muted);
		font-family: var(--font-mono);
		font-size: 13px;
		line-height: 1.6;
		white-space: pre-wrap;
	}
	.snippets-help {
		margin: 0;
		color: var(--color-dim);
		font-size: 12px;
	}
	.snippets-status {
		margin: 0;
		color: var(--color-success);
		font-size: 12px;
	}
	.snippets-hint {
		flex: none;
		margin: 0;
		padding: 8px 24px 12px;
		color: var(--color-dim);
		font-size: 12px;
	}
	.snippets-form-grid {
		padding: 16px 24px;
		border-bottom: 1px solid var(--color-line);
	}
	.snippets-form-field {
		display: flex;
		min-width: 0;
		flex-direction: column;
		gap: 6px;
		color: var(--color-ink);
		font-weight: 500;
	}
	.snippets-form-field :global(:is(input, select)) {
		font-weight: 400;
	}
	.snippets-form-code {
		padding: 16px 24px;
	}
	.snippets-form-code .ui-field-label {
		margin-bottom: 6px;
	}
	.snippets-form-actions {
		flex: none;
	}
	@media (max-width: 767px) {
		.snippets-detail-body {
			padding: 16px;
		}
	}
</style>
