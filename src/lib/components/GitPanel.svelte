<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { focusTrap, visualViewportPanel } from '#lib/a11y/focusTrap.js';
	import { isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { i18n } from '#lib/i18n/index.js';
	import { interpolate, type Locale } from '#lib/i18n/locale.js';
	import { gitEn, type GitMessageKey } from '#lib/i18n/messages/git-en.js';
	import { gitFr } from '#lib/i18n/messages/git-fr.js';
	import { promptStore } from '#lib/prompt.svelte.js';
	import { nativeErrorCode, nativeErrorMessage } from '#lib/native-error.js';
	import { FileText, GitBranch, RefreshCw, X } from '@lucide/svelte';
	import {
		gitCommit,
		gitDiff,
		gitLog,
		gitStage,
		gitStatus,
		gitUnstage,
		isGitReviewRequired,
		type GitCommitEntry,
		type GitFileStatus,
		type GitStatusSnapshot
	} from '#lib/git-native.js';

	interface Props {
		rootId: string;
		projectName: string;
		onClose: () => void;
	}

	let { rootId, projectName, onClose }: Props = $props();

	const MESSAGES: Record<Locale, Record<GitMessageKey, string>> = {
		en: gitEn,
		fr: gitFr
	};

	function tg(key: GitMessageKey, params?: Record<string, string | number>): string {
		const dictionary = MESSAGES[i18n.locale] ?? gitEn;
		return interpolate(dictionary[key] ?? gitEn[key] ?? key, params, i18n.locale);
	}

	type GroupKey = 'conflicted' | 'staged' | 'modified' | 'untracked' | 'deleted';

	interface FileRow {
		file: GitFileStatus;
		group: GroupKey;
		staged: boolean;
		partlyStaged: boolean;
	}

	let status = $state<GitStatusSnapshot | null>(null);
	let log = $state<GitCommitEntry[]>([]);
	let selectedPath = $state<string | null>(null);
	let diffStaged = $state(false);
	let diff = $state('');
	let diffLoading = $state(false);
	let loading = $state(true);
	let refreshing = $state(false);
	let busy = $state(false);
	let errorMessage = $state('');
	let notice = $state('');
	let commitMessage = $state('');
	let closeButton: HTMLButtonElement;
	let refreshCounter = 0;
	let diffCounter = 0;
	const DIFF_PAGE_SIZE = 2000;
	let diffPage = $state(0);
	let diffTooLarge = $state(false);
	let diffList = $state<HTMLOListElement | null>(null);

	const mutable = $derived(status?.repository === 'self');
	const stagedFiles = $derived(
		(status?.files ?? []).filter(
			(file) => file.index !== '.' && !file.untracked && !file.conflicted
		)
	);
	const selectedFile = $derived(
		(status?.files ?? []).find((file) => file.path === selectedPath) ?? null
	);
	const rows = $derived.by(() => {
		const result: FileRow[] = [];
		for (const file of status?.files ?? []) {
			const group = groupFor(file);
			result.push({
				file,
				group,
				staged: file.index !== '.' && !file.untracked && !file.conflicted,
				partlyStaged:
					!file.untracked && !file.conflicted && file.index !== '.' && file.worktree !== '.'
			});
		}
		return result;
	});
	const groups = $derived.by(() => [
		{
			key: 'conflicted' as const,
			label: tg('git.group.conflicted'),
			files: rows.filter((row) => row.group === 'conflicted')
		},
		{
			key: 'staged' as const,
			label: tg('git.group.staged'),
			files: rows.filter((row) => row.group === 'staged')
		},
		{
			key: 'modified' as const,
			label: tg('git.group.modified'),
			files: rows.filter((row) => row.group === 'modified')
		},
		{
			key: 'untracked' as const,
			label: tg('git.group.untracked'),
			files: rows.filter((row) => row.group === 'untracked')
		},
		{
			key: 'deleted' as const,
			label: tg('git.group.deleted'),
			files: rows.filter((row) => row.group === 'deleted')
		}
	]);
	let groupLimit = $state(100);
	$effect(() => {
		void status;
		groupLimit = 100;
	});
	const diffLines = $derived.by(() => {
		const lines = diff.split('\n');
		// A unified diff ends with a newline. Do not count the empty tail as a line.
		if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
		return lines;
	});
	const diffPageCount = $derived(Math.max(1, Math.ceil(diffLines.length / DIFF_PAGE_SIZE)));
	const diffPageIndex = $derived(Math.min(diffPage, diffPageCount - 1));
	const diffStart = $derived(diffPageIndex * DIFF_PAGE_SIZE);
	const diffEnd = $derived(Math.min(diffStart + DIFF_PAGE_SIZE, diffLines.length));
	const diffTruncated = $derived(diffLines.length > DIFF_PAGE_SIZE);
	const diffOnLastPage = $derived(diffPageIndex === diffPageCount - 1);
	const diffRows = $derived(diffLines.slice(diffStart, diffEnd));
	const commitCount = $derived(stagedFiles.length);
	const commitDisabled = $derived(
		busy ||
			!mutable ||
			commitCount === 0 ||
			!status?.stagedTree ||
			commitMessage.trim().length === 0 ||
			(status?.conflicts.length ?? 0) > 0
	);

	function groupFor(file: GitFileStatus): GroupKey {
		if (file.conflicted) return 'conflicted';
		if (file.untracked) return 'untracked';
		if (file.index === 'D' || file.worktree === 'D') return 'deleted';
		if (file.index !== '.' && file.worktree === '.') return 'staged';
		return 'modified';
	}

	function pathsFor(file: GitFileStatus): string[] {
		return file.originalPath && file.originalPath !== file.path
			? [file.path, file.originalPath]
			: [file.path];
	}

	/** The native command rejects output above 1 MiB before Git returns a diff. */
	function isGitOutputTooLarge(error: unknown): boolean {
		return nativeErrorCode(error) === 'git_output_too_large';
	}

	function goToDiffPage(page: number, align: 'start' | 'end' = 'start'): void {
		const next = Math.min(Math.max(page, 0), diffPageCount - 1);
		// An aria-disabled control at its bound must not move the list or focus.
		if (next === diffPage) return;
		diffPage = next;
		void tick().then(() => {
			if (!diffList) return;
			// The list keeps its old scroll offset when only the rows change.
			// Reset the section start, or show the final hunk for Last.
			diffList.scrollTop = align === 'end' ? diffList.scrollHeight : 0;
		});
	}

	function formatDate(timestamp: number): string {
		if (!timestamp) return '';
		return new Date(timestamp * 1000).toLocaleString(i18n.locale === 'fr' ? 'fr-FR' : 'en-US', {
			dateStyle: 'medium',
			timeStyle: 'short'
		});
	}

	async function loadDiff(): Promise<void> {
		const path = selectedPath;
		const request = ++diffCounter;
		if (!path) {
			diff = '';
			diffPage = 0;
			diffTooLarge = false;
			diffLoading = false;
			return;
		}
		diffLoading = true;
		try {
			const value = await gitDiff(rootId, path, diffStaged);
			if (request === diffCounter) {
				diff = value;
				diffPage = 0;
				diffTooLarge = false;
			}
		} catch (error) {
			if (request === diffCounter) {
				diff = '';
				diffPage = 0;
				if (isGitOutputTooLarge(error)) {
					diffTooLarge = true;
					errorMessage = '';
				} else {
					diffTooLarge = false;
					errorMessage = tg('git.operationFailed', { message: nativeErrorMessage(error) });
				}
			}
		} finally {
			if (request === diffCounter) diffLoading = false;
		}
	}

	async function refresh(initial = false): Promise<void> {
		const request = ++refreshCounter;
		if (initial) loading = true;
		else refreshing = true;
		try {
			const [nextStatus, nextLog] = await Promise.all([gitStatus(rootId), gitLog(rootId, 20)]);
			if (request !== refreshCounter) return;
			status = nextStatus;
			log = nextLog;
			errorMessage = '';
			if (selectedPath && !nextStatus.files.some((file) => file.path === selectedPath)) {
				selectedPath = null;
				diff = '';
				diffPage = 0;
				diffTooLarge = false;
			}
			if (selectedPath) await loadDiff();
		} catch (error) {
			if (request === refreshCounter) {
				errorMessage = tg('git.operationFailed', { message: nativeErrorMessage(error) });
			}
		} finally {
			if (request === refreshCounter) {
				loading = false;
				refreshing = false;
			}
		}
	}

	async function selectFile(file: GitFileStatus): Promise<void> {
		selectedPath = file.path;
		diffStaged = file.index !== '.' && !file.untracked && !file.conflicted;
		// A failure from the previous selection no longer describes this diff.
		// Do not clear it in loadDiff: a commit review message must survive the
		// refresh that follows it.
		errorMessage = '';
		diff = '';
		diffPage = 0;
		diffTooLarge = false;
		await loadDiff();
	}

	async function setDiffMode(staged: boolean): Promise<void> {
		if (diffStaged === staged) return;
		diffStaged = staged;
		errorMessage = '';
		diffPage = 0;
		diffTooLarge = false;
		await loadDiff();
	}

	async function toggleStage(file: GitFileStatus, checked: boolean): Promise<void> {
		if (!mutable || busy) return;
		busy = true;
		errorMessage = '';
		notice = '';
		try {
			if (checked) await gitStage(rootId, pathsFor(file));
			else await gitUnstage(rootId, pathsFor(file));
			await refresh();
		} catch (error) {
			errorMessage = tg('git.operationFailed', { message: nativeErrorMessage(error) });
		} finally {
			busy = false;
			await tick();
		}
	}

	async function createCommit(): Promise<void> {
		const message = commitMessage.trim();
		if (!message) {
			errorMessage = tg('git.commit.empty');
			return;
		}
		if ([...message].length > 2000) {
			errorMessage = tg('git.commit.tooLong');
			return;
		}
		if (!mutable || commitCount === 0 || (status?.conflicts.length ?? 0) > 0) {
			errorMessage = tg('git.commit.noStaged');
			return;
		}
		const tree = status?.stagedTree;
		if (!tree) {
			errorMessage = tg('git.commit.noStaged');
			return;
		}
		const review = { tree, head: status?.head ?? null, branch: status?.branch ?? null };
		busy = true;
		errorMessage = '';
		notice = '';
		try {
			const confirmed = await promptStore.confirm({
				title: tg('git.commit.confirmTitle'),
				message: tg('git.commit.confirmMessage', { n: commitCount, message }),
				confirmLabel: tg('git.commit.action'),
				cancelLabel: tg('git.commit.cancel')
			});
			if (!confirmed) return;
			const result = await gitCommit(rootId, message, review);
			commitMessage = '';
			notice = tg('git.commit.done', { hash: result.hash.slice(0, 8) });
			await refresh();
		} catch (error) {
			if (isGitReviewRequired(error)) {
				errorMessage = tg('git.commit.reviewRequired');
				await refresh();
			} else {
				errorMessage = tg('git.operationFailed', { message: nativeErrorMessage(error) });
			}
		} finally {
			busy = false;
			await tick();
			closeButton?.focus();
		}
	}

	function close(): void {
		if (!busy) onClose();
	}

	function onKeydown(event: KeyboardEvent): void {
		if (isClosingEscape(event) && !busy && !promptStore.open) {
			event.stopPropagation();
			onClose();
		}
	}

	onMount(() => {
		const onNativeSave = () => void refresh();
		window.addEventListener('mdsh:native-project-saved', onNativeSave);
		closeButton.focus();
		void refresh(true);
		return () => window.removeEventListener('mdsh:native-project-saved', onNativeSave);
	});
</script>

<div
	class="git-backdrop fixed inset-0 z-[var(--z-dialog-raised)] flex items-center justify-center bg-scrim p-3"
	role="presentation"
	use:visualViewportPanel={'[role="dialog"]'}
>
	<div
		class="git-dialog mdsh-dialog-panel"
		role="dialog"
		aria-modal="true"
		aria-labelledby="git-panel-title"
		tabindex="-1"
		use:focusTrap
		data-testid="git-panel"
		aria-busy={busy || loading}
		inert={promptStore.open}
		onkeydown={onKeydown}
	>
		<header class="git-head">
			<div class="min-w-0 flex-1">
				<h2 id="git-panel-title" class="git-title">{tg('git.title')}</h2>
				<p class="truncate text-xs text-dim">{projectName}</p>
			</div>
			{#if status}
				<span class="git-branch">
					<GitBranch aria-hidden="true" />
					<span class="font-mono text-ink">
						{#if status.detached}{tg('git.detached.short')}
						{:else if status.branch}{status.branch}
						{:else}{tg('git.branchUnknown')}{/if}
					</span>
					{#if status.head}<span class="font-mono text-dim">{status.head.slice(0, 8)}</span>{/if}
				</span>
			{/if}
			{#if refreshing}<span role="status" class="text-xs text-muted">{tg('git.busy')}</span>{/if}
			{#if status}
				<span class="text-xs whitespace-nowrap text-muted">
					{tg('git.count', { n: status.files.length })}
				</span>
			{/if}
			<button
				type="button"
				class="ui-btn"
				onclick={() => void refresh()}
				disabled={busy || refreshing || loading}
			>
				<RefreshCw aria-hidden="true" />
				<span>{tg('git.refresh')}</span>
			</button>
			<button
				bind:this={closeButton}
				type="button"
				onclick={close}
				disabled={busy}
				class="ui-icon-btn"
				aria-label={tg('git.close')}
			>
				<X aria-hidden="true" />
			</button>
		</header>
		{#if errorMessage}
			<p role="alert" data-testid="git-operation-error" class="git-bar git-bar--danger">
				{errorMessage}
			</p>
		{/if}
		{#if notice}
			<p role="status" class="git-bar">{notice}</p>
		{/if}
		{#if loading}
			<p role="status" class="px-6 py-4 text-ui text-muted">{tg('git.loading')}</p>
		{:else if status}
			<div class="git-body">
				<div class="git-files">
					<div class="git-groups">
						{#if status.repository === 'parent'}
							<p role="status" class="git-note">
								{status.repositoryName
									? tg('git.parent.named', { name: status.repositoryName })
									: tg('git.parent.unnamed')}
							</p>
						{/if}
						{#if status.detached}
							<p role="status" class="git-note">{tg('git.detached')}</p>
						{/if}
						{#if status.initial}
							<p role="status" class="git-note">{tg('git.initial')}</p>
						{/if}
						{#if status.conflicts.length > 0}
							<p role="alert" class="git-note git-note--danger">
								{tg('git.conflicts', { paths: status.conflicts.join(', ') })}
							</p>
						{/if}
						{#if status.nestedRepositories.length > 0}
							<p role="status" class="git-note">
								{tg('git.nested', { paths: status.nestedRepositories.join(', ') })}
							</p>
						{/if}
						{#if status.nestedScanTruncated}
							<p role="status" class="px-2 text-xs text-muted">{tg('git.nestedTruncated')}</p>
						{/if}
						{#if status.outsideChanges > 0}
							<p role="status" class="git-note">
								{tg('git.outsideChanges', { n: status.outsideChanges })}
							</p>
						{/if}
						{#if status.clean}
							<p role="status" class="px-2 py-1 text-ui text-muted">{tg('git.clean')}</p>
						{/if}
						{#each groups as group (group.key)}
							<section data-git-group={group.key}>
								<h3 class="git-group-title">
									<span class="flex-1">{group.label}</span>
									<span class="ui-row-meta">{group.files.length}</span>
								</h3>
								{#if group.files.length === 0}
									<p class="git-none">{tg('git.group.empty')}</p>
								{:else}
									<!-- Decision 7: the rows keep the 4 px space of 3.1.0. -->
									<ul class="space-y-1">
										{#each group.files.slice(0, groupLimit) as row (row.file.path)}
											<li class="git-row" class:is-selected={selectedPath === row.file.path}>
												<span class="git-check">
													<input
														type="checkbox"
														class="ui-check"
														checked={row.staged}
														disabled={!mutable || busy || row.file.conflicted}
														aria-label={row.staged
															? tg('git.unstage', { path: row.file.path })
															: tg('git.stage', { path: row.file.path })}
														onchange={(event) =>
															void toggleStage(
																row.file,
																(event.currentTarget as HTMLInputElement).checked
															)}
													/>
												</span>
												<button
													type="button"
													class="git-row-button"
													title={row.file.originalPath
														? `${row.file.path} (${row.file.originalPath})`
														: row.file.path}
													onclick={() => void selectFile(row.file)}
												>
													<FileText aria-hidden="true" />
													<span class="git-path">
														{row.file.path}
														{#if row.file.originalPath}
															<span class="text-dim"> ({row.file.originalPath})</span>
														{/if}
													</span>
												</button>
												{#if row.partlyStaged}
													<span class="text-xs whitespace-nowrap text-dim">
														{tg('git.file.partlyStaged')}
													</span>
												{/if}
											</li>
										{/each}
									</ul>
								{/if}
							</section>
						{/each}
					</div>
					<section class="git-commit" aria-labelledby="git-commit-title">
						<div class="flex items-center gap-2">
							<h3 id="git-commit-title" class="flex-1 text-ui font-semibold">
								{tg('git.commit.title')}
							</h3>
							<span class="text-xs text-muted">{tg('git.commit.count', { n: commitCount })}</span>
						</div>
						<textarea
							class="ui-field git-message"
							rows="3"
							maxlength="2000"
							bind:value={commitMessage}
							placeholder={tg('git.commit.placeholder')}
							aria-label={tg('git.commit.message')}
							disabled={busy || !mutable}></textarea>
						<div class="flex flex-wrap items-center justify-end gap-2">
							{#if !mutable}
								<span class="min-w-0 flex-1 text-xs text-muted">{tg('git.readOnly')}</span>
							{/if}
							<button
								type="button"
								class="ui-btn ui-btn--primary git-commit-button"
								disabled={commitDisabled}
								onclick={() => void createCommit()}
							>
								{tg('git.commit.action')}
							</button>
						</div>
					</section>
				</div>
				<div class="git-diff-col">
					<section
						class="git-diff"
						aria-labelledby={selectedPath ? 'git-diff-title' : undefined}
						aria-label={selectedPath ? undefined : tg('git.selectFile')}
					>
						{#if !selectedPath}
							<p class="git-empty">{tg('git.selectFile')}</p>
						{:else}
							<div class="git-diff-head">
								<h3 id="git-diff-title" class="git-diff-title">
									{tg('git.diff', { path: selectedPath })}
								</h3>
								{#if selectedFile && !selectedFile.untracked}
									<div class="ui-seg">
										<button
											type="button"
											aria-pressed={!diffStaged}
											onclick={() => void setDiffMode(false)}
										>
											{tg('git.diff.worktree')}
										</button>
										<button
											type="button"
											aria-pressed={diffStaged}
											onclick={() => void setDiffMode(true)}
										>
											{tg('git.diff.staged')}
										</button>
									</div>
								{/if}
							</div>
							{#if diffLoading}
								<p role="status" class="git-empty">{tg('git.diff.loading')}</p>
							{:else if diffTooLarge}
								<p
									role="alert"
									data-testid="git-diff-too-large"
									class="git-note git-note--danger m-4"
								>
									{tg('git.diff.review.tooLarge')}
								</p>
							{:else if !diff}
								<p class="git-empty">{tg('git.diff.empty')}</p>
							{:else}
								<!-- The focusable list lets keyboard users scroll long diffs. -->
								<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
								<ol
									bind:this={diffList}
									class="git-lines"
									aria-label={tg('git.diff', { path: selectedPath })}
									tabindex="0"
								>
									{#each diffRows as line, index (index)}
										<li
											class:git-line--del={line.startsWith('-') && !line.startsWith('---')}
											class:git-line--add={line.startsWith('+') && !line.startsWith('+++')}
											class:git-line--meta={line.startsWith('@@') ||
												line.startsWith('---') ||
												line.startsWith('+++')}
										>
											{line || ' '}
										</li>
									{/each}
								</ol>
								{#if diffTruncated}
									<div class="git-review">
										<div class="flex flex-wrap items-center gap-2" data-testid="git-diff-review">
											<button
												type="button"
												class="ui-btn"
												data-testid="git-diff-first"
												aria-disabled={diffPageIndex === 0}
												onclick={() => goToDiffPage(0)}
											>
												{tg('git.diff.review.first')}
											</button>
											<button
												type="button"
												class="ui-btn"
												data-testid="git-diff-previous"
												aria-disabled={diffPageIndex === 0}
												onclick={() => goToDiffPage(diffPageIndex - 1)}
											>
												{tg('git.diff.review.previous')}
											</button>
											<button
												type="button"
												class="ui-btn"
												data-testid="git-diff-next"
												aria-disabled={diffOnLastPage}
												onclick={() => goToDiffPage(diffPageIndex + 1)}
											>
												{tg('git.diff.review.next')}
											</button>
											<button
												type="button"
												class="ui-btn"
												data-testid="git-diff-last"
												aria-disabled={diffOnLastPage}
												onclick={() => goToDiffPage(diffPageCount - 1, 'end')}
											>
												{tg('git.diff.review.last')}
											</button>
										</div>
										<p
											role="status"
											aria-live="polite"
											data-testid="git-diff-range"
											data-review-state={diffOnLastPage ? 'complete' : 'partial'}
											class="mt-2 text-xs text-muted"
										>
											{diffOnLastPage
												? tg('git.diff.review.complete', {
														start: diffStart + 1,
														end: diffEnd,
														total: diffLines.length,
														pages: diffPageCount
													})
												: tg('git.diff.review.partial', {
														start: diffStart + 1,
														end: diffEnd,
														total: diffLines.length,
														page: diffPageIndex + 1,
														pages: diffPageCount
													})}
										</p>
									</div>
								{/if}
							{/if}
						{/if}
					</section>
					<section class="git-log" aria-labelledby="git-log-title">
						<h3 id="git-log-title" class="git-log-title">{tg('git.log')}</h3>
						{#if log.length === 0}
							<p class="px-4 pb-2 text-ui text-muted">{tg('git.log.empty')}</p>
						{:else}
							<!-- The commit list scrolls on its own; keyboard users can focus it. -->
							<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
							<ol class="git-commits space-y-1" aria-labelledby="git-log-title" tabindex="0">
								{#each log as commit (commit.hash)}
									<li class="git-commit-row">
										<span class="font-mono text-xs text-dim">{commit.shortHash}</span>
										<span class="git-subject" title={commit.subject}>{commit.subject}</span>
										<span class="git-meta">
											{commit.author}
											{#if commit.timestamp}<span> {formatDate(commit.timestamp)}</span>{/if}
										</span>
									</li>
								{/each}
							</ol>
						{/if}
					</section>
				</div>
			</div>
		{/if}
	</div>
</div>

<style>
	/* Decision 5: Git changes stays a dialog. Its content takes the GitPage
	   frame of op/screens/desktop/_lib.jsx: a 64 header, a 420 file column with
	   the commit form at its foot, and the diff column. */
	.git-dialog {
		display: flex;
		flex-direction: column;
		width: min(1176px, 100%);
		height: min(92dvh, 860px);
		overflow: hidden;
		background: var(--color-page);
		color: var(--color-ink);
	}
	.git-head {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		min-height: 64px;
		padding: 8px 12px 8px 24px;
		border-bottom: 1px solid var(--color-line);
	}
	.git-title {
		overflow: hidden;
		font-size: var(--text-title);
		font-weight: 600;
		line-height: 1.25;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.git-branch {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 24px;
		padding: 0 8px;
		border-radius: var(--radius-control);
		background: var(--color-hover);
		font-size: 12px;
		white-space: nowrap;
	}
	.git-branch :global(svg) {
		width: 16px;
		height: 16px;
		color: var(--color-muted);
	}
	.git-bar {
		flex: none;
		padding: 8px 24px;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-chrome);
		font-size: var(--text-ui);
	}
	.git-bar--danger {
		background: var(--color-danger-tint);
		color: var(--color-danger);
	}
	.git-body {
		display: flex;
		flex: 1 1 auto;
		min-height: 0;
	}
	.git-files {
		display: flex;
		flex: none;
		flex-direction: column;
		width: 420px;
		min-height: 0;
		border-right: 1px solid var(--color-line);
	}
	.git-groups {
		display: flex;
		flex: 1 1 auto;
		flex-direction: column;
		gap: 1px;
		min-height: 0;
		padding: 12px;
		overflow-y: auto;
	}
	.git-note {
		margin-bottom: 8px;
		padding: 8px 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-surface);
		background: var(--color-chrome);
		font-size: var(--text-ui);
		line-height: 1.5;
	}
	.git-note--danger {
		border-color: var(--color-danger);
		background: var(--color-danger-tint);
		color: var(--color-danger);
	}
	.git-group-title {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 32px;
		padding: 0 8px;
		color: var(--color-dim);
		font-size: 12px;
		font-weight: 500;
	}
	.git-none {
		display: flex;
		align-items: center;
		min-height: 28px;
		padding-left: 8px;
		color: var(--color-dim);
		font-size: 12px;
	}
	.git-row {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		min-height: 36px;
		padding: 0 8px 0 4px;
		border-radius: var(--radius-control);
	}
	.git-row:hover {
		background: var(--color-hover);
	}
	.git-row.is-selected {
		background: var(--color-selected);
	}
	.git-check {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
	}
	.git-row-button {
		display: flex;
		flex: 1 1 auto;
		align-items: center;
		gap: 6px;
		min-width: 0;
		min-height: 32px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-control);
		background: transparent;
		color: var(--color-ink);
		font-size: var(--text-ui);
		text-align: start;
	}
	.git-row-button:focus-visible {
		outline-offset: 0;
	}
	.git-row-button :global(svg) {
		flex: none;
		width: 16px;
		height: 16px;
		color: var(--color-muted);
	}
	.git-row.is-selected .git-row-button {
		font-weight: 500;
	}
	.git-row.is-selected .git-row-button :global(svg) {
		color: var(--color-ink);
	}
	.git-path {
		overflow: hidden;
		min-width: 0;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.git-commit {
		display: flex;
		flex: none;
		flex-direction: column;
		gap: 8px;
		padding: 12px;
		border-top: 1px solid var(--color-line);
		background: var(--color-chrome);
	}
	.git-message {
		height: 72px;
		padding: 10px;
		resize: none;
	}
	/* Primary button: 136 in the frame, wider when a label needs it. */
	.git-commit-button {
		min-width: 136px;
	}
	.git-diff-col {
		display: flex;
		flex: 1 1 auto;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
	}
	.git-diff {
		display: flex;
		flex: 1 1 auto;
		flex-direction: column;
		min-height: 0;
	}
	.git-diff-head {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		min-height: 48px;
		padding: 4px 16px;
		border-bottom: 1px solid var(--color-line);
	}
	.git-diff-title {
		flex: 1 1 auto;
		min-width: 0;
		font-size: var(--text-ui);
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.git-empty {
		padding: 24px 16px 0;
		color: var(--color-muted);
		font-size: var(--text-ui);
	}
	/* One <ol> with one <li> per line, and its own scroll container
	   (e2e/git-diff.spec.ts reads its scrollTop). */
	.git-lines {
		flex: 1 1 auto;
		min-height: 120px;
		margin: 0;
		padding: 8px 0;
		overflow: auto;
		font-family: var(--font-mono);
		font-size: var(--text-ui);
		line-height: 24px;
		list-style: none;
	}
	.git-lines:focus-visible {
		outline-offset: -2px;
	}
	.git-lines li {
		min-height: 24px;
		padding: 0 16px;
		overflow-wrap: anywhere;
		white-space: pre-wrap;
	}
	.git-lines li.git-line--add {
		background: var(--color-accent-tint);
	}
	.git-lines li.git-line--del {
		background: var(--color-danger-tint);
		color: var(--color-danger);
	}
	.git-lines li.git-line--meta {
		color: var(--color-dim);
	}
	/* A short window (for example 992x593 on a 1024x768 screen) left the list
	   about 242 px for 24 px rows: nine rows, so a diff opened with its first
	   change below the fold. 3.1.0 used 20 px rows there. Below 700 px of height
	   the rows go back to 20 px, so the list shows about twelve rows again. */
	@media (max-height: 699.98px) {
		.git-lines {
			padding: 4px 0;
			line-height: 20px;
		}
		.git-lines li {
			min-height: 20px;
		}
	}
	.git-review {
		flex: none;
		padding: 8px 16px;
		border-top: 1px solid var(--color-line);
	}
	.git-log {
		display: flex;
		flex: none;
		flex-direction: column;
		max-height: 40%;
		padding-bottom: 8px;
		border-top: 1px solid var(--color-line);
	}
	.git-log-title {
		display: flex;
		flex: none;
		align-items: center;
		min-height: 36px;
		padding: 0 16px;
		font-size: var(--text-ui);
		font-weight: 600;
	}
	.git-commits {
		min-height: 0;
		margin: 0;
		padding: 0;
		overflow-y: auto;
		list-style: none;
	}
	.git-commits:focus-visible {
		outline-offset: -2px;
	}
	.git-commit-row {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 32px;
		padding: 0 16px;
	}
	.git-subject {
		flex: 1 1 auto;
		min-width: 0;
		overflow: hidden;
		font-size: var(--text-ui);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.git-meta {
		flex: none;
		color: var(--color-dim);
		font-size: 12px;
		white-space: nowrap;
	}
	/* A narrow window stacks the two columns and scrolls the body. */
	@media (max-width: 899.98px) {
		.git-body {
			flex-direction: column;
			overflow-y: auto;
		}
		.git-files {
			width: auto;
			border-right: 0;
			border-bottom: 1px solid var(--color-line);
		}
		.git-groups {
			overflow: visible;
		}
		.git-diff-col,
		.git-diff {
			flex: none;
		}
		.git-lines {
			flex: none;
			max-height: 50dvh;
		}
		.git-log {
			max-height: none;
		}
	}
</style>
