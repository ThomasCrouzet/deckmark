import { readPreference, writePreference } from '../preferences';

const TIMER_KEY = 'mdsh:present-timer';
const MAX_TIMER_DOCUMENTS = 200;
const TICK_MS = 250;

/** Formats seconds as mm:ss, or h:mm:ss from one hour. A minus sign marks overtime. */
export function formatClock(seconds: number): string {
	const total = Math.abs(seconds);
	const hours = Math.floor(total / 3600);
	const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
	const rest = String(total % 60).padStart(2, '0');
	return `${seconds < 0 ? '-' : ''}${hours > 0 ? `${hours}:` : ''}${minutes}:${rest}`;
}

/**
 * The one clock of a running presentation. Each view reads this object, so no
 * view keeps its own time. It reads the wall clock, because a background window
 * can delay its intervals.
 */
export class PresentationClock {
	running = $state(false);
	/** Complete seconds since the start, without the paused time. */
	elapsed = $state(0);
	private origin = 0;
	private accumulated = 0;
	private interval: ReturnType<typeof setInterval> | undefined;

	private milliseconds(): number {
		return this.accumulated + (this.running ? Math.max(0, Date.now() - this.origin) : 0);
	}

	private update = () => {
		this.elapsed = Math.floor(this.milliseconds() / 1000);
	};

	start() {
		this.stop();
		this.accumulated = 0;
		this.elapsed = 0;
		this.resume();
	}

	resume() {
		if (this.running) return;
		this.origin = Date.now();
		this.running = true;
		this.interval = setInterval(this.update, TICK_MS);
	}

	stop() {
		clearInterval(this.interval);
		this.accumulated = this.milliseconds();
		this.running = false;
		this.update();
	}

	/** Returns to zero and keeps the running or paused state. */
	reset() {
		this.accumulated = 0;
		this.origin = Date.now();
		this.elapsed = 0;
	}
}

function timerDocuments(): string[] {
	try {
		const value: unknown = JSON.parse(readPreference(TIMER_KEY) ?? '[]');
		return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
	} catch {
		return [];
	}
}

/**
 * The timer choice is a view setting of this device. It stays out of the file,
 * so a presentation does not change its document.
 */
export function readTimerVisible(fileId: string): boolean {
	return timerDocuments().includes(fileId);
}

export function writeTimerVisible(fileId: string, visible: boolean): void {
	const others = timerDocuments().filter((id) => id !== fileId);
	const next = visible ? [...others, fileId].slice(-MAX_TIMER_DOCUMENTS) : others;
	writePreference(TIMER_KEY, next.length ? JSON.stringify(next) : null);
}
