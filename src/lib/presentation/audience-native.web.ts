// Web Light boundary: this edition opens a browser window for the audience.

export type NativeAudiencePlacement = 'second-display' | 'window' | 'none';

export function nativeAudienceAvailable(): boolean {
	return false;
}

export async function nativeSecondDisplay(): Promise<boolean> {
	return false;
}

export async function showNativeAudience(
	_session: string,
	_secondDisplayOnly: boolean
): Promise<NativeAudiencePlacement> {
	void _session;
	void _secondDisplayOnly;
	return 'none';
}

export async function hideNativeAudience(): Promise<void> {}

export async function listenNativeAudienceClosed(
	_onClosed: (session: string) => void
): Promise<() => void> {
	void _onClosed;
	return () => {};
}
