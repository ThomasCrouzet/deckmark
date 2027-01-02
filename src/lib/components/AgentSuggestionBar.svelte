<script lang="ts">
	// The inline suggestion bar of the live collaboration link (issue #976,
	// docs/CONNECT-YOUR-AGENT.md). At the Suggest level an agent edit waits
	// here with Accept and Reject. The bar always shows the full current text
	// and the full new text, because the document view cannot show each change
	// in place (issue #1031). Accept applies the change as one undo step;
	// Reject discards it. A suggestion whose base hash no longer matches is
	// marked stale and cannot be applied. The visually hidden live region
	// announces every agent event.
	import {
		agentEditState,
		acceptSuggestion,
		rejectSuggestion
	} from '#lib/agent/editor-transactions.svelte.js';
	import { agentText as td } from '#lib/agent/mark-labels.js';
	import type { AgentMessageKey } from '#lib/i18n/messages/agent-en.js';
	import {
		Check,
		ChevronLeft,
		ChevronRight,
		Crosshair,
		X,
		AlertTriangle,
		Bot
	} from '@lucide/svelte';
	import { tick } from 'svelte';
	import AgentChanges from './AgentChanges.svelte';

	const pending = $derived(agentEditState.suggestions.filter((s) => s.status === 'pending'));
	const stale = $derived(agentEditState.suggestions.filter((s) => s.status === 'stale'));
	let selectedId = $state('');
	const index = $derived(
		Math.max(
			0,
			pending.findIndex((s) => s.id === selectedId)
		)
	);
	const current = $derived(pending[index] ?? null);

	let bar = $state<HTMLElement | null>(null);
	let changes = $state<AgentChanges | null>(null);
	let inPlace = $state(true);

	function step(delta: number): void {
		selectedId = pending[(index + delta + pending.length) % pending.length]?.id ?? '';
	}

	async function decide(accept: boolean): Promise<void> {
		if (!current) return;
		const focused = !!bar?.contains(document.activeElement);
		if (accept) await acceptSuggestion(current.id);
		else rejectSuggestion(current.id);
		await tick();
		// The focused button stays for the next suggestion. Without one, the
		// focus goes back to the document.
		if (focused && !pending.length)
			document
				.querySelector<HTMLElement>('.cm-content, .ProseMirror, .mdsh-preview')
				?.focus({ preventScroll: true });
	}
</script>

<p class="sr-only" aria-live="polite" data-testid="agent-live-region">
	{agentEditState.announcement ||
		(agentEditState.announcementKey ? td(agentEditState.announcementKey as AgentMessageKey) : '')}
</p>

<AgentChanges bind:this={changes} bind:inPlace suggestion={current} />

