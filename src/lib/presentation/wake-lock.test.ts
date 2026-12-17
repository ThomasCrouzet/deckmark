import { afterEach, expect, test, vi } from 'vitest';
import { createScreenWakeLock } from './wake-lock';

const originalWakeLock = Object.getOwnPropertyDescriptor(navigator, 'wakeLock');

afterEach(() => {
	if (originalWakeLock) Object.defineProperty(navigator, 'wakeLock', originalWakeLock);
	else Reflect.deleteProperty(navigator, 'wakeLock');
});

test('acquires a new lock after the browser releases the sentinel', async () => {
	let requests = 0;
	const listeners = new Set<() => void>();
	const sentinel = {
		release: vi.fn(async () => {
			for (const listener of listeners) listener();
		}),
		addEventListener: vi.fn((type: string, listener: () => void) => {
			if (type === 'release') listeners.add(listener);
		})
	};
	Object.defineProperty(navigator, 'wakeLock', {
		configurable: true,
		value: {
			request: vi.fn(async () => {
				requests += 1;
				return sentinel;
			})
		}
	});
	const lock = createScreenWakeLock();
	await lock.acquire();
	expect(requests).toBe(1);
	await sentinel.release();
	await lock.acquire();
	expect(requests).toBe(2);
});
