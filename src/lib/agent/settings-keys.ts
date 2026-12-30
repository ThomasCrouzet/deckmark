// The agent-namespace settings keys. An agent never reads or changes its
// own consent, level or folders through a settings call. The Rust server
// checks the same list (registry::is_agent_settings_key), so both sides of
// the live link agree on one rule; the corpus test of each side uses the
// same keys.

export function isAgentSettingsKey(key: string): boolean {
	const normalized = key.toLowerCase();
	return (
		normalized.startsWith('agent') ||
		normalized.startsWith('mdsh:agent') ||
		normalized.includes('consent') ||
		normalized.includes('agents-panel')
	);
}
