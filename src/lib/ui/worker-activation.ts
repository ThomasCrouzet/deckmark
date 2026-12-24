const ACTIVATION_LOCK = 'mdsh:service-worker-activation';
/** Lets the requests that already started reach the active worker. */
const SETTLE_MS = 50;

function lockManager(): LockManager | undefined {
	return typeof navigator === 'undefined' ? undefined : navigator.locks;
}

/**
 * Starts background requests when no tab activates a new service worker.
 *
 * Chromium keeps the next worker in the waiting state for 30 s when a request
 * starts while that worker takes control. A request in progress has no effect,
 * so the lock covers only the start.
 */
export async function startOutsideActivation<T>(start: () => Promise<T>): Promise<T> {
	const locks = lockManager();
	if (!locks) return start();
	let started: Promise<T> | undefined;
	await locks.request(ACTIVATION_LOCK, { mode: 'shared' }, () => {
		started = start();
		// The caller receives this error below.
		started.catch(() => {});
	});
	return started!;
}

/** Runs an activation while the background requests of all tabs wait. */
export async function duringActivation(activate: () => Promise<void>): Promise<void> {
	const locks = lockManager();
	if (!locks) return activate();
	await locks.request(ACTIVATION_LOCK, async () => {
		await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
		await activate();
	});
}
