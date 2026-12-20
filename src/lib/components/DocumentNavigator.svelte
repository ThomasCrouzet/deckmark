<script lang="ts">
	import { tick } from 'svelte';
	import { t } from '#lib/i18n/index.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import {
		completeRenderedHeadings,
		documentMatches,
		focusDocumentHeading,
		invalidateRenderedHeadings,
		renderedNavigationRevision,
		sourceHeadingIndex,
		watchRenderedNavigation,
		type DocumentHeading,
		type RenderedNavigationChange
	} from '#lib/document-navigation.js';
	import { X, ArrowUp, ArrowDown, Search } from '@lucide/svelte';
	let {
		kind,
		content,
		mode,
		container,
		onLine,
		onClose
	}: {
		kind: 'find' | 'outline';
		content: string;
		mode: string;
		container: HTMLElement | null;
		onLine: (line: number) => void;
		onClose: () => void;
	} = $props();
	let query = $state('');
	let input: HTMLInputElement | undefined = $state();
	let closeButton: HTMLButtonElement | undefined = $state();
	let count = $state(0);
	let current = $state(0);
	let ranges: Range[] = [];
	let lastSearch = '';
	let selectionRequested = false;
	let headings = $state<readonly DocumentHeading[]>([]);
	let lastHeadingRevision = -1;
	let lastTextRevision = -1;
	let watchedRoot: HTMLElement | null = null;
	let watchedMode = '';
	const target = () =>
		container?.querySelector<HTMLElement>(mode === 'read' ? '.mdsh-preview' : '.ProseMirror') ??
		null;
	function clearHighlights() {
		if (typeof CSS !== 'undefined' && CSS.highlights) {
			CSS.highlights.delete('mdsh-find');
			CSS.highlights.delete('mdsh-current');
		}
	}
	function showMatch(index: number, scroll = true) {
		if (!ranges.length) return;
		current = (index + ranges.length) % ranges.length;
		const range = ranges[current]!;
		if (typeof Highlight !== 'undefined' && CSS.highlights)
			CSS.highlights.set('mdsh-current', new Highlight(range));
		else {
			const selection = window.getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
		}
		if (scroll) {
			selectionRequested = true;
			range.startContainer.parentElement?.scrollIntoView({ block: 'center' });
		}
	}
	function closeNavigation() {
		const range = ranges[current];
		if (kind === 'find' && mode === 'wysiwyg' && selectionRequested && range) {
			target()?.focus({ preventScroll: true });
			const selection = window.getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range.cloneRange());
		}
		onClose();
	}
	$effect(() => {
		void kind;
		void tick().then(() => (kind === 'find' ? input?.focus() : closeButton?.focus()));
	});
	$effect(() => {
		const text = content;
		const search = query;
		const root = container;
		const selectedMode = mode;
		const selectedKind = kind;
		let timer: ReturnType<typeof setTimeout>;
		if (root !== watchedRoot || selectedMode !== watchedMode) {
			lastHeadingRevision = -1;
			lastTextRevision = -1;
			watchedRoot = root;
			watchedMode = selectedMode;
		}
		const update = () => {
			clearHighlights();
			const documentRoot = target();
			if (selectedKind === 'outline') {
				if (selectedMode === 'source') {
					headings = sourceHeadingIndex(text).headings;
				} else {
					const revision = documentRoot ? renderedNavigationRevision(documentRoot) : -1;
					if (revision === lastHeadingRevision) return;
					lastHeadingRevision = revision;
					invalidateRenderedHeadings(documentRoot);
					headings = completeRenderedHeadings(documentRoot);
				}
			} else {
				const revision = documentRoot ? renderedNavigationRevision(documentRoot) : -1;
				const changedQuery = search !== lastSearch;
				if (!changedQuery && revision === lastTextRevision) {
					if (ranges.length) showMatch(current, false);
					return;
				}
				lastSearch = search;
				lastTextRevision = revision;
				ranges = documentRoot ? documentMatches(documentRoot, search) : [];
				count = ranges.length;
				current = changedQuery ? 0 : Math.max(0, Math.min(current, count - 1));
				if (typeof Highlight !== 'undefined' && CSS.highlights)
					CSS.highlights.set('mdsh-find', new Highlight(...ranges));
				showMatch(current, changedQuery);
			}
		};
		const schedule = () => {
			clearTimeout(timer);
			timer = setTimeout(update, 120);
		};
		const unwatch =
			root &&
			watchRenderedNavigation(root, (change: RenderedNavigationChange) => {
				if (selectedKind === 'outline') {
					if (selectedMode !== 'source' && !change.headingsChanged) return;
				} else if (!change.textChanged) {
					return;
				}
				schedule();
			});
		const preserveCaret = () => {
			selectionRequested = false;
		};
		root?.addEventListener('pointerdown', preserveCaret);
		root?.addEventListener('keydown', preserveCaret);
		schedule();
		return () => {
			root?.removeEventListener('pointerdown', preserveCaret);
			root?.removeEventListener('keydown', preserveCaret);
			clearTimeout(timer);
			unwatch?.();
			clearHighlights();
		};
	});
	// An Escape that closes a popup of the visual editor, such as the slash
	// menu, closes only that popup.
	let escapeClosesEditorPopup = false;
	function editorPopupOpen(): boolean {
		const menu = document.querySelector<HTMLElement>('.milkdown-slash-menu');
		if (!menu) return false;
		return menu.checkVisibility?.() ?? menu.offsetParent !== null;
	}

	function jump(heading: (typeof headings)[number], index: number) {
		invalidateRenderedHeadings(target());
		// Resolve the heading again at click time. A render can replace the nodes
		// held by the list, and a detached node cannot scroll into view.
		const fresh =
			(kind === 'outline'
				? mode === 'source'
					? sourceHeadingIndex(content).headings
					: completeRenderedHeadings(target())
				: [])[index] ?? heading;
		if (mode === 'source') onLine(fresh.line);
		else focusDocumentHeading(fresh, mode === 'wysiwyg');
		onClose();
	}
