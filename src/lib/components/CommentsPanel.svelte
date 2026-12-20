<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { Download, TextSelect, X } from '@lucide/svelte';
	import { focusTrap, visualViewportPanel } from '#lib/a11y/focusTrap.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { db, newId, type CommentRow } from '#lib/db.js';
	import {
		commentAuthor,
		commentReport,
		createAnchor,
		resolveCommentAnchor,
		resolveCommentAnchors,
		shiftCommentAnchors,
		setCommentAuthor,
		type CommentAnchor
	} from '#lib/comments.js';
	import { t } from '#lib/i18n/index.js';
	import { promptStore } from '#lib/prompt.svelte.js';
	import { triggerDownload } from '#lib/services/export.js';
	import { reportPersistenceError } from '#lib/storage.js';

	let { open, onClose }: { open: boolean; onClose: () => void } = $props();

	let comments = $state<CommentRow[]>([]);
	const COMMENT_PAGE = 100;
	let visibleComments = $state(COMMENT_PAGE);
	const shownComments = $derived(comments.slice(0, visibleComments));
	let quote = $state('');
	let body = $state('');
	let author = $state('');
	let error = $state('');
	let adding = $state(false);
	let selected = $state<string | null>(null);
	let boundId = $state<string | null>(null);
	const boundFile = $derived(
		boundId ? filesStore.library.find((entry) => entry.id === boundId) : undefined
	);
	let anchors = $state<Record<string, CommentAnchor>>({});
	let panel = $state<HTMLDivElement | null>(null);
	let anchorJob = 0;
	// A close request that arrives during a durable write waits for the write.
	let closeAfterSave = false;

	$effect(() => {
		if (!open) return;
		void boundId;
		visibleComments = COMMENT_PAGE;
	});

	let lastAnchorFile: string | null = null;
	let lastAnchorContent = '';
	let lastAnchors: Record<string, CommentAnchor> = {};
	// A metadata-only status or author change keeps the same quote and offsets.
	// Reuse the prior resolution instead of checking every comment again.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- transient cache, never rendered
	const resolvedAnchors = new Map<
		string,
		{ content: string; quote: string; from: number; to: number; anchor: CommentAnchor }
	>();
	$effect(() => {
		const content = boundFile?.content ?? '';
		const fileId = boundFile?.id ?? null;
		const list = comments;
		const job = ++anchorJob;
		const timer = setTimeout(() => {
			if (job !== anchorJob) return;
			const cachedFor = (comment: CommentRow) => {
				const cached = resolvedAnchors.get(comment.id);
				return cached &&
					cached.content === content &&
					cached.quote === comment.quote &&
					cached.from === comment.from &&
					cached.to === comment.to
					? cached.anchor
					: undefined;
			};
			if (fileId === lastAnchorFile && lastAnchorContent !== content) {
				anchors = shiftCommentAnchors(lastAnchorContent, content, list, lastAnchors);
			} else {
				// Resolve every uncached comment in one shared pass. A file switch or a
				// full external replace must not run one whole-note search per comment.
				const pending = list.filter((comment) => cachedFor(comment) === undefined);
				const resolved = resolveCommentAnchors(content, pending);
				anchors = Object.fromEntries(
					list.map((comment) => [
						comment.id,
						cachedFor(comment) ?? resolved[comment.id] ?? resolveCommentAnchor(content, comment)
					])
				) as Record<string, CommentAnchor>;
			}
			const live = new Set(list.map((comment) => comment.id));
			for (const id of resolvedAnchors.keys()) if (!live.has(id)) resolvedAnchors.delete(id);
			for (const comment of list) {
				const anchor = anchors[comment.id];
				if (anchor)
					resolvedAnchors.set(comment.id, {
						content,
						quote: comment.quote,
						from: comment.from,
						to: comment.to,
						anchor
					});
			}
			lastAnchorFile = fileId;
			lastAnchorContent = content;
			lastAnchors = anchors;
		}, 150);
		return () => clearTimeout(timer);
	});

	onMount(() => {
		author = commentAuthor();
		selected = window.getSelection()?.toString() ?? '';
		quote = selected;
	});

	$effect(() => {
		if (!open) {
			boundId = null;
			closeAfterSave = false;
			return;
		}
		const id = filesStore.activeId;
		if (id === boundId) return;
		boundId = id;
		quote = '';
		body = '';
		error = '';
		comments = [];
		void load();
	});

	async function load() {
		const id = boundId;
		if (!id) return;
		const rows = await db.comments.where('draftId').equals(id).sortBy('createdAt');
		if (boundId === id) comments = rows;
	}

	function useSelection() {
		quote = window.getSelection()?.toString() ?? '';
	}

	async function addComment() {
		if (adding) return;
		const activeId = boundId;
		const file = boundFile;
		if (!activeId || !file) {
			error = t('comments.staleDocument');
			return;
		}
		const content = file.content;
		const anchor = createAnchor(content, quote);
		if (!anchor) {
			error = t('comments.anchorFailed');
			return;
		}
		if (!body.trim()) {
			error = t('comments.bodyRequired');
			return;
		}
		const now = Date.now();
		const row: CommentRow = {
			id: newId(),
			draftId: activeId,
			quote: anchor.quote,
			from: anchor.from,
			to: anchor.to,
			body: body.trim(),
			author: author.trim() || t('comments.localReviewer'),
			status: 'open',
			createdAt: now,
			updatedAt: now
		};
		adding = true;
		try {
			await db.comments.put($state.snapshot(row));
		} catch {
			// Keep the unsaved text so the user can retry the durable write.
			error = t('comments.saveFailed');
			adding = false;
			closeAfterSave = false;
			return;
		}
		// The optional author preference cannot reject a saved comment.
		setCommentAuthor(author);
		body = '';
		error = '';
		try {
			await load();
		} catch {
			error = t('comments.refreshFailed');
		}
		adding = false;
		// An Escape during the write asked to close. The row is saved and the
		// form is empty, so honor that request now.
		if (closeAfterSave) {
			closeAfterSave = false;
			onClose();
		}
	}

	// A failed write keeps the list unchanged and reports the storage error.
	async function reloadAfterWrite(): Promise<void> {
		try {
			await load();
		} catch {
			error = t('comments.refreshFailed');
		}
	}

	async function setStatus(comment: CommentRow, status: CommentRow['status']) {
		try {
			await db.comments.put({ ...comment, status, updatedAt: Date.now() });
		} catch (reason) {
			reportPersistenceError(reason, 'save');
			return;
		}
		await reloadAfterWrite();
	}

	async function remove(comment: CommentRow) {
		const confirmed = await promptStore.confirm({
			title: t('comments.deleteConfirmTitle'),
			message: t('comments.deleteConfirmMessage'),
			confirmLabel: t('comments.delete'),
			danger: true
		});
		if (!confirmed) return;
		try {
			await db.comments.delete(comment.id);
		} catch (reason) {
			reportPersistenceError(reason, 'delete');
			return;
		}
		await reloadAfterWrite();
		// The deleted row had the focus. Keep the focus in the panel.
		await tick();
		(panel?.querySelector<HTMLElement>('.comment-status') ?? panel)?.focus();
	}

	async function exportReport() {
		const content = boundFile?.content ?? '';
		const blob = new Blob([commentReport(comments, content)], { type: 'application/json' });
		await triggerDownload(blob, 'comments-report.json');
	}

	function anchorKey(comment: CommentRow): string {
		return anchors[comment.id]?.state ?? 'detached';
	}

	// Escape closes an empty form only. A drafted body survives the key,
	// because a close discards it when the file binds again. A body under an
	// active save is not a draft, so the close request waits for the write
	// instead of being lost. A composing Escape belongs to the input method.
	function handleEscape(event: KeyboardEvent): void {
		if (!open || !isClosingEscape(event) || event.defaultPrevented) return;
		event.preventDefault();
		if (body.trim()) {
			if (adding) closeAfterSave = true;
			return;
		}
		onClose();
	}
