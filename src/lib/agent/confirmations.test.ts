import { beforeEach, describe, expect, it, vi } from 'vitest';

const confirmationAnswer = vi.hoisted(() => vi.fn());
vi.mock('#lib/agent/panel.js', () => ({ agentPanel: { confirmationAnswer } }));

import {
	agentConfirmations,
	answerAgentConfirmation,
	pendingConfirmation,
	receiveAgentConfirmation,
	refusePendingConfirmations
} from './confirmations.svelte.js';

const payload = (requestId: string) => ({
	requestId,
	client: 'hermes',
	action: 'git-commit',
	summary: 'Summary',
	expiresAt: 4_000_000_000
});
const statuses = () => agentConfirmations.requests.map((request) => request.status);

describe('agent confirmations', () => {
	beforeEach(() => {
		agentConfirmations.requests = [];
		confirmationAnswer.mockReset().mockResolvedValue(true);
	});

	it('shows approved only when the app accepted the approval', async () => {
		receiveAgentConfirmation(payload('one'));
		await answerAgentConfirmation('one', 'approved');
		expect(statuses()).toEqual(['approved']);
	});

	it('shows refused when the app no longer holds the approved request', async () => {
		confirmationAnswer.mockResolvedValue(false);
		receiveAgentConfirmation(payload('one'));
		await answerAgentConfirmation('one', 'approved');
		expect(statuses()).toEqual(['refused']);
	});

	it('keeps the refusal of Stop while an approval is on its way', async () => {
		let settle: (accepted: boolean) => void = () => {};
		confirmationAnswer.mockImplementationOnce(
			() => new Promise<boolean>((resolve) => (settle = resolve))
		);
		receiveAgentConfirmation(payload('one'));
		const answered = answerAgentConfirmation('one', 'approved');
		refusePendingConfirmations();
		settle(false);
		await answered;
		expect(statuses()).toEqual(['refused']);
	});

	it('refuses each open request at Stop and answers the app', () => {
		receiveAgentConfirmation(payload('one'));
		receiveAgentConfirmation(payload('two'));
		refusePendingConfirmations();
		expect(pendingConfirmation()).toBeNull();
		expect(confirmationAnswer.mock.calls).toEqual([
			['one', 'refused'],
			['two', 'refused']
		]);
	});

	it('refuses a request that arrives after Stop and answers the app', () => {
		receiveAgentConfirmation(payload('late'), true);
		expect(pendingConfirmation()).toBeNull();
		expect(confirmationAnswer.mock.calls).toEqual([['late', 'refused']]);
	});
});