</script>

<svelte:window
	onkeydowncapture={(event) => {
		// Read the editor popup state before the editor closes the popup.
		escapeClosesEditorPopup = isClosingEscape(event) && editorPopupOpen();
	}}
	onkeydown={(event) => {
		// Escape also closes the bar from the document. A dialog, or a control
		// that used the key first, keeps the bar open. The visual editor always
		// uses Escape (it selects the parent node), so it does not count.
		const target = event.target as HTMLElement | null;
		if (
			isClosingEscape(event) &&
			(target?.closest?.('[data-document-navigation]') ||
				(!target?.closest?.('[role="dialog"], [aria-modal="true"]') &&
					(!event.defaultPrevented ||
						(target?.closest?.('.ProseMirror') && !escapeClosesEditorPopup))))
		) {
			event.stopPropagation();
			closeNavigation();
		}
	}}
/>

<section
	data-document-navigation
	class="doc-nav"
	aria-label={t(kind === 'find' ? 'navigation.find' : 'navigation.outline')}
>
	<div class="doc-nav-bar">
		{#if kind === 'find'}
			<Search class="doc-nav-search-icon" size={16} aria-hidden="true" />
			<input
				bind:this={input}
				bind:value={query}
				type="search"
				class="ui-field doc-nav-field"
				aria-label={t('navigation.find')}
				placeholder={t('navigation.find')}
				onkeydown={(event) => {
					if (
						!event.altKey &&
						(event.ctrlKey || event.metaKey) &&
						event.key.toLowerCase() === 'f'
					) {
						event.preventDefault();
						input?.select();
					}
					if (event.key === 'Enter') {
						event.preventDefault();
						showMatch(current + (event.shiftKey ? -1 : 1));
					}
				}}
			/>
			<span class="doc-nav-count" role="status">
				{count ? current + 1 : 0}/{count}{count === 200 ? '+' : ''}
			</span>
			<button
				class="ui-icon-btn"
				disabled={!count}
				aria-label={t('navigation.previous')}
				onclick={() => showMatch(current - 1)}
			>
				<ArrowUp size={16} />
			</button>
			<button
				class="ui-icon-btn"
				disabled={!count}
				aria-label={t('navigation.next')}
				onclick={() => showMatch(current + 1)}
			>
				<ArrowDown size={16} />
			</button>
		{:else}<h2 class="flex-1 px-2 text-[13px] font-medium">{t('navigation.outline')}</h2>{/if}
		<button
			bind:this={closeButton}
			class="ui-icon-btn"
			onclick={closeNavigation}
			aria-label={t('navigation.close')}
		>
			<X size={16} />
		</button>
	</div>
	{#if kind === 'outline'}
		<nav class="max-h-[30dvh] overflow-y-auto" aria-label={t('navigation.outline')}>
			{#each headings as heading, index (index)}<button
					class="block min-h-8 w-full truncate rounded py-1.5 pr-3 text-left text-[13px] text-muted hover:bg-hover"
					style:padding-left={`${heading.level * 12}px`}
					onclick={() => jump(heading, index)}
				>
					{heading.text || t('toolbar.untitled')}
				</button>
			{:else}<p class="p-3 text-xs text-dim">{t('navigation.empty')}</p>{/each}
		</nav>
	{/if}
</section>

<style>
	/* Find bar: a 48 px Chrome bar, a search field with its icon, a mono
	   counter and 32 px icon buttons. */
	.doc-nav {
		flex-shrink: 0;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-chrome);
		padding: 0 12px;
	}
	.doc-nav-bar {
		position: relative;
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 48px;
	}
	.doc-nav :global(.doc-nav-search-icon) {
		position: absolute;
		left: 10px;
		color: var(--color-dim);
		pointer-events: none;
	}
	.doc-nav-field {
		min-width: 0;
		flex: 1;
		padding-left: 34px;
	}
	.doc-nav-count {
		flex-shrink: 0;
		min-width: 40px;
		color: var(--color-muted);
		font: 400 12px/1.4 var(--font-mono);
		text-align: center;
	}
	.doc-nav nav {
		padding-bottom: 8px;
	}
	:global(::highlight(mdsh-find)) {
		background-color: var(--color-accent-tint);
		color: var(--color-ink);
	}
	:global(::highlight(mdsh-current)) {
		background-color: var(--color-text-sel);
		color: var(--color-ink);
	}
</style>
