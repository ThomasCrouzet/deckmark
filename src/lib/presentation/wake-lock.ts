/**
 * Hold a screen wake lock for the active presentation.
 * The module checks for the API and ignores a rejected request, because a
 * browser can refuse a lock when the page is not visible or the battery is low.
 */
interface WakeLockSentinelLike {
	release(): Promise<void>;
}

interface WakeLockLike {
	request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

function wakeLockApi(): WakeLockLike | null {
	if (typeof navigator === 'undefined') return null;
	const candidate = (navigator as Navigator & { wakeLock?: Partial<WakeLockLike> }).wakeLock;
	if (!candidate || typeof candidate.request !== 'function') return null;
	return candidate as WakeLockLike;
}

export function createScreenWakeLock() {
	let sentinel: WakeLockSentinelLike | null = null;
	let active = false;
	let pending = false;

	function drop(): void {
		const held = sentinel;
		sentinel = null;
		if (held) void held.release().catch(() => {});
	}

	async function acquire(): Promise<void> {
		active = true;
		const api = wakeLockApi();
		if (!api || sentinel || pending) return;
		pending = true;
		try {
			const held = await api.request('screen');
			if (!active) {
				// The presentation ended or the page hid while the request resolved.
				void held.release().catch(() => {});
				return;
			}
			sentinel = held;
		} catch {
			// Refused locks are not fatal. The presentation runs without one.
		} finally {
			pending = false;
		}
	}

	function release(): void {
		active = false;
		drop();
	}

	return { acquire, release };
}
