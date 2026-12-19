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
		type NativeProjectMissingEntry
	} from '#lib/projects-native.js';
	import { gitActionLabel, loadGitPanel } from '#lib/git-panel.js';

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
	let missing = $state<NativeProjectMissingEntry[]>([]);
	let migration = $state<MigrationReport | null>(null);
	let gitOpen = $state(false);
	let zipInput: HTMLInputElement;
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
		return interpolate(dictionary[key] ?? docsSiteEn[key] ?? key, params);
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
			await saveNativeProject(projectId);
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

	async function importZip(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (file)
			await run(async () => {
				const migrated = normalizeImportedProject(await readProjectZip(file));
				migration = migrated.report;
				selected = (await importProject(migrated.input)).id;
			});
		input.value = '';
	}

	async function importFolder(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const files = Array.from(input.files ?? []);
		if (files.length)
			await run(async () => {
				const migrated = normalizeImportedProject(await readProjectFolder(files));
				migration = migrated.report;
				selected = (await importProject(migrated.input)).id;
			});
		input.value = '';
	}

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

	async function openDocument(id: string) {
		filesStore.openDocument(id);
		onClose();
		for (let attempt = 0; attempt < 8; attempt++) {
			await tick();
			await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
			const editor = document.querySelector<HTMLElement>(
				'.cm-content, .ProseMirror, .mdsh-preview'
			);
			if (!editor) continue;
			const active = document.activeElement;
			// Keep focus on a control that the user selected while the editor mounted.
			const restoredProjectsTrigger = active?.matches('[data-testid="projects-open"]') ?? false;
			if (
				active !== document.body &&
				active !== document.documentElement &&
				!restoredProjectsTrigger
			)
				return;
			editor.focus();
			if (document.activeElement === editor || editor.contains(document.activeElement)) return;
		}
	}
</script>

<div
	class="fixed inset-0 z-[var(--z-dialog)] flex items-center justify-center bg-black/50 p-3"
	role="presentation"
	use:visualViewportPanel={'[role="dialog"]'}
