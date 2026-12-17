// Shared helpers for the Desktop Complete quick-capture window.
// The native command bridge lives in `capture-native.ts`. The Web Light build
// aliases that module to a stub, so no command name or Tauri import enters the
// Web bundle.

export type { CaptureStatus } from '#lib/capture-native.js';
export {
	showCaptureWindow,
	hideCaptureWindow,
	registerCaptureShortcut,
	unregisterCaptureShortcut,
	captureStatus,
	onCaptureReset
} from '#lib/capture-native.js';

export function captureErrorMessage(error: unknown): string {
	if (typeof error === 'string') return error;
	if (error instanceof Error) return error.message;
	return String(error);
}
