import { beforeEach, describe, expect, it, vi } from 'vitest';

const confirmationAnswer = vi.hoisted(() => vi.fn());
vi.mock('#lib/agent/panel.js', () => ({ agentPanel: { confirmationAnswer } }));

import {
	agentConfirmations,
	answerAgentConfirmation,
	receiveAgentConfirmation,
	refusePendingConfirmations
} from './confirmations.svelte.js';

const statuses = () => agentConfirmations.requests.map((request) => request.status);

// The browser specs cover the dialog. They cannot hold an approval on its way
// while Stop lands, so this race has its own cases.
describe('an approval on its way while Stop lands', () => {
	beforeEach(() => {
		agentConfirmations.requests = [];
		confirmationAnswer.mockReset().mockResolvedValue(false);
	});

	it.each([
		{ accepted: true, status: 'approved' },
		{ accepted: false, status: 'refused' }
	])('shows $status when the app answers $accepted', async ({ accepted, status }) => {
		let settle: (value: boolean) => void = () => {};
		confirmationAnswer.mockImplementationOnce(
			() => new Promise<boolean>((resolve) => (settle = resolve))
		);
		receiveAgentConfirmation({
			requestId: 'one',
			client: 'hermes',
			action: 'git-commit',
			summary: 'Summary',
			expiresAt: 4_000_000_000
		});
		const answered = answerAgentConfirmation('one', 'approved');
		refusePendingConfirmations();
		expect(statuses()).toEqual(['refused']);
		settle(accepted);
		await answered;
		expect(statuses()).toEqual([status]);
	});
});

// Stop must refuse every open confirmation, not only the first one: a loop
// that stops after the first request leaves a dialog with live buttons
// (issue #1024). The browser specs hold one confirmation only, so this case
// lives here with the other Stop races.
describe('Stop with two open confirmations', () => {
	beforeEach(() => {
		agentConfirmations.requests = [];
		confirmationAnswer.mockReset().mockResolvedValue(true);
	});

	it('refuses both open confirmations and answers each one', () => {
		receiveAgentConfirmation({
			requestId: 'one',
			client: 'hermes',
			action: 'git-commit',
			summary: 'Summary one',
			expiresAt: 4_000_000_000
		});
		receiveAgentConfirmation({
			requestId: 'two',
			client: 'hermes',
			action: 'git-push',
			summary: 'Summary two',
			expiresAt: 4_000_000_000
		});
		refusePendingConfirmations();
		expect(statuses()).toEqual(['refused', 'refused']);
		expect(confirmationAnswer).toHaveBeenCalledTimes(2);
		expect(confirmationAnswer).toHaveBeenCalledWith('one', 'refused');
		expect(confirmationAnswer).toHaveBeenCalledWith('two', 'refused');
	});
});
