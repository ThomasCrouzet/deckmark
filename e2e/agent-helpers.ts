// The contract-faithful Tauri bridge mock of the agent feature, which
// follows the contract of docs/MCP.md. Serve a Desktop build
// (`npm run build:desktop`) and set AGENT_DESKTOP=1 to run the specs that use
// this helper. The page mocks the native commands and events with a browser
// window, so a pass proves the frontend behavior against the exact contract,
// not the Rust code.
//
// The mock emulates the Rust server side of the contract: an always-confirm
// action first emits `agent-confirmation` and only delivers the action after
// an approval; a suggestion-level write emits `agent-query` and records the
// `agent_answer` result.

import { expect, type Page } from '@playwright/test';

export interface AgentInvocation {
	command: string;
	args: Record<string, unknown>;
}

export interface AgentMockState {
	pending: Array<{ requestId: string; client: string; at: number }>;
	consent: {
		allowAgents: boolean;
		clients: Array<{
			name: string;
			level: string;
			consentedAt: number;
			revoked: boolean;
			scopes: string[];
			hasSession: boolean;
		}>;
		folders: string[];
	};
	log: Array<{ at: number; client: string; action: string; result: string }>;
	stopped: boolean;
}

export interface AgentMock {
	/** Emits a Tauri event to the page (the app-to-webview direction). */
	emit: (event: string, payload: unknown) => Promise<void>;
	/** Every invoke command name, in order. */
	calls: () => Promise<string[]>;
	/** Every invoke with its arguments, in order. */
	invocations: () => Promise<AgentInvocation[]>;
	/** Every agent_answer result, in order. */
	answers: () => Promise<Array<{ queryId: string; result: unknown }>>;
	/** Every agent_confirmation_answer, in order. */
	confirmationAnswers: () => Promise<Array<{ requestId: string; answer: string }>>;
	/** The mutable mock state (consent, pending, log, stopped). */
	state: () => Promise<AgentMockState>;
	/** Replaces the mutable mock state. */
	setState: (state: Partial<AgentMockState>) => Promise<void>;
	/**
	 * Delivers one action like the Rust server would (docs/MCP.md, Levels
	 * and consent): always-confirm actions wait for the confirmation answer
	 * first. Resolves with the recorded agent_answer result.
	 */
	deliverAction: (
		action: string,
		params?: Record<string, unknown>,
		options?: { level?: string; client?: string }
	) => Promise<unknown>;
	/** Delivers one observation tool like the Rust server would. */
	deliverObservation: (
		tool: string,
		options?: { level?: string; client?: string; params?: Record<string, unknown> }
	) => Promise<unknown>;
}

const ALWAYS_CONFIRM = new Set([
	'delete-file',
	'delete-welcome',
	'git-commit',
	'save-disk',
	'backup-restore'
]);

declare global {
	interface Window {
		__agentTest?: {
			emit: (event: string, payload: unknown) => void;
			calls: () => string[];
			invocations: () => AgentInvocation[];
			answers: () => Array<{ queryId: string; result: unknown }>;
			confirmationAnswers: () => Array<{ requestId: string; answer: string }>;
			state: () => AgentMockState;
			setState: (state: Partial<AgentMockState>) => void;
			deliver: (request: {
				kind: 'action' | 'observation';
				name: string;
				params?: Record<string, unknown>;
				level?: string;
				client?: string;
			}) => Promise<unknown>;
		};
	}
}

