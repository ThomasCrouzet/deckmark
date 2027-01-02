<script lang="ts">
	import type { FileItem } from '#lib/types.js';
	import { t } from '#lib/i18n/index.js';
	import {
		FileText,
		Folder,
		FolderOpen,
		FilePlus,
		MoreHorizontal,
		Pencil,
		Trash2,
		FolderInput,
		FolderCog,
		Settings2
	} from '@lucide/svelte';
	import FileStatusBadge from './FileStatusBadge.svelte';
	import { PROJECT_SCALE_LIMITS } from '#lib/project-limits.js';
	import ProjectMoveDialog from './ProjectMoveDialog.svelte';
	import { filesStore } from '#lib/files.svelte.js';
	import { promptStore } from '#lib/prompt.svelte.js';
	import { notify } from '#lib/notify.svelte.js';
	import { reportError } from '#lib/report.js';
	import { isFilesDrag } from '#lib/ui/image-drop.svelte.js';
	import { PROJECT_DRAG_TYPE } from '#lib/projects.js';
	import type { TransferResult, TransferSelection } from '#lib/project-transfer.js';
	import { createProjectDocument, renameProject } from '#lib/projects.js';
	import type { ProjectRoot } from '#lib/project-explorer.svelte.js';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { buildProjectTree } from '#lib/project-tree.js';

	interface Props {
		documents: FileItem[];
		projects?: ProjectRoot[];
		expanded?: ReadonlySet<string>;
		onToggle?: (key: string, open: boolean) => void;
		onOpen: (id: string) => void;
		busy?: boolean;
		actions?: boolean;
		rowLabels?: boolean;
		onManageProjects?: () => void;
		onChanged?: (target: { projectId: string; folder?: string }) => void;
	}

	let {
		documents,
		projects = [],
		expanded,
		onToggle,
		onOpen,
		busy = false,
		actions = false,
		rowLabels = false,
		onManageProjects,
		onChanged
	}: Props = $props();

	interface ProjectFolder {
		name: string;
		path: string;
		folders: ProjectFolder[];
		files: FileItem[];
	}

	const FILE_LIMIT = PROJECT_SCALE_LIMITS.boundedFolderRows;
	const FOLDER_LIMIT = PROJECT_SCALE_LIMITS.boundedFolderRows;
	let localCollapsed = new SvelteSet<string>();
	let pages = new SvelteMap<string, number>();
	let dropKey = $state<string | null>(null);
	let moveOpen = $state(false);
	let moveSelection = $state<TransferSelection | null>(null);

	const tree = $derived(
		buildProjectTree(
			documents,
			projects.map((project) => ({ id: project.id, name: project.name }))
		)
	);
	const roots = $derived(tree.roots);

	function pageCount(key: string): number {
		return pages.get(key) ?? 1;
	}

	function showMore(key: string): void {
		pages.set(key, pageCount(key) + 1);
	}

	function visibleFolders(folder: ProjectFolder, key: string): ProjectFolder[] {
		return folder.folders.slice(0, FOLDER_LIMIT * pageCount(key));
	}

	function visibleFiles(folder: ProjectFolder, key: string): FileItem[] {
		return folder.files.slice(0, FILE_LIMIT * pageCount(key));
	}

	function rootKey(projectId: string): string {
		return `${projectId}::`;
	}

	function folderKey(projectId: string, folder: string): string {
		return `${projectId}::${folder}`;
	}

	function isOpen(key: string): boolean {
		return expanded ? expanded.has(key) : !localCollapsed.has(key);
	}

	function applyOpen(key: string, open: boolean): void {
		if (onToggle) onToggle(key, open);
		else if (open) localCollapsed.delete(key);
		else localCollapsed.add(key);
	}

	function onDetailsToggle(event: Event, key: string): void {
		const open = (event.currentTarget as HTMLDetailsElement).open;
		if (open === isOpen(key)) return;
		applyOpen(key, open);
	}

	function onDisclosureKey(event: KeyboardEvent, key: string): void {
		if (event.key === 'ArrowRight' && !isOpen(key)) {
			event.preventDefault();
			applyOpen(key, true);
		} else if (event.key === 'ArrowLeft' && isOpen(key)) {
			event.preventDefault();
			applyOpen(key, false);
		}
	}

	function projectName(projectId: string): string {
		return projects.find((project) => project.id === projectId)?.name ?? projectId;
	}

	function canAcceptDrop(event: DragEvent): boolean {
		const types = event.dataTransfer?.types;
		if (!types) return false;
		return isFilesDrag(event) || types.includes(PROJECT_DRAG_TYPE);
	}

	function dropId(projectId: string, folder?: string): string {
		return `${projectId}::${folder ?? ''}`;
	}

	function handleDragOver(event: DragEvent, projectId: string, folder?: string): void {
		if (!canAcceptDrop(event)) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.dataTransfer) {
			event.dataTransfer.dropEffect = event.altKey ? 'copy' : 'move';
			event.dataTransfer.effectAllowed = 'all';
		}
		dropKey = dropId(projectId, folder);
	}

	function handleDragLeave(event: DragEvent, projectId: string, folder?: string): void {
		if (dropKey !== dropId(projectId, folder)) return;
		const next = event.relatedTarget as Node | null;
		if (next && (event.currentTarget as Node).contains(next)) return;
		dropKey = null;
	}

	function readSelection(event: DragEvent): TransferSelection | null {
		const raw = event.dataTransfer?.getData(PROJECT_DRAG_TYPE);
		if (raw) {
			try {
				const parsed: unknown = JSON.parse(raw);
				if (parsed && typeof parsed === 'object') return parsed as TransferSelection;
			} catch {
				return null;
			}
		}
		const id = event.dataTransfer?.getData('text/plain');
		return id ? { documentIds: [id] } : null;
	}

	async function handleDrop(event: DragEvent, projectId: string, folder?: string): Promise<void> {
		if (!canAcceptDrop(event)) return;
		event.preventDefault();
		event.stopPropagation();
		dropKey = null;
		if (busy) return;
		try {
			if (isFilesDrag(event)) {
				const dataTransfer = event.dataTransfer;
				if (!dataTransfer) return;
				const { importProjectEntries, readDroppedFiles } = await import('#lib/project-io.js');
				const files = await readDroppedFiles(dataTransfer);
				const result = await importProjectEntries(projectId, folder, files);
				if (result.documents || result.assets)
					notify.success(t('projects.importedCount', { n: result.documents + result.assets }));
				onChanged?.({ projectId, ...(folder ? { folder } : {}) });
				return;
			}
			const selection = readSelection(event);
			if (!selection) return;
			const { transferProjectSelection } = await import('#lib/project-io.js');
			const result = await transferProjectSelection(selection, {
				mode: event.altKey ? 'copy' : 'move',
				targetProjectId: projectId,
				...(folder ? { targetFolder: folder } : {}),
				onConflict: async (conflicts) =>
					promptStore.confirm({
						title: t('projects.conflictTitle'),
						message: t('projects.conflictMessage', { path: conflicts[0]!.path }),
						confirmLabel: t('projects.keepBoth')
					})
			});
			if (result.status === 'done') {
				if (result.documents)
					notify.success(
						t(event.altKey ? 'projects.copiedCount' : 'projects.movedCount', {
							n: result.documents
						})
					);
				if (result.unresolved.length)
					notify.info(t('projects.unresolvedLinks', { n: result.unresolved.length }));
				onChanged?.({ projectId, ...(folder ? { folder } : {}) });
			}
		} catch (error) {
			reportError('project drop', error);
			// The same words as the move dialog for a refused move out of a
			// disk-linked project.
			notify.error(
				t(
					error instanceof Error && error.name === 'DiskLinkedMoveError'
						? 'projects.diskLinkedMoveRefused'
						: 'projects.transferFailed'
				)
			);
		}
	}

	function previewPath(projectId: string, folder?: string): string {
		return folder
			? `${projectName(projectId)}/${folder}`
			: t('projects.dropRoot', { name: projectName(projectId) });
	}

	function isDropActive(projectId: string, folder?: string): boolean {
		return dropKey === dropId(projectId, folder);
	}

	async function newDocument(projectId: string, folder?: string): Promise<void> {
		const path = await promptStore.prompt({
			title: folder ? t('projects.newDocumentIn', { folder }) : t('projects.newDocumentHere'),
			message: t('projects.documentPath'),
			defaultValue: folder ? `${folder}/` : '',
			confirmLabel: t('projects.newDocument')
		});
		if (!path?.trim()) return;
		try {
			const value = path.trim();
			await createProjectDocument(
				projectId,
				value.includes('/') || !folder ? value : `${folder}/${value}`
			);
			onChanged?.({ projectId, ...(folder ? { folder } : {}) });
		} catch (error) {
			reportError('project document create', error);
			notify.error(t('projects.operationFailed'));
		}
	}

	async function renameProjectPrompt(projectId: string): Promise<void> {
		const value = await promptStore.prompt({
			title: t('projects.renameProject'),
			defaultValue: projectName(projectId),
			confirmLabel: t('projects.renameProject')
		});
		if (!value?.trim() || value.trim() === projectName(projectId)) return;
		try {
			if (!(await renameProject(projectId, value.trim())))
				throw new Error('Project rename rejected');
			onChanged?.({ projectId });
		} catch (error) {
			reportError('project rename', error);
			notify.error(t('projects.operationFailed'));
		}
	}

	async function renameFolderPrompt(projectId: string, folder: string): Promise<void> {
		const current = folder.split('/').pop()!;
		const value = await promptStore.prompt({
			title: t('projects.renameFolder'),
			defaultValue: current,
			confirmLabel: t('projects.renameFolder')
		});
		if (!value?.trim() || value.trim() === current) return;
		if (/[\\/]/.test(value)) {
			notify.error(t('projects.operationFailed'));
			return;
		}
		const parent = folder.split('/').slice(0, -1).join('/');
		try {
			const { transferProjectSelection } = await import('#lib/project-io.js');
			const result = await transferProjectSelection(
				{ projectId, folder },
				{
					mode: 'move',
					targetProjectId: projectId,
					...(parent ? { targetFolder: parent } : {}),
					folderName: value.trim(),
					onConflict: async (conflicts) =>
						promptStore.confirm({
							title: t('projects.conflictTitle'),
							message: t('projects.conflictMessage', { path: conflicts[0]!.path }),
							confirmLabel: t('projects.keepBoth')
						})
				}
			);
			if (result.status === 'done') {
				notify.success(t('projects.movedCount', { n: result.documents }));
				onChanged?.({
					projectId,
					...(parent ? { folder: `${parent}/${value.trim()}` } : { folder: value.trim() })
				});
			}
		} catch (error) {
			reportError('project folder rename', error);
			notify.error(t('projects.transferFailed'));
		}
	}

	async function renameDocumentPrompt(file: FileItem): Promise<void> {
		const value = await promptStore.prompt({
			title: t('projects.renameDocument'),
			defaultValue: file.name,
			confirmLabel: t('projects.renameDocument')
		});
		if (!value?.trim() || value.trim() === file.name) return;
		try {
			await filesStore.rename(file.id, value.trim());
			onChanged?.({ projectId: file.projectId! });
		} catch (error) {
			reportError('project document rename', error);
		}
	}

	async function deleteDocument(file: FileItem): Promise<void> {
		if (
			await promptStore.confirm({
				title: t('sidebar.deleteConfirm'),
				message: t('sidebar.deleteMessage'),
				danger: true
			})
		)
			filesStore.delete(file.id);
	}

	function openMove(selection: TransferSelection): void {
		moveSelection = selection;
		moveOpen = true;
	}

	function startDrag(event: DragEvent, selection: TransferSelection): void {
		event.stopPropagation();
		if (!event.dataTransfer) return;
		event.dataTransfer.effectAllowed = 'copyMove';
		event.dataTransfer.setData(PROJECT_DRAG_TYPE, JSON.stringify(selection));
		if (selection.documentIds?.[0])
			event.dataTransfer.setData('text/plain', selection.documentIds[0]);
	}

	function handleMoveDone(result: TransferResult): void {
		if (result.targetProjectId)
			onChanged?.({
				projectId: result.targetProjectId,
				...(result.targetFolder ? { folder: result.targetFolder } : {})
			});
	}