</script>

<svelte:window onkeydown={handleEscape} />

{#if open}
	<div class="comments-backdrop panel-sheet-host" use:visualViewportPanel={'.comments-panel'}>
		<div
			bind:this={panel}
			class="comments-panel panel-sheet"
			role="dialog"
			aria-modal="true"
			aria-labelledby="comments-title"
			tabindex="-1"
			use:focusTrap
			onkeydown={handleEscape}
			data-testid="comments-panel"
		>
			<span class="panel-grabber" aria-hidden="true"></span>
			<header class="ui-dialog-head comments-head">
				<h2 id="comments-title" class="ui-dialog-title">{t('comments.title')}</h2>
				<button
					type="button"
					class="ui-icon-btn"
					onclick={onClose}
					aria-label={t('settings.close')}
				>
					<X aria-hidden="true" />
				</button>
			</header>
			<div class="comments-body">
				<section class="comment-form">
					<label>
						<span>{t('comments.quote')}</span>
						<textarea
							class="ui-field comment-quote"
							bind:value={quote}
							rows="1"
							data-testid="comment-quote"></textarea>
					</label>
					<button
						type="button"
						class="ui-btn ui-btn--ghost comment-selection"
						onclick={useSelection}
						data-testid="comment-use-selection"
					>
						<TextSelect aria-hidden="true" />
						{t('comments.useSelection')}
					</button>
					<label>
						<span>{t('comments.body')}</span>
						<textarea
							class="ui-field comment-text"
							bind:value={body}
							rows="2"
							data-testid="comment-body"></textarea>
					</label>
					<div class="comment-author-row">
						<label class="comment-author">
							<span>{t('comments.author')}</span>
							<input
								type="text"
								class="ui-field"
								bind:value={author}
								data-testid="comment-author"
							/>
						</label>
						<button
							type="button"
							class="ui-btn ui-btn--primary comment-add"
							disabled={adding}
							onclick={() => void addComment()}
							data-testid="comment-add"
						>
							{t('comments.add')}
						</button>
					</div>
					{#if error}<p class="error" role="alert" data-testid="comment-error">{error}</p>{/if}
				</section>
				<section class="comment-list" aria-labelledby="comments-list-title">
					<h3 id="comments-list-title" class="ui-group-title comment-list-title">
						{t('comments.list')}
					</h3>
					{#each shownComments as comment (comment.id)}
						<article
							class="comment"
							class:comment-resolved={comment.status === 'resolved'}
							data-anchor={anchorKey(comment)}
							data-testid={`comment-${comment.id}`}
						>
							<header class="comment-head">
								<strong>{comment.author}</strong>
								<span class="state">
									{t(`comments.anchor_${anchorKey(comment)}` as 'comments.anchor_attached')}
								</span>
								<span class="status">
									{t(`comments.status_${comment.status}` as 'comments.status_open')}
								</span>
							</header>
							<blockquote>{comment.quote}</blockquote>
							<p>{comment.body}</p>
							<footer>
								<button
									type="button"
									class="ui-btn ui-btn--ghost comment-status"
									onclick={() =>
										void setStatus(comment, comment.status === 'open' ? 'resolved' : 'open')}
								>
									{t(comment.status === 'open' ? 'comments.resolve' : 'comments.reopen')}
								</button>
								<button
									type="button"
									class="ui-btn ui-btn--danger-ghost"
									onclick={() => void remove(comment)}
								>
									{t('comments.delete')}
								</button>
							</footer>
						</article>
					{:else}
						<p class="empty">{t('comments.empty')}</p>
					{/each}
					{#if visibleComments < comments.length}
						<button
							type="button"
							class="ui-btn ui-btn--ghost show-more"
							data-testid="comments-show-more"
							onclick={() => (visibleComments += COMMENT_PAGE)}
						>
							{t('comments.showMore', {
								n: Math.min(COMMENT_PAGE, comments.length - visibleComments)
							})}
						</button>
					{/if}
				</section>
			</div>
			<div class="comments-actions">
				<p>{t('comments.note')}</p>
				<button
					type="button"
					class="ui-btn"
					onclick={() => void exportReport()}
					data-testid="comments-export"
				>
					<Download aria-hidden="true" />
					{t('comments.export')}
				</button>
			</div>
		</div>
	</div>
{/if}

<style>
	/* DeckMark 4 Comments (op/screens/panels/comments.jsx): the product dialog
	   with the frame's form, comment cards and report footer. Touch:
	   op/screens/tablet/comments-docked.jsx (15 px text, 44 px controls, the
	   author field and Add comment in one row). The list keeps its 8 px gap. */
	.comments-backdrop {
		position: fixed;
		inset: 0;
		z-index: var(--z-dialog-top);
		display: grid;
		place-items: center;
		padding: 16px;
		background: var(--color-scrim);
	}
	.comments-panel {
		display: flex;
		max-height: calc(100dvh - 32px);
		width: min(100%, 620px);
		flex-direction: column;
		overflow: hidden;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-surface);
		background: var(--color-raised);
		color: var(--color-ink);
		box-shadow: var(--shadow-float);
	}
	.comments-head {
		flex: none;
	}
	.comments-body {
		min-height: 0;
		flex: 1;
		overflow-y: auto;
		padding: 8px 20px 16px;
	}
	.comment-form {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 10px;
	}
	.comment-form label {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.comment-form label > span:first-child {
		color: var(--color-ink);
		font-size: 13px;
		font-weight: 500;
		line-height: 1.4;
	}
	.comment-form textarea {
		resize: vertical;
		font: inherit;
		font-size: 13px;
		line-height: 1.5;
	}
	.comment-form .comment-quote {
		min-height: 40px;
	}
	.comment-form .comment-text {
		min-height: 56px;
	}
	.comment-selection {
		align-self: flex-start;
		padding-inline: 8px;
	}
	.comment-selection :global(svg) {
		display: none;
	}
	.comment-author-row {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 10px;
	}
	.comment-author {
		width: 100%;
	}
	.comment-add {
		min-width: 128px;
	}
	.comment-list {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding-top: 10px;
	}
	.comment-list-title {
		margin: 0;
		padding: 0;
	}
	.comment {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-surface);
		background: var(--color-raised);
	}
	.comment-resolved {
		opacity: 0.75;
	}
	.comment-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.comment-head strong {
		min-width: 0;
		flex: 1;
		font-size: 13px;
		font-weight: 500;
		overflow-wrap: anywhere;
	}
	.comment-head .state,
	.comment-head .status {
		color: var(--color-dim);
		font-family: var(--font-mono);
		font-size: 12px;
	}
	/* A moved, ambiguous or detached anchor shows in the Warning color. */
	.comment:not([data-anchor='attached']) .comment-head .state {
		color: var(--color-warning);
	}
	.comment blockquote {
		display: -webkit-box;
		margin: 0;
		padding-left: 8px;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		border-left: 2px solid var(--color-edge);
		color: var(--color-muted);
		font-size: 12px;
		line-height: 1.4;
	}
	.comment p {
		margin: 0;
		font-size: 13px;
		line-height: 1.5;
		overflow-wrap: anywhere;
	}
	.comment footer {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.comment footer .ui-btn {
		padding-inline: 8px;
	}
	.show-more {
		align-self: flex-start;
		padding-inline: 8px;
		color: var(--color-muted);
	}
	.comments-actions {
		display: flex;
		flex: none;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
		padding: 12px 20px;
		border-top: 1px solid var(--color-line);
		background: var(--color-chrome);
	}
	.comments-actions p {
		margin: 0;
		color: var(--color-dim);
		font-size: 12px;
		line-height: 1.5;
	}
	.error {
		margin: 0;
		color: var(--color-danger);
		font-size: 12px;
	}
	.empty {
		margin: 0;
		padding: 0 0 4px;
		color: var(--color-muted);
		font-size: 12px;
	}

	/* Safari zooms a focused field below 16 px. The compact label keeps its
	   density and the field restores the touch field size (D15). */
	:global(:root[data-touch-capable='true']) .comment-form textarea,
	:global(:root[data-touch-capable='true']) .comment-form input {
		font-size: max(1rem, 16px);
	}
	:global(:root[data-touch-capable='true']) .comment-form {
		gap: 8px;
	}
	:global(:root[data-touch-capable='true']) .comment-form label {
		gap: 4px;
	}
	:global(:root[data-touch-capable='true']) .comment-form label > span:first-child {
		color: var(--color-muted);
	}
	:global(:root[data-touch-capable='true']) .comment-form .comment-quote {
		min-height: 44px;
	}
	:global(:root[data-touch-capable='true']) .comment-form .comment-text {
		min-height: 64px;
	}
	:global(:root[data-touch-capable='true']) .comment-selection {
		border-color: var(--color-edge);
		background: var(--color-raised);
		padding-inline: 16px;
	}
	:global(:root[data-touch-capable='true']) .comment-selection :global(svg) {
		display: block;
	}
	:global(:root[data-touch-capable='true']) .comment-author-row {
		flex-direction: row;
		align-items: flex-end;
		gap: 8px;
	}
	:global(:root[data-touch-capable='true']) .comment-author {
		min-width: 0;
		flex: 1;
	}
	:global(:root[data-touch-capable='true']) .comment-list-title {
		min-height: 0;
		padding-top: 8px;
		font-size: 13px;
	}
	:global(:root[data-touch-capable='true']) .comment-head strong {
		font-size: 14px;
		font-weight: 600;
	}
	:global(:root[data-touch-capable='true']) .comment-head .state,
	:global(:root[data-touch-capable='true']) .comment-head .status {
		font-family: var(--font-sans);
	}
	:global(:root[data-touch-capable='true']) .comment-head .status {
		color: var(--color-ink);
		font-weight: 500;
	}
	:global(:root[data-touch-capable='true']) .comment blockquote {
		font-size: 14px;
		line-height: 1.5;
	}
	:global(:root[data-touch-capable='true']) .comment p {
		font-size: 15px;
	}
	:global(:root[data-touch-capable='true']) .comment footer {
		gap: 8px;
	}
	:global(:root[data-touch-capable='true']) .comment footer .comment-status {
		border-color: var(--color-edge);
		background: var(--color-raised);
		padding-inline: 16px;
	}
	:global(:root[data-touch-capable='true']) .comments-actions {
		padding: 12px;
	}
	@media (max-width: 599.98px) {
		:global(:root[data-touch-capable='true']) .comments-body {
			padding: 0 16px 12px;
		}
		:global(:root[data-touch-capable='true']) .comments-actions {
			padding-bottom: calc(12px + var(--mdsh-safe-bottom));
		}
	}
</style>
