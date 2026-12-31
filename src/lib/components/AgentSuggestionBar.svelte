<script lang="ts">
	// The inline suggestion bar of the live collaboration link (issue #976,
	// agent-protocol.md section 4). At the Suggest level an agent edit waits
	// here with Accept and Reject. Accept applies the change as one attributed
	// editor transaction (one undo step); Reject discards it. A suggestion
	// whose base hash no longer matches is marked stale and cannot be applied.
	// The bar is keyboard reachable (Tab to the buttons, Enter or Space to
	// activate) and the buttons carry aria labels for screen readers. The
	// visually hidden live region announces every agent event.
	import { i18n } from '#lib/i18n/index.js';
	import { agentEn, type AgentMessageKey } from '#lib/i18n/messages/agent-en.js';
	import { agentFr } from '#lib/i18n/messages/agent-fr.js';
	import {
		agentEditState,
		acceptSuggestion,
		rejectSuggestion,
		type AgentSuggestion
	} from '#lib/agent/editor-transactions.svelte.js';
	import { Check, X, AlertTriangle, Bot } from '@lucide/svelte';

	const messages: Record<string, Record<string, string>> = { en: agentEn, fr: agentFr };
	function td(key: AgentMessageKey, params?: Record<string, string | number>): string {
		const template = messages[i18n.locale]?.[key] ?? agentEn[key] ?? key;
		return template.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`));
	}

	const pending = $derived(
		agentEditState.suggestions.filter((s: AgentSuggestion) => s.status === 'pending')
	);
	const current = $derived(pending[0] ?? null);

	function accept() {
		if (current) void acceptSuggestion(current.id);
	}

	function reject() {
		if (current) rejectSuggestion(current.id);
	}
</script>

<p class="sr-only" aria-live="polite" data-testid="agent-live-region">
	{agentEditState.announcementKey ? td(agentEditState.announcementKey as AgentMessageKey) : ''}
</p>

{#if current}
	<div
		class="agent-suggestion-bar"
		role="region"
		aria-label={td('agent.suggestionLabel', {
			action: current.action,
			document: current.documentName
		})}
		data-testid="agent-suggestion-bar"
	>
		<Bot size={16} aria-hidden="true" />
		<span class="agent-suggestion-text">
			{td('agent.suggestionLabel', { action: current.action, document: current.documentName })}
		</span>
		{#if pending.length > 1}
			<span class="agent-suggestion-count">
				{td('agent.suggestionsPending', { count: pending.length })}
			</span>
		{/if}
		<button
			type="button"
			class="agent-suggestion-accept"
			aria-label={td('agent.acceptSuggestion')}
			data-testid="agent-suggestion-accept"
			onclick={accept}
		>
			<Check size={14} aria-hidden="true" />
			{td('agent.acceptSuggestion')}
		</button>
		<button
			type="button"
			class="agent-suggestion-reject"
			aria-label={td('agent.rejectSuggestion')}
			data-testid="agent-suggestion-reject"
			onclick={reject}
		>
			<X size={14} aria-hidden="true" />
			{td('agent.rejectSuggestion')}
		</button>
	</div>
{/if}

{#each agentEditState.suggestions.filter((s: AgentSuggestion) => s.status === 'stale') as stale (stale.id)}
	<div
		class="agent-suggestion-bar agent-suggestion-stale"
		role="alert"
		data-testid="agent-suggestion-stale"
	>
		<AlertTriangle size={16} aria-hidden="true" />
		<span>{td('agent.suggestionStale')}</span>
		<button
			type="button"
			aria-label={td('agent.rejectSuggestion')}
			onclick={() => rejectSuggestion(stale.id)}
		>
			<X size={14} aria-hidden="true" />
		</button>
	</div>
{/each}

<style>
	.agent-suggestion-bar {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 12px;
		background: var(--mds-bg-raised, #1e1e2e);
		border: 1px solid var(--mds-border, #313244);
		border-radius: 6px;
		font-size: 13px;
		color: var(--mds-fg, #cdd6f4);
	}
	.agent-suggestion-text {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.agent-suggestion-count {
		font-size: 12px;
		opacity: 0.7;
	}
	.agent-suggestion-accept,
	.agent-suggestion-reject {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 4px 10px;
		border: 1px solid var(--mds-border, #313244);
		border-radius: 4px;
		background: transparent;
		color: inherit;
		font-size: 12px;
		cursor: pointer;
		min-height: 28px;
	}
	.agent-suggestion-accept:hover {
		background: var(--mds-accent, #89b4fa);
		color: var(--mds-bg, #1e1e2e);
	}
	.agent-suggestion-reject:hover {
		background: var(--mds-error, #f38ba8);
		color: var(--mds-bg, #1e1e2e);
	}
	.agent-suggestion-accept:focus-visible,
	.agent-suggestion-reject:focus-visible {
		outline: 2px solid var(--mds-accent, #89b4fa);
		outline-offset: 2px;
	}
	.agent-suggestion-stale {
		border-color: var(--mds-warning, #f9e2af);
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
