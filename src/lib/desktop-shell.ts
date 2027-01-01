/**
 * Connects the Tauri native menu, argv and file-association open events, and
 * menu events to frontend handlers. The window-state plugin manages window state.
 *
 * All `@tauri-apps/*` imports are dynamic - never static from the boot graph.
 */

import { isDesktop } from './desktop';
import { reportError, reportWarning } from './report';
import { t, type MessageKey } from './i18n';
import type { PredefinedMenuItemOptions } from '@tauri-apps/api/menu';
import type { NativeDiskGrant } from './disk-tauri';
import { isMac } from './platform';
import { keyboardStore } from './ui/keyboard.svelte';

export type DesktopMenuAction =
	| 'new'
	| 'open'
	| 'save'
	| 'save-as'
	| 'save-disk'
	| 'export-md'
	| 'export-pdf'
	| 'export-html'
	| 'export-zip'
	| 'close-file'
	| 'settings'
	| 'quit'
	| 'close-window'
	| 'undo'
	| 'redo'
	| 'cut'
	| 'copy'
	| 'paste'
	| 'selectAll';

export interface DesktopMenuLabels {
	file: string;
	edit: string;
	newFile: string;
	open: string;
	save: string;
	saveAs: string;
	saveToDisk: string;
	exportMarkdown: string;
	exportPdf: string;
	exportHtml: string;
	exportZip: string;
	settings: string;
}

export interface DesktopShellHandlers {
	onMenuAction: (action: DesktopMenuAction) => void | Promise<void>;
	/** Native capabilities from argv, OS "Open with" and subsequent open events. */
	onOpenPaths: (grants: NativeDiskGrant[]) => string[] | Promise<string[]>;
	labels?: DesktopMenuLabels;
	getLabels?: () => DesktopMenuLabels;
	onBeforeClose?: () => void | Promise<void>;
}

/**
 * Initializes native menu + open-path listeners. No-op outside the desktop shell.
 * Returns a dispose function that unsubscribes listeners.
 */
