// Opt-in preference for the global quick-capture shortcut. The preference
// persists before the native registration runs, so a restart can retry it.
// The native calls stay in `capture.ts` and its dynamic Tauri imports.

import { browser } from '$app/env';
import { IS_DESKTOP_EDITION } from './edition';
import { readPreference, writePreference } from './preferences';
import { t } from './i18n';
import { isMac } from './platform';
import { reportWarning } from './report';
import { formatAccelerator, type RecordedAccelerator } from './capture-accelerator';
import {
	captureErrorMessage,
	captureStatus,
	registerCaptureShortcut,
	showCaptureWindow,
	unregisterCaptureShortcut,
	type CaptureStatus
} from './capture';

export const CAPTURE_SHORTCUT_KEY = 'mdsh:capture-shortcut';
export const CAPTURE_LABEL_KEY = 'mdsh:capture-shortcut-label';
export const CAPTURE_ENABLED_KEY = 'mdsh:capture-enabled';
export const DEFAULT_CAPTURE_SHORTCUT = 'CommandOrControl+Shift+Space';

class CaptureSettingsStore {
	shortcut = $state(DEFAULT_CAPTURE_SHORTCUT);
	/** Key of the recorded shortcut, as the keyboard layout shows it. */
	keyLabel = $state<string | null>(null);
	enabled = $state(false);
	status = $state<CaptureStatus>({ registered: false, shortcut: null });
	busy = $state(false);
	error = $state('');
	loaded = $state(false);

	load(): void {
		if (!browser) return;
		this.shortcut = readPreference(CAPTURE_SHORTCUT_KEY) ?? DEFAULT_CAPTURE_SHORTCUT;
		this.keyLabel = readPreference(CAPTURE_LABEL_KEY) || null;
		this.enabled = readPreference(CAPTURE_ENABLED_KEY) === '1';
		this.loaded = true;
	}

	async refreshStatus(): Promise<void> {
		if (!IS_DESKTOP_EDITION) return;
		try {
			this.status = await captureStatus();
			this.reconcile();
		} catch (error) {
			this.error = captureErrorMessage(error);
		}
	}

	/**
	 * The native status is the source of truth after every operation. Persist
	 * the actual state so a restart cannot claim that a missing binding is on.
	 */
	private reconcile(): void {
		if (this.enabled === this.status.registered) return;
		this.enabled = this.status.registered;
		this.persist();
	}

	/** Applies the persisted preference once at startup. */
	async applyStartup(): Promise<void> {
		this.load();
		if (!IS_DESKTOP_EDITION) return;
		if (!this.enabled) {
			await this.refreshStatus();
			if (this.status.registered) await this.unregister();
			return;
		}
		await this.register();
	}

	private persist(): void {
		writePreference(CAPTURE_SHORTCUT_KEY, this.shortcut);
		writePreference(CAPTURE_LABEL_KEY, this.keyLabel ?? '');
		writePreference(CAPTURE_ENABLED_KEY, this.enabled ? '1' : '0');
	}

	/** Readable form of the stored shortcut, or of another accelerator. */
	display(accelerator = this.shortcut, key = this.keyLabel): string {
		const label = accelerator.endsWith('+Space') ? t('settings.captureKeySpace') : key;
		return formatAccelerator(accelerator, label, isMac());
	}

	/** The system refused a registration. The previous one stays active. */
	private reportUnavailable(error: unknown, shortcut: string): void {
		reportWarning('register quick capture shortcut', error);
		this.error = t('settings.captureShortcutUnavailable', { shortcut });
	}

	private async register(): Promise<boolean> {
		this.busy = true;
		this.error = '';
		try {
			await registerCaptureShortcut(this.shortcut);
			await this.refreshStatus();
			return this.status.registered;
		} catch (error) {
			await this.refreshStatus();
			this.reconcile();
			this.reportUnavailable(error, this.display());
			return false;
		} finally {
			this.busy = false;
		}
	}

	private async unregister(): Promise<boolean> {
		this.busy = true;
		this.error = '';
		try {
			await unregisterCaptureShortcut();
			await this.refreshStatus();
			return !this.status.registered;
		} catch (error) {
			this.error = captureErrorMessage(error);
			await this.refreshStatus();
			this.reconcile();
			return false;
		} finally {
			this.busy = false;
		}
	}

	async setEnabled(enabled: boolean): Promise<void> {
		if (!IS_DESKTOP_EDITION) {
			this.enabled = enabled;
			this.persist();
			return;
		}
		if (enabled) {
			const registered = await this.register();
			this.enabled = registered;
			this.persist();
			return;
		}
		const unregistered = await this.unregister();
		this.enabled = !unregistered;
		this.persist();
	}

	async setShortcut({ accelerator, key }: RecordedAccelerator): Promise<void> {
		const apply = () => {
			this.shortcut = accelerator;
			this.keyLabel = key;
		};
		if (!IS_DESKTOP_EDITION) {
			apply();
			this.persist();
			return;
		}
		this.busy = true;
		this.error = '';
		try {
			await registerCaptureShortcut(accelerator);
			// A disabled shortcut is registered only to learn that it is free.
			if (!this.enabled) await unregisterCaptureShortcut();
			apply();
			await this.refreshStatus();
		} catch (error) {
			await this.refreshStatus();
			this.reconcile();
			this.reportUnavailable(error, this.display(accelerator, key));
		} finally {
			this.busy = false;
			this.persist();
		}
	}

	async openWindow(): Promise<void> {
		if (!IS_DESKTOP_EDITION) return;
		this.error = '';
		try {
			await showCaptureWindow();
		} catch (error) {
			this.error = captureErrorMessage(error);
		}
	}
}

export const captureSettings = new CaptureSettingsStore();
