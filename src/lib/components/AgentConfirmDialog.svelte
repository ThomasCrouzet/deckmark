<script lang="ts">
	// The in-app confirmation of an always-confirmed agent action (issues
	// #975 and #976, docs/MCP.md, Levels and consent).
	//
	// The Rust server drives the round trip and emits `agent-confirmation`;
	// the bridge stores the request (confirmations.svelte.ts). The dialog
	// names the client, the action and the summary, and answers with the
	// command `agent_confirmation_answer`. Refuse carries the initial focus:
	// the permissive button is never the default.
	// Escape refuses. An unanswered request times out at expiresAt; a timeout
	// is a refusal. The focus trap returns focus when the dialog closes.
	import { onMount } from 'svelte';
	import { i18n } from '#lib/i18n/index.js';
	import { interpolate } from '#lib/i18n/locale.js';
	import { agentEn, type AgentMessageKey } from '#lib/i18n/messages/agent-en.js';
	import { agentFr } from '#lib/i18n/messages/agent-fr.js';
	import {
		answerAgentConfirmation,
		expireAgentConfirmations,
		pendingConfirmation
	} from '#lib/agent/confirmations.svelte.js';
	import { focusTrap } from '#lib/a11y/focusTrap.js';
	import { Bot } from '@lucide/svelte';

	const messages: Record<string, Record<string, string>> = { en: agentEn, fr: agentFr };
	function td(key: AgentMessageKey, params?: Record<string, string | number>): string {
		const template = messages[i18n.locale]?.[key] ?? agentEn[key] ?? key;
		return interpolate(template, params, i18n.locale);
	}

	const request = $derived(pendingConfirmation());
	let refuseBtn = $state<HTMLButtonElement | null>(null);
	let nowSeconds = $state(Math.floor(Date.now() / 1000));

	onMount(() => {
		const timer = setInterval(() => {
			nowSeconds = Math.floor(Date.now() / 1000);
			expireAgentConfirmations(nowSeconds);
		}, 1000);
		return () => clearInterval(timer);
	});

	// Refuse carries the initial focus. The focus trap
	// keeps an explicit descendant focus, so this wins over its rule.
	$effect(() => {
		if (request && refuseBtn) refuseBtn.focus({ preventScroll: true });
	});

	const secondsLeft = $derived(request ? Math.max(0, request.expiresAt - nowSeconds) : 0);

	function answer(allow: boolean) {
		if (!request) return;
		void answerAgentConfirmation(request.requestId, allow ? 'approved' : 'refused').catch(() => {});
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && request) {
			event.preventDefault();
			answer(false);
		}
	}
</script>

{#if request}
	<div class="agent-confirm-backdrop" role="presentation" data-testid="agent-confirm-backdrop">
		<div
			use:focusTrap
			class="agent-confirm"
			role="alertdialog"
			aria-modal="true"
			tabindex="-1"
			aria-labelledby="agent-confirm-title"
			aria-describedby="agent-confirm-hint"
			data-testid="agent-confirm-dialog"
			onkeydown={onKeydown}
		>
			<h2 id="agent-confirm-title" class="agent-confirm-title">
				<Bot size={18} aria-hidden="true" />
				{td('agent.confirmTitle', { client: request.client, action: request.action })}
			</h2>
			<p id="agent-confirm-hint" class="agent-confirm-hint">{td('agent.confirmHint')}</p>
			<p class="agent-confirm-detail" data-testid="agent-confirm-summary">{request.summary}</p>
			<div class="agent-confirm-actions">
				<button
					bind:this={refuseBtn}
					type="button"
					class="ui-btn"
					onclick={() => answer(false)}
					data-testid="agent-confirm-refuse"
				>
					{td('agent.confirmRefuse')}
				</button>
				<button
					type="button"
					class="ui-btn ui-btn--primary"
					onclick={() => answer(true)}
					data-testid="agent-confirm-allow"
				>
					{td('agent.confirmAllow')}
				</button>
			</div>
			<p class="agent-confirm-timeout" role="status" data-testid="agent-confirm-countdown">
				{td('agent.confirmTimeoutHint', { seconds: secondsLeft })}
			</p>
		</div>
	</div>
{/if}

<style>
	.agent-confirm-backdrop {
		position: fixed;
		inset: 0;
		z-index: var(--z-prompt);
		display: grid;
		place-items: center;
		background: rgba(0, 0, 0, 0.55);
	}
	.agent-confirm {
		width: min(28rem, calc(100vw - 2rem));
		padding: 1.25rem;
		border-radius: 10px;
		background: var(--mdsh-surface, #16181d);
		color: var(--mdsh-text, #e8e8e8);
		box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
	}
	.agent-confirm-title {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-size: 1.05rem;
		margin: 0 0 0.5rem;
	}
	.agent-confirm-hint,
	.agent-confirm-detail,
	.agent-confirm-timeout {
		font-size: 0.85rem;
		line-height: 1.45;
		margin: 0.25rem 0;
	}
	.agent-confirm-detail {
		padding: 0.5rem;
		border-radius: 6px;
		background: var(--mdsh-surface-2, rgba(127, 127, 127, 0.12));
		word-break: break-word;
	}
	.agent-confirm-actions {
		display: flex;
		justify-content: flex-start;
		gap: 0.5rem;
		margin-top: 1rem;
	}
	.agent-confirm-timeout {
		opacity: 0.7;
		font-size: 0.75rem;
	}
</style>
