import {
	hideNativeAudience,
	listenNativeAudienceClosed,
	nativeAudienceAvailable,
	nativeSecondDisplay,
	showNativeAudience,
	type NativeAudiencePlacement
} from '#lib/presentation/audience-native.js';
import { reportError } from '../report';
import type { PresentationDeck, PresentationSlide } from './model';

export type AudienceStatus = 'closed' | 'opening' | 'open' | 'blocked' | 'unavailable' | 'failed';

/**
 * The complete data that the audience window receives. The type has no notes,
 * no timer and no slide total, so the audience document cannot show them.
 */
export interface AudienceFrame {
	fileId: string;
	index: number;
	deck: Pick<PresentationDeck, 'version' | 'width' | 'height' | 'theme'>;
	slide: Omit<PresentationSlide, 'notes'>;
	/** True when the application made the window itself full screen. */
	fullscreen: boolean;
}

export type AudienceMessage = { type: 'frame'; frame: AudienceFrame } | { type: 'end' };
export type PresenterMessage =
	{ type: 'ready' } | { type: 'bye' } | { type: 'exit' } | { type: 'key'; key: string };

/** Copies only the fields that the audience can see. A message needs plain objects. */
export function audienceFrame(
	fileId: string,
	index: number,
	deck: PresentationDeck,
	slide: PresentationSlide,
	fullscreen: boolean
): AudienceFrame {
	const { version, width, height, theme } = deck;
	const { id, background, elements } = slide;
	return {
		fileId,
		index,
		deck: { version, width, height, theme },
		slide: { id, background, elements: elements.map((element) => ({ ...element })) },
		fullscreen
	};
}

export function audienceChannel(session: string): BroadcastChannel | null {
	return typeof BroadcastChannel === 'function'
		? new BroadcastChannel(`mdsh-audience-${session}`)
		: null;
}

/** Slide that a navigation key selects, or null when the key does not navigate. */
export function slideForKey(key: string, index: number, count: number): number | null {
	if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(key)) return index + 1;
	if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(key)) return index - 1;
	if (key === 'Home') return 0;
	if (key === 'End') return count - 1;
	return null;
}

// The Window Management API is not in the TypeScript DOM library.
interface DetailedScreen {
	availLeft: number;
	availTop: number;
	availWidth: number;
	availHeight: number;
}
interface ScreenDetails {
	currentScreen: DetailedScreen;
	screens: DetailedScreen[];
}

function displaysExtended(): boolean {
	return (window.screen as Screen & { isExtended?: boolean }).isExtended === true;
}

/** Asks for the second display. Null without the API, the permission or a display. */
async function secondDisplay(): Promise<DetailedScreen | null> {
	const host = window as Window & { getScreenDetails?: () => Promise<ScreenDetails> };
	if (!displaysExtended() || typeof host.getScreenDetails !== 'function') return null;
	try {
		const details = await host.getScreenDetails();
		return details.screens.find((screen) => screen !== details.currentScreen) ?? null;
	} catch {
		// A refused permission leaves the window on the current display.
		return null;
	}
}

const CLOSE_POLL_MS = 500;

/**
 * Owns the audience window. The presenter window keeps the state and sends one
 * frame for each change. The audience window returns keys only.
 */
export class AudienceWindow {
	status = $state<AudienceStatus>('closed');
	/** True when the application put the window on the second display. */
	placed = $state(false);
	/** True when the native command made the window full screen. Web placement never does. */
	fullscreen = $state(false);
	/** Changes at each connection, so a reloaded window gets the current frame. */
	connection = $state(0);
	private channel: BroadcastChannel | null = null;
	private handle: Window | null = null;
	private native = false;
	private nativeWork: Promise<void> = Promise.resolve();
	private stopClosed: (() => void) | null = null;
	private poll: ReturnType<typeof setInterval> | undefined;

	constructor(
		private readonly onKey: (key: string) => void,
		private readonly onExit: () => void
	) {}

	get active(): boolean {
		return this.status === 'open' || this.status === 'opening';
	}

	/** True when the platform reports a second display without a request. */
	get secondDisplayKnown(): boolean {
		return nativeAudienceAvailable() || displaysExtended();
	}

