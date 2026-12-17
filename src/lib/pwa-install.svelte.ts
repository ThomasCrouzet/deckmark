// Install prompt state for Chromium and the iOS Add to Home Screen hint.
// No network request and no new storage: the dismissal is one localStorage key.
import { browser } from '$app/env';

const DISMISS_KEY = 'mdsh:install-hint-dismissed';

interface BeforeInstallPromptEvent extends Event {
	prompt: () => Promise<void>;
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

class PwaInstallState {
	canInstall = $state(false);
	iosHint = $state(false);
	deferred: BeforeInstallPromptEvent | null = null;
	dismissed = $state(false);

	readDismissed(): boolean {
		try {
			return localStorage.getItem(DISMISS_KEY) === '1';
		} catch {
			return false;
		}
	}

	detectIosHint(): boolean {
		const userAgent = navigator.userAgent ?? '';
		const ios =
			/iPad|iPhone|iPod/.test(userAgent) ||
			(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
		const standalone =
			(typeof window.matchMedia === 'function' &&
				window.matchMedia('(display-mode: standalone)').matches) ||
			(navigator as Navigator & { standalone?: boolean }).standalone === true;
		return ios && !standalone && !this.dismissed;
	}

	init(): () => void {
		if (!browser) return () => {};
		this.dismissed = this.readDismissed();
		this.iosHint = this.detectIosHint();
		const onPrompt = (event: Event) => {
			const promptEvent = event as BeforeInstallPromptEvent;
			promptEvent.preventDefault();
			this.deferred = promptEvent;
			this.canInstall = true;
		};
		const onInstalled = () => {
			this.deferred = null;
			this.canInstall = false;
		};
		window.addEventListener('beforeinstallprompt', onPrompt);
		window.addEventListener('appinstalled', onInstalled);
		return () => {
			window.removeEventListener('beforeinstallprompt', onPrompt);
			window.removeEventListener('appinstalled', onInstalled);
		};
	}

	async promptInstall(): Promise<void> {
		const event = this.deferred;
		if (!event) return;
		this.deferred = null;
		try {
			await event.prompt();
			await event.userChoice;
		} catch {
			// The browser consumed the prompt event or rejected the prompt.
		} finally {
			this.canInstall = false;
		}
	}

	dismissHint(): void {
		this.dismissed = true;
		this.iosHint = false;
		try {
			localStorage.setItem(DISMISS_KEY, '1');
		} catch {
			// Storage can be unavailable; the hint stays dismissed in memory.
		}
	}
}

export const pwaInstall = new PwaInstallState();
