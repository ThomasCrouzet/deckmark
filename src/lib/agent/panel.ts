// The desktop bridge of the Agents panel. Every call goes through the Tauri
// commands of src-tauri/src/agent.rs; the web edition never loads this module.
// The Tauri import stays dynamic, like the other native bridges.

import { isDesktop } from '#lib/desktop.js';

export interface AgentClientInfo {
	name: string;
	level: 'read' | 'suggest' | 'collaborate';
	consentedAt: number;
	revoked: boolean;
	scopes: string[];
	hasSession: boolean;
}

export interface AgentConsentState {
	allowAgents: boolean;
	clients: AgentClientInfo[];
	folders: string[];
}

export interface AgentLogEntry {
	at: number;
	client: string;
	action: string;
	result: string;
}

export interface AgentPendingRequest {
	/** The unique id of the request (docs/MCP.md, Levels and consent). */
	requestId: string;
	client: string;
	at: number;
	/** The expiry of the request; absent in files written before it existed. */
	expiresAt?: number;
	/** The path of the binary that received the call. */
	binary?: string;
}

/** One incoming always-confirm request (docs/MCP.md, Levels and consent). */
export interface AgentConfirmationRequest {
	requestId: string;
	client: string;
	action: string;
	/** A short human-readable sentence of the effect of the action. */
	summary: string;
	/** Unix seconds; an unanswered request times out here. */
	expiresAt: number;
}

export interface AgentSetupPreview {
	kind: 'command' | 'json' | 'link' | 'diff';
	text: string;
	// The condition only: the panel renders the sentence from its message
	// catalogs, so every locale shows its own text.
	sessionTokenMissing?: boolean;
}

export interface AgentDoctorReport {
	appPath: string;
	version: string;
	appRunning: boolean;
	allowAgents: boolean;
	clients: Array<{ name: string; level: string; revoked: boolean }>;
	folders: string[];
	problems: Array<{ code: string; message: string; action: string }>;
}

export interface AgentTestResult {
	ok: boolean;
	tools?: number;
	error?: string;
}

/** The embedded skill index entry and the state of the installed copy. */
export interface AgentSkillInfo {
	name: string;
	version: string;
	sha256: string;
	url: string;
	/** The copy the client installed, when DeckMark knows its path (issue #994). */
	installed?: {
		path: string;
		state: 'verified' | 'changed' | 'missing' | 'not-readable';
		version?: string;
		sha256?: string;
		check?: string;
	} | null;
}

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	const { invoke: tauriInvoke } = await import('@tauri-apps/api/core');
	return tauriInvoke<T>(command, args);
}

/** The panel bridge. Every method requires the desktop shell. */
export const agentPanel = {
	available(): boolean {
		return isDesktop();
	},
	getConsent(): Promise<AgentConsentState> {
		return invoke<AgentConsentState>('agent_consent_get');
	},
	setAllow(allow: boolean): Promise<void> {
		return invoke<void>('agent_set_allow', { allow });
	},
	setLevel(client: string, level: string): Promise<void> {
		return invoke<void>('agent_set_level', { client, level });
	},
	revoke(client: string): Promise<void> {
		return invoke<void>('agent_revoke', { client });
	},
	/** Opens the system folder dialog. Returns null when the user cancels. */
	pickFolder(title: string): Promise<string | null> {
		return invoke<string | null>('agent_pick_folder', { title });
	},
	/** Rejects with a `folder-*` code when a new folder is refused. */
	setFolders(folders: string[]): Promise<void> {
		return invoke<void>('agent_set_folders', { folders });
	},
	getLog(): Promise<{ entries: AgentLogEntry[] }> {
		return invoke<{ entries: AgentLogEntry[] }>('agent_log');
	},
	getPending(): Promise<{ requests: AgentPendingRequest[] }> {
		return invoke<{ requests: AgentPendingRequest[] }>('agent_pending');
	},
	resolvePending(requestId: string, client: string, level: string, allow: boolean): Promise<void> {
		return invoke<void>('agent_resolve_pending', { requestId, client, level, allow });
	},
	/**
	 * Answers one always-confirm request (docs/MCP.md, Levels and consent).
	 * Returns false when the app no longer holds the request, for example
	 * after Stop answered it.
	 */
	confirmationAnswer(requestId: string, answer: 'approved' | 'refused'): Promise<boolean> {
		return invoke<boolean>('agent_confirmation_answer', { requestId, answer });
	},
	/** The Stop control (docs/AGENT-THREAT-MODEL.md, Stop row). */
	stop(): Promise<void> {
		return invoke<void>('agent_stop');
	},
	resume(): Promise<void> {
		return invoke<void>('agent_resume');
	},
	/** The stop state of the app, read on mount so the control shows while
	 * the app reports stopped, including after a reload. */
	stopState(): Promise<boolean> {
		return invoke<boolean>('agent_stop_state');
	},
	/** Per-project scopes of one client (docs/AGENT-THREAT-MODEL.md, Enforcement rules). */
	setScopes(client: string, scopes: string[]): Promise<void> {
		return invoke<void>('agent_set_scopes', { client, scopes });
	},
	/** Starts a session; the token shows once (docs/AGENT-THREAT-MODEL.md, Enforcement rules). */
	startSession(
		client: string,
		ttlSeconds: number
	): Promise<{ token: string; expiresAt: number; tokenFile: string }> {
		return invoke<{ token: string; expiresAt: number; tokenFile: string }>('agent_start_session', {
			client,
			ttlSeconds
		});
	},
	doctor(): Promise<AgentDoctorReport> {
		return invoke<AgentDoctorReport>('agent_doctor');
	},
	/** The embedded skill entry: the version and hash shown at install. */
	skillInfo(): Promise<AgentSkillInfo> {
		return invoke<AgentSkillInfo>('agent_skill_info');
	},
	setupPreview(client: string): Promise<AgentSetupPreview> {
		return invoke<AgentSetupPreview>('agent_setup_preview', { client });
	},
	writeClaude(): Promise<{ path: string; backup: string }> {
		return invoke<{ path: string; backup: string }>('agent_setup_write_claude');
	},
	testConnection(client: string): Promise<AgentTestResult> {
		return invoke<AgentTestResult>('agent_test_connection', { client });
	}
};
