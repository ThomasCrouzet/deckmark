// The opt-in setting of the performance dashboard (issue #945). This module
// stays small on purpose: the app entry imports it at boot to decide whether
// the sampler chunk is loaded, so it must not pull the sampler itself into
// the startup graph. Sampling is disabled by default.
import { readPreference, writePreference } from '#lib/preferences.js';

export const PERF_SETTING_KEY = 'mdsh:perf-sampling';

export function isPerfEnabled(): boolean {
	return readPreference(PERF_SETTING_KEY) === '1';
}

export function writePerfEnabled(on: boolean): void {
	writePreference(PERF_SETTING_KEY, on ? '1' : null);
}