export async function initDesktopShell(handlers: DesktopShellHandlers): Promise<() => void> {
	if (!isDesktop()) return () => {};

	const unsubs: Array<() => void> = [];
	let menuQueue = Promise.resolve();
	let capturingShortcut = false;
	const updateMenu = () => {
		menuQueue = menuQueue
			.catch(() => {})
			.then(async () => {
				const labels = handlers.getLabels?.() ?? handlers.labels;
				if (!labels) throw new Error('Desktop menu labels are unavailable.');
				await installAppMenu(handlers.onMenuAction, labels, capturingShortcut);
			});
		return menuQueue;
	};

	try {
		await updateMenu();
	} catch (err) {
		reportWarning('initialize desktop menu', err);
	}
	const onLocaleChange = () => {
		void updateMenu().catch((err: unknown) => reportWarning('update desktop menu locale', err));
	};
	window.addEventListener('mdsh:locale-change', onLocaleChange);
	window.addEventListener('mdsh:shortcuts-change', onLocaleChange);
	unsubs.push(() => window.removeEventListener('mdsh:locale-change', onLocaleChange));
	unsubs.push(() => window.removeEventListener('mdsh:shortcuts-change', onLocaleChange));
	const onFocusChange = () => {
		const capturing = document.activeElement?.hasAttribute('data-shortcut-capture') ?? false;
		if (capturing === capturingShortcut) return;
		capturingShortcut = capturing;
		void updateMenu().catch((err: unknown) =>
			reportWarning('update desktop shortcut capture', err)
		);
	};
	document.addEventListener('focusin', onFocusChange);
	document.addEventListener('focusout', onFocusChange);
	unsubs.push(() => {
		document.removeEventListener('focusin', onFocusChange);
		document.removeEventListener('focusout', onFocusChange);
	});
	unsubs.push(installExternalLinkHandler());

	interface PendingGrant extends NativeDiskGrant {
		queuedPath: string;
	}
	interface PendingDelivery {
		grants: PendingGrant[];
		rejected: Array<{ path: string; reason: string }>;
		remaining: number;
	}
	let openQueue = Promise.resolve();
	const drainPending = () => {
		const next = openQueue.then(async () => {
			const { invoke } = await import('@tauri-apps/api/core');
			const excludedPaths = new Set<string>();
			let remaining: number;
			do {
				const pending = await invoke<PendingDelivery>('take_pending_open_paths', {
					excludePaths: [...excludedPaths]
				});
				if (!pending || !Array.isArray(pending.grants) || !Array.isArray(pending.rejected))
					throw new Error('Invalid pending file delivery');
				remaining = pending.remaining;
				if (pending.rejected.length > 0) {
					const details = pending.rejected
						.slice(0, 5)
						.map(({ path, reason }) => `${path}: ${reason}`)
						.join('\n');
					reportError('rejected desktop files', new Error(details), {
						notifyUser: t('page.openFromDiskError')
					});
					await invoke('ack_pending_open_paths', {
						processed: [],
						rejectedPaths: pending.rejected.map(({ path }) => path)
					});
				}
				if (pending.grants.length > 0) {
					const processedTokens = new Set(await handlers.onOpenPaths(pending.grants));
					const knownTokens = new Set(pending.grants.map(({ token }) => token));
					for (const token of processedTokens) {
						if (!knownTokens.has(token)) throw new Error('Unknown processed file capability');
					}
					const processed = pending.grants
						.filter(({ token }) => processedTokens.has(token))
						.map(({ token, queuedPath }) => ({ token, queuedPath }));
					for (const grant of pending.grants) {
						if (!processedTokens.has(grant.token)) excludedPaths.add(grant.queuedPath);
					}
					if (processed.length > 0)
						await invoke('ack_pending_open_paths', { processed, rejectedPaths: [] });
				}
				if (remaining > 0 && pending.grants.length === 0 && pending.rejected.length === 0)
					throw new Error('Pending file delivery made no progress');
			} while (remaining > 0);
		});
		openQueue = next.catch(() => {});
		return next;
	};

	try {
		const unlistenOpen = await listenOpenPaths(drainPending);
		unsubs.push(unlistenOpen);
	} catch (err) {
		reportWarning('initialize desktop file listener', err);
	}

	try {
		await drainPending();
	} catch (err) {
		reportWarning('read pending desktop files', err);
	}
	if (handlers.onBeforeClose) {
		try {
			unsubs.push(await installCloseGuard(handlers.onBeforeClose));
		} catch (err) {
			// The application is still open and no save failed. A startup warning
			// must not claim that the latest changes could not be saved.
			reportWarning('install desktop close guard', err);
		}
	}

	return () => {
		for (const u of unsubs) u();
	};
}

