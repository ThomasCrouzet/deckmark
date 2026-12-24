import { browser } from '$app/env';
import { asset } from '$app/paths';
import { isDesktop } from '#lib/desktop.js';
import { t } from '#lib/i18n/index.js';
import { notify } from '#lib/notify.svelte.js';
import { reportWarning } from '#lib/report.js';
import { offlineState } from './offline.svelte.js';
import { duringActivation } from './worker-activation';

const UPDATE_INTERVAL_MS = 60 * 60 * 1000;
const ACTIVATION_TIMEOUT_MS = 15_000;

/**
 * One page owns one service worker lifecycle: one update poller and one
 * `updatefound` listener. Repeated entry into the registration flow shares the
 * in-flight attempt instead of stacking pollers.
 */
interface UpdateLifecycle {
	registration: ServiceWorkerRegistration;
	timer: ReturnType<typeof setInterval>;
	onUpdateFound: () => void;
	onVisibilityChange: () => void;
	tracked: WeakSet<ServiceWorker>;
	offered: WeakSet<ServiceWorker>;
	readyAnnounced: boolean;
	/** One re-offer per foregrounding, reset when the page becomes hidden. */
	reofferedInForeground: boolean;
	/** The visible update notice. Its action belongs to one waiting worker. */
	updateNotice: number | null;
}

let generation = 0;
let inFlight: Promise<void> | null = null;
let lifecycle: UpdateLifecycle | null = null;

async function ensureDraftsDurable(): Promise<void> {
	const { filesStore } = await import('#lib/files.svelte.js');
	await filesStore.flushPendingAwait();
}

export async function applyPwaUpdate(
	activateUpdate: (reloadPage?: boolean) => Promise<void>,
	ensureDurable: () => Promise<void> = ensureDraftsDurable
): Promise<boolean> {
	try {
		await ensureDurable();
	} catch {
		notify.error(t('storage.saveFailed'));
		return false;
	}
	try {
		await activateUpdate(true);
		return true;
	} catch (error) {
		// Nothing failed to save. The new version did not take control.
		reportWarning('activate application update', error);
		notify.error(t('pwa.updateFailed'));
		return false;
	}
}

/** The user can type during the activation, so save again. */
async function reloadAfterSave(): Promise<void> {
	try {
		await ensureDraftsDurable();
	} catch {
		notify.error(t('storage.saveFailed'));
		return;
	}
	window.location.reload();
}

async function takeControl(worker: ServiceWorker): Promise<void> {
	// Another tab can finish the activation while this tab waits for its turn.
	if (worker.state === 'activating' || worker.state === 'activated') return;
	await new Promise<void>((resolve, reject) => {
		let late = false;
		const onControllerChange = () => {
			clearTimeout(timeout);
			if (late) void reloadAfterSave();
			else resolve();
		};
		// Keep the listener after the limit. The browser can still finish the
		// activation, and the user already accepted the reload.
		const timeout = setTimeout(() => {
			late = true;
			reject(new Error('Service worker activation timed out.'));
		}, ACTIVATION_TIMEOUT_MS);

		navigator.serviceWorker.addEventListener('controllerchange', onControllerChange, {
			once: true
		});
		try {
			worker.postMessage({ type: 'SKIP_WAITING' });
		} catch (error) {
			clearTimeout(timeout);
			navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
			reject(error);
		}
	});
}

async function activateWorker(worker: ServiceWorker): Promise<void> {
	await duringActivation(() => takeControl(worker));
	await reloadAfterSave();
}

function presentUpdate(current: UpdateLifecycle, worker: ServiceWorker): void {
	current.offered.add(worker);
	// A newer waiting worker replaces the previous one. Replace the notice too,
	// so its action never targets a redundant worker.
	if (current.updateNotice !== null) notify.dismiss(current.updateNotice);
	current.updateNotice = notify.actionable(t('pwa.updateAvailable'), {
		label: t('pwa.reload'),
		run: () => void applyPwaUpdate(() => activateWorker(worker))
	});
}

function offerUpdate(current: UpdateLifecycle, worker: ServiceWorker): void {
	if (current.offered.has(worker)) return;
	presentUpdate(current, worker);
}

/**
 * A dismissed prompt is not recreated by `updatefound` or by the hourly
 * `registration.update()`. Offer it again when the page returns to the
 * foreground, at most once per foregrounding, while a worker still waits.
 */
function reofferUpdate(current: UpdateLifecycle, worker: ServiceWorker): void {
	if (current.reofferedInForeground) return;
	current.reofferedInForeground = true;
	presentUpdate(current, worker);
}