	/**
	 * Call this in the click handler: the browser permits a window and the
	 * display request only for a user action.
	 */
	open(automatic = false, onLeaveFullscreen?: () => void): void {
		this.close();
		const session = Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) =>
			part.toString(36)
		).join('-');
		const channel = audienceChannel(session);
		if (!channel) {
			this.status = 'unavailable';
			return;
		}
		this.channel = channel;
		this.status = 'opening';
		if (nativeAudienceAvailable()) {
			this.native = true;
			this.listen(channel, Promise.resolve(null));
			this.listenClosed(channel, session);
			this.enqueueNative('open audience window', async () => {
				if (this.channel !== channel) return;
				// A window that is created while this window is full screen can be
				// drawn synchronously during its own creation, which deadlocked the
				// event loop before tao 0.37.3. On one display the audience window
				// shares this display, so start the full-screen exit before the
				// native window creation. The exit itself is asynchronous and
				// completes after the window exists; tao 0.37.3 is the root fix
				// for the deadlock, this ordering reduces the exposure window.
				let leaveFirst = false;
				if (!automatic) {
					try {
						leaveFirst = !(await nativeSecondDisplay());
					} catch (error) {
						reportError('query the second display', error);
					}
				}
				if (this.channel !== channel) return;
				if (leaveFirst) onLeaveFullscreen?.();
				let placement: NativeAudiencePlacement;
				try {
					placement = await showNativeAudience(session, automatic);
				} catch (error) {
					reportError('open audience window', error);
					if (this.channel === channel) this.release('failed');
					// The display step can fail after the window opened.
					await hideNativeAudience();
					return;
				}
				if (this.channel !== channel) return;
				this.placed = this.fullscreen = placement === 'second-display';
				if (placement === 'none') this.release('closed');
				// A display can disappear between the query and the creation.
				else if (placement === 'window' && !leaveFirst) onLeaveFullscreen?.();
			});
			return;
		}
		// Start the display request first: a new window uses the user action.
		const display = secondDisplay();
		const { origin, pathname } = window.location;
		const url = `${origin}${pathname}?audience=${session}`;
		const handle = window.open(url, `mdsh-audience-${session}`, 'popup,width=960,height=540');
		if (!handle) {
			this.release('blocked');
			return;
		}
		this.handle = handle;
		this.listen(channel, display);
		this.poll = setInterval(() => {
			if (handle.closed) this.release('closed');
		}, CLOSE_POLL_MS);
	}

	private listen(channel: BroadcastChannel, display: Promise<DetailedScreen | null>) {
		channel.onmessage = (event: MessageEvent<PresenterMessage>) => {
			if (this.channel !== channel) return;
			const message = event.data;
			if (message.type === 'ready') {
				this.status = 'open';
				this.connection += 1;
				if (this.connection === 1) void this.place(channel, display);
			} else if (message.type === 'bye') this.status = 'closed';
			else if (message.type === 'exit') this.onExit();
			else if (message.type === 'key') this.onKey(message.key);
		};
	}

	private listenClosed(channel: BroadcastChannel, session: string) {
		void listenNativeAudienceClosed((closedSession) => {
			if (this.channel !== channel || closedSession !== session) return;
			this.release('closed');
		})
			.then((stop) => {
				if (this.channel !== channel) {
					stop();
					return;
				}
				this.stopClosed?.();
				this.stopClosed = stop;
			})
			.catch((error: unknown) => reportError('listen audience window', error));
	}

	private async place(channel: BroadcastChannel, display: Promise<DetailedScreen | null>) {
		const target = await display;
		const handle = this.handle;
		if (!target || !handle || handle.closed || this.channel !== channel) return;
		handle.moveTo(target.availLeft, target.availTop);
		handle.resizeTo(target.availWidth, target.availHeight);
		this.placed = true;
	}

	publish(frame: AudienceFrame): void {
		this.post({ type: 'frame', frame });
	}

	private post(message: AudienceMessage): void {
		this.channel?.postMessage(message);
	}

	/** Closes the window. The method does nothing when no window is open. */
	close(): void {
		this.post({ type: 'end' });
		this.handle?.close();
		if (this.native) {
			this.enqueueNative('close audience window', () => hideNativeAudience());
		}
		this.release('closed');
	}

	private enqueueNative(scope: string, step: () => Promise<void>): void {
		this.nativeWork = this.nativeWork.then(step).catch((error: unknown) => {
			reportError(scope, error);
		});
	}

	private release(status: AudienceStatus): void {
		clearInterval(this.poll);
		this.poll = undefined;
		this.stopClosed?.();
		this.stopClosed = null;
		this.channel?.close();
		this.channel = null;
		this.handle = null;
		this.native = false;
		this.placed = false;
		this.fullscreen = false;
		this.connection = 0;
		this.status = status;
	}
}
