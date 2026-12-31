import { describe, expect, it } from 'vitest';
import { isAgentSettingsKey } from './settings-keys.js';

describe('the agent-namespace settings keys', () => {
	it('refuses the namespace in every letter case and with the mdsh prefix', () => {
		// The same corpus the Rust test checks: the two sides agree.
		for (const key of [
			'agents',
			'Agents.level',
			'AGENTS',
			'mdsh:agents',
			'mdsh:agents.level',
			'mdsh:consent',
			'agents-panel',
			'agent'
		]) {
			expect(isAgentSettingsKey(key), key).toBe(true);
		}
	});

	it('keeps legitimate keys allowed', () => {
		for (const key of ['mdsh:keymap', 'mdsh:editor-width', 'theme', 'mdsh:typewriter']) {
			expect(isAgentSettingsKey(key), key).toBe(false);
		}
	});
});
