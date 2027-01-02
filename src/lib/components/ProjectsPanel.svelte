<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { db, type ProjectRow } from '#lib/db.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { t, i18n } from '#lib/i18n/index.js';
	import { interpolate, type Locale } from '#lib/i18n/locale.js';
	import { docsSiteEn, type DocsSiteMessageKey } from '#lib/i18n/messages/docs-site-en.js';
	import { docsSiteFr } from '#lib/i18n/messages/docs-site-fr.js';
	import { focusTrap, visualViewportPanel } from '#lib/a11y/focusTrap.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { promptStore } from '#lib/prompt.svelte.js';
	import { diskConflictStore } from '#lib/disk-conflict.svelte.js';
	import { reportError, reportWarning } from '#lib/report.js';
	import { notify } from '#lib/notify.svelte.js';
	import { ImportReadError } from '#lib/import-limits.js';
	import { readProjectFolder, readProjectZip } from '#lib/project-io.js';
	import { normalizeImportedProject, type MigrationReport } from '#lib/import-vault.js';
	import ProjectTree from './ProjectTree.svelte';
	import { MAX_IMAGE_BYTES } from '#lib/config.js';
	import { PROJECT_SCALE_LIMITS } from '#lib/project-limits.js';
	import {
		Archive,
		Check,
		FilePlus,
		FolderOpen,
		GitBranch,
		Globe,
		Link,
		ListChecks,
		Plus,
		RefreshCw,
		CircleAlert,
		Save,
		Unlink,
		X
	} from '@lucide/svelte';
	import {
		importProject,
		createProject,
		createProjectDocument,
		exportProject,
		checkProjectLinks
	} from '#lib/projects.js';
	import type { ProjectLinkIssue } from '#lib/project-links.js';
	import { projectExplorer } from '#lib/project-explorer.svelte.js';
	import {
		disconnectNativeProject,
		listNativeProjectMissingEntries,
		NativeProjectOperationError,
		nativeProjectsAvailable,
		pickAndImportNativeProject,
		refreshNativeProjectFromDisk,
		reopenNativeProjects,
		resolveNativeProjectMissingEntry,
		saveNativeProject,
		type NativeProjectFailure,
		type NativeProjectMissingEntry,
		type NativeProjectReport
	} from '#lib/projects-native.js';
	import { gitActionLabel, loadGitPanel } from '#lib/git-panel.js';
	import { projectFolderImport } from '#lib/project-folder-import.svelte.js';
	import type { ProjectInput } from '#lib/project-archive.js';
	import type { DeckImportOptions, DeckImportReport } from '#lib/deck-import/index.js';

	let {
		onClose,
		onOpenDocsCheck,
		onOpenDocsSite
	}: {
		onClose: () => void;
		onOpenDocsCheck?: (projectId: string) => void;
		onOpenDocsSite?: (projectId: string) => void;
	} = $props();
	let projects = $state<ProjectRow[]>([]);
	let selected = $state<string | null>(filesStore.active?.projectId ?? null);
	let busy = $state(false);
	let error = $state(false);
	/** Names the document when a project operation fails on a binary-looking file. */
	let errorDetail = $state('');
	let issues = $state<ProjectLinkIssue[] | null>(null);
	let nativeFailures = $state<NativeProjectFailure[]>([]);
	/** One neutral line for the files that the user left in a conflict review. */
	let cancelled = $state('');
	let missing = $state<NativeProjectMissingEntry[]>([]);
	let migration = $state<MigrationReport | null>(null);
	let deckReport = $state.raw<DeckImportReport | null>(null);
	let gitOpen = $state(false);
	let gitButton = $state<HTMLButtonElement | null>(null);
	let zipInput: HTMLInputElement;
	let deckInput: HTMLInputElement;
	let folderInput: HTMLInputElement;
	let closeButton: HTMLButtonElement;
	const documents = $derived(
		filesStore.library
			.filter((file) => file.projectId === selected)
			.toSorted((a, b) => (a.relativePath ?? '').localeCompare(b.relativePath ?? ''))
	);
	const selectedProject = $derived(projects.find((project) => project.id === selected) ?? null);
	const gitRootId = $derived(selectedProject?.nativeRootId ?? null);
	const nativeAvailable = nativeProjectsAvailable();
	const DOCS_SITE_MESSAGES: Record<Locale, Record<DocsSiteMessageKey, string>> = {
		en: docsSiteEn,
		fr: docsSiteFr
	};
	function nativeFailureMessage(failure: NativeProjectFailure): string {
		switch (failure.operation) {
			case 'open':
				return t('projects.nativeOpenFailed');
			case 'refresh':
				return t('projects.nativeRefreshFailed');
			case 'save':
				return t('projects.nativeSaveFailed');
			case 'disconnect':
				return t('projects.nativeDisconnectFailed');
		}
	}
	function td(key: DocsSiteMessageKey, params?: Record<string, string | number>): string {
		const dictionary = DOCS_SITE_MESSAGES[i18n.locale] ?? docsSiteEn;
		return interpolate(dictionary[key] ?? docsSiteEn[key] ?? key, params, i18n.locale);
	}

	async function load() {
		projects = await db.projects.orderBy('updatedAt').reverse().toArray();
		if (!projects.some((project) => project.id === selected)) selected = projects[0]?.id ?? null;
		missing = selected ? await listNativeProjectMissingEntries(selected) : [];
		await projectExplorer.load();
	}

	// Operations run one at a time. A file input change during the startup
	// reopen waits for it instead of being dropped: the hidden inputs stay
	// reachable through drop and programmatic changes while the buttons are
	// disabled.
	let queue: Promise<void> = Promise.resolve();

	function run(operation: () => Promise<void>): Promise<void> {
		const next = queue.then(() => runNow(operation));
		queue = next.catch(() => {});
		return next;
	}

	async function runNow(operation: () => Promise<void>) {
		busy = true;
		error = false;
		errorDetail = '';
		issues = null;
		nativeFailures = [];
		cancelled = '';
		try {
			await operation();
			await load();
		} catch (failure) {
			error = true;
			if (failure instanceof ImportReadError && failure.reason === 'binary' && failure.path)
				errorDetail = t('projects.binaryDocument', { path: failure.path });
			if (failure instanceof NativeProjectOperationError) {
				nativeFailures = failure.report.failed;
				missing = failure.report.missing;
				showCancelled(failure.report, nativeFailures[0]?.operation === 'refresh');
				if (nativeFailures.length) reportWarning('project disk failures', nativeFailures);
			}
			reportError('project operation', failure);
		} finally {
			busy = false;
			await tick();
			closeButton?.focus();
		}
	}

	onMount(() => {
		folderInput.setAttribute('webkitdirectory', '');
		closeButton.focus();
		void run(async () => {
			nativeFailures = await reopenNativeProjects();
			if (nativeFailures.length) reportWarning('project disk failures', nativeFailures);
		});
	});

	function showCancelled(report: NativeProjectReport, refresh = false): boolean {
		if (!report.cancelled.length) return false;
		cancelled = t(refresh ? 'disk.notRefreshed' : 'disk.notWritten', {
			files: report.cancelled.join(', ')
		});
		return true;
	}

	async function openNativeFolder() {
		await run(async () => {
			const project = await pickAndImportNativeProject();
			if (project) selected = project.id;
		});
	}

	async function saveNative() {
		const projectId = selected;
		if (!projectId) return;
		await run(async () => {
			if (showCancelled(await saveNativeProject(projectId))) return;
			notify.success(t('projects.saved'));
		});
	}

	async function refreshNative() {
		const projectId = selected;
		if (!projectId) return;
		await run(async () => {
			const report = await refreshNativeProjectFromDisk(projectId, undefined, {
				authoritative: true
			});
			missing = report.missing;
			if (showCancelled(report, true)) return;
			if (report.missing.length)
				notify.info(t('projects.missingOnDiskMessage', { n: report.missing.length }));
			else notify.success(t('projects.refreshedVerified'));
		});
	}

	async function resolveMissing(path: string, resolution: 'recreate' | 'retain') {
		const projectId = selected;
		if (!projectId) return;
		await run(async () => {
			missing = await resolveNativeProjectMissingEntry(projectId, path, resolution);
			if (resolution === 'recreate') notify.success(t('projects.recreated', { path }));
			else notify.success(t('projects.keptLocal', { path }));
		});
	}

	async function unlinkNative() {
		const projectId = selected;
		if (!projectId) return;
		await run(async () => {
			await disconnectNativeProject(projectId);
		});
	}

	/** Converts slide decks, then stores the project and shows both reports. */
	async function storeImport(input: ProjectInput, options: DeckImportOptions) {
		const migrated = normalizeImportedProject(input);
		const { convertProjectDecks } = await import('#lib/deck-import/index.js');
		const converted = await convertProjectDecks(migrated.input, options);
		migration = migrated.report;
		deckReport = null;
		selected = (await importProject(converted.input)).id;
		deckReport = converted.report;
	}

	async function importZip(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (file)
			await run(async () => {
				await storeImport(await readProjectZip(file), {
					isDeckMarkExport: async () =>
						(await import('#lib/deck-import/index.js')).isDeckMarkZip(file)
				});
			});
		input.value = '';
	}

	async function importFolderFiles(files: File[]) {
		await run(async () => {
			await storeImport(await readProjectFolder(files), {
				isDeckMarkExport: async () =>
					(await import('#lib/deck-import/index.js')).isDeckMarkFolder(files)
			});
		});
	}

	async function importFolder(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const files = Array.from(input.files ?? []);
		if (files.length) await importFolderFiles(files);
		input.value = '';
	}

	async function importDecks(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const files = Array.from(input.files ?? []);
		if (files.length)
			await run(async () => {
				const { readDeckFiles } = await import('#lib/deck-import/index.js');
				await storeImport(await readDeckFiles(files), { selected: true });
			});
		input.value = '';
	}

	// A folder chosen from the command palette.
	$effect(() => {
		if (!projectFolderImport.pending) return;
		const files = projectFolderImport.take();
		if (files) void importFolderFiles(files);
	});

	async function newProject() {
		const name = await promptStore.prompt({
			title: t('projects.name'),
			confirmLabel: t('projects.create')
		});
		if (name?.trim())
			await run(async () => {
				selected = (await createProject(name.trim())).id;
			});
	}

	async function newDocument() {
		const projectId = selected;
		if (!projectId) return;
		const path = await promptStore.prompt({
			title: t('projects.documentPath'),
			confirmLabel: t('projects.newDocument')
		});
		if (path?.trim())
			await run(async () => {
				await createProjectDocument(projectId, path.trim());
				onClose();
			});
	}

	// The Git panel loads after this dialog becomes inert, so its focus trap
	// cannot know the opener. Return the focus when the dialog is active again.
	async function closeGit() {
		gitOpen = false;
		await tick();
		gitButton?.focus();
	}

	const megabyte = 1024 * 1024;
	const limits = $derived(
		t('projects.limits', {
			documents: PROJECT_SCALE_LIMITS.maxDocuments.toLocaleString(i18n.locale),
			size: PROJECT_SCALE_LIMITS.maxBytes / megabyte,
			image: MAX_IMAGE_BYTES / megabyte
		})
	);

	async function openDocument(id: string) {
		const opening = filesStore.openDocument(id);
		onClose();
		await opening;
		await tick();
		await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
		if (focusEditor(id)) return;
		// The editor loads lazily, so the time until it is ready has no limit.
		// The visual editor also mounts read-only and can take the focus only
		// after its `contenteditable` attribute changes.
		const observer = new MutationObserver(() => {
			if (focusEditor(id)) observer.disconnect();
		});
		observer.observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ['contenteditable']
		});
	}

	/**
	 * Moves the focus from the Projects trigger to the editor of `id`. Returns
	 * true when no more attempt is necessary: the editor has the focus, the user
	 * focused another control, or another document became active.
	 */
	function focusEditor(id: string): boolean {
		if (filesStore.activeId !== id) return true;
		const active = document.activeElement;
		if (
			active &&
			active !== document.body &&
			active !== document.documentElement &&
			!active.matches('[data-testid="projects-open"]')
		)
			return true;
		const editor = document.querySelector<HTMLElement>('.cm-content, .ProseMirror, .mdsh-preview');
		editor?.focus();
		return Boolean(editor?.contains(document.activeElement));
	}
