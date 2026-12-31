<script lang="ts">
	// The Stop button of the live collaboration link (issue #976,
	// docs/AGENT-THREAT-MODEL.md, Stop row). It sits in the status bar area while an
	// agent session is active. One click refuses the calls that did not start
	// and rejects every queued call: the local state rejects the pending
	// suggestions and the native command agent_stop sets the server flag, so
	// every new call answers stopped. A call already running can still take
	// effect; its answer says that the outcome is unknown. The button is
	// keyboard reachable and carries an aria label for screen readers.
	import { i18n } from '#lib/i18n/index.js';
	import { agentEn, type AgentMessageKey } from '#lib/i18n/messages/agent-en.js';
	import { agentFr } from '#lib/i18n/messages/agent-fr.js';
	import {
		agentEditState,
		rejectQueuedAgentCalls,
		resumeAgentCalls
	} from '#lib/agent/editor-transactions.svelte.js';
	import { isDesktop } from '#lib/desktop.js';
	import { onMount } from 'svelte';
	import { Square, Play } from '@lucide/svelte';

	const messages: Record<string, Record<string, string>> = { en: agentEn, fr: agentFr };
	function td(key: AgentMessageKey): string {
		return messages[i18n.locale]?.[key] ?? agentEn[key] ?? key;
	}

	// The app keeps the stop flag across a web view reload, so the mount
	// reads it back: the control shows while the app reports stopped.
	onMount(() => {
		if (!isDesktop()) return;
		void import('#lib/agent/panel.js')
			.then((module) => module.agentPanel.stopState())
			.then((stopped) => {
				if (stopped) agentEditState.stopped = true;
			})
			.catch(() => {});
	});

	function toggle() {
		if (agentEditState.stopped) {
			resumeAgentCalls();
			// The native command clears the server stop flag
			// (docs/AGENT-THREAT-MODEL.md, Stop row). The web edition never mounts this
			// button; a failed call stays silent here and surfaces in the panel.
			void import('#lib/agent/panel.js')
				.then((module) => module.agentPanel.resume())
				.catch(() => {});
		} else {
			rejectQueuedAgentCalls();
			// The native command sets the server stop flag: every new call
			// answers stopped and every queued call is rejected.
			void import('#lib/agent/panel.js').then((module) => module.agentPanel.stop()).catch(() => {});
		}
	}
</script>

{#if agentEditState.pendingCount > 0 || agentEditState.stopped}
	<button
		type="button"
		class="agent-stop-button"
		class:stopped={agentEditState.stopped}
		aria-label={agentEditState.stopped ? td('agent.resumeAgent') : td('agent.stopAgent')}
		aria-pressed={agentEditState.stopped}
		data-testid="agent-stop-button"
		onclick={toggle}
	>
		{#if agentEditState.stopped}
			<Play size={14} aria-hidden="true" />
			{td('agent.resumeAgent')}
		{:else}
			<Square size={14} aria-hidden="true" />
			{td('agent.stopAgent')}
		{/if}
	</button>
{/if}

<style>
	.agent-stop-button {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 8px;
		border: 1px solid var(--mds-border, #313244);
		border-radius: 4px;
		background: transparent;
		color: var(--mds-error, #f38ba8);
		font-size: 12px;
		cursor: pointer;
		min-height: 24px;
	}
	.agent-stop-button.stopped {
		color: var(--mds-success, #a6e3a1);
	}
	.agent-stop-button:hover {
		background: var(--mds-bg-raised, #1e1e2e);
	}
	.agent-stop-button:focus-visible {
		outline: 2px solid var(--mds-accent, #89b4fa);
		outline-offset: 2px;
	}
</style>
