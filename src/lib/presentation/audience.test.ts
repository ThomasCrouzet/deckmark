import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
	available: true,
	show: vi.fn(),
	hide: vi.fn(),
	listenClosed: vi.fn()
}));

vi.mock('#lib/presentation/audience-native.js', () => ({
	nativeAudienceAvailable: () => native.available,
	showNativeAudience: (session: string, secondDisplayOnly: boolean) =>
		native.show(session, secondDisplayOnly),
	hideNativeAudience: () => native.hide(),
	listenNativeAudienceClosed: (callback: (session: string) => void) => native.listenClosed(callback)
}));

vi.mock('../report', () => ({ reportError: vi.fn() }));

import { reportError } from '../report';
import { AudienceWindow } from './audience.svelte';

type Placement = 'second-display' | 'window' | 'none';

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (error: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

beforeEach(() => {
	native.show.mockReset();
	native.hide.mockReset();
	native.listenClosed.mockReset();
	native.listenClosed.mockResolvedValue(() => {});
	vi.mocked(reportError).mockClear();
	vi.stubGlobal(
		'BroadcastChannel',
		class {
			onmessage = null;
			postMessage() {}
			close() {}
		}
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('AudienceWindow native queue', () => {
	it('runs the hide after a show that is still in progress', async () => {
		const gate = deferred<Placement>();
		const events: string[] = [];
		native.show.mockImplementation(async (session: string) => {
			events.push(`show:${session}`);
			const placement = await gate.promise;
			events.push(`show-end:${session}`);
			return placement;
		});
		native.hide.mockImplementation(async () => {
			events.push('hide');
		});
		const audience = new AudienceWindow(
			() => {},
			() => {}
		);
		audience.open();
		await vi.waitFor(() => expect(native.show).toHaveBeenCalledTimes(1));
		const session = native.show.mock.calls[0]![0] as string;
		audience.close();
		expect(events).toEqual([`show:${session}`]);
		gate.resolve('second-display');
		await vi.waitFor(() => expect(native.hide).toHaveBeenCalledTimes(1));
		expect(events).toEqual([`show:${session}`, `show-end:${session}`, 'hide']);
	});

	it('shows only the latest session after open, close, open', async () => {
		const gates = [deferred<Placement>(), deferred<Placement>()];
		let index = 0;
		const events: string[] = [];
		native.show.mockImplementation(async (session: string) => {
			const gate = gates[index++]!;
			events.push(`show:${session}`);
			const placement = await gate.promise;
			events.push(`show-end:${session}`);
			return placement;
		});
		native.hide.mockImplementation(async () => {
			events.push('hide');
		});
		const audience = new AudienceWindow(
			() => {},
			() => {}
		);
		audience.open();
		await vi.waitFor(() => expect(native.show).toHaveBeenCalledTimes(1));
		const first = native.show.mock.calls[0]![0] as string;
		audience.close();
		audience.open();
		await Promise.resolve();
		expect(native.show).toHaveBeenCalledTimes(1);
		gates[0]!.resolve('second-display');
		await vi.waitFor(() => expect(native.show).toHaveBeenCalledTimes(2));
		const second = native.show.mock.calls[1]![0] as string;
		expect(second).not.toBe(first);
		expect(events).toEqual([`show:${first}`, `show-end:${first}`, 'hide', `show:${second}`]);
		expect(audience.placed).toBe(false);
		gates[1]!.resolve('second-display');
		await vi.waitFor(() => expect(audience.placed).toBe(true));
		expect(events).toEqual([
			`show:${first}`,
			`show-end:${first}`,
			'hide',
			`show:${second}`,
			`show-end:${second}`
		]);
	});

	it('closes a window that failed after it opened, before the next show', async () => {
		const events: string[] = [];
		native.show.mockImplementationOnce(async () => {
			events.push('show failed');
			throw new Error('full screen failed');
		});
		native.show.mockImplementationOnce(async () => {
			events.push('show');
			return 'second-display';
		});
		native.hide.mockImplementation(async () => {
			events.push('hide');
		});
		const audience = new AudienceWindow(
			() => {},
			() => {}
		);
		audience.open();
		await vi.waitFor(() => expect(audience.status).toBe('unavailable'));
		audience.open();
		await vi.waitFor(() => expect(audience.placed).toBe(true));
		expect(events).toEqual(['show failed', 'hide', 'show']);
	});

	it('continues with the next show when hide is rejected', async () => {
		const error = new Error('hide failed');
		native.show.mockResolvedValue('second-display');
		native.hide.mockRejectedValueOnce(error);
		const audience = new AudienceWindow(
			() => {},
			() => {}
		);
		audience.open();
		await vi.waitFor(() => expect(native.show).toHaveBeenCalledTimes(1));
		await vi.waitFor(() => expect(audience.placed).toBe(true));
		audience.close();
		await vi.waitFor(() => expect(native.hide).toHaveBeenCalledTimes(1));
		await vi.waitFor(() =>
			expect(reportError).toHaveBeenCalledWith('close audience window', error)
		);
		audience.open();
		await vi.waitFor(() => expect(native.show).toHaveBeenCalledTimes(2));
		await vi.waitFor(() => expect(audience.placed).toBe(true));
	});
});
