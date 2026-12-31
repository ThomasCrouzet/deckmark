// The single execution path for every user action (issue #975).
//
// The command palette, the menus, the native desktop menu, the keyboard
// shortcuts and the agent bridge all dispatch through this module. A surface
// resolves its item id to a registry action name, then calls dispatchAction().
// The agent bridge dispatches by registry action name directly. One handler
// per action name; the parity test in src/lib/agent/dispatcher.test.ts fails
// when an exposed registry action has no registered handler.
//
// Bundle constraint: this module stays lean. It does not import the full
// action registry; the parity test imports both and compares them.

export type ActionHandler = (params?: Record<string, unknown>) => unknown | Promise<unknown>;

const handlers = new Map<string, ActionHandler>();

/**
 * Surface item ids whose registry action name differs from the id. Keep in
 * sync with surfaceActionIds in src/lib/agent/registry.ts; the parity test
 * verifies that both mappings agree for every surface.
 */
const SURFACE_ID_EXCEPTIONS: Record<string, string> = {
	search: 'search-documents',
	'all-commands': 'palette',
	open: 'import',
	selectAll: 'select-all',
	// The row menu of the sidebar uses short ids for the document actions.
	rename: 'rename-file',
	close: 'close-file',
	delete: 'delete-file'
};

/** Resolves a surface item id to its registry action name. */
export function actionNameForId(id: string): string {
	return SURFACE_ID_EXCEPTIONS[id] ?? id;
}

/** Registers the handler of one registry action. Re-registration replaces. */
export function registerActionHandler(name: string, handler: ActionHandler): void {
	handlers.set(name, handler);
}

/** Returns true when a handler is registered for the action name. */
export function hasActionHandler(name: string): boolean {
	return handlers.has(name);
}

/** Returns every registered action name, in registration order. */
export function registeredActionNames(): string[] {
	return [...handlers.keys()];
}

/** The typed error of an action without a registered handler. */
export class ActionUnavailableError extends Error {
	readonly action: string;
	constructor(action: string) {
		super(`action-unavailable: ${action}`);
		this.name = 'ActionUnavailableError';
		this.action = action;
	}
}

/**
 * The typed refusal of one agent level rule at one level, or null when the
 * call may run. The rule travels with the agent call (the bridge attaches it
 * from the registry); a user surface never attaches it, so the palette, the
 * menus and the shortcuts pass through untouched.
 */
function levelRuleRefusal(rule: string, level: string): 'level-denied' | 'forbidden' | null {
	if (rule === 'forbidden') return 'forbidden';
	if (rule === 'read') return null;
	// Any level that is not Suggest or Collaborate refuses every action above
	// Read, including a missing or unknown level string.
	if (level !== 'suggest' && level !== 'collaborate') return 'level-denied';
	// At Suggest an action without a suggestion form is refused; at
	// Collaborate it applies directly. Suggestion and confirmation actions
	// may run at both levels.
	if (rule === 'refuse' && level === 'suggest') return 'level-denied';
	return null;
}

/**
 * Dispatches one action by its registry action name. Throws
 * ActionUnavailableError when no handler is registered; the caller maps it
 * to a typed result. The handler result passes through unchanged.
 *
 * The agent level gate lives here, in the single dispatch point: the bridge
 * attaches the level rule of the action (_agentRule) and the level
 * (_agentLevel), and every action above Read is refused or allowed here, not
 * in each handler. A call without a rule attached is a user surface call and
 * passes through.
 */
export async function dispatchAction(
	name: string,
	params?: Record<string, unknown>
): Promise<unknown> {
	const handler = handlers.get(name);
	if (!handler) throw new ActionUnavailableError(name);
	const rule = params?._agentRule;
	if (typeof rule === 'string') {
		const level = typeof params?._agentLevel === 'string' ? params._agentLevel : 'read';
		const refusal = levelRuleRefusal(rule, level);
		if (refusal) return { error: refusal, action: name };
	}
	return handler(params);
}

/** Removes every registered handler. Tests use it between cases. */
export function clearActionHandlers(): void {
	handlers.clear();
}