function trackInstallation(worker: ServiceWorker): void {
	const current = lifecycle;
	if (!current || current.tracked.has(worker)) return;
	current.tracked.add(worker);

	const handleState = () => {
		// A replaced registration must not change the visible offline state.
		if (lifecycle !== current) return;
		if (
			worker.state === 'redundant' &&
			!navigator.serviceWorker.controller &&
			!current.registration.active &&
			!current.readyAnnounced
		) {
			// The first install failed. Report it so Retry can start again.
			offlineState.status = 'error';
			return;
		}
		if (worker.state !== 'installed') return;
		if (navigator.serviceWorker.controller) {
			offerUpdate(current, worker);
			return;
		}
		if (current.readyAnnounced) return;
		current.readyAnnounced = true;
		offlineState.status = 'ready';
		notify.success(t('pwa.offlineReady'));
	};
	worker.addEventListener('statechange', handleState);
	handleState();
}

function disposeLifecycle(): void {
	if (!lifecycle) return;
	clearInterval(lifecycle.timer);
	lifecycle.registration.removeEventListener('updatefound', lifecycle.onUpdateFound);
	document.removeEventListener('visibilitychange', lifecycle.onVisibilityChange);
	lifecycle = null;
}

function attachRegistration(registration: ServiceWorkerRegistration): void {
	if (lifecycle?.registration === registration) return;
	disposeLifecycle();

	const onUpdateFound = () => {
		if (registration.installing) trackInstallation(registration.installing);
	};
	registration.addEventListener('updatefound', onUpdateFound);
	const timer = setInterval(() => {
		void registration
			.update()
			.catch((error: unknown) => reportWarning('check application update', error));
	}, UPDATE_INTERVAL_MS);
	const onVisibilityChange = () => {
		// A replaced registration must not reopen a prompt.
		const current = lifecycle;
		if (!current || current.registration !== registration) return;
		if (document.visibilityState === 'hidden') {
			current.reofferedInForeground = false;
			return;
		}
		if (document.visibilityState !== 'visible') return;
		const waiting = registration.waiting;
		if (!waiting || !navigator.serviceWorker.controller) return;
		reofferUpdate(current, waiting);
	};
	const current: UpdateLifecycle = {
		registration,
		timer,
		onUpdateFound,
		onVisibilityChange,
		tracked: new WeakSet(),
		offered: new WeakSet(),
		readyAnnounced: false,
		reofferedInForeground: false,
		updateNotice: null
	};
	lifecycle = current;
	document.addEventListener('visibilitychange', onVisibilityChange);
}

async function registerWorker(attempt: number): Promise<void> {
	try {
		const serviceWorkerUrl = asset('sw.js' as Parameters<typeof asset>[0]);
		const registration = await navigator.serviceWorker.register(serviceWorkerUrl, {
			updateViaCache: 'none'
		});
		// A superseded attempt must not touch the current registration,
		// timer or offline state.
		if (attempt !== generation) return;

		attachRegistration(registration);
		if (registration.active?.state === 'activated') offlineState.status = 'ready';
		const current = lifecycle;
		if (current && registration.waiting && navigator.serviceWorker.controller) {
			offerUpdate(current, registration.waiting);
		}
		if (registration.installing) trackInstallation(registration.installing);
	} catch (error) {
		if (attempt !== generation) return;
		offlineState.status = 'error';
		reportWarning('register service worker', error);
	}
}

function beginAttempt(): void {
	const attempt = ++generation;
	offlineState.status = 'preparing';
	inFlight = registerWorker(attempt).finally(() => {
		if (attempt === generation) inFlight = null;
	});
}

function startRegistration(supersede: boolean): void {
	if (!browser) return;
	if (isDesktop()) {
		offlineState.status = 'ready';
		return;
	}
	if (!('serviceWorker' in navigator)) {
		offlineState.status = 'unavailable';
		return;
	}

	// An explicit retry replaces a registration whose first install failed.
	if (lifecycle && !supersede) return;
	// Ordinary entries share the attempt in flight. An explicit retry may
	// replace a hung attempt; only the newest generation controls the state.
	if (inFlight && !supersede) return;
	disposeLifecycle();
	beginAttempt();
}

/** Retry service worker registration after a failed offline preparation. */
export function retryOfflineSetup(): void {
	// A ready registration keeps its lifecycle. Only a failed or pending
	// preparation starts again.
	startRegistration(offlineState.status !== 'ready');
}

export function registerPwaUpdates(): void {
	startRegistration(false);
}