</script>

<div
	class="mdsh-sheet-host fixed inset-0 z-[var(--z-dialog)] flex items-center justify-center bg-scrim p-3"
	role="presentation"
	use:visualViewportPanel={'[role="dialog"]'}
>
	<!-- op/screens/panels/projects.jsx inside the product dialog (O6). -->
	<div
		class="mdsh-dialog-panel mdsh-sheet projects-panel flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden bg-raised text-ink"
		role="dialog"
		aria-modal="true"
		aria-labelledby="projects-title"
		tabindex="-1"
		use:focusTrap={{ active: !gitOpen }}
		inert={gitOpen || promptStore.open || !!diskConflictStore.pending}
		onkeydown={(event) => {
			if (isClosingEscape(event) && !promptStore.open && !diskConflictStore.pending && !busy) {
				event.stopPropagation();
				onClose();
			}
		}}
	>
		<span class="mdsh-sheet-grabber" aria-hidden="true"></span>
		<header class="ui-dialog-head projects-head">
			<h2 id="projects-title" class="ui-dialog-title">{t('projects.title')}</h2>
			<div class="projects-tools">
				<button class="ui-btn" disabled={busy} onclick={() => zipInput.click()}>
					{t('projects.importZip')}
				</button>
				<button class="ui-btn" disabled={busy} onclick={() => folderInput.click()}>
					{t('projects.importFolder')}
				</button>
				<button class="ui-btn" disabled={busy} onclick={() => deckInput.click()}>
					{t('projects.importDecks')}
				</button>
				{#if nativeAvailable}<button class="ui-btn" disabled={busy} onclick={openNativeFolder}>
						<FolderOpen size={16} aria-hidden="true" />
						{t('projects.nativeOpen')}
					</button>{/if}
				<button class="ui-btn ui-btn--primary projects-new" disabled={busy} onclick={newProject}>
					<Plus size={16} aria-hidden="true" />
					{t('projects.create')}
				</button>
			</div>
			<button
				bind:this={closeButton}
				type="button"
				class="ui-icon-btn"
				onclick={onClose}
				disabled={busy}
				aria-label={t('projects.close')}
			>
				<X size={16} aria-hidden="true" />
			</button>
			<input
				bind:this={zipInput}
				type="file"
				accept=".zip"
				onchange={importZip}
				class="hidden"
				aria-label={t('projects.importZip')}
			/>
			<input
				bind:this={folderInput}
				type="file"
				multiple
				onchange={importFolder}
				class="hidden"
				aria-label={t('projects.importFolder')}
			/>
			<input
				bind:this={deckInput}
				type="file"
				multiple
				accept=".md,.markdown"
				onchange={importDecks}
				class="hidden"
				aria-label={t('projects.importDecks')}
			/>
		</header>
		{#if migration}
			<section
				class="migration-report projects-box"
				aria-label={t('vault.report')}
				data-testid="migration-report"
			>
				<strong>{t('vault.report')}</strong>
				<p>
					{t('vault.summary', {
						kind: migration.kind,
						documents: migration.documents,
						assets: migration.assets
					})}
				</p>
				{#if migration.renamed.length > 0}
					<p>{t('vault.renamed', { n: migration.renamed.length })}</p>
				{/if}
				{#if migration.skipped.length > 0}
					<details>
						<summary>{t('vault.skipped', { n: migration.skipped.length })}</summary>
						<ul>
							{#each migration.skipped.slice(0, 50) as path (path)}<li>{path}</li>{/each}
						</ul>
					</details>
				{/if}
				{#if migration.unsupported.length > 0}
					<details>
						<summary>{t('vault.unsupported', { n: migration.unsupported.length })}</summary>
						<ul>
							{#each migration.unsupported.slice(0, 50) as path (path)}<li>{path}</li>{/each}
						</ul>
					</details>
				{/if}
			</section>
		{/if}
		<!-- A list of failed files says more than the general message. -->
		{#if error && !nativeFailures.length}<p role="alert" class="projects-alert">
				{errorDetail || t('projects.operationFailed')}
			</p>{/if}
		{#if nativeFailures.length}
			<ul data-native-project-failures role="alert" class="projects-alert">
				{#each nativeFailures as failure (failure)}
					<li class="break-words" data-native-failure-detail={failure.detail}>
						{failure.path}: {nativeFailureMessage(failure)}
					</li>
				{/each}
			</ul>
		{/if}
		{#if cancelled}
			<p data-native-project-cancelled role="status" class="projects-box break-words">
				{cancelled}
			</p>
		{/if}
		{#if missing.length}
			<section
				data-native-project-missing
				role="status"
				aria-label={t('projects.missingOnDiskTitle')}
				class="projects-box"
			>
				<strong>{t('projects.missingOnDiskTitle')}</strong>
				<p class="text-muted">{t('projects.missingOnDiskMessage', { n: missing.length })}</p>
				<ul class="mt-2 space-y-2">
					{#each missing as entry (entry.path)}
						<li
							data-native-missing-path={entry.path}
							class="flex flex-wrap items-center gap-2 break-words"
						>
							<span class="min-w-0 flex-1">{entry.path}</span>
							{#if entry.localOnly}
								<span data-native-missing-local-only class="text-muted">
									{t('projects.localOnly')}
								</span>
							{/if}
							<button
								class="ui-btn"
								disabled={busy}
								onclick={() => resolveMissing(entry.path, 'recreate')}
							>
								{t('projects.recreateOnDisk')}
							</button>
							{#if !entry.localOnly}
								<button
									class="ui-btn"
									disabled={busy}
									onclick={() => resolveMissing(entry.path, 'retain')}
								>
									{t('projects.keepLocalCopy')}
								</button>
							{/if}
						</li>
					{/each}
				</ul>
			</section>
		{/if}
		{#if busy}<p role="status" data-testid="projects-busy" class="projects-busy">
				{t('projects.busy')}
			</p>{/if}
		<div class="projects-body">
			{#if deckReport}
				{#await import('./DeckImportReport.svelte') then { default: DeckImportReportView }}
					<DeckImportReportView report={deckReport} />
				{/await}
			{/if}
			{#if projects.length}
				<label class="projects-name">
					<span class="ui-field-label">{t('projects.name')}</span>
					<select
						bind:value={selected}
						onchange={() => {
							issues = null;
							gitOpen = false;
						}}
						disabled={busy}
						class="ui-select"
					>
						{#each projects as project (project.id)}<option value={project.id}>
								{project.name}
							</option>{/each}
					</select>
				</label>
				<div class="projects-actions">
					<button class="ui-btn" disabled={busy || !selected} onclick={newDocument}>
						<FilePlus size={16} aria-hidden="true" />
						{t('projects.newDocument')}
					</button>
					<button
						class="ui-btn"
						disabled={busy || !selected}
						onclick={() =>
							run(async () => {
								if (selected) await exportProject(selected);
							})}
					>
						<Archive size={16} aria-hidden="true" />
						{t('projects.export')}
					</button>
					<button
						class="ui-btn"
						disabled={busy || !selected}
						onclick={() =>
							run(async () => {
								if (selected) issues = await checkProjectLinks(selected);
							})}
					>
						<Link size={16} aria-hidden="true" />
						{t('projects.checkLinks')}
					</button>
					{#if onOpenDocsCheck}
						<button
							class="ui-btn"
							disabled={busy || !selected}
							onclick={() => {
								if (!selected) return;
								onOpenDocsCheck(selected);
								onClose();
							}}
						>
							<ListChecks size={16} aria-hidden="true" />
							{t('docsCheck.command')}
						</button>
					{/if}
					{#if onOpenDocsSite}
						<button
							class="ui-btn"
							disabled={busy || !selected}
							onclick={() => {
								if (!selected) return;
								onOpenDocsSite(selected);
								onClose();
							}}
						>
							<Globe size={16} aria-hidden="true" />
							{td('docsSite.command')}
						</button>
					{/if}
				</div>
				<!-- op/screens/desktop/projects-linked.jsx: the disk folder actions
				     take their own row, Disconnect at its end. -->
				{#if nativeAvailable && selectedProject?.nativeRootId && gitActionLabel()}
					<div class="projects-actions projects-disk-actions">
						<button class="ui-btn" disabled={busy} onclick={refreshNative}>
							<RefreshCw size={16} aria-hidden="true" />
							{t('projects.refresh')}
						</button>
						<button class="ui-btn" disabled={busy} onclick={saveNative}>
							<Save size={16} aria-hidden="true" />
							{t('projects.save')}
						</button>
						<button
							bind:this={gitButton}
							class="ui-btn"
							disabled={busy}
							onclick={() => (gitOpen = true)}
							data-testid="project-git"
						>
							<GitBranch size={16} aria-hidden="true" />
							{gitActionLabel()}
						</button>
						<button class="ui-btn projects-unlink" disabled={busy} onclick={unlinkNative}>
							<Unlink size={16} aria-hidden="true" />
							{t('projects.unlink')}
						</button>
					</div>
				{/if}
				{#if issues}
					<div
						data-project-link-report
						role="status"
						class="projects-link-report"
						class:projects-link-issues={issues.length > 0}
					>
						{#if !issues.length}<Check size={16} class="projects-link-ok" aria-hidden="true" />{t(
								'projects.noIssues'
							)}{:else}
							<!-- op/screens/desktop/projects-linked.jsx: one 36 px row per
							     issue, Danger icon, document and destination, reason badge. -->
							<ul>
								{#each issues as issue, index (index)}<li class="projects-issue">
										<CircleAlert size={16} class="projects-issue-icon" aria-hidden="true" />
										<span class="projects-issue-text">{issue.document}: {issue.destination}</span>
										<span class="ui-badge ui-badge--danger">{t(`projects.${issue.reason}`)}</span>
									</li>{/each}
							</ul>
						{/if}
					</div>
				{/if}
				<ProjectTree
					{documents}
					projects={selectedProject ? [{ id: selectedProject.id, name: selectedProject.name }] : []}
					{busy}
					onOpen={openDocument}
				/>
			{:else}<p class="projects-empty">{t('projects.empty')}</p>{/if}
		</div>
		<footer class="projects-foot">
			<p>{t('projects.local')}</p>
			<p>{limits}</p>
		</footer>
	</div>
	{#if gitOpen && gitRootId}
		{#await loadGitPanel() then GitPanel}
			<GitPanel rootId={gitRootId} projectName={selectedProject?.name ?? ''} onClose={closeGit} />
		{:catch _error}
			<div role="alert" class="fixed inset-0 z-[var(--z-dialog-raised)] bg-bg p-6 text-fg">
				{t('projects.operationFailed')}
				<button class="ui-btn" onclick={closeGit}>{t('projects.close')}</button>
			</div>
		{/await}
	{/if}
</div>

<style>
	/* The title and Close share the first line at every width. The tools use the
	   lines below. The tab order stays: tools, then Close. */
	.projects-head {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		padding-bottom: 12px;
		border-bottom: 1px solid var(--color-line);
	}
	.projects-head .ui-dialog-title {
		grid-row: 1;
		grid-column: 1;
	}
	.projects-head > :global(.ui-icon-btn) {
		grid-row: 1;
		grid-column: 2;
	}
	.projects-tools {
		grid-row: 2;
		grid-column: 1 / -1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.projects-new {
		min-width: 136px;
	}
	.projects-box {
		margin: 12px 24px 0;
		padding: 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-surface);
		background: var(--color-chrome);
		font-size: var(--text-ui);
	}
	.projects-box p {
		margin: 4px 0 0;
	}
	.projects-alert {
		margin: 12px 24px 0;
		padding: 8px 12px;
		border-radius: var(--radius-control);
		background: var(--color-danger-tint);
		color: var(--color-danger);
	}
	.projects-busy {
		margin: 12px 24px 0;
		color: var(--color-muted);
	}
	.projects-body {
		display: flex;
		min-height: 0;
		flex: 1;
		flex-direction: column;
		gap: 16px;
		overflow: auto;
		padding: 24px;
	}
	.projects-name {
		display: flex;
		flex-direction: column;
	}
	.projects-name .ui-field-label {
		margin-bottom: 6px;
	}
	.projects-name select {
		max-width: 280px;
	}
	.projects-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.projects-link-report {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 40px;
		padding: 8px 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-surface);
		background: var(--color-chrome);
		color: var(--color-muted);
	}
	.projects-link-report ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.projects-disk-actions {
		margin-top: -8px;
		padding-bottom: 16px;
		border-bottom: 1px solid var(--color-line);
	}
	.projects-unlink {
		margin-inline-start: auto;
	}
	.projects-link-issues {
		display: block;
		padding: 0;
		overflow: hidden;
		color: var(--color-ink);
	}
	.projects-link-report ul {
		width: 100%;
	}
	.projects-issue {
		display: flex;
		min-height: 36px;
		align-items: center;
		gap: 10px;
		padding: 4px 12px;
	}
	.projects-issue + .projects-issue {
		border-top: 1px solid var(--color-line);
	}
	.projects-issue :global(.projects-issue-icon) {
		flex: none;
		color: var(--color-danger);
	}
	.projects-issue-text {
		min-width: 0;
		flex: 1;
		overflow-wrap: anywhere;
	}
	.projects-issue .ui-badge {
		flex: none;
	}
	.projects-link-report :global(.projects-link-ok) {
		flex: none;
		color: var(--color-success);
	}
	.projects-empty {
		margin: 0;
		padding: 24px 0;
		color: var(--color-muted);
	}
	.projects-foot {
		flex: none;
		padding: 12px 24px 16px;
		color: var(--color-dim);
		font-size: 12px;
	}
	.projects-foot p {
		margin: 0;
	}
	.projects-foot p + p {
		margin-top: 8px;
	}
</style>