{#if current}
	<div
		class="agent-suggestion-bar"
		role="region"
		aria-label={td('agent.suggestionLabel', {
			action: current.action,
			document: current.documentName
		})}
		data-testid="agent-suggestion-bar"
		bind:this={bar}
	>
		<div class="agent-suggestion-row">
			<Bot size={16} aria-hidden="true" />
			<span class="agent-suggestion-text">
				{td('agent.suggestionLabel', { action: current.action, document: current.documentName })}
			</span>
			{#if pending.length > 1}
				<button
					type="button"
					class="ui-icon-btn"
					aria-label={td('agent.previousSuggestion')}
					title={td('agent.previousSuggestion')}
					data-testid="agent-suggestion-previous"
					onclick={() => step(-1)}
				>
					<ChevronLeft size={16} aria-hidden="true" />
				</button>
				<span class="agent-suggestion-count" role="status" data-testid="agent-suggestion-position">
					{td('agent.suggestionPosition', { n: index + 1, count: pending.length })}
				</span>
				<button
					type="button"
					class="ui-icon-btn"
					aria-label={td('agent.nextSuggestion')}
					title={td('agent.nextSuggestion')}
					data-testid="agent-suggestion-next"
					onclick={() => step(1)}
				>
					<ChevronRight size={16} aria-hidden="true" />
				</button>
			{/if}
		</div>
		<div class="agent-suggestion-change">
			{#if current.before}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div
					class="agent-suggestion-side"
					role="group"
					tabindex="0"
					aria-label={td('agent.currentText')}
					data-testid="agent-suggestion-before"
				>
					<span class="agent-suggestion-heading">{td('agent.currentText')}</span>
					<del>{current.before}</del>
				</div>
			{/if}
			{#if current.after}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div
					class="agent-suggestion-side"
					role="group"
					tabindex="0"
					aria-label={td('agent.newText')}
					data-testid="agent-suggestion-after"
				>
					<span class="agent-suggestion-heading">{td('agent.newText')}</span>
					<ins>{current.after}</ins>
				</div>
			{/if}
		</div>
		{#if !inPlace}
			<p class="agent-suggestion-place" data-testid="agent-suggestion-place">
				{td('agent.notInView')}
			</p>
		{/if}
		<div class="agent-suggestion-row agent-suggestion-actions">
			<button
				type="button"
				class="ui-btn ui-btn--ghost"
				data-testid="agent-suggestion-show"
				onclick={() => void changes?.revealSuggestion()}
			>
				<Crosshair size={14} aria-hidden="true" />
				{td('agent.showSuggestion')}
			</button>
			<button
				type="button"
				class="ui-btn"
				data-testid="agent-suggestion-reject"
				onclick={() => void decide(false)}
			>
				<X size={14} aria-hidden="true" />
				{td('agent.rejectSuggestion')}
			</button>
			<button
				type="button"
				class="ui-btn ui-btn--primary"
				data-testid="agent-suggestion-accept"
				onclick={() => void decide(true)}
			>
				<Check size={14} aria-hidden="true" />
				{td('agent.acceptSuggestion')}
			</button>
		</div>
	</div>
{/if}

{#each stale as entry (entry.id)}
	<div
		class="agent-suggestion-bar agent-suggestion-stale"
		role="alert"
		data-testid="agent-suggestion-stale"
	>
		<div class="agent-suggestion-row">
			<AlertTriangle size={16} aria-hidden="true" />
			<span class="agent-suggestion-text">{td('agent.suggestionStale')}</span>
			<button
				type="button"
				class="ui-icon-btn"
				aria-label={td('agent.closeStale')}
				title={td('agent.closeStale')}
				onclick={() => rejectSuggestion(entry.id)}
			>
				<X size={14} aria-hidden="true" />
			</button>
		</div>
	</div>
{/each}

<style>
	.agent-suggestion-bar {
		display: grid;
		gap: 8px;
		/* The document stays visible in a small window. */
		max-height: 50vh;
		overflow: auto;
		padding: 8px 12px;
		background: var(--color-raised);
		border: 1px solid var(--color-edge);
		border-radius: 6px;
		font-size: 13px;
		color: var(--color-ink);
	}
	.agent-suggestion-row {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}
	.agent-suggestion-actions {
		flex-wrap: wrap;
		justify-content: flex-end;
	}
	.agent-suggestion-text {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.agent-suggestion-count {
		font-size: 12px;
		color: var(--color-muted);
	}
	.agent-suggestion-change {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
		gap: 8px;
	}
	.agent-suggestion-side {
		max-height: min(18vh, 200px);
		overflow: auto;
		padding: 6px 8px;
		border: 1px solid var(--color-line);
		border-radius: 4px;
		background: var(--color-page);
	}
	.agent-suggestion-side:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	.agent-suggestion-heading {
		display: block;
		font-size: 12px;
		color: var(--color-muted);
	}
	.agent-suggestion-side :is(del, ins) {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.agent-suggestion-side del {
		text-decoration-color: var(--color-danger);
	}
	.agent-suggestion-side ins {
		text-decoration-color: var(--color-success);
	}
	.agent-suggestion-place {
		margin: 0;
		font-size: 12px;
		color: var(--color-muted);
	}
	.agent-suggestion-stale {
		border-color: var(--color-warning);
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}
</style>
