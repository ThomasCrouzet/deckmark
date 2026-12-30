// Native bridge for the audience window of DeckMark Desktop.
// The Web Light build aliases this module to `audience-native.web.ts`, so no
// command name or Tauri import enters the Web bundle.

import { isDesktop } from '../desktop';

export type NativeAudiencePlacement = 'second-display' | 'window' | 'none';

export function nativeAudienceAvailable(): boolean {
	return isDesktop();
}

/** Returns whether a display that does not hold the main window exists. */
export async function nativeSecondDisplay(): Promise<boolean> {
	const { invoke } = await import('@tauri-apps/api/core');
	return invoke<boolean>('desktop_audience_second_display');
}

/** Opens the audience window. `secondDisplayOnly` opens nothing on one display. */
export async function showNativeAudience(
	session: string,
	secondDisplayOnly: boolean
): Promise<NativeAudiencePlacement> {
	const { invoke } = await import('@tauri-apps/api/core');
	return invoke<NativeAudiencePlacement>('desktop_audience_show', { session, secondDisplayOnly });
}

export async function hideNativeAudience(): Promise<void> {
	const { invoke } = await import('@tauri-apps/api/core');
	await invoke('desktop_audience_hide');
}

/** Calls the callback with the session of the destroyed audience window. */
export async function listenNativeAudienceClosed(
	onClosed: (session: string) => void
): Promise<() => void> {
	const { listen } = await import('@tauri-apps/api/event');
	return listen<string>('mdsh://audience-closed', (event) => onClosed(event.payload));
}