async function installAppMenu(
	onAction: DesktopShellHandlers['onMenuAction'],
	labels: DesktopMenuLabels,
	capturingShortcut: boolean
): Promise<void> {
	const { Menu, MenuItem, PredefinedMenuItem, Submenu } = await import('@tauri-apps/api/menu');

	const mac = isMac();
	// GTK predefined Edit items need libxdo, and GTK does not implement the
	// predefined CloseWindow or Quit items. Use custom items on Linux.
	const linux = !mac && typeof navigator !== 'undefined' && /Linux/i.test(navigator.userAgent);
	// AppKit consumes menu shortcuts. Windows and Linux use the webview handler.
	const accelerator = (id: DesktopMenuAction) => {
		if (!mac || capturingShortcut) return {};
		const binding = keyboardStore.binding(id === 'open' ? 'import' : id);
		return binding ? { accelerator: `Cmd+${binding.shift ? 'Shift+' : ''}${binding.key}` } : {};
	};
	const item = async (id: DesktopMenuAction, text: string) =>
		MenuItem.new({
			id,
			text,
			...accelerator(id),
			action: () => {
				void Promise.resolve()
					.then(() => onAction(id))
					.catch((err: unknown) => {
						reportError(`desktop menu action "${id}"`, err);
					});
			}
		});

	const quitItem = async () =>
		MenuItem.new({
			id: 'quit',
			text: t('desktopMenu.quit'),
			...(mac && !capturingShortcut ? { accelerator: 'Cmd+Q' } : {}),
			// The single execution path (issue #975): the window control
			// dispatches through onMenuAction like every other menu item. The
			// registered handler keeps the exact native behavior.
			action: () => {
				void Promise.resolve()
					.then(() => onAction('quit'))
					.catch((err: unknown) => {
						reportError('desktop quit', err, { notifyUser: t('desktop.closeFailed') });
					});
			}
		});

	// A predefined item has an English label. Give each one a text in the app
	// language. The menu is rebuilt when the language changes.
	const native = (
		item: Exclude<NonNullable<PredefinedMenuItemOptions>['item'], 'Separator'>,
		key: MessageKey
	) => PredefinedMenuItem.new({ item, text: t(key, { app: t('brand.name') }) });

	const closeWindowItem = () =>
		linux
			? MenuItem.new({
					id: 'close-window',
					text: t('desktopMenu.closeWindow'),
					action: () => {
						void Promise.resolve()
							.then(() => onAction('close-window'))
							.catch((err: unknown) => {
								reportError('desktop close window', err, {
									notifyUser: t('desktop.closeFailed')
								});
							});
					}
				})
			: native('CloseWindow', 'desktopMenu.closeWindow');

	const editItem = (id: 'cut' | 'copy' | 'paste' | 'selectAll') =>
		MenuItem.new({
			id,
			text: t(`desktopMenu.${id}`),
			action: () => {
				void Promise.resolve()
					.then(() => onAction(id))
					.catch((err: unknown) => {
						reportError(`desktop menu action "${id}"`, err);
					});
			}
		});

	const fileMenu = await Submenu.new({
		text: labels.file,
		items: [
			await item('new', labels.newFile),
			await item('open', labels.open),
			await item('save', labels.save),
			await item('save-as', labels.saveAs),
			await PredefinedMenuItem.new({ item: 'Separator' }),
			await item('export-md', labels.exportMarkdown),
			await item('export-pdf', labels.exportPdf),
			await item('export-html', labels.exportHtml),
			await item('export-zip', labels.exportZip),
			...(mac
				? []
				: [
						await PredefinedMenuItem.new({ item: 'Separator' }),
						await item('settings', labels.settings)
					]),
			await PredefinedMenuItem.new({ item: 'Separator' }),
			...(mac ? [await item('close-file', t('palette.closeFile'))] : [await closeWindowItem()]),
			...(mac ? [] : [await quitItem()])
		]
	});

	const historyItem = (redo: boolean) =>
		MenuItem.new({
			id: redo ? 'redo' : 'undo',
			text: t(redo ? 'desktopMenu.redo' : 'desktopMenu.undo'),
			...(mac && !capturingShortcut ? { accelerator: redo ? 'Cmd+Shift+Z' : 'Cmd+Z' } : {}),
			action: () => {
				void Promise.resolve()
					.then(() => onAction(redo ? 'redo' : 'undo'))
					.catch((err: unknown) => {
						reportError(`desktop menu action "${redo ? 'redo' : 'undo'}"`, err);
					});
			}
		});
	const editMenu = await Submenu.new({
		text: labels.edit,
		items: [
			await historyItem(false),
			await historyItem(true),
			await PredefinedMenuItem.new({ item: 'Separator' }),
			...(linux
				? [
						await editItem('cut'),
						await editItem('copy'),
						await editItem('paste'),
						await editItem('selectAll')
					]
				: [
						await native('Cut', 'desktopMenu.cut'),
						await native('Copy', 'desktopMenu.copy'),
						await native('Paste', 'desktopMenu.paste'),
						await native('SelectAll', 'desktopMenu.selectAll')
					])
		]
	});

	const menus = [fileMenu, editMenu];
	let windowMenu;
	if (mac) {
		menus.unshift(
			await Submenu.new({
				text: t('brand.name'),
				items: [
					await native({ About: { name: t('brand.name') } }, 'desktopMenu.about'),
					await PredefinedMenuItem.new({ item: 'Separator' }),
					await item('settings', labels.settings),
					await PredefinedMenuItem.new({ item: 'Separator' }),
					await native('Services', 'desktopMenu.services'),
					await PredefinedMenuItem.new({ item: 'Separator' }),
					await native('Hide', 'desktopMenu.hide'),
					await native('HideOthers', 'desktopMenu.hideOthers'),
					await native('ShowAll', 'desktopMenu.showAll'),
					await PredefinedMenuItem.new({ item: 'Separator' }),
					await quitItem()
				]
			})
		);
		windowMenu = await Submenu.new({
			text: t('desktopMenu.window'),
			items: [
				await native('Minimize', 'desktopMenu.minimize'),
				await native('Fullscreen', 'desktopMenu.fullscreen'),
				await PredefinedMenuItem.new({ item: 'Separator' }),
				await native('BringAllToFront', 'desktopMenu.bringAllToFront')
			]
		});
		menus.push(windowMenu);
	}
	const menu = await Menu.new({ items: menus });
	const previous = await menu.setAsAppMenu();
	await windowMenu?.setAsWindowsMenuForNSApp();
	await previous?.close();
}

