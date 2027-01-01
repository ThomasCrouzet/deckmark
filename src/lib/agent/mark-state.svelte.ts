// The reactive state of the agent marks (issue #1031). The marks themselves
// live in mark-store.ts.

import { readPreference, writePreference } from '#lib/preferences.js';

/** The prefix keeps the key away from agents (settings-keys.ts). */
const VISIBLE_KEY = 'mdsh:agent-changes';

export const agentMarkState = $state({
	/** The user setting. Marks are recorded in both states. */
	visible: readPreference(VISIBLE_KEY) !== '0',
	/** Increases when the marks of a document change. */
	version: 0
});

export function setMarksVisible(visible: boolean): void {
	agentMarkState.visible = visible;
	writePreference(VISIBLE_KEY, visible ? null : '0');
}