export async function mockAgentBridge(
	page: Page,
	options: {
		consent?: Partial<AgentMockState['consent']>;
		/** The answer of the system folder dialog; null is a cancel. */
		pickedFolder?: string | null;
		skillInfo?: {
			name: string;
			version: string;
			sha256: string;
			url: string;
			installed?: {
				path: string;
				state: 'verified' | 'changed' | 'missing' | 'not-readable';
				version?: string;
				sha256?: string;
				check?: string;
			} | null;
		};
	} = {}
): Promise<AgentMock> {
	await page.context().addInitScript(
		({ consentOverride, alwaysConfirm, skillInfo, pickedFolder }) => {
			let nextCallback = 1;
			let nextEventId = 1;
			const callbacks = new Map<number, (value: unknown) => void>();
			const eventListeners = new Map<string, Map<number, number>>();
			const calls: string[] = [];
			const invocations: AgentInvocation[] = [];
			const answers: Array<{ queryId: string; result: unknown }> = [];
			const confirmationAnswers: Array<{ requestId: string; answer: string }> = [];
			const confirmWaiters = new Map<string, (answer: string) => void>();
			const answerWaiters = new Map<string, (result: unknown) => void>();
			const state = {
				pending: [] as Array<{ requestId: string; client: string; at: number }>,
				consent: {
					allowAgents: true,
					clients: [
						{
							name: 'hermes',
							level: 'suggest',
							consentedAt: 1700000000,
							revoked: false,
							scopes: [] as string[],
							hasSession: false
						}
					],
					folders: ['/tmp/agent-fixture'],
					...consentOverride
				},
				log: [] as Array<{ at: number; client: string; action: string; result: string }>,
				// The app keeps the stop flag across a web view reload, so the
				// mock persists it in sessionStorage, which survives a reload.
				stopped: sessionStorage.getItem('__agentStopped') === '1'
			};
			const alwaysConfirmSet = new Set<string>(alwaysConfirm);
			const refusedFolder = (folder: string): string | null => {
				if (!folder.startsWith('/')) return 'folder-relative';
				if (folder.endsWith('/missing')) return 'folder-missing';
				if (folder.endsWith('.md')) return 'folder-not-directory';
				return null;
			};

			const invoke = async (command: string, args: Record<string, unknown> = {}) => {
				calls.push(command);
				invocations.push({ command, args });
				if (command === 'plugin:event|listen') {
					const event = String(args.event);
					const handler = Number(args.handler);
					const listeners = eventListeners.get(event) ?? new Map<number, number>();
					const eventId = nextEventId++;
					listeners.set(eventId, handler);
					eventListeners.set(event, listeners);
					return eventId;
				}
				if (command === 'plugin:event|unlisten') {
					eventListeners.get(String(args.event))?.delete(Number(args.eventId));
					return null;
				}
				if (command === 'agent_pending') return { requests: [...state.pending] };
				if (command === 'agent_resolve_pending') {
					const requestId = String(args.requestId ?? '');
					state.pending = state.pending.filter((entry) => entry.requestId !== requestId);
					if (args.allow === true) {
						const client = String(args.client ?? '');
						const existing = state.consent.clients.find((entry) => entry.name === client);
						if (existing) {
							existing.level = String(args.level ?? 'suggest');
							existing.revoked = false;
						} else {
							state.consent.clients.push({
								name: client,
								level: String(args.level ?? 'suggest'),
								consentedAt: Math.floor(Date.now() / 1000),
								revoked: false,
								scopes: [],
								hasSession: false
							});
						}
						state.consent.allowAgents = true;
					} else {
						const client = String(args.client ?? '');
						const existing = state.consent.clients.find((entry) => entry.name === client);
						if (existing) existing.revoked = true;
					}
					return null;
				}
				if (command === 'agent_consent_get') return JSON.parse(JSON.stringify(state.consent));
				if (command === 'agent_set_allow') {
					state.consent.allowAgents = args.allow === true;
					return null;
				}
				if (command === 'agent_set_level') {
					const client = state.consent.clients.find(
						(entry) => entry.name === String(args.client ?? '')
					);
					if (client) client.level = String(args.level ?? 'suggest');
					return null;
				}
				// Like the app: the dialog answers the full path, and a folder
				// that is new must be a directory that exists.
				if (command === 'agent_pick_folder') return pickedFolder;
				if (command === 'agent_set_folders') {
					const folders = (args.folders as string[]) ?? [];
					const refusal = folders
						.filter((folder) => !state.consent.folders.includes(folder))
						.map(refusedFolder)
						.find((code) => code !== null);
					if (refusal) throw refusal;
					state.consent.folders = folders;
					return null;
				}
				if (command === 'agent_set_scopes') {
					const client = state.consent.clients.find(
						(entry) => entry.name === String(args.client ?? '')
					);
					const scopes = (args.scopes as string[]) ?? [];
					const refusal = scopes
						.filter((scope) => !client?.scopes.includes(scope))
						.map(
							(scope) =>
								refusedFolder(scope) ??
								(state.consent.folders.includes(scope) ? null : 'folder-not-approved')
						)
						.find((code) => code !== null);
					if (refusal) throw refusal;
					if (client) client.scopes = scopes;
					return null;
				}
				if (command === 'agent_start_session') {
					const client = state.consent.clients.find(
						(entry) => entry.name === String(args.client ?? '')
					);
					if (client) client.hasSession = true;
					return {
						token: 'test-session-token-0123456789abcdef',
						expiresAt: Math.floor(Date.now() / 1000) + Number(args.ttlSeconds ?? 3600),
						tokenFile: `/tmp/agent-tokens/${String(args.client ?? 'client')}.token`
					};
				}
				if (command === 'agent_revoke') {
					const client = state.consent.clients.find(
						(entry) => entry.name === String(args.client ?? '')
					);
					if (client) {
						client.revoked = true;
						client.hasSession = false;
					}
					return null;
				}
				if (command === 'agent_skill_info') return skillInfo;
				if (command === 'agent_log') return { entries: [...state.log].reverse() };
				if (command === 'agent_stop') {
					state.stopped = true;
					sessionStorage.setItem('__agentStopped', '1');
					// Like the app: Stop answers each confirmation that waits.
					for (const waiter of confirmWaiters.values()) waiter('stopped');
					confirmWaiters.clear();
					return null;
				}
				if (command === 'agent_resume') {
					state.stopped = false;
					sessionStorage.removeItem('__agentStopped');
					return null;
				}
				if (command === 'agent_stop_state') return state.stopped;
				if (command === 'agent_confirmation_answer') {
					const requestId = String(args.requestId ?? '');
					const answer = String(args.answer ?? 'refused');
					confirmationAnswers.push({ requestId, answer });
					if (answer !== 'approved' && answer !== 'refused') return false;
					// Like the app: false when nothing waits for this answer.
					const waiter = confirmWaiters.get(requestId);
					confirmWaiters.delete(requestId);
					waiter?.(answer);
					return waiter !== undefined;
				}
				if (command === 'agent_answer') {
					const queryId = String(args.queryId ?? '');
					answers.push({ queryId, result: args.result });
					answerWaiters.get(queryId)?.(args.result);
					answerWaiters.delete(queryId);
					return null;
				}
				if (command === 'git_status') {
					return {
						repository: 'self',
						repositoryName: 'fixture',
						branch: 'main',
						head: 'abc123',
						detached: false,
						initial: false,
						stagedTree: 'tree456',
						clean: false,
						dirty: true,
						conflicts: [],
						nestedRepositories: [],
						nestedScanTruncated: false,
						outsideChanges: 0,
						files: []
					};
				}
				if (command === 'git_diff') return 'diff --git a/note.md b/note.md';
				if (command === 'git_log') return [];
				if (command === 'git_stage' || command === 'git_unstage') return null;
				if (command === 'git_commit') return { hash: 'deadbeef' };
				if (command === 'desktop_request_quit') return null;
				// An export always gets a place, and the test reads the bytes.
				if (command === 'disk_save_dialog' && args.export === true)
					return { token: 'export-token', path: `/tmp/${String(args.suggestedName)}`, stat: null };
				if (command === 'disk_write' || command === 'disk_write_bytes')
					return { mtimeMs: 1, size: 1, revision: 'export-revision' };
				if (command === 'desktop_capture_status') {
					return { registered: false, shortcut: null };
				}
				// Every other native command answers null, like the audience mock.
				return null;
			};
			const transformCallback = (callback: (value: unknown) => void) => {
				const id = nextCallback++;
				callbacks.set(id, callback);
				return id;
			};
			Object.defineProperty(window, '__TAURI_INTERNALS__', {
				value: { transformCallback, invoke },
				configurable: true
			});
			Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
				value: {
					unregisterListener: (event: string, eventId: number) => {
						const handlers = eventListeners.get(event);
						const handler = handlers?.get(eventId);
						if (handler !== undefined) callbacks.delete(handler);
						handlers?.delete(eventId);
					}
				},
				configurable: true
			});

			const emit = (event: string, payload: unknown) => {
				for (const handler of eventListeners.get(event)?.values() ?? []) {
					callbacks.get(handler)?.({ event, id: handler, payload });
				}
			};

			let nextId = 1;
			const deliver = async (request: {
				kind: 'action' | 'observation';
				name: string;
				params?: Record<string, unknown>;
				level?: string;
				client?: string;
			}): Promise<unknown> => {
				const client = request.client ?? 'hermes';
				const level = request.level ?? 'suggest';
				// The event reaches the web view even while the app reports
				// stopped: the guard of live.ts answers the call before the
				// dispatch (docs/AGENT-THREAT-MODEL.md, mechanisms table, Stop row).
				// An always-confirm action waits for the in-app confirmation
				// before the action is delivered (docs/MCP.md, Levels and consent).
				if (request.kind === 'action' && alwaysConfirmSet.has(request.name)) {
					const requestId = `confirm-${nextId++}`;
					const answered = new Promise<string>((resolve) => {
						confirmWaiters.set(requestId, resolve);
					});
					emit('agent-confirmation', {
						requestId,
						client,
						action: request.name,
						summary: `Summary of ${request.name} by ${client}`,
						expiresAt: Math.floor(Date.now() / 1000) + 120
					});
					const answer = await answered;
					if (answer !== 'approved') return { error: 'confirmation-refused' };
				}
				const queryId = `query-${nextId++}`;
				const answered = new Promise<unknown>((resolve) => {
					answerWaiters.set(queryId, resolve);
				});
				emit('agent-query', {
					queryId,
					method: request.kind === 'observation' ? 'observation' : 'action',
					params: {
						...(request.kind === 'observation' ? { tool: request.name } : { action: request.name }),
						params: request.params ?? {},
						client,
						level
					}
				});
				return answered;
			};

			Object.defineProperty(window, '__agentTest', {
				value: {
					emit,
					calls: () => [...calls],
					invocations: () => invocations.map((entry) => ({ ...entry })),
					answers: () => answers.map((entry) => ({ ...entry })),
					confirmationAnswers: () => confirmationAnswers.map((entry) => ({ ...entry })),
					state: () => JSON.parse(JSON.stringify(state)) as AgentMockState,
					setState: (patch: Partial<AgentMockState>) => {
						if (patch.pending) state.pending = patch.pending;
						if (patch.consent) Object.assign(state.consent, patch.consent);
						if (patch.log) state.log = patch.log;
						if (patch.stopped !== undefined) state.stopped = patch.stopped;
					},
					deliver
				},
				configurable: true
			});
		},
		{
			consentOverride: options.consent ?? {},
			alwaysConfirm: [...ALWAYS_CONFIRM],
			skillInfo: options.skillInfo ?? null,
			pickedFolder: options.pickedFolder ?? null
		}
	);

	return {
		emit: (event, payload) =>
			page.evaluate(([e, p]) => window.__agentTest?.emit(e, p), [event, payload]),
		calls: () => page.evaluate(() => window.__agentTest?.calls() ?? []),
		invocations: () => page.evaluate(() => window.__agentTest?.invocations() ?? []),
		answers: () => page.evaluate(() => window.__agentTest?.answers() ?? []),
		confirmationAnswers: () => page.evaluate(() => window.__agentTest?.confirmationAnswers() ?? []),
		state: () => page.evaluate(() => window.__agentTest?.state() as AgentMockState),
		setState: (patch) => page.evaluate((p) => window.__agentTest?.setState(p), patch),
		deliverAction: (action, params, options) =>
			page.evaluate((request) => window.__agentTest?.deliver(request), {
				kind: 'action',
				name: action,
				params,
				level: options?.level,
				client: options?.client
			}),
		deliverObservation: (tool, options) =>
			page.evaluate((request) => window.__agentTest?.deliver(request), {
				kind: 'observation',
				name: tool,
				params: options?.params,
				level: options?.level,
				client: options?.client
			})
	};
}

/** Waits until the bridge recorded at least one agent_answer. */
export async function waitForAnswer(mock: AgentMock, count = 1): Promise<void> {
	await expect
		.poll(async () => (await mock.answers()).length, { timeout: 5000 })
		.toBeGreaterThanOrEqual(count);
}
