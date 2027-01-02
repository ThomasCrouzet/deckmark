<script lang="ts">
	// The consent dialog of the first connection. The MCP server writes a
	// pending request when a client without consent calls a tool; this dialog
	// shows it (event `agent-consent-request`, with the `agent_pending` poll
	// as the fallback) and asks the user. The agent has no path to this
	// dialog: only the user resolves it.
	//
	// The protocol consent request: the request identity
	// is the requestId, so a refused client prompts again on its next call
	// and the Agents panel stays the way back. Refuse carries the initial
	// focus; the permissive button is never the default. A failed resolve is
	// reported, never swallowed.
	import { onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { i18n } from '#lib/i18n/index.js';
	import { interpolate } from '#lib/i18n/locale.js';
	import { agentEn, type AgentMessageKey } from '#lib/i18n/messages/agent-en.js';
	import { agentFr } from '#lib/i18n/messages/agent-fr.js';
	import { agentPanel, type AgentPendingRequest } from '#lib/agent/panel.js';
	import { isDesktop } from '#lib/desktop.js';
	import { focusTrap } from '#lib/a11y/focusTrap.js';
	import { reportError } from '#lib/report.js';
	import { Bot } from '@lucide/svelte';

	const messages: Record<string, Record<string, string>> = { en: agentEn, fr: agentFr };
	function td(key: AgentMessageKey, params?: Record<string, string | number>): string {
		const template = messages[i18n.locale]?.[key] ?? agentEn[key] ?? key;
		return interpolate(template, params, i18n.locale);
	}

	const POLL_MS = 2000;
	let request = $state<AgentPendingRequest | null>(null);
	let level = $state<'read' | 'suggest' | 'collaborate'>('suggest');
	let dialogEl = $state<HTMLDivElement | null>(null);
	let refuseBtn = $state<HTMLButtonElement | null>(null);
	// The identities of the requests already shown, keyed by requestId: a new
	// call from a refused client is a new request (docs/MCP.md, Levels and consent).
	let seen = new SvelteSet<string>();

	// The displayed text is capped and stripped of control and bidi
	// characters, so a hostile client name cannot spoof the dialog text. The
	// raw name stays in the request for the resolve, which binds the consent
	// record to the name the client presented.
	function capped(text: string, max: number): string {
		return [...text]
			.filter((character) => {
				const code = character.codePointAt(0) ?? 0;
				const control = code < 0x20 || (code >= 0x7f && code <= 0x9f);
				const bidi =
					(code >= 0x202a && code <= 0x202e) ||
					(code >= 0x2066 && code <= 0x2069) ||
					code === 0x200e ||
					code === 0x200f;
				return !control && !bidi;
			})
			.slice(0, max)
			.join('');
	}

	function show(next: AgentPendingRequest) {
		if (seen.has(next.requestId)) return;
		seen.add(next.requestId);
		request = next;
		level = 'suggest';
	}

	async function poll() {
		if (!isDesktop()) return;
		try {
			const result = await agentPanel.getPending();
			const next = result.requests.find((entry) => !seen.has(entry.requestId));
			if (next) show(next);
		} catch {
			// The bridge is unavailable outside the desktop shell.
		}
	}

	onMount(() => {
		if (!isDesktop()) return;
		void poll();
		const timer = setInterval(() => void poll(), POLL_MS);
		// The event is the immediate path; the poll above is the fallback
		// (docs/MCP.md, Levels and consent lists both).
		let unlisten: (() => void) | undefined;
		void import('@tauri-apps/api/event').then(({ listen }) =>
			listen<AgentPendingRequest>('agent-consent-request', (event) => show(event.payload)).then(
				(stop) => {
					unlisten = stop;
				}
			)
		);
		return () => {
			clearInterval(timer);
			unlisten?.();
		};
	});

	// Refuse carries the initial focus: the permissive
	// button is never the default. The focus trap keeps an explicit descendant
	// focus, so this wins over its first-tabbable rule.
	$effect(() => {
		if (request && refuseBtn) refuseBtn.focus({ preventScroll: true });
	});

	function resolve(allow: boolean) {
		const current = request;
		request = null;
		if (!current) return;
		void agentPanel
			.resolvePending(current.requestId, current.client, level, allow)
			.catch((error: unknown) => {
				// A failed resolve is reported, never swallowed (repository rule).
				reportError('agent consent resolve', error, {
					notifyUser: td('agent.resolveFailed')
				});
			});
	}
</script>

{#if request}
	<div class="agent-consent-backdrop" role="presentation" data-testid="agent-consent-backdrop">
		<div
			bind:this={dialogEl}
			use:focusTrap
			class="agent-consent"
			role="dialog"
			aria-modal="true"
			aria-labelledby="agent-consent-title"
			aria-describedby="agent-consent-hint"
			data-testid="agent-consent-dialog"
		>
			<h2 id="agent-consent-title" class="agent-consent-title">
				<Bot size={18} aria-hidden="true" />
				{td('agent.consentTitle', { client: capped(request.client, 64) })}
			</h2>
			<p id="agent-consent-hint" class="agent-consent-hint">{td('agent.consentHint')}</p>
			{#if request.binary}
				<p class="agent-consent-note" data-testid="agent-consent-origin">
					{td('agent.consentOrigin', {
						binary: capped(request.binary, 128),
						time: new Date((request.at ?? 0) * 1000).toLocaleString()
					})}
				</p>
			{/if}
			<label class="agent-consent-level">
				<span>{td('agent.level')}</span>
				<select bind:value={level} class="ui-select" data-testid="agent-consent-level">
					<option value="read">{td('agent.levelRead')}</option>
					<option value="suggest">{td('agent.levelSuggest')}</option>
					<option value="collaborate">{td('agent.levelCollaborate')}</option>
				</select>
			</label>
			<p class="agent-consent-note">{td('agent.alwaysConfirm')}</p>
			<div class="agent-consent-actions">
				<button
					bind:this={refuseBtn}
					type="button"
					class="ui-btn"
					onclick={() => resolve(false)}
					data-testid="agent-consent-refuse"
				>
					{td('agent.refuseButton')}
				</button>
				<button
					type="button"
					class="ui-btn ui-btn--primary"
					onclick={() => resolve(true)}
					data-testid="agent-consent-allow"
				>
					{td('agent.allowButton')}
				</button>
			</div>
		</div>
	</div>
{/if}

<style>
	.agent-consent-backdrop {
		position: fixed;
		inset: 0;
		z-index: var(--z-prompt);
		display: grid;
		place-items: center;
		background: rgba(0, 0, 0, 0.55);
	}
	.agent-consent {
		width: min(28rem, calc(100vw - 2rem));
		padding: 1.25rem;
		border-radius: 10px;
		background: var(--mdsh-surface, #16181d);
		color: var(--mdsh-text, #e8e8e8);
		box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
	}
	.agent-consent-title {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-size: 1.05rem;
		margin: 0 0 0.5rem;
	}
	.agent-consent-hint,
	.agent-consent-note {
		font-size: 0.85rem;
		line-height: 1.45;
		margin: 0.25rem 0;
	}
	.agent-consent-level {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0.75rem 0;
		font-size: 0.9rem;
	}
	.agent-consent-actions {
		display: flex;
		justify-content: flex-end;
		gap: 0.5rem;
		margin-top: 1rem;
	}
</style>
