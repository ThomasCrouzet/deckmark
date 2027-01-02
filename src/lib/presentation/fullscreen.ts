// The order of the full-screen requests of the page.
//
// WebKit on macOS ends an exit in steps. For a short time near the event that
// reports the exit, a new request leaves the WebView in no window for good. The
// application is then blank, and the next native call on the WebView panics
// (#1028). Thus each request waits for the event of the exit and a settle time.
// The state belongs to the document, because a new editor can follow an exit.

const SETTLE_MS = 500;
let leaving = false;
let leftAt = -Infinity;
let pending: (() => void) | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let listening = false;

function onChange() {
	if (document.fullscreenElement) return;
	leaving = false;
	leftAt = performance.now();
	run();
}

function run() {
	clearTimeout(timer);
	if (!pending || leaving) return;
	const wait = leftAt + SETTLE_MS - performance.now();
	if (wait > 0) {
		timer = setTimeout(run, wait);
		return;
	}
	const request = pending;
	pending = undefined;
	request();
}

/** Adds the one listener of the document. It stays for the life of the page. */
function listen() {
	if (listening) return;
	listening = true;
	document.addEventListener('fullscreenchange', onChange);
}

/** Runs the full-screen request now, or after the end of the current exit. */
export function requestFullscreenWhenSettled(request: () => void): void {
	listen();
	pending = request;
	run();
}

/** Drops a request that waits. */
export function cancelFullscreenRequest(): void {
	pending = undefined;
	clearTimeout(timer);
}

/** Leaves full screen and holds the next request until the exit has its event. */
export function exitFullscreen(): void {
	listen();
	cancelFullscreenRequest();
	if (!document.fullscreenElement || typeof document.exitFullscreen !== 'function') return;
	leaving = true;
	document.exitFullscreen().catch(() => {
		// No exit event follows a refused exit.
		leaving = false;
		run();
	});
}
