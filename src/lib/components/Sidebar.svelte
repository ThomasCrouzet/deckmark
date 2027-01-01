<script lang="ts">
	import { tick, onMount } from 'svelte';
	import { browser } from '$app/env';
	import { filesStore } from '#lib/files.svelte.js';
	import { sameNamePaths } from '#lib/same-name-paths.js';
	import type { FileItem } from '#lib/types.js';
	import { documentKindForFile, documentKindLabelKey } from '#lib/document-kind.js';
	import { focusTrap } from '#lib/a11y/focusTrap.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import {
		FileText,
		Presentation,
		Code2,
		Image,
		Upload,
		X,
		Circle,
		GripVertical,
		CornerDownLeft,
		Tag,
		Archive,
		Library,
		Search,
		Settings,
		SquarePen,
		FolderCog,
		ListChecks
	} from '@lucide/svelte';
	import type { LayoutClass } from '#lib/ui/breakpoints.js';
	import RowMenu from './RowMenu.svelte';
	import { keyboardStore } from '#lib/ui/keyboard.svelte.js';
	import { actionNameForId, dispatchAction } from '#lib/ui/dispatcher.js';
	import { spinnerStore } from '#lib/spinner.svelte.js';
	import { t } from '#lib/i18n/index.js';
	import { promptStore } from '#lib/prompt.svelte.js';
	import BrandLogo from './BrandLogo.svelte';
	import FileStatusBadge from './FileStatusBadge.svelte';
	import TrashPanel from './TrashPanel.svelte';
	import ProjectTree from './ProjectTree.svelte';
	import { projectExplorer, folderKey, rootKey } from '#lib/project-explorer.svelte.js';
	import { createProject } from '#lib/projects.js';
	import { PROJECT_DRAG_TYPE } from '#lib/projects.js';
	import { FolderPlus } from '@lucide/svelte';
	import { notify } from '#lib/notify.svelte.js';
	import { reportError } from '#lib/report.js';

	interface Props {
		open: boolean;
		/** The panel is an overlay drawer (phone, touch tablet in portrait). */
		drawer?: boolean;
		layout?: LayoutClass;
		/** Phone with no document: the Files panel is the page, above the bottom bar. */
		pageMode?: boolean;
		focusMode?: boolean;
		onClose: () => void;
		onNew: () => void;
		onImport: () => Promise<void> | void;
		onOpenLibrary?: () => void;
		onOpenProjects?: () => void;
		onOpenSearch?: () => void;
		onOpenSettings?: () => void;
		onHome?: () => void;
	}

	let {
		open,
		drawer = false,
		layout = 'desktop',
		pageMode = false,
		focusMode = false,
		onClose,
		onNew,
		onImport,
		onOpenLibrary,
		onOpenProjects,
		onOpenSearch,
		onOpenSettings,
		onHome
	}: Props = $props();

	let draggingId = $state<string | null>(null);
	let dragOverId = $state<string | null>(null);
	let fileList = $state<HTMLUListElement | null>(null);
	let closeButton = $state<HTMLButtonElement | null>(null);
	let libraryButton = $state<HTMLButtonElement | null>(null);

	// Tag filter: null = "all files". Auto-reset if the tag
	// disappears from the corpus (file deleted / modified without the tag).
	let activeTag = $state<string | null>(null);

	// Keep virtual offsets equal to the rendered row heights. Project paths and
	// touch controls need a second line or a larger activation area.
	const VIRTUALIZATION_THRESHOLD = 80;
	// Touch capability comes from `any-pointer`, not from the primary pointer.
	// A hybrid tablet with a trackpad still sizes rows for direct touch.
	let touchCapable = $state(false);
	const OVERSCAN = 10;
	let scrollContainer = $state<HTMLDivElement | null>(null);
	let scrollTop = $state(0);
	let containerHeight = $state(600);
	// Keep the first visible file in place when a pointer change resizes rows.
	let anchorRowId: string | null = null;
	let anchorRowOffset = 0;

	// §5.1 - List of unique tags computed from the store. Recomputed on every
	// corpus change via $derived (runes reactivity).
	const tags = $derived(filesStore.allTags);

	// Auto-reset the filter if the active tag no longer exists in the corpus.
	$effect(() => {
		if (
			activeTag &&
			(!tags.includes(activeTag) ||
				(filesStore.active && documentKindForFile(filesStore.active) === 'presentation'))
		) {
			activeTag = null;
		}
	});

	// Filtered file list: if a tag is active, keep only the
	// files that contain it. Otherwise, all files.
	const libraryFiles = $derived(filesStore.files.filter((file) => !file.projectId));
	// First visit: the saved library has loaded and holds no document.
	const firstVisit = $derived(filesStore.loaded && filesStore.library.length === 0);
	const filteredFiles = $derived(
		activeTag === null
			? libraryFiles
			: libraryFiles.filter((f) => filesStore.getTags(f.id).includes(activeTag!))
	);
	const projectDocuments = $derived(
		filesStore.library.filter(
			(file) =>
				!!file.projectId && (activeTag === null || filesStore.getTags(file.id).includes(activeTag))
		)
	);
	const projectRoots = $derived.by(() => {
		const roots = projectExplorer.projects.map((project) => ({
			id: project.id,
			name: project.name
		}));
		for (const document of filesStore.library) {
			if (document.projectId && !roots.some((root) => root.id === document.projectId))
				roots.push({ id: document.projectId, name: document.projectId });
		}
		return roots;
	});
	const hasExplorer = $derived(projectRoots.length > 0);

	const paths = $derived(sameNamePaths(filesStore.library));
	/** A project file always shows its path, another file only for an equal name. */
	const rowPath = (file: FileItem) => paths.get(file.id) ?? file.relativePath;
	const rowHeights = $derived(
		filteredFiles.map((file) => {
			const path = rowPath(file);
			return touchCapable ? (path ? 56 : 48) : path ? 48 : 32;
		})
	);
	const rowOffsets = $derived.by(() => {
		const offsets = [0];
		for (const height of rowHeights) offsets.push(offsets[offsets.length - 1]! + height);
		return offsets;
	});

	function rowIndexAt(position: number): number {
		let low = 0;
		let high = rowHeights.length;
		while (low < high) {
			const middle = Math.floor((low + high) / 2);
			if (rowOffsets[middle + 1]! <= position) low = middle + 1;
			else high = middle;
		}
		return Math.max(0, Math.min(low, rowHeights.length - 1));
	}

	const useVirtualization = $derived(filteredFiles.length > VIRTUALIZATION_THRESHOLD);
	const visibleStart = $derived(
		useVirtualization ? Math.max(0, rowIndexAt(scrollTop) - OVERSCAN) : 0
	);
	const visibleEnd = $derived(
		useVirtualization
			? Math.min(filteredFiles.length, rowIndexAt(scrollTop + containerHeight) + OVERSCAN + 1)
			: filteredFiles.length
	);
	const visibleFiles = $derived(filteredFiles.slice(visibleStart, visibleEnd));
	const topSpacerHeight = $derived(useVirtualization ? rowOffsets[visibleStart]! : 0);
	const bottomSpacerHeight = $derived(
		useVirtualization ? rowOffsets[rowOffsets.length - 1]! - rowOffsets[visibleEnd]! : 0
	);

	onMount(() => {
		void projectExplorer.load().then(() => {
			projectExplorer.revealInitial(filesStore.active?.projectId, filesStore.active?.relativePath);
		});
	});

	let revealedActiveId: string | null = null;
	$effect(() => {
		const active = filesStore.active;
		if (!projectExplorer.loaded || !active?.projectId || active.id === revealedActiveId) return;
		revealedActiveId = active.id;
		projectExplorer.revealActive(active.projectId, active.relativePath);
	});

	onMount(() => {
		if (!browser || typeof window.matchMedia !== 'function') return;
		const pointer = window.matchMedia('(any-pointer: coarse)');
		const update = () => (touchCapable = pointer.matches);
		update();
		pointer.addEventListener('change', update);
		return () => pointer.removeEventListener('change', update);
	});

	function handleListScroll(e: Event) {
		const el = e.currentTarget as HTMLDivElement;
		scrollTop = el.scrollTop;
		const index = rowIndexAt(el.scrollTop);
		anchorRowId = filteredFiles[index]?.id ?? null;
		anchorRowOffset = el.scrollTop - rowOffsets[index]!;
	}

	// Row heights change when the pointer capability changes. Restore the
	// scroll offset from the row that was at the top, instead of leaving the
	// browser to anchor an arbitrary descendant.
	let previousTouchCapable = $state(false);
	$effect(() => {
		if (touchCapable === previousTouchCapable) return;
		previousTouchCapable = touchCapable;
		const id = anchorRowId;
		const offset = anchorRowOffset;
		if (!id) return;
		void tick().then(() => {
			if (!scrollContainer) return;
			const index = filteredFiles.findIndex((file) => file.id === id);
			if (index === -1) return;
			const target = Math.max(0, rowOffsets[index]! + offset);
			scrollTop = target;
			scrollContainer.scrollTop = target;
		});
	});

	// Observe the container height to correctly compute the visible
	// window (and recompute it if the user resizes their window).
	$effect(() => {
		if (!scrollContainer) return;
		containerHeight = scrollContainer.clientHeight;
		if (typeof ResizeObserver === 'undefined') return;
		const ro = new ResizeObserver(() => {
			if (scrollContainer) containerHeight = scrollContainer.clientHeight;
		});
		ro.observe(scrollContainer);
		return () => ro.disconnect();
	});

	// §5.2 - Backlinks of the active file (files that point to it via
	// `[[...]]`). Recomputed on every active file or content change.
	const backlinks = $derived(filesStore.activeId ? filesStore.backlinks(filesStore.activeId) : []);
	let closedOpen = $state(false);
	let closedLimit = $state(100);
	let backlinksLimit = $state(50);
	const visibleClosed = $derived(filesStore.closedFiles.slice(0, closedLimit));
	const visibleBacklinks = $derived(backlinks.slice(0, backlinksLimit));

	// §6.5 - Multi-selection: remembers the last clicked id (without modifying
	// activeId) to enable Finder/VSCode-style Shift+click ranges.
	let lastClickedId = $state<string | null>(null);

	// Explicit selection mode for touch-only layouts. A tap toggles the row
	// instead of opening the file, so the batch actions stay reachable
	// without a physical modifier key.
	let selectionMode = $state(false);

	function enterSelectionMode(): void {
		selectionMode = true;
	}

	function exitSelectionMode(): void {
		selectionMode = false;
		lastClickedId = null;
		filesStore.selectionClear();
	}

	// Closing the mobile drawer ends the mode. A hidden selection would
	// otherwise reappear as an unexplained batch bar on the next open.
	$effect(() => {
		if (!open && selectionMode) exitSelectionMode();
	});

	// A fine-only pointer keeps the current selection but leaves the explicit
	// touch mode. Taps must navigate again once no coarse pointer is available.
	$effect(() => {
		if (!touchCapable && selectionMode) {
			selectionMode = false;
			lastClickedId = null;
		}
	});

	function handleSelect(e: MouseEvent, id: string) {
		if (selectionMode) {
			if (e.shiftKey && lastClickedId) filesStore.selectionRange(lastClickedId, id);
			else filesStore.selectionToggle(id);
			lastClickedId = id;
			return;
		}
		// Shift+click: range from the last anchor. Does not open the file
		// (consistent with Finder), keeps focus inside the sidebar.
		if (e.shiftKey && lastClickedId) {
			filesStore.selectionRange(lastClickedId, id);
			return;
		}
		// Cmd/Ctrl+click: toggle the id in the selection. Does NOT close the mobile
		// sidebar and does not change activeId - the user composes their selection.
		if (e.metaKey || e.ctrlKey) {
			filesStore.selectionToggle(id);
			lastClickedId = id;
			return;
		}
		// Normal click: reset selection + activate the file.
		filesStore.selectionClear();
		filesStore.setActive(id);
		lastClickedId = id;
		if (isMobile) onClose();
	}

	// Variant used by the Backlinks panel and other simple internal
	// clicks - no Shift/Cmd to handle, "open the file" behavior.
	function selectFile(id: string) {
		filesStore.selectionClear();
		filesStore.openDocument(id);
		lastClickedId = id;
		if (isMobile) onClose();
	}

	// A move uses the neighbour in the visible list. A tag filter or a project
	// document can put tabs between two visible rows.
	function visibleNeighbour(id: string, direction: number): string | undefined {
		const index = filteredFiles.findIndex((file) => file.id === id);
		if (index === -1) return undefined;
		return filteredFiles[index + direction]?.id;
	}

	function handleClose(id: string) {
		filesStore.close(id);
	}

	function onDragStart(e: DragEvent, id: string) {
		draggingId = id;
		if (e.dataTransfer) {
			const file = filesStore.library.find((entry) => entry.id === id);
			e.dataTransfer.effectAllowed = 'copyMove';
			e.dataTransfer.setData('text/plain', id);
			e.dataTransfer.setData(
				PROJECT_DRAG_TYPE,
				JSON.stringify({
					...(file?.projectId ? { projectId: file.projectId } : {}),
					documentIds: [id]
				})
			);
		}
	}

	function onDragOver(e: DragEvent, id: string) {
		if (!draggingId || draggingId === id) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		dragOverId = id;
	}

	function onDrop(e: DragEvent, id: string) {
		e.preventDefault();
		if (draggingId && draggingId !== id) {
			filesStore.reorder(draggingId, id);
		}
		draggingId = null;
		dragOverId = null;
	}

	function onDragEnd() {
		draggingId = null;
		dragOverId = null;
	}

	// Keyboard alternative to drag & drop (WCAG 2.1.1 Keyboard):
	//   Alt+ArrowUp   → move the file up
	//   Alt+ArrowDown → move the file down
	// Focus stays on the button after the move to chain several
	// moves in a row.
	async function handleFileKey(e: KeyboardEvent, id: string) {
		if (e.key === ' ' && !e.altKey) {
			e.preventDefault();
			if (e.shiftKey && lastClickedId) filesStore.selectionRange(lastClickedId, id);
			else {
				filesStore.selectionToggle(id);
				lastClickedId = id;
			}
			return;
		}
		if (!e.altKey) return;
		if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
		const dir = e.key === 'ArrowUp' ? -1 : 1;
		const targetId = visibleNeighbour(id, dir);
		if (!targetId) return;
		e.preventDefault();
		// The keyboard reorder dispatches through the single dispatcher like
		// the row menu entries (issue #975).
		void dispatchAction(actionNameForId(dir === -1 ? 'move-up' : 'move-down'), {
			id,
			target: targetId
		}).catch(() => {});
		await tick();
		fileList?.querySelector<HTMLButtonElement>(`button[data-file-id="${id}"]`)?.focus();
	}

	function selectTag(tag: string | null) {
		activeTag = tag;
		if (selectionMode) exitSelectionMode();
	}

	async function handleProjectChanged(target: {
		projectId: string;
		folder?: string;
	}): Promise<void> {
		await projectExplorer.load();
		const keys = [rootKey(target.projectId)];
		if (target.folder) {
			const parts = target.folder.split('/');
			let current = '';
			for (const part of parts) {
				current = current ? `${current}/${part}` : part;
				keys.push(folderKey(target.projectId, current));
			}
		}
		projectExplorer.expand(keys);
		await tick();
	}

	async function createProjectFromSidebar(): Promise<void> {
		const name = await promptStore.prompt({
			title: t('projects.name'),
			confirmLabel: t('projects.newProject')
		});
		if (!name?.trim()) return;
		try {
			const project = await createProject(name.trim());
			await projectExplorer.load();
			projectExplorer.expand([rootKey(project.id)]);
			await tick();
		} catch (error) {
			reportError('project create', error);
			notify.error(t('projects.operationFailed'));
		}
	}

	// §B1.11 - Sidebar in mobile drawer mode: focus-trap when open on a
	// small screen. On desktop (md:) it is always visible and part of
	// the linear navigation - no trap. `isMobile` is derived from the window
	// width, recomputed on resize (rAF-throttled to avoid thrash).
	const isMobile = $derived(drawer);
	// Leaving the drawer layout with focus on the close button moves focus to
	// the visible panel toggle of the top bar.
	let previousDrawer = false;
	$effect(() => {
		const nextMobile = drawer;
		const focusWasInDrawer =
			previousDrawer && !nextMobile && document.activeElement === closeButton;
		previousDrawer = nextMobile;
		if (focusWasInDrawer)
			void tick().then(() => {
				const toggles = document.querySelectorAll<HTMLButtonElement>(
					'#app-toolbar button[aria-controls="files-panel"]'
				);
				Array.from(toggles)
					.find((button) => button.getClientRects().length > 0)
					?.focus();
			});
	});
	// The phone library page has no focus trap, so nothing restores focus when
	// it closes. Move focus from the closed panel to the visible top bar toggle.
	let previousOpen = false;
	$effect(() => {
		const nextOpen = open;
		const closedPage = previousOpen && !nextOpen && pageMode;
		previousOpen = nextOpen;
		if (!closedPage) return;
		void tick().then(() => {
			const panel = document.getElementById('files-panel');
			const focused = document.activeElement;
			if (focused && focused !== document.body && !panel?.contains(focused)) return;
			Array.from(
				document.querySelectorAll<HTMLButtonElement>(
					'#app-toolbar button[aria-controls="files-panel"]'
				)
			)
				.find((button) => button.getClientRects().length > 0)
				?.focus();
		});
	});
	const trapActive = $derived(isMobile && open && !focusMode);
	$effect(() => {
		if (trapActive) tick().then(() => closeButton?.focus());
	});

	// Closing the last open file removes the batch controls. Leave the explicit
	// touch mode, which would otherwise return unseen with the next file, and
	// keep focus inside the open drawer instead of the page behind it.
	let lastFilteredCount = 0;
	$effect(() => {
		const count = filteredFiles.length;
		const hadFiles = lastFilteredCount > 0;
		lastFilteredCount = count;
		if (!hadFiles || count > 0) return;
		if (selectionMode) exitSelectionMode();
		void tick().then(() => {
			if (!isMobile || !open) return;
			const panel = document.getElementById('files-panel');
			if (panel?.contains(document.activeElement)) return;
			// The phone library page has no close button. Use its home control.
			(closeButton ?? panel?.querySelector<HTMLElement>('[data-testid="home-logo"]'))?.focus();
		});
	});

	function handleNewFromSidebar(): void {
		onNew();
		if (isMobile) onClose();
	}

	async function handleImportFromSidebar(): Promise<void> {
		await onImport();
	}

	// §a11y - Escape closes the mobile drawer. Previously the overlay carried an
	// onkeydown Escape but, not being focusable (tabindex=-1), it never received
	// the event. Since focus is trapped in the aside (focusTrap), we listen at
	// the window level as long as the mobile overlay is open.
	//
	// Escape is a top-most-layer action. A nested prompt or confirmation above
	// the drawer consumes it first: its own handler calls preventDefault(). The
	// drawer must also ignore a composition Escape (the IME dismisses its
	// candidate list) and any foreground modal dialog the event cannot reach
	// through the inert shell wrapper. Key code 229 covers the engines that end
	// a composition with `isComposing` false.
	$effect(() => {
		if (!trapActive) return;
		const onKey = (e: KeyboardEvent) => {
			if (!isClosingEscape(e) || e.defaultPrevented) return;
			const foreground = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
			if (foreground && foreground.getClientRects().length > 0) return;
			onClose();
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});
</script>

<!-- Drawer overlay - real <button>: click to close, natively operable via
     keyboard (Escape is handled at the window level, cf. effect above). -->
{#if open && drawer && !pageMode}
	<button
		type="button"
		class="mdsh-sidebar-scrim fixed inset-0 z-[var(--z-overlay)] bg-scrim"
		onclick={onClose}
		aria-label={t('sidebar.closePanel')}
	></button>
{/if}

{#snippet selectionButtons(touch: boolean)}
	<button
		type="button"
		class="ui-btn"
		onclick={() => void filesStore.exportSelectedZip()}
		disabled={spinnerStore.visible || (touch && filesStore.selectedIds.size < 2)}
		aria-label={t('sidebar.exportSelectionZip')}
		title={t('sidebar.exportSelectionZip')}
	>
		<Archive size={16} aria-hidden="true" />{t('sidebar.exportZip')}
	</button>
	<button
		type="button"
		class="ui-btn"
		onclick={() => filesStore.closeSelected()}
		disabled={touch && filesStore.selectedIds.size < 2}
		aria-label={t('sidebar.closeSelection')}
		title={t('sidebar.closeSelection')}
	>
		{t('sidebar.close')}
	</button>
	<button
		type="button"
		class="ui-btn ui-btn--ghost"
		onclick={() => {
			filesStore.selectionClear();
			lastClickedId = null;
		}}
		disabled={filesStore.selectedIds.size === 0}
		aria-label={t('sidebar.deselectAll')}
		title={t('sidebar.deselectAll')}
	>
		{t('sidebar.deselect')}
	</button>
{/snippet}

<aside
	id="files-panel"
	class="mdsh-sidebar flex flex-col bg-chrome {drawer && !open ? '-translate-x-full' : ''}"
	class:is-drawer={drawer}
	class:is-page={pageMode}
	class:is-touch={touchCapable}
	class:is-closed={!open}
	data-layout={layout}
	aria-label={t('sidebar.filesPanel')}
	inert={!open || focusMode}
	aria-hidden={!open || focusMode ? 'true' : undefined}
	use:focusTrap={{ active: trapActive && !pageMode, restoreOnDeactivate: true }}
>
	<!-- Header (op/shell.jsx Sidebar): 48 high (52 touch), mark, product name,
	     New file. No accent tick. -->
	<div class="mdsh-sidebar-head">
		<button
			type="button"
			class="mdsh-sidebar-brand"
			onclick={() => {
				if (isMobile) onClose();
				onHome?.();
			}}
			aria-label={`${t('brand.name')}, ${t('brand.localWorkspace')}, ${t('sidebar.homeLabel')}`}
			title={t('sidebar.homeLabel')}
			data-testid="home-logo"
		>
			<BrandLogo variant="symbol" size={touchCapable ? 18 : 16} />
			<span class="mdsh-sidebar-label" aria-hidden="true">
				{touchCapable ? t('brand.localWorkspace') : t('brand.name')}
			</span>
		</button>
		<button
			type="button"
			class="ui-icon-btn"
			onclick={() => void handleImportFromSidebar()}
			aria-label={keyboardStore.label('import')
				? t('sidebar.importFileWithShortcut', { shortcut: keyboardStore.label('import') ?? '' })
				: t('sidebar.importFile')}
			title={t('sidebar.importMd')}
		>
			<Upload size={touchCapable ? 20 : 16} aria-hidden="true" />
		</button>
		<button
			type="button"
			class="ui-icon-btn"
			onclick={handleNewFromSidebar}
			aria-label={keyboardStore.label('new')
				? t('sidebar.newFileWithShortcut', { shortcut: keyboardStore.label('new') ?? '' })
				: t('sidebar.newFile')}
			title={t('sidebar.newFile')}
		>
			<SquarePen size={touchCapable ? 20 : 16} aria-hidden="true" />
		</button>
		{#if drawer && !pageMode}
			<button
				bind:this={closeButton}
				type="button"
				class="ui-icon-btn"
				onclick={onClose}
				aria-label={t('sidebar.closePanel')}
			>
				<X size={touchCapable ? 20 : 16} aria-hidden="true" />
			</button>
		{/if}
	</div>

	{#if onOpenSearch}
		<!-- Decision D6: the search field opens the cross-file search dialog. -->
		<div class="mdsh-sidebar-search">
			<button
				type="button"
				class="ui-field mdsh-sidebar-search-field"
				onclick={() => {
					if (isMobile) onClose();
					onOpenSearch?.();
				}}
				aria-keyshortcuts={keyboardStore.aria('search')}
			>
				<Search size={16} aria-hidden="true" />
				<span class="min-w-0 flex-1 truncate">{t('search.placeholder')}</span>
				{#if keyboardStore.label('search')}
					<kbd class="ui-kbd" aria-hidden="true">{keyboardStore.label('search')}</kbd>
				{/if}
			</button>
		</div>
	{/if}

	<!-- §5.1 - Tag filter (chips). Visible only if at least 1 tag
	     in the corpus. The "All" button resets the filter. -->
	{#if tags.length > 0}
		<div class="mdsh-sidebar-tags" role="group" aria-label={t('sidebar.tagFilters')}>
			<button
				type="button"
				class="mdsh-tag ui-chip"
				onclick={() => selectTag(null)}
				aria-pressed={activeTag === null}
			>
				{t('sidebar.allTags')}
			</button>
			{#each tags as tag (tag)}
				<button
					type="button"
					class="mdsh-tag ui-chip"
					onclick={() => selectTag(tag)}
					aria-pressed={activeTag === tag}
					aria-label={t('sidebar.filterByTag', { tag })}
				>
					<Tag size={12} aria-hidden="true" />
					<span>{tag}</span>
				</button>
			{/each}
		</div>
	{/if}

	<!-- Library -->
	<div
		bind:this={scrollContainer}
		class="mdsh-sidebar-library overflow-y-auto"
		onscroll={handleListScroll}
	>
		{#if hasExplorer}
			<section class="mdsh-sidebar-group" data-sidebar-projects aria-label={t('projects.explorer')}>
				<div class="ui-group-title mdsh-sidebar-group-title">
					<span class="min-w-0 flex-1 truncate">{t('projects.explorer')}</span>
					<button
						type="button"
						class="ui-icon-btn mdsh-group-action"
						data-testid="sidebar-new-project"
						aria-label={t('projects.newProject')}
						title={t('projects.newProject')}
						onclick={() => void createProjectFromSidebar()}
					>
						<FolderPlus size={16} aria-hidden="true" />
					</button>
				</div>
				<ProjectTree
					documents={projectDocuments}
					projects={projectRoots}
					expanded={projectExplorer.expanded}
					onToggle={(key, open) => projectExplorer.setExpanded(key, open)}
					onOpen={selectFile}
					actions
					rowLabels
					onManageProjects={() => {
						if (isMobile) onClose();
						onOpenProjects?.();
					}}
					onChanged={(target) => void handleProjectChanged(target)}
				/>
			</section>
		{/if}
		{#if filesStore.files.length === 0 && !hasExplorer}
			<div class="mdsh-sidebar-empty">
				{#if firstVisit}
					<!-- The home area holds the start actions on a first visit. This
					     panel only says what it is for. -->
					{t('landing.sidebarEmpty')}
				{:else}
					{t('sidebar.noFileOpen')}<br />
					<span>{t('sidebar.createOrImportHint')}</span>
				{/if}
			</div>
		{:else if filteredFiles.length === 0}
			{#if libraryFiles.length > 0}
				<div class="mdsh-sidebar-empty">
					{t('sidebar.noFileWithTag')} <span class="font-mono">{activeTag}</span>.
				</div>
			{/if}
		{:else}
			<div class="mdsh-sidebar-group">
				<div class="ui-group-title mdsh-sidebar-group-title" aria-hidden="true">
					{t('documents.files')}
				</div>
				{#if topSpacerHeight > 0}
					<div style:height={`${topSpacerHeight}px`} aria-hidden="true"></div>
				{/if}
				<ul
					bind:this={fileList}
					class="flex flex-col"
					aria-label={t('sidebar.openFilesReorderHint')}
				>
					{#each visibleFiles as file, fileIndex (file.id)}
						{@const isActive = file.id === filesStore.activeId}
						{@const onDisk = filesStore.hasDiskFile(file)}
						{@const dirtyHint = file.dirty
							? t(onDisk ? 'sidebar.diskChangesHint' : 'sidebar.unexportedChangesHint')
							: ''}
						{@const label = filesStore.displayTitle(file.id)}
						{@const path = rowPath(file)}
						{@const isSelected = filesStore.selectedIds.has(file.id)}
						{@const multiSelecting = selectionMode || filesStore.selectedIds.size > 0}
						{@const kind = documentKindForFile(file)}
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
							style:height={`${rowHeights[visibleStart + fileIndex]}px`}
							aria-posinset={visibleStart + fileIndex + 1}
							aria-setsize={filteredFiles.length}
							class="mdsh-file-row group"
							class:is-active={isActive}
							class:is-checked={isSelected}
							class:is-drop-target={dragOverId === file.id}
							class:opacity-50={draggingId === file.id}
							draggable="true"
							ondragstart={(e) => onDragStart(e, file.id)}
							ondragover={(e) => onDragOver(e, file.id)}
							ondrop={(e) => onDrop(e, file.id)}
							ondragend={onDragEnd}
							ondragleave={() => (dragOverId = null)}
						>
							<span class="mdsh-file-grip" aria-hidden="true">
								<GripVertical size={12} />
							</span>
							<button
								class="mdsh-file-open"
								onclick={(e) => handleSelect(e, file.id)}
								onkeydown={(e) => handleFileKey(e, file.id)}
								data-file-id={file.id}
								aria-label={`${label}${dirtyHint}${path ? ` (${path})` : ''}${isSelected ? t('sidebar.selectedSuffix') : ''}${file.brokenLink ? '. ' + t('sidebar.brokenDiskLink') : ''}`}
								aria-describedby={`sidebar-type-${file.id}`}
								aria-pressed={multiSelecting ? isSelected : undefined}
								aria-current={isActive && !multiSelecting ? 'true' : undefined}
							>
								<span
									id={`sidebar-type-${file.id}`}
									class="mdsh-file-type"
									role="img"
									aria-label={typeLabel}
									title={typeLabel}
								>
									<TypeIcon size={touchCapable ? 20 : 16} aria-hidden="true" />
								</span>
								<span class="min-w-0 flex-1">
									<span class="block truncate">{label}</span>
									{#if path}<span class="mdsh-file-path path-tail" title={path}>
											<bdi>{path}</bdi>
										</span>{/if}
								</span>
								{#if file.dirty}
									<Circle size={8} class="mdsh-file-dirty" aria-hidden="true" />
									<span class="sr-only">
										{t(onDisk ? 'storage.syncPending' : 'sidebar.notExported')}
									</span>
								{/if}
								<FileStatusBadge {file} />
							</button>
							<!-- The close button stays the last control of the row. -->
							<RowMenu
								{file}
								active={isActive}
								moveUpTarget={visibleNeighbour(file.id, -1)}
								moveDownTarget={visibleNeighbour(file.id, 1)}
							/>
							<button
								class="mdsh-file-close ui-icon-btn"
								onclick={() => handleClose(file.id)}
								aria-label={t('sidebar.closeFile', { label })}
								title={keyboardStore.label('close-file')
									? t('sidebar.closeWithShortcut', {
											shortcut: keyboardStore.label('close-file') ?? ''
										})
									: t('sidebar.close')}
							>
								<X size={touchCapable ? 20 : 16} aria-hidden="true" />
							</button>
						</li>
					{/each}
				</ul>
				{#if bottomSpacerHeight > 0}
					<div style:height={`${bottomSpacerHeight}px`} aria-hidden="true"></div>
				{/if}
			</div>
		{/if}

		{#if filesStore.closedFiles.length > 0}
			<details class="mdsh-sidebar-group mdsh-sidebar-closed" bind:open={closedOpen}>
				<summary class="ui-group-title mdsh-sidebar-group-title">
					<span class="min-w-0 flex-1">{t('sidebar.closedFiles')}</span>
					<span class="ui-row-meta">({filesStore.closedFiles.length})</span>
				</summary>
				{#if closedOpen}
					{#each visibleClosed as file (file.id)}
						{@const kind = documentKindForFile(file)}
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
						<button
							class="ui-row"
							aria-label={paths.has(file.id) ? `${file.name} (${paths.get(file.id)})` : file.name}
							title={paths.get(file.id)}
							aria-describedby={`closed-type-${file.id}`}
							onclick={() => {
								filesStore.openDocument(file.id);
								if (isMobile) onClose();
							}}
						>
							<span
								id={`closed-type-${file.id}`}
								class="mdsh-file-type"
								role="img"
								aria-label={typeLabel}
								title={typeLabel}
							>
								<TypeIcon size={touchCapable ? 20 : 16} aria-hidden="true" />
							</span>
							<span class="truncate">{file.name}</span>
							{#if paths.has(file.id)}
								<span class="mdsh-file-path path-tail min-w-0 flex-1">
									<bdi>{paths.get(file.id)}</bdi>
								</span>
							{/if}
						</button>
					{/each}
					{#if visibleClosed.length < filesStore.closedFiles.length}
						<button
							type="button"
							class="ui-row mdsh-show-more"
							onclick={() => (closedLimit += 100)}
						>
							{t('sidebar.showMore', { n: filesStore.closedFiles.length - visibleClosed.length })}
						</button>
					{/if}
				{/if}
			</details>
		{/if}

		<!-- §5.2 - Backlinks: files pointing to the active file via [[...]].
		     Shown only if at least one backlink exists, to avoid cluttering
		     the UI when the corpus does not use wiki-links. -->
		{#if backlinks.length > 0}
			<nav class="mdsh-sidebar-group" aria-label={t('sidebar.backlinks')}>
				<div class="ui-group-title mdsh-sidebar-group-title">
					<CornerDownLeft size={12} aria-hidden="true" />
					<span>{t('sidebar.backlinksCount', { n: backlinks.length })}</span>
				</div>
				<ul class="flex flex-col">
					{#each visibleBacklinks as bf (bf.id)}
						<li>
							<button
								type="button"
								class="ui-row"
								onclick={() => selectFile(bf.id)}
								aria-label={t('sidebar.openFile', { title: filesStore.displayTitle(bf.id) })}
							>
								<span class="truncate">{filesStore.displayTitle(bf.id)}</span>
							</button>
						</li>
					{/each}
				</ul>
				{#if visibleBacklinks.length < backlinks.length}
					<button
						type="button"
						class="ui-row mdsh-show-more"
						onclick={() => (backlinksLimit += 50)}
					>
						{t('sidebar.showMore', { n: backlinks.length - visibleBacklinks.length })}
					</button>
				{/if}
			</nav>
		{/if}
	</div>

	<!-- Multi-select (op/screens/shell/multi-select.jsx): a block above the
	     footer with the count and the batch actions. Touch-only layouts start
	     the selection with an explicit mode; tapping a row toggles it. -->
	{#if touchCapable && filteredFiles.length > 0}
		<div class="mdsh-bulk" role="group" aria-label={t('sidebar.selectionMode')}>
			<div class="mdsh-bulk-head">
				{#if selectionMode || filesStore.selectedIds.size >= 2}
					<span class="mdsh-bulk-count" aria-live="polite" data-testid="selection-count">
						{t('sidebar.selectedCount', { n: filesStore.selectedIds.size })}
					</span>
				{/if}
				<button
					type="button"
					class="ui-btn ui-btn--ghost mdsh-bulk-toggle"
					aria-pressed={selectionMode}
					data-testid="selection-mode-toggle"
					onclick={() => (selectionMode ? exitSelectionMode() : enterSelectionMode())}
				>
					<ListChecks size={20} aria-hidden="true" />
					{selectionMode ? t('sidebar.selectionModeDone') : t('sidebar.selectionModeStart')}
				</button>
			</div>
			{#if selectionMode || filesStore.selectedIds.size >= 2}
				<div class="mdsh-bulk-actions">
					{@render selectionButtons(true)}
				</div>
			{/if}
		</div>
	{/if}
	{#if !touchCapable && filesStore.selectedIds.size >= 2}
		<div class="mdsh-bulk" role="group" aria-label={t('sidebar.selectionActions')}>
			<span class="mdsh-bulk-count">
				{t('sidebar.selectedCount', { n: filesStore.selectedIds.size })}
			</span>
			<div class="mdsh-bulk-actions">
				{@render selectionButtons(false)}
			</div>
		</div>
	{/if}

	<!-- Footer (op/shell.jsx Sidebar): Document library, Manage projects
	     (decision D5), Trash and Settings (decision D6). -->
	<div class="mdsh-sidebar-foot">
		{#if onOpenLibrary}
			<button
				bind:this={libraryButton}
				type="button"
				class="ui-row"
				aria-label={`${t('library.title')} (${filesStore.library.length})`}
				onclick={(event) => {
					event.currentTarget.focus({ preventScroll: true });
					if (isMobile) onClose();
					onOpenLibrary?.();
				}}
			>
				<Library size={touchCapable ? 20 : 16} aria-hidden="true" />
				<span class="min-w-0 flex-1 truncate">{t('library.title')}</span>
				<!-- The count shows its brackets so the visible text matches the name. -->
				<span class="ui-row-meta" aria-hidden="true">({filesStore.library.length})</span>
			</button>
			<button
				type="button"
				class="ui-row"
				data-testid="projects-open"
				onclick={() => {
					if (isMobile) onClose();
					onOpenProjects?.();
				}}
			>
				<FolderCog size={touchCapable ? 20 : 16} aria-hidden="true" />
				<span class="min-w-0 flex-1 truncate">{t('projects.manage')}</span>
			</button>
		{/if}
		<!-- Trash is a footer row (op/shell.jsx Sidebar). It stays a disclosure
		     with the "Trash (N)" summary text. -->
		{#if filesStore.trash.length > 0}
			<TrashPanel onEmpty={() => (libraryButton ?? closeButton)?.focus()} />
		{/if}
		{#if onOpenSettings}
			<button
				type="button"
				class="ui-row"
				onclick={() => {
					if (isMobile) onClose();
					onOpenSettings?.();
				}}
				aria-keyshortcuts={keyboardStore.aria('settings')}
			>
				<Settings size={touchCapable ? 20 : 16} aria-hidden="true" />
				<span class="min-w-0 flex-1 truncate">{t('settings.title')}</span>
				{#if keyboardStore.label('settings')}
					<kbd class="ui-kbd ui-kbd--plain" aria-hidden="true">
						{keyboardStore.label('settings')}
					</kbd>
				{/if}
			</button>
		{/if}
	</div>
</aside>

<style>
	/* Sidebar (op/shell.jsx Sidebar): 264 Chrome column with a hairline right
	   edge. Touch tablet: 300 (op/screens/tablet/_lib.jsx TSide). Drawer: fixed
	   over a scrim; on a phone it fills the width (Files panel). */
	.mdsh-sidebar {
		flex: none;
		width: var(--sidebar-w, 264px);
		min-height: 0;
		border-right: 1px solid var(--color-line);
		color: var(--color-ink);
	}
	.mdsh-sidebar.is-touch {
		width: 300px;
	}
	.mdsh-sidebar.is-closed:not(.is-drawer) {
		display: none;
	}
	.mdsh-sidebar.is-drawer {
		position: fixed;
		top: var(--mdsh-safe-top, 0px);
		bottom: var(--mdsh-safe-bottom, 0px);
		left: var(--mdsh-safe-left, 0px);
		z-index: var(--z-drawer);
		box-shadow: var(--shadow-float);
		transition: transform var(--dur-sheet-in, 200ms) var(--ease-sheet, ease-out);
	}
	.mdsh-sidebar.is-drawer.is-closed {
		transform: translateX(calc(-100% - var(--mdsh-safe-left, 0px) - 8px));
		box-shadow: none;
	}
	.mdsh-sidebar.is-drawer[data-layout='phone'] {
		right: var(--mdsh-safe-right, 0px);
		width: auto;
		border-right: 0;
		box-shadow: none;
	}
	/* Phone page mode: the Files panel is the page, between the status area
	   and the bottom bar. */
	.mdsh-sidebar.is-page {
		bottom: calc(var(--mdsh-safe-bottom, 0px) + var(--bottombar-h, 56px));
	}
	@media (prefers-reduced-motion: reduce) {
		.mdsh-sidebar.is-drawer {
			transition: none;
		}
	}

	.mdsh-sidebar-head {
		display: flex;
		flex: none;
		align-items: center;
		gap: 4px;
		height: var(--topbar-h, 48px);
		padding: 0 8px 0 12px;
	}
	.is-touch .mdsh-sidebar-head {
		height: 52px;
		padding: 0 4px 0 12px;
		gap: 2px;
	}
	.mdsh-sidebar-brand {
		display: flex;
		flex: 1 1 auto;
		min-width: 0;
		min-height: 32px;
		align-items: center;
		gap: 10px;
		padding: 0 4px;
		border: 0;
		border-radius: var(--radius-control);
		background: transparent;
		color: inherit;
		cursor: pointer;
		text-align: left;
	}
	.mdsh-sidebar-label {
		min-width: 0;
		overflow: hidden;
		font-size: 13px;
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.is-touch .mdsh-sidebar-label {
		font-size: 16px;
	}

	.mdsh-sidebar-search {
		flex: none;
		padding: 0 12px 12px;
	}
	.mdsh-sidebar-search-field {
		display: flex;
		align-items: center;
		gap: 8px;
		height: var(--control-h, 32px);
		min-height: var(--control-h, 32px);
		padding: 0 8px 0 12px;
		color: var(--color-dim);
		cursor: text;
		text-align: left;
	}
	.mdsh-sidebar-search-field :global(svg) {
		flex: none;
	}

	.mdsh-sidebar-tags {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		gap: 4px;
		/* The scroll box clips its content: keep 4 px for the focus ring of the
		   first row, with no change to its position. */
		margin-top: -4px;
		padding: 4px 12px 8px;
		/* Many tags must not push the library below the viewport. */
		max-height: min(12rem, 25vh);
		overflow-y: auto;
	}

	.mdsh-tag {
		max-width: 100%;
	}
	.mdsh-tag > :global(svg) {
		flex: none;
	}
	.mdsh-tag > span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.mdsh-sidebar-library {
		flex: 1 1 auto;
		min-height: 0;
		overflow-y: auto;
		padding: 0 8px 8px;
	}
	.mdsh-sidebar-group + .mdsh-sidebar-group {
		padding-top: 12px;
	}
	.mdsh-sidebar-group-title {
		display: flex;
		align-items: center;
		gap: 6px;
		padding-inline: 8px;
	}
	.mdsh-sidebar-closed > summary {
		cursor: pointer;
		list-style: none;
	}
	.mdsh-sidebar-closed > summary::-webkit-details-marker {
		display: none;
	}
	.mdsh-group-action {
		width: 24px;
		height: 24px;
	}
	.is-touch .mdsh-group-action {
		width: 44px;
		height: 44px;
	}
	.mdsh-sidebar-empty {
		padding: 4px 6px;
		color: var(--color-dim);
		font-size: 12px;
	}
	.mdsh-show-more {
		color: var(--color-muted);
	}

	/* File rows (op/common.jsx Row): 32 high (48 touch), r 4, icon 16 (20),
	   label 13 (16). Current: Selected and medium. Checked: Accent tint. */
	.mdsh-file-row {
		position: relative;
		display: flex;
		align-items: center;
		border-radius: var(--radius-control);
		color: var(--color-ink);
	}
	.mdsh-file-row:hover {
		background: var(--color-hover);
	}
	.mdsh-file-row.is-active,
	.mdsh-file-row.is-drop-target {
		background: var(--color-selected);
	}
	.mdsh-file-row.is-checked {
		background: var(--color-accent-tint);
	}
	.mdsh-file-grip {
		position: absolute;
		left: -6px;
		display: flex;
		width: 8px;
		justify-content: center;
		color: var(--color-dim);
		cursor: grab;
		opacity: 0;
	}
	.mdsh-file-row:hover .mdsh-file-grip {
		opacity: 1;
	}
	.mdsh-file-open {
		display: flex;
		min-width: 0;
		height: 100%;
		flex: 1;
		align-items: center;
		gap: 8px;
		padding: 0 4px 0 8px;
		border: 0;
		border-radius: var(--radius-control);
		background: transparent;
		color: inherit;
		font-size: var(--text-ui, 13px);
		text-align: left;
	}
	.is-touch .mdsh-file-open {
		font-size: 16px;
	}
	.mdsh-file-row.is-active .mdsh-file-open {
		font-weight: 500;
	}
	.mdsh-file-open:focus-visible {
		outline-offset: -2px;
	}
	.mdsh-file-type {
		display: flex;
		flex: none;
		color: var(--color-muted);
	}
	.mdsh-file-row.is-active .mdsh-file-type {
		color: var(--color-ink);
	}
	.mdsh-file-path {
		display: block;
		overflow: hidden;
		color: var(--color-dim);
		font-size: 12px;
		font-weight: 400;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	/* A saved local draft is the normal state. The row shows the status icon
	   for the other origins and states only. */
	.mdsh-file-open
		:global(.file-status[data-origin='draft']:not([data-sync='error'], [data-sync='conflict'])) {
		display: none;
	}
	.mdsh-file-open :global(.mdsh-file-dirty) {
		flex: none;
		fill: var(--color-accent);
		color: var(--color-accent);
	}
	.mdsh-file-close,
	.mdsh-file-row :global(.mdsh-row-menu) {
		width: 24px;
		height: 24px;
		margin-right: 4px;
		opacity: 0;
	}
	.mdsh-file-row:is(:hover, :focus-within, .is-active) .mdsh-file-close,
	.mdsh-file-row:is(:hover, :focus-within, .is-active) :global(.mdsh-row-menu),
	.mdsh-file-row :global(.mdsh-row-menu.is-open) {
		opacity: 1;
	}
	.is-touch .mdsh-file-close,
	.is-touch .mdsh-file-row :global(.mdsh-row-menu) {
		width: 44px;
		height: 44px;
		margin-right: 2px;
		opacity: 1;
	}

	/* Bulk block: Raised, hairline top, p 8, gap 8. */
	.mdsh-bulk {
		display: flex;
		flex: none;
		flex-direction: column;
		gap: 8px;
		padding: 8px;
		border-top: 1px solid var(--color-line);
		background: var(--color-raised);
	}
	.mdsh-bulk-head {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.mdsh-bulk-count {
		flex: 1;
		min-height: 24px;
		padding-left: 8px;
		font-size: 13px;
		font-weight: 500;
		line-height: 24px;
	}
	.mdsh-bulk-toggle {
		margin-left: auto;
	}
	.mdsh-bulk-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	/* Pointer layout (op/screens/shell/multi-select.jsx): the three actions
	   share one row in the 264 px sidebar, Deselect as a text button. */
	.mdsh-bulk > .mdsh-bulk-actions {
		gap: 4px;
	}
	.mdsh-bulk > .mdsh-bulk-actions :global(.ui-btn) {
		padding-inline: 8px;
	}
	.mdsh-bulk > .mdsh-bulk-actions :global(.ui-btn--ghost) {
		padding-inline: 4px;
	}

	/* Footer: p 8, hairline top. */
	.mdsh-sidebar-foot {
		display: flex;
		flex: none;
		flex-direction: column;
		padding: 8px;
		border-top: 1px solid var(--color-line);
	}
	.mdsh-sidebar-foot .ui-row :global(svg) {
		color: var(--color-muted);
	}
</style>