</script>

{#snippet folderContents(projectId: string, folder: ProjectFolder)}
	{@const contentsKey = folderKey(projectId, folder.path)}
	{@const visibleChildren = visibleFolders(folder, contentsKey)}
	{#each visibleChildren as child (child.path)}
		{@const key = folderKey(projectId, child.path)}
		<li
			class={isDropActive(projectId, child.path) ? 'rounded bg-accent/10' : 'rounded'}
			draggable="true"
			ondragstart={(event) => startDrag(event, { projectId, folder: child.path })}
			ondragover={(event) => handleDragOver(event, projectId, child.path)}
			ondragleave={(event) => handleDragLeave(event, projectId, child.path)}
			ondrop={(event) => void handleDrop(event, projectId, child.path)}
			data-project-folder={child.path}
			data-project-drop-active={isDropActive(projectId, child.path) ? 'true' : undefined}
		>
			<details open={isOpen(key)} ontoggle={(event) => onDetailsToggle(event, key)}>
				<summary
					class="mdsh-tree-row mdsh-tree-summary"
					aria-label={t('projects.toggleFolder', { name: child.name })}
					onkeydown={(event) => onDisclosureKey(event, key)}
				>
					{#if isOpen(key)}
						<FolderOpen size={16} class="mdsh-tree-icon" aria-hidden="true" />
					{:else}
						<Folder size={16} class="mdsh-tree-icon" aria-hidden="true" />
					{/if}{child.name}
				</summary>
				{#if isOpen(key)}
					<ul class="mdsh-tree-children">
						{#if actions}
							<li class="flex flex-wrap gap-1 px-2 pb-1">
								<button
									type="button"
									class="mdsh-tree-action"
									data-project-action="new-document"
									aria-label={t('projects.newDocumentIn', { folder: child.path })}
									onclick={() => void newDocument(projectId, child.path)}
								>
									<FilePlus size={14} aria-hidden="true" />
								</button>
								<button
									type="button"
									class="mdsh-tree-action"
									data-project-action="rename-folder"
									aria-label={t('projects.renameFolderNamed', { name: child.name })}
									onclick={() => void renameFolderPrompt(projectId, child.path)}
								>
									<Pencil size={14} aria-hidden="true" />
								</button>
								<button
									type="button"
									class="mdsh-tree-action"
									data-project-action="move-folder"
									aria-label={t('projects.moveToNamed', { name: child.name })}
									onclick={() => openMove({ projectId, folder: child.path })}
								>
									<FolderInput size={14} aria-hidden="true" />
								</button>
							</li>
						{/if}
						{@render folderContents(projectId, child)}
					</ul>
				{/if}
			</details>
		</li>
	{/each}
	{#if folder.folders.length > visibleChildren.length}
		<li>
			<button
				type="button"
				data-project-show-more-folders
				class="mdsh-tree-row mdsh-tree-more"
				onclick={() => showMore(contentsKey)}
			>
				{t('projects.showMoreFolders', {
					n: Math.min(FOLDER_LIMIT, folder.folders.length - visibleChildren.length)
				})}
			</button>
		</li>
	{/if}
	{@const visibleRows = visibleFiles(folder, contentsKey)}
	{#each visibleRows as file (file.id)}
		<li
			class="mdsh-file-row group relative flex items-stretch"
			data-project-document={file.relativePath}
		>
			<button
				disabled={busy}
				onclick={() => onOpen(file.id)}
				aria-label={rowLabels
					? `${filesStore.displayTitle(file.id)}${file.dirty ? t(filesStore.hasDiskFile(file) ? 'sidebar.diskChangesHint' : 'sidebar.unexportedChangesHint') : ''}${file.relativePath ? ` (${file.relativePath})` : ''}`
					: t('projects.openDocument', { path: file.relativePath ?? file.name })}
				data-file-id={file.id}
				aria-current={file.id === filesStore.activeId ? 'true' : undefined}
				title={file.relativePath ?? file.name}
				class="mdsh-tree-row mdsh-tree-document"
			>
				<FileText size={16} class="mdsh-tree-icon" aria-hidden="true" />
				<span class="min-w-0 flex-1 truncate">{file.name}</span>
				<FileStatusBadge {file} />
			</button>
			{#if actions}
				<div
					class="mdsh-project-document-actions flex flex-shrink-0 items-center opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100"
					data-project-document-actions
				>
					<button
						type="button"
						class="mdsh-tree-action"
						data-project-action="rename-document"
						aria-label={t('projects.renameDocumentNamed', { name: file.name })}
						onclick={() => void renameDocumentPrompt(file)}
					>
						<Pencil size={14} aria-hidden="true" />
					</button>
					<button
						type="button"
						class="mdsh-tree-action"
						data-project-action="move-document"
						aria-label={t('projects.moveToNamed', { name: file.name })}
						onclick={() => openMove({ projectId, documentIds: [file.id] })}
					>
						<MoreHorizontal size={14} aria-hidden="true" />
					</button>
					<button
						type="button"
						class="mdsh-tree-action mdsh-tree-action--danger"
						data-project-action="delete-document"
						aria-label={t('projects.deleteDocumentNamed', { name: file.name })}
						onclick={() => void deleteDocument(file)}
					>
						<Trash2 size={14} aria-hidden="true" />
					</button>
				</div>
			{/if}
		</li>
	{/each}
	{#if folder.files.length > visibleRows.length}
		<li>
			<button
				type="button"
				data-project-show-more-files
				class="mdsh-tree-row mdsh-tree-more"
				onclick={() => showMore(contentsKey)}
			>
				{t('projects.showMoreFiles', {
					n: Math.min(FILE_LIMIT, folder.files.length - visibleRows.length)
				})}
			</button>
		</li>
	{/if}
{/snippet}

<div class="text-sm" data-project-explorer>
	{#each roots as project (project.id)}
		{@const key = rootKey(project.id)}
		<div
			class={isDropActive(project.id) ? 'rounded bg-accent/10' : 'rounded'}
			role="group"
			ondragover={(event) => handleDragOver(event, project.id)}
			ondragleave={(event) => handleDragLeave(event, project.id)}
			ondrop={(event) => void handleDrop(event, project.id)}
			data-project-root={project.id}
			data-project-root-name={project.name}
			data-project-drop-active={isDropActive(project.id) ? 'true' : undefined}
		>
			<details open={isOpen(key)} ontoggle={(event) => onDetailsToggle(event, key)}>
				<summary
					class="mdsh-tree-row mdsh-tree-summary mdsh-tree-root"
					aria-label={t('projects.toggleFolder', { name: project.name })}
					onkeydown={(event) => onDisclosureKey(event, key)}
				>
					{#if isOpen(key)}
						<FolderOpen size={16} class="mdsh-tree-icon" aria-hidden="true" />
					{:else}
						<Folder size={16} class="mdsh-tree-icon" aria-hidden="true" />
					{/if}{project.name}
				</summary>
				{#if isOpen(key)}
					<ul class="mdsh-tree-children">
						{#if actions}
							<li class="flex flex-wrap gap-1 px-2 pb-1">
								<button
									type="button"
									class="mdsh-tree-action"
									data-project-action="new-document"
									aria-label={t('projects.newDocumentHere')}
									onclick={() => void newDocument(project.id)}
								>
									<FilePlus size={14} aria-hidden="true" />
								</button>
								<button
									type="button"
									class="mdsh-tree-action"
									data-project-action="rename-project"
									aria-label={t('projects.renameProject')}
									onclick={() => void renameProjectPrompt(project.id)}
								>
									<FolderCog size={14} aria-hidden="true" />
								</button>
								{#if onManageProjects}
									<button
										type="button"
										class="mdsh-tree-action"
										data-project-action="manage-projects"
										aria-label={t('projects.manage')}
										onclick={onManageProjects}
									>
										<Settings2 size={14} aria-hidden="true" />
									</button>
								{/if}
							</li>
						{/if}
						{@render folderContents(project.id, {
							name: project.name,
							path: '',
							folders: project.folders,
							files: project.files
						})}
					</ul>
				{/if}
			</details>
		</div>
	{/each}
	{#if !roots.length}
		<p class="px-2 py-3 text-xs text-fg-muted">{t('projects.emptyExplorer')}</p>
	{/if}
	<div class="sr-only" role="status" aria-live="polite">
		{#if dropKey}
			{t('projects.dropMove', {
				path: previewPath(dropKey.split('::')[0]!, dropKey.split('::')[1] || undefined)
			})}
		{/if}
	</div>
</div>

<ProjectMoveDialog
	open={moveOpen}
	selection={moveSelection}
	{projects}
	onClose={() => (moveOpen = false)}
	onDone={handleMoveDone}
/>

<style>
	/* Tree rows (op/common.jsx Row, as the sidebar rows of the shell lot):
	   32 high (48 on a coarse pointer), r 4, icon 16 Muted, label 13. The
	   current document is Selected and medium. Behavior does not change. */
	.mdsh-tree-row {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		min-height: var(--row-h, 32px);
		padding: 0 8px;
		border: 0;
		border-radius: var(--radius-control);
		background: transparent;
		color: var(--color-ink);
		font-size: var(--text-ui);
		line-height: 1.4;
		text-align: left;
	}
	.mdsh-tree-row:hover {
		background: var(--color-hover);
	}
	.mdsh-tree-row:focus-visible {
		outline-offset: -2px;
	}
	.mdsh-tree-summary {
		cursor: pointer;
		list-style: none;
	}
	.mdsh-tree-summary::-webkit-details-marker {
		display: none;
	}
	.mdsh-tree-root {
		font-weight: 500;
	}
	.mdsh-tree-document {
		flex: 1;
	}
	.mdsh-tree-document:disabled {
		opacity: 0.55;
	}
	.mdsh-tree-document[aria-current='true'] {
		background: var(--color-selected);
		font-weight: 500;
	}
	.mdsh-tree-row :global(.mdsh-tree-icon) {
		flex: none;
		color: var(--color-muted);
	}
	.mdsh-tree-document[aria-current='true'] :global(.mdsh-tree-icon) {
		color: var(--color-ink);
	}
	.mdsh-tree-more {
		width: 100%;
		color: var(--color-muted);
		font-size: 12px;
	}
	.mdsh-tree-children {
		margin: 0 0 0 16px;
		padding: 0 0 0 4px;
		border-left: 1px solid var(--color-line);
		list-style: none;
	}
	.mdsh-tree-action {
		display: inline-grid;
		place-items: center;
		width: 24px;
		height: 24px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-control);
		background: transparent;
		color: var(--color-dim);
	}
	.mdsh-tree-action:hover {
		background: var(--color-hover);
		color: var(--color-ink);
	}
	.mdsh-tree-action--danger:hover {
		color: var(--color-danger);
	}
	:global(:root[data-touch-capable='true']) .mdsh-tree-row {
		font-size: 16px;
	}
	/* Fine pointer: the document actions show over the end of the row on
	   hover or focus, so the name uses the full row width (frame Row). A
	   touch screen has no hover, so the actions keep their own space. */
	:global(:root:not([data-touch-capable='true'])) .mdsh-project-document-actions {
		position: absolute;
		inset-block: 0;
		right: 0;
		gap: 2px;
		padding: 0 4px;
		border-radius: var(--radius-control);
		background: var(--color-hover);
	}
	:global(:root:not([data-touch-capable='true'])) .mdsh-file-row:hover .mdsh-tree-document {
		background: var(--color-hover);
	}
</style>
