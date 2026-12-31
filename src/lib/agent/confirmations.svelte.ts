// The in-app confirmation of the always-confirmed agent actions (issues #975
// and #976, docs/MCP.md, Levels and consent).
//
// The Rust server drives the round trip: it authorizes the call, writes the
// confirmation file, sends the live-link confirm method and waits. The app
// emits the event `agent-confirmation` to the main window; the bridge in
// live.ts receives it here. The dialog names the client, the action and the
// summary, and answers with the command `agent_confirmation_answer`. An
// unanswered request times out at expiresAt; a timeout is a refusal. The
// action itself reaches the web view only after an approval, as a separate
// live-link action, so no handler in this module executes anything.

import { reportError } from '#lib/report.js';
import { agentPanel } from '#lib/agent/panel.js';

export type ConfirmationStatus = 'pending' | 'approved' | 'refused' | 'timeout';

export interface AgentConfirmationRequest {
	requestId: string;
	client: string;
	action: string;
	/** A short human-readable sentence of the effect of the action. */
	summary: string;
	/** Unix seconds; an unanswered request times out here. */
	expiresAt: number;
	status: ConfirmationStatus;
}

export const agentConfirmations = $state({
	requests: [] as AgentConfirmationRequest[]
});

/** The oldest pending request, for the dialog. */
export function pendingConfirmation(): AgentConfirmationRequest | null {
	return agentConfirmations.requests.find((request) => request.status === 'pending') ?? null;
}

/**
 * Receives one `agent-confirmation` event payload from the bridge. A payload
 * that arrives while Stop is active is recorded as refused, never as a
 * pending dialog: the drain of Stop already answered the call as a refusal
 * (docs/MCP.md, Levels and consent).
 */
export function receiveAgentConfirmation(
	payload: {
		requestId: string;
		client: string;
		action: string;
		summary: string;
		expiresAt: number;
	},
	refused = false
): void {
	if (agentConfirmations.requests.some((request) => request.requestId === payload.requestId)) {
		return;
	}
	agentConfirmations.requests.push({ ...payload, status: refused ? 'refused' : 'pending' });
	// Keep the list bounded: the dialog shows the pending request only.
	if (agentConfirmations.requests.length > 50) {
		agentConfirmations.requests.splice(0, agentConfirmations.requests.length - 50);
	}
	if (refused) sendRefusal(payload.requestId);
}

/** Sends a refusal for a request that Stop closed. */
function sendRefusal(requestId: string): void {
	// The app no longer holds a request that its own Stop answered. It still
	// holds the request when the native Stop failed, and then this refusal
	// answers the agent at once instead of at the timeout.
	agentPanel
		.confirmationAnswer(requestId, 'refused')
		.catch((error) => reportError('agent confirmation answer', error));
}

/** Refuses every open request, so Stop leaves no dialog with live buttons. */
export function refusePendingConfirmations(): void {
	for (const request of agentConfirmations.requests) {
		if (request.status !== 'pending') continue;
		request.status = 'refused';
		sendRefusal(request.requestId);
	}
}

/**
 * Marks the requests whose expiry has passed as timed out, for the display.
 * The server enforces the expiry authoritatively; this only keeps the dialog
 * honest between two events.
 */
export function expireAgentConfirmations(nowSeconds: number): void {
	for (const request of agentConfirmations.requests) {
		if (request.status === 'pending' && request.expiresAt <= nowSeconds) {
			request.status = 'timeout';
		}
	}
}

/**
 * Answers one request through the native command. An approval that the app no
 * longer accepts is a refusal: the agent already read one.
 */
export async function answerAgentConfirmation(
	requestId: string,
	answer: 'approved' | 'refused'
): Promise<void> {
	const request = agentConfirmations.requests.find((entry) => entry.requestId === requestId);
	if (!request || request.status !== 'pending') return;
	try {
		const accepted = await agentPanel.confirmationAnswer(requestId, answer);
		// The app decides a race with Stop: an approval that it took is a run,
		// also when Stop marked the request in the meantime.
		request.status = accepted ? answer : 'refused';
	} catch (error) {
		// A failed answer is reported, never swallowed (repository rule).
		reportError('agent confirmation answer', error);
		throw error;
	}
}
