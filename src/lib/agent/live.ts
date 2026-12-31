// The webview side of the live collaboration link (issue #976).
//
// The Rust app emits an `agent-query` event for each socket request; this
// bridge answers it through the `agent_answer` command. Every query
// dispatches through the single action dispatcher (src/lib/ui/dispatcher.ts),
// the same execution path as the palette, the menus, the native menu and the
// shortcuts (issue #975). The observation and agent-action handlers register
// in src/lib/agent/handlers.ts; the app action handlers register in
// src/routes/+page.svelte. An action without a handler answers a typed
// `action-unavailable` error, never a silent success.
//
// Desktop editions only. The Tauri imports stay dynamic.

import { isDesktop } from '#lib/desktop.js';
import { ActionUnavailableError, dispatchAction } from '#lib/ui/dispatcher.js';
import { receiveAgentConfirmation } from '#lib/agent/confirmations.svelte.js';
import { agentEditState } from '#lib/agent/editor-transactions.svelte.js';
import { agentLevelRules, getAction } from '#lib/agent/registry.js';

interface AgentQuery {
	queryId: string;
	method: 'observation' | 'action';
	params: {
		tool?: string;
		action?: string;
		params?: Record<string, unknown>;
		/** The client name, from the Rust server. */
		client?: string;
		/** The consent level, from the Rust server. */
		level?: string;
	};
}

async function answer(query: AgentQuery): Promise<unknown> {
	// Stop rejects a call that did not start yet: while the Stop control is
	// active the dispatch never runs, and the answer says that the call did
	// not start (docs/AGENT-THREAT-MODEL.md, mechanisms table, Stop row).
	if (agentEditState.stopped) {
		return { status: 'stopped', started: false };
	}
	// Both observation and action queries dispatch by registry action name.
	// The Rust server sends the tool name for observation and the action name
	// for action queries; both are registry action names. The client name and
	// the level travel with the request so the app enforces the suggestion
	// flow.
	const name =
		query.method === 'observation' ? (query.params.tool ?? '') : (query.params.action ?? '');
	// The level rule of the action comes from the registry, never from the
	// request text; it rides after the caller params so a caller cannot
	// forge it. A known action whose rule is missing gets the safe 'refuse'
	// default; an unknown action attaches no rule and answers
	// action-unavailable. The dispatcher enforces the level in one place.
	const rule = getAction(name) ? (agentLevelRules[name] ?? 'refuse') : undefined;
	const params = {
		...(query.params.params ?? {}),
		// The level, client and rule travel with the request so the app
		// enforces the suggestion flow.
		...(query.params.level ? { _agentLevel: query.params.level } : {}),
		...(query.params.client ? { _agentClient: query.params.client } : {}),
		...(rule ? { _agentRule: rule } : {})
	};
	try {
		const result = await dispatchAction(name, params);
		// The app-shell handlers of the UI actions (open a dialog, switch a
		// mode, toggle a panel) return no data. The agent still receives an
		// honest answer: the app accepted and ran the dispatch.
		return result === undefined ? { dispatched: true, action: name } : result;
	} catch (error) {
		if (error instanceof ActionUnavailableError) {
			return { error: 'action-unavailable', action: name };
		}
		return { error: 'action-failed', action: name, message: String(error) };
	}
}

let started = false;

/** Starts the bridge. Returns a stop function. No-op outside the desktop. */
export async function startAgentBridge(): Promise<() => void> {
	if (started || !isDesktop()) return () => {};
	started = true;
	// The agent handlers register on import: observation reads the stores,
	// agent actions dispatch through the same dispatcher as the app surfaces.
	await import('#lib/agent/handlers.js');
	const { listen } = await import('@tauri-apps/api/event');
	const { invoke } = await import('@tauri-apps/api/core');
	const unlisten = await listen<AgentQuery>('agent-query', (event) => {
		void answer(event.payload).then((result) =>
			invoke('agent_answer', { queryId: event.payload.queryId, result }).catch(() => {})
		);
	});
	// The always-confirm round trip (docs/MCP.md, Levels and consent): the app
	// emits the request, the dialog answers through agent_confirmation_answer.
	// A request that arrives while Stop is active was already answered as a
	// refusal by the drain of Stop, so the bridge records it as refused and
	// no dialog opens with live buttons.
	const unlistenConfirm = await listen<{
		requestId: string;
		client: string;
		action: string;
		summary: string;
		expiresAt: number;
	}>('agent-confirmation', (event) => {
		receiveAgentConfirmation(event.payload, agentEditState.stopped);
	});
	return () => {
		unlisten();
		unlistenConfirm();
		started = false;
	};
}