async function listenOpenPaths(drainPending: () => Promise<void>): Promise<() => void> {
	const { listen } = await import('@tauri-apps/api/event');
	const unlisten = await listen('mdsh://open-paths-pending', () => {
		void drainPending().catch((err: unknown) => {
			reportError('open from desktop event', err);
		});
	});
	return unlisten;
}

async function installCloseGuard(onBeforeClose: () => void | Promise<void>): Promise<() => void> {
	const [{ listen }, { invoke }] = await Promise.all([
		import('@tauri-apps/api/event'),
		import('@tauri-apps/api/core')
	]);
	let closing: Promise<void> | null = null;
	const reportCloseError = (err: unknown) => {
		reportError('desktop close', err, { notifyUser: t('desktop.closeFailed') });
	};
	const unlisten = await listen<number>('mdsh://close-request', ({ payload: requestId }) => {
		// Acknowledge requests during a save. This prevents a processed request
		// from running again after a persistence failure and reload.
		const acknowledge = () => invoke<void>('desktop_ack_close_request', { requestId });
		if (closing) {
			void Promise.resolve().then(acknowledge).catch(reportCloseError);
			return;
		}
		closing = Promise.resolve()
			.then(acknowledge)
			.then(async () => {
				try {
					await onBeforeClose();
				} catch (err) {
					reportCloseError(err);
					// An explicit refusal cancels the native close deadline.
					await invoke<void>('desktop_refuse_close');
					return;
				}
				await invoke<void>('desktop_complete_close');
			})
			.catch(reportCloseError)
			.finally(() => {
				closing = null;
			});
	});
	try {
		await invoke('desktop_arm_close_guard');
	} catch (err) {
		unlisten();
		throw err;
	}
	return unlisten;
}

function installExternalLinkHandler(): () => void {
	const onClick = (event: MouseEvent) => {
		const target = event.target;
		if (!(target instanceof Element)) return;
		const anchor = target.closest<HTMLAnchorElement>('a[href]');
		if (!anchor || anchor.hasAttribute('download') || anchor.hasAttribute('data-mdsh-wiki')) return;
		const raw = anchor.getAttribute('href') ?? '';
		if (raw.startsWith('#')) return;
		let url: URL;
		try {
			url = new URL(anchor.href, window.location.href);
		} catch (err) {
			event.preventDefault();
			reportError('desktop link', err, { notifyUser: t('desktop.linkFailed') });
			return;
		}
		if (url.origin === window.location.origin && url.pathname === window.location.pathname) return;
		event.preventDefault();
		event.stopPropagation();
		if (!/^https?:$/.test(url.protocol) || url.origin === window.location.origin) {
			reportError('desktop link', new Error('Unsupported external link'), {
				notifyUser: t('desktop.linkFailed')
			});
			return;
		}
		void import('@tauri-apps/api/core')
			.then(({ invoke }) => invoke('desktop_open_external', { url: url.href }))
			.catch((err: unknown) => {
				reportError('desktop link', err, { notifyUser: t('desktop.linkFailed') });
			});
	};
	document.addEventListener('click', onClick, true);
	return () => document.removeEventListener('click', onClick, true);
}

/**
 * Closes the current native window (native menu Close item). Kept in this
 * module because the web edition aliases it to desktop-shell.web.ts: the
 * `@tauri-apps/api/window` import must never reach a web artifact
 * (scripts/check-edition-boundaries.mjs).
 */
export async function closeAppWindow(): Promise<void> {
	const { getCurrentWindow } = await import('@tauri-apps/api/window');
	await getCurrentWindow().close();
}