>
	<div
		class="flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-border bg-raised text-fg shadow-xl"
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
		<header class="flex items-center gap-3 border-b border-border p-4">
			<h2 id="projects-title" class="flex-1 font-semibold">{t('projects.title')}</h2>
			<button
				bind:this={closeButton}
				onclick={onClose}
				disabled={busy}
				aria-label={t('projects.close')}
				class="rounded border border-border px-3 py-1"
			>
				×
			</button>
		</header>
		<div class="flex flex-wrap gap-2 border-b border-border p-3">
			<button disabled={busy} onclick={newProject}>{t('projects.create')}</button>
			<button disabled={busy} onclick={() => zipInput.click()}>{t('projects.importZip')}</button>
			<button disabled={busy} onclick={() => folderInput.click()}>
				{t('projects.importFolder')}
			</button>
			{#if nativeAvailable}<button disabled={busy} onclick={openNativeFolder}>
					{t('projects.nativeOpen')}
				</button>{/if}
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
		</div>
		{#if migration}
			<section
				class="migration-report"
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
		{#if error}<p role="alert" class="p-3 text-sm text-danger">
				{errorDetail || t('projects.operationFailed')}
			</p>{/if}
		{#if nativeFailures.length}
			<ul data-native-project-failures role="alert" class="px-3 pb-3 text-sm text-danger">
				{#each nativeFailures as failure (failure)}
					<li class="break-words" data-native-failure-detail={failure.detail}>
						{failure.path}: {nativeFailureMessage(failure)}
					</li>
				{/each}
			</ul>
		{/if}
		{#if missing.length}
			<section
				data-native-project-missing
				role="status"
				aria-label={t('projects.missingOnDiskTitle')}
				class="mx-3 my-3 rounded border border-border p-3 text-sm"
			>
				<strong>{t('projects.missingOnDiskTitle')}</strong>
				<p class="text-fg-muted">{t('projects.missingOnDiskMessage', { n: missing.length })}</p>
				<ul class="mt-2 space-y-2">
					{#each missing as entry (entry.path)}
						<li
							data-native-missing-path={entry.path}
							class="flex flex-wrap items-center gap-2 break-words"
						>
							<span class="min-w-0 flex-1">{entry.path}</span>
							{#if entry.localOnly}
								<span data-native-missing-local-only class="text-fg-muted">
									{t('projects.localOnly')}
								</span>
							{/if}
							<button disabled={busy} onclick={() => resolveMissing(entry.path, 'recreate')}>
								{t('projects.recreateOnDisk')}
							</button>
							{#if !entry.localOnly}
								<button disabled={busy} onclick={() => resolveMissing(entry.path, 'retain')}>
									{t('projects.keepLocalCopy')}
								</button>
							{/if}
						</li>
					{/each}
				</ul>
			</section>
		{/if}
		{#if busy}<p role="status" data-testid="projects-busy" class="p-3 text-sm text-fg-muted">
				{t('projects.busy')}
			</p>{/if}
		<div class="min-h-0 flex-1 overflow-auto p-3">
			{#if projects.length}
				<label class="flex items-center gap-2 text-sm">
					{t('projects.name')}
					<select
						bind:value={selected}
						onchange={() => {
							issues = null;
							gitOpen = false;
						}}
						disabled={busy}
						class="min-w-0 rounded border border-border bg-bg px-2 py-2"
					>
						{#each projects as project (project.id)}<option value={project.id}>
								{project.name}
							</option>{/each}
					</select>
				</label>
				<div class="my-3 flex flex-wrap gap-2">
					<button disabled={busy || !selected} onclick={newDocument}>
						{t('projects.newDocument')}
					</button>
					<button
						disabled={busy || !selected}
						onclick={() =>
							run(async () => {
								if (selected) await exportProject(selected);
							})}
					>
						{t('projects.export')}
					</button>
					<button
						disabled={busy || !selected}
						onclick={() =>
							run(async () => {
								if (selected) issues = await checkProjectLinks(selected);
							})}
					>
						{t('projects.checkLinks')}
					</button>
					{#if onOpenDocsCheck}
						<button
							disabled={busy || !selected}
							onclick={() => {
								if (!selected) return;
								onOpenDocsCheck(selected);
								onClose();
							}}
						>
							{t('docsCheck.command')}
						</button>
					{/if}
					{#if onOpenDocsSite}
						<button
							disabled={busy || !selected}
							onclick={() => {
								if (!selected) return;
								onOpenDocsSite(selected);
								onClose();
							}}
						>
							{td('docsSite.command')}
						</button>
					{/if}
					{#if nativeAvailable && selectedProject?.nativeRootId && gitActionLabel()}
						<button disabled={busy} onclick={refreshNative}>{t('projects.refresh')}</button>
						<button disabled={busy} onclick={saveNative}>{t('projects.save')}</button>
						<button disabled={busy} onclick={() => (gitOpen = true)} data-testid="project-git">
							{gitActionLabel()}
						</button>
						<button disabled={busy} onclick={unlinkNative}>{t('projects.unlink')}</button>
					{/if}
				</div>
				{#if issues}
					<div
						data-project-link-report
						role="status"
						class="my-3 rounded border border-border p-3 text-sm"
					>
						{#if !issues.length}{t('projects.noIssues')}{:else}
							<ul>
								{#each issues as issue, index (index)}<li class="break-words">
										{issue.document}: {issue.destination} ({t(`projects.${issue.reason}`)})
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
			{:else}<p class="py-6 text-sm text-fg-muted">{t('projects.empty')}</p>{/if}
		</div>
		<footer class="space-y-1 border-t border-border p-3 text-xs text-fg-muted">
			<p>{t('projects.local')}</p>
			<p>{t('projects.limits')}</p>
		</footer>
	</div>
	{#if gitOpen && gitRootId}
		{#await loadGitPanel() then GitPanel}
			<GitPanel
				rootId={gitRootId}
				projectName={selectedProject?.name ?? ''}
				onClose={() => (gitOpen = false)}
			/>
		{:catch _error}
			<div role="alert" class="fixed inset-0 z-[var(--z-dialog-raised)] bg-bg p-6 text-fg">
				{t('projects.operationFailed')}
				<button onclick={() => (gitOpen = false)}>{t('projects.close')}</button>
			</div>
		{/await}
	{/if}
</div>

<style>
	button {
		border: 1px solid var(--color-border);
		border-radius: 4px;
		padding: 0.5rem 0.75rem;
		font-size: 0.8rem;
	}
	button:hover:enabled {
		background: var(--color-hover);
	}
	button:disabled {
		opacity: 0.5;
	}
	button:focus-visible,
	select:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
</style>
