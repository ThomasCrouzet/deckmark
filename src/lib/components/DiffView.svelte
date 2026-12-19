<script lang="ts">
	import { lineDiff, type DiffLine } from '#lib/diff.js';
	import { t, type MessageKey } from '#lib/i18n/index.js';

	interface Props {
		before: string;
		after: string;
		beforeLabel?: string;
		afterLabel?: string;
		ariaLabel?: string;
		maxHeight?: string;
	}

	let { before, after, beforeLabel, afterLabel, ariaLabel, maxHeight = '28rem' }: Props = $props();

	const result = $derived(lineDiff(before, after));
	const labelBefore = $derived(beforeLabel ?? t('diff.before'));
	const labelAfter = $derived(afterLabel ?? t('diff.after'));
	const regionLabel = $derived(ariaLabel ?? `${labelBefore}, ${labelAfter}`);

	function message(key: MessageKey, params?: Record<string, string | number>): string {
		return t(key, params);
	}

	function lineLabel(line: DiffLine): string {
		if (line.kind === 'skip') {
			return message('diff.omitted', {
				old: line.omittedOldLines,
				next: line.omittedNewLines
			});
		}
		const number = line.kind === 'add' ? line.newLine : line.oldLine;
		const key =
			line.kind === 'add'
				? 'diff.added'
				: line.kind === 'remove'
					? 'diff.removed'
					: 'diff.unchanged';
		const label = message(key, { line: number ?? '' });
		return line.textTruncated
			? `${label}. ${message('diff.lineTruncated', { line: number ?? '' })}`
			: label;
	}
</script>

<section class="diff-view" aria-label={regionLabel}>
	<div class="diff-head">
		<span class="diff-before">{labelBefore}</span>
		<span class="diff-after">{labelAfter}</span>
		<span class="diff-summary" role="status" aria-live="polite">
			{result.added === 0 && result.removed === 0
				? message('diff.noChanges')
				: message('diff.summary', { added: result.added, removed: result.removed })}
		</span>
	</div>
	{#if result.approximate}
		<p class="diff-note" role="status">
			{message('diff.approximate')}
		</p>
	{/if}
	<!-- The focusable list lets keyboard users scroll long diffs. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<ol style:max-height={maxHeight} aria-label={regionLabel} tabindex="0">
		{#each result.lines as line, index (`${line.kind}:${line.oldLine}:${line.newLine}:${index}`)}
			<li
				class="diff-line"
				class:diff-remove={line.kind === 'remove'}
				class:diff-add={line.kind === 'add'}
				class:diff-quiet={line.kind === 'equal' || line.kind === 'skip'}
				data-diff-kind={line.kind}
				aria-label={lineLabel(line)}
			>
				<span class="diff-num" aria-hidden="true">{line.oldLine ?? ''}</span>
				<span class="diff-num" aria-hidden="true">{line.newLine ?? ''}</span>
				<span class="diff-sign" aria-hidden="true">
					{line.kind === 'add'
						? '+'
						: line.kind === 'remove'
							? '-'
							: line.kind === 'skip'
								? '...'
								: ' '}
				</span>
				<span class="diff-text" aria-hidden="true">
					{line.kind === 'skip'
						? message('diff.omitted', {
								old: line.omittedOldLines,
								next: line.omittedNewLines
							})
						: line.text || ' '}
				</span>
			</li>
		{/each}
	</ol>
</section>

<style>
	/* DeckMark 4 line comparison (op/screens/panels/_lib.jsx DiffBox): radius 8,
	   Raised, 1 px Line; a 36 px Chrome header with the two labels (Danger,
	   Success) and the summary; rows of at least 26 px with AccentTint (added)
	   and DangerTint (removed); 36, 36 and 28 px number and sign columns; text
	   13 / 150 % that wraps. The line numbers are product information and stay
	   on every form factor. */
	.diff-view {
		min-height: 0;
		overflow: hidden;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-surface);
		background: var(--color-raised);
	}
	.diff-head {
		display: flex;
		min-height: 36px;
		flex-wrap: wrap;
		align-items: center;
		column-gap: 12px;
		row-gap: 2px;
		padding: 6px 12px;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-chrome);
		font-size: 12px;
		line-height: 1.4;
	}
	.diff-before {
		color: var(--color-danger);
		font-weight: 500;
	}
	.diff-after {
		color: var(--color-success);
		font-weight: 500;
	}
	.diff-summary {
		margin-left: auto;
		color: var(--color-muted);
	}
	.diff-note {
		margin: 0;
		padding: 6px 12px;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-chrome);
		color: var(--color-muted);
		font-size: 12px;
	}
	ol {
		margin: 0;
		padding: 4px 0;
		overflow: auto;
		list-style: none;
		background: var(--color-raised);
	}
	ol:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
	.diff-line {
		display: grid;
		grid-template-columns: 36px 36px 28px minmax(0, 1fr);
		align-items: start;
		min-height: 26px;
		color: var(--color-ink);
	}
	.diff-remove {
		background: var(--color-danger-tint);
	}
	.diff-add {
		background: var(--color-accent-tint);
	}
	.diff-num,
	.diff-sign {
		padding-top: 4px;
		font-family: var(--font-mono);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
		line-height: 1.4;
		user-select: none;
	}
	.diff-num {
		color: var(--color-dim);
		text-align: right;
	}
	.diff-sign {
		text-align: center;
	}
	.diff-remove .diff-sign {
		color: var(--color-danger);
	}
	.diff-text {
		padding: 3px 12px 3px 0;
		font-size: 13px;
		line-height: 1.5;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.diff-quiet .diff-text {
		color: var(--color-dim);
	}

	/* Tablet (op/screens/tablet/history-diff.jsx): 15 px text, removed text
	   struck through. Phone (op/screens/phone/history-diff.jsx): mono 14 text,
	   a 44 px header with 14 px labels on the panel color. The number columns
	   narrow so the text keeps its width. */
	:global(:root[data-touch-capable='true']) .diff-text {
		padding-block: 4px;
		font-size: 15px;
	}
	:global(:root[data-touch-capable='true']) .diff-remove .diff-text {
		text-decoration: line-through;
	}
	@media (max-width: 599.98px) {
		.diff-line {
			grid-template-columns: 28px 28px 20px minmax(0, 1fr);
		}
		:global(:root[data-touch-capable='true']) .diff-head {
			min-height: 44px;
			padding: 6px 16px;
			background: transparent;
			font-size: 13px;
		}
		:global(:root[data-touch-capable='true']) .diff-before,
		:global(:root[data-touch-capable='true']) .diff-after {
			font-size: 14px;
		}
		:global(:root[data-touch-capable='true']) .diff-before {
			color: var(--color-ink);
		}
		:global(:root[data-touch-capable='true']) .diff-after {
			color: var(--color-muted);
		}
		:global(:root[data-touch-capable='true']) .diff-summary {
			color: var(--color-dim);
		}
		:global(:root[data-touch-capable='true']) .diff-num,
		:global(:root[data-touch-capable='true']) .diff-sign {
			font-size: 12px;
			padding-top: 6px;
		}
		:global(:root[data-touch-capable='true']) .diff-text {
			font-family: var(--font-mono);
			font-size: 14px;
		}
		:global(:root[data-touch-capable='true']) .diff-remove .diff-text {
			text-decoration: none;
		}
	}
</style>
