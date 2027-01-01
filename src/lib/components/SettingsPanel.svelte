<script lang="ts">
	// §2.2 - Centralized settings panel.
	//
	// Groups in a single discoverable place the previously scattered preferences
	// (theme, editor width, focus/typewriter/TOC modes) + backup
	// management (§1.1). Lazy-loaded modal (cf. ui/modals), focus-trap, dark/light.
	//
	// The preference stores (theme/editorWidth/prefs) are injected as props
	// (runes factories from the parent). Backup directly calls the `backup`
	// service + reloads the stores - pattern identical to the other panels.

	import { tick, onMount } from 'svelte';
	import type { Component } from 'svelte';
	import { browser } from '$app/env';
	import { t, i18n, LOCALES, LOCALE_LABELS, type MessageKey } from '#lib/i18n/index.js';
	import { IS_DESKTOP_EDITION } from '#lib/edition.js';
	import { focusTrap, visualViewportPanel } from '#lib/a11y/focusTrap.js';
	import { isComposingKey, isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { pwaInstall } from '#lib/pwa-install.svelte.js';
	import { coreCommands } from '#lib/ui/commands.js';
	import {
		eventBindings,
		isReservedShortcut,
		keyboardStore,
		type ShortcutError
	} from '#lib/ui/keyboard.svelte.js';
	import { formatKbd, isMac } from '#lib/platform.js';
	import { isDesktop } from '#lib/desktop.js';
	import { EDITOR, IMPORT_LIMITS } from '#lib/config.js';
	import {
		IMAGE_MAX_EDGES,
		IMAGE_QUALITIES,
		imageImportSettings,
		type ImageQuality
	} from '#lib/image-import-settings.svelte.js';
	import { PRINT_PAGE, PRINT_TEXT_WIDTH_MM } from '#lib/render/print-geometry.js';
	import { readUtf8File } from '#lib/import-limits.js';
	import { notify } from '#lib/notify.svelte.js';
	import { promptStore } from '#lib/prompt.svelte.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { workspaceStore } from '#lib/workspaces.svelte.js';
	import { templatesStore } from '#lib/templates.svelte.js';
	import { snippetsStore } from '#lib/snippets.svelte.js';
	import {
		downloadBackup,
		restoreFromText,
		isEncryptedBackup,
		inspectBackupText,
		serializeBackup
	} from '#lib/services/backup.js';
	import { version } from '../../../package.json';
	import { publicHostInfo } from '#lib/host.js';
	import { editionManifest } from '#lib/edition.js';
	import { captureSettings } from '#lib/capture-settings.svelte.js';
	import { acceleratorFromEvent } from '#lib/capture-accelerator.js';
	import { offlineState } from '#lib/ui/offline.svelte.js';
	import { retryOfflineSetup } from '#lib/ui/pwa-update.js';
	import type { TemplateRow } from '#lib/db.js';
	import { reportError } from '#lib/report.js';
	import { spinnerStore } from '#lib/spinner.svelte.js';
	import { themeStore } from '#lib/ui/theme.svelte.js';
	import { aiStore } from '#lib/ai/store.svelte.js';
	import {
		formatStorageBytes,
		getStorageHealth,
		recordExternalBackupFailure,
		recordExternalBackupSuccess,
		type StorageHealth
	} from '#lib/storage.js';
	import type { createEditorWidth, EditorWidth } from '#lib/ui/editor-width.svelte.js';
	import type { createUiPrefs } from '#lib/ui/prefs.svelte.js';
	import type { ThemePref } from '#lib/theme.js';
	import { asset } from '$app/paths';
	import { currentLayoutClass, layoutClass, type LayoutClass } from '#lib/ui/breakpoints.js';
	import { diagnosticsEn } from '#lib/i18n/messages/diagnostics-en.js';
	import { diagnosticsFr } from '#lib/i18n/messages/diagnostics-fr.js';
	import { performanceEn } from '#lib/i18n/messages/performance-en.js';
	import { performanceFr } from '#lib/i18n/messages/performance-fr.js';
	import {
		Activity,
		Archive,
		ArrowLeft,
		Check,
		ChevronLeft,
		ChevronRight,
		Clipboard,
		Download,
		ExternalLink,
		FileCheck,
		Gauge,
		Globe,
		HardDrive,
		Info,
		Keyboard,
		LayoutTemplate,
		Lock,
		Monitor,
		Palette,
		Pencil,
		RotateCcw,
		ShieldCheck,
		Sparkles,
		SquarePen,
		Trash2,
		TriangleAlert,
		Upload,
		X,
		Bot
	} from '@lucide/svelte';
	import SettingsAiSection from './SettingsAiSection.svelte';
	import SettingsAgentsSection from './SettingsAgentsSection.svelte';
	import { agentEn } from '#lib/i18n/messages/agent-en.js';
	import { agentFr } from '#lib/i18n/messages/agent-fr.js';
	import BackupStatus from './BackupStatus.svelte';
	import type { BackupVerifyReport } from '#lib/services/backup-verify.js';
	import {
		readBackupChecks,
		recordBackupCheck,
		recordBackupExport,
		verificationEnvironment
	} from '#lib/backup-status.js';

	interface Props {
		open: boolean;
		onClose: () => void;
		editorWidth: ReturnType<typeof createEditorWidth>;
		prefs: ReturnType<typeof createUiPrefs>;
	}

	let { open, onClose, editorWidth, prefs }: Props = $props();

	let closeButton: HTMLButtonElement | null = $state(null);
	let dialogEl: HTMLDivElement | null = $state(null);
	// A prompt inerts this dialog, so the browser can drop focus to the body.
	// The prompt trap restores the control that opened it; this is the fallback
	// for the case where no such control is reachable.
	let promptWasOpen = false;
	$effect(() => {
		const promptOpen = promptStore.open;
		if (promptWasOpen && !promptOpen && open) {
			// The prompt trap restores focus in a microtask. Run after that
			// restore so the check sees its result.
			void tick().then(() => {
				requestAnimationFrame(() => {
					if (!open || promptStore.open) return;
					const active = document.activeElement;
					// A restored control inside this dialog keeps the keyboard.
					if (active && active !== document.body && dialogEl?.contains(active)) return;
					closeButton?.focus();
				});
			});
		}
		promptWasOpen = promptOpen;
	});
	// DeckMark 4 (decision O3): a full view with one section on screen. The
	// layout follows the design classes of `#lib/ui/breakpoints.js`:
	//   desktop  navigation column 264 and a 720 content column
	//   tablet   section list 320 (290 below 1000) and a section page
	//   phone    section list, then one section page (two levels)
	// Every section stays mounted. The sections that are not on screen are
	// `hidden`, so their state and listeners stay the same as in 3.1.0.
	type SectionId =
		| 'appearance'
		| 'ai'
		| 'agents'
		| 'capture'
		| 'editor'
		| 'shortcuts'
		| 'display'
		| 'templates'
		| 'data'
		| 'diagnostics'
		| 'performance'
		| 'host'
		| 'about';
	let layout = $state<LayoutClass>(currentLayoutClass());
	let current = $state<SectionId | null>(null);
	const QUALITY_LABELS: Record<ImageQuality, MessageKey> = {
		small: 'settings.imageQualitySmall',
		balanced: 'settings.imageQualityBalanced',
		high: 'settings.imageQualityHigh'
	};
	let contentEl = $state<HTMLDivElement | null>(null);
	const navRows: Partial<Record<SectionId, HTMLButtonElement>> = $state({});
	const sectionHeadings: Partial<Record<SectionId, HTMLElement>> = $state({});
	const shown = $derived<SectionId | null>(current ?? (layout === 'phone' ? null : 'appearance'));
	const diagnosticsTitle = $derived(
		(i18n.locale === 'fr' ? diagnosticsFr : diagnosticsEn)['settings.diagnostics']
	);
	const agentTitle = $derived((i18n.locale === 'fr' ? agentFr : agentEn)['agent.title']);
	const performanceTitle = $derived(
		(i18n.locale === 'fr' ? performanceFr : performanceEn)['settings.performance']
	);
	// Product order (desktop frames). The phone and tablet frames move AI
	// connection after Data.
	const PRODUCT_ORDER: SectionId[] = [
		'appearance',
		'ai',
		'agents',
		'capture',
		'editor',
		'shortcuts',
		'display',
		'templates',
		'data',
		'diagnostics',
		'performance',
		'host',
		'about'
	];
	const TOUCH_ORDER: SectionId[] = [
		'appearance',
		'editor',
		'shortcuts',
		'display',
		'templates',
		'data',
		'ai',
		'agents',
		'capture',
		'diagnostics',
		'performance',
		'host',
		'about'
	];
	const SECTION_ICONS: Record<SectionId, typeof Palette> = {
		appearance: Palette,
		ai: Sparkles,
		agents: Bot,
		capture: Clipboard,
		editor: SquarePen,
		shortcuts: Keyboard,
		display: Monitor,
		templates: LayoutTemplate,
		data: Archive,
		diagnostics: Activity,
		performance: Gauge,
		host: Globe,
		about: Info
	};
	function sectionLabel(id: SectionId): string {
		switch (id) {
			case 'appearance':
				return t('settings.appearance');
			case 'ai':
				return t('settings.ai');
			case 'agents':
				return agentTitle;
			case 'capture':
				return t('settings.capture');
			case 'editor':
				return t('settings.editor');
			case 'shortcuts':
				return t('settings.shortcuts');
			case 'display':
				return t('settings.display');
			case 'templates':
				return t('templates.manage');
			case 'data':
				return t('settings.data');
			case 'diagnostics':
				return diagnosticsTitle;
			case 'performance':
				return performanceTitle;
			case 'host':
				return hc.title;
			case 'about':
				return t('settings.about');
		}
	}
	const sectionIds = $derived(
		(layout === 'desktop' ? PRODUCT_ORDER : TOUCH_ORDER).filter(
			(id) =>
				(id !== 'capture' || IS_DESKTOP_EDITION) &&
				(id !== 'agents' || isDesktop()) &&
				// This section describes the web hosts of the Web edition.
				(id !== 'host' || !IS_DESKTOP_EDITION)
		)
	);
	function showSection(id: SectionId): void {
		current = id;
		if (contentEl) contentEl.scrollTop = 0;
		// The phone shows one level at a time: move focus to the section
		// heading. The other layouts keep focus on the navigation row.
		if (layout === 'phone') void tick().then(() => sectionHeadings[id]?.focus());
	}
	function backToSections(): void {
		const from = shown;
		current = null;
		void tick().then(() => (from ? navRows[from]?.focus() : closeButton?.focus()));
	}
	$effect(() => {
		if (!browser) return;
		const update = () => {
			const next = layoutClass(window.innerWidth);
			if (next === layout) return;
			// The phone list is level 1 only. A wider layout always shows a section.
			if (next !== 'phone' && current === null) current = 'appearance';
			layout = next;
		};
		window.addEventListener('resize', update);
		// The palette command "Report a problem" opens Settings, then asks for
		// the diagnostics form. Show its section.
		const report = () => (current = 'diagnostics');
		window.addEventListener('mdsh:report-problem', report);
		return () => {
			window.removeEventListener('resize', update);
			window.removeEventListener('mdsh:report-problem', report);
		};
	});
	const showDesktopLink = !IS_DESKTOP_EDITION && !isDesktop();
	const DESKTOP_RELEASES_URL = 'https://github.com/ThomasCrouzet/deckmark/releases/latest';
	const GITHUB_URL = 'https://github.com/ThomasCrouzet/deckmark';
	const editionLine = $derived(
		`${t('brand.name')} ${version} · ${
			editionManifest().edition === 'desktop'
				? t('settings.editionDesktop')
				: t('settings.editionWeb')
		}`
	);

	let importInput: HTMLInputElement | null = $state(null);
	let shortcutFeedback = $state('');
	const host = $derived(publicHostInfo(location.hostname));
	const hostCopy = {
		en: {
			title: 'Host and local data',
			current: (name: string, role: string) => `You are on ${name} (${role}).`,
			main: 'main site',
			fallback: 'independent fallback',
			local: 'local development',
			other: 'self-hosted copy',
			relationship:
				'Cloudflare Pages is the main site. GitHub Pages is the independent fallback. Both serve a static DeckMark Web build.',
			originLocal:
				'Drafts, IndexedDB, service workers, installed PWAs and AI session keys stay on this origin. The other host does not synchronize them. An installed offline copy cannot recover storage from another origin.',
			backupHint:
				'Export a portable backup here, then import it on the other host. The backup does not include API keys or disk permission grants. Re-authorize them at the destination.',
			export: 'Export this origin’s data',
			import: 'Import a backup to this origin',
			openOther: 'Open the other host in a new tab'
		},
		fr: {
			title: 'Hôte et données locales',
			current: (name: string, role: string) => `Vous êtes sur ${name} (${role}).`,
			main: 'site principal',
			fallback: 'secours indépendant',
			local: 'développement local',
			other: 'copie auto-hébergée',
			relationship:
				'Cloudflare Pages est le site principal. GitHub Pages est le secours indépendant. Les deux servent une version statique de DeckMark Web.',
			originLocal:
				'Les brouillons, IndexedDB, service workers, PWA installées et clés de session IA restent sur cette origine. L’autre hôte ne les synchronise pas. Une copie hors ligne installée ne peut pas récupérer le stockage d’une autre origine.',
			backupHint:
				'Exportez une sauvegarde portable ici, puis importez-la sur l’autre hôte. La sauvegarde ne contient pas les clés API ni les autorisations de disque. Autorisez-les de nouveau à destination.',
			export: 'Exporter les données de cette origine',
			import: 'Importer une sauvegarde sur cette origine',
			openOther: 'Ouvrir l’autre hôte dans un nouvel onglet'
		}
	} as const;
	const hc = $derived(hostCopy[i18n.locale === 'fr' ? 'fr' : 'en']);
	/** Key names of the shortcut list in the interface language. */
	function keyNames(binding: string): string {
		return binding
			.replace('Escape', t('keys.escape'))
			.replace('Enter', t('keys.enter'))
			.replace('Shift', t('keys.shift'));
	}
	function showShortcutResult(error: ShortcutError | null, ownerId?: string): void {
		const owner = ownerId ? coreCommands.find((command) => command.id === ownerId) : undefined;
		shortcutFeedback = t(
			error === 'invalid'
				? 'settings.shortcutInvalid'
				: error === 'reserved'
					? 'settings.shortcutReserved'
					: error === 'duplicate'
						? owner
							? 'settings.shortcutConflict'
							: 'settings.shortcutDuplicate'
						: error === 'storage'
							? 'settings.shortcutStorage'
							: 'settings.shortcutSaved',
			owner ? { command: t(owner.label) } : undefined
		);
	}
	function captureShortcut(event: KeyboardEvent, id: string): void {
		if (event.key === 'Tab' || event.key === 'Escape' || isComposingKey(event)) return;
		if (['Control', 'Meta', 'Shift', 'Alt'].includes(event.key)) return;
		event.preventDefault();
		event.stopPropagation();

		if (
			!(event.ctrlKey || event.metaKey) ||
			(event.ctrlKey && event.metaKey) ||
			event.altKey ||
			event.repeat
		) {
			showShortcutResult('invalid');
			return;
		}
		// A chord of some layouts can mean two bindings. A command that owns
		// one of them is a conflict.
		const bindings = eventBindings(event);
		const binding =
			bindings.find((entry) => keyboardStore.conflictOwner(id, entry)) ?? bindings[0]!;
		showShortcutResult(keyboardStore.set(id, binding), keyboardStore.conflictOwner(id, binding));
	}
	function recordCaptureShortcut(event: KeyboardEvent): void {
		const bare = !event.ctrlKey && !event.metaKey && !event.altKey;
		if (((event.key === 'Tab' || event.key === 'Escape') && bare) || isComposingKey(event)) return;
		if (['Control', 'Meta', 'Shift', 'Alt', 'AltGraph'].includes(event.key)) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.repeat || captureSettings.busy) return;
		captureSettings.error = '';
		const recorded = acceleratorFromEvent(event, isMac());
		if (recorded === 'invalid') {
			captureSettings.error = t('settings.captureShortcutInvalid');
			return;
		}
		if (recorded === 'unsupported') {
			captureSettings.error = t('settings.captureShortcutUnavailable', { shortcut: event.key });
			return;
		}
		// A global shortcut takes the chord from the app. Refuse the chords of
		// the app commands and of text editing.
		if (!event.altKey && !(isMac() ? event.ctrlKey : event.metaKey)) {
			const binding = { key: recorded.key.toLowerCase(), shift: event.shiftKey };
			const owner = coreCommands.find(
				(entry) => entry.id === keyboardStore.conflictOwner('', binding)
			);
			if (owner) {
				captureSettings.error = t('settings.shortcutConflict', { command: t(owner.label) });
				return;
			}
			const primary = isMac() ? event.metaKey : event.ctrlKey;
			if (primary && !binding.shift && isReservedShortcut(binding, true)) {
				captureSettings.error = t('settings.shortcutReserved');
				return;
			}
		}
		void captureSettings.setShortcut(recorded);
	}
	let storageHealth: StorageHealth | null = $state(null);
	let backupBusy = $state(false);
	type BackupVerifyCounts = Pick<
		NonNullable<BackupVerifyReport['backup']>['counts'],
		'drafts' | 'workspaces' | 'templates' | 'snippets' | 'projects' | 'projectAssets'
	>;
	type DesktopBackupPanelComponent = Component<{
		onRestore: (text: string) => Promise<void>;
	}>;
	let DesktopBackupPanel = $state<DesktopBackupPanelComponent | null>(null);
	let DiagnosticsPanel = $state<Component | null>(null);
	let PerformancePanel = $state<Component | null>(null);

	// The performance panel is imported on the first visit of its section, so
	// the dashboard and the sampler stay out of the settings chunk until the
	// user opens them (issue #945).
	$effect(() => {
		if (shown === 'performance' && !PerformancePanel) {
			void import('#lib/components/PerformancePanel.svelte').then((module) => {
				PerformancePanel = module.default;
			});
		}
	});

	onMount(() => {
		void import('#lib/components/DiagnosticsPanel.svelte').then((module) => {
			DiagnosticsPanel = module.default;
		});
		if (import.meta.env.VITE_EDITION !== 'desktop') return;
		void import('#lib/components/DesktopBackupPanel.svelte').then((module) => {
			DesktopBackupPanel = module.default as DesktopBackupPanelComponent;
		});
	});

	let verifyOnly = false;
	let backupReport = $state<BackupVerifyReport | null>(null);
	let backupChecks = $state(readBackupChecks());
	let editingTemplate = $state<string | null>(null);
	let templateName = $state('');
	let templateContent = $state('');
	let templateBusy = $state(false);
	let templateNameInput = $state<HTMLInputElement | null>(null);
	function finishTemplateEdit() {
		editingTemplate = null;
		void tick().then(() => sectionHeadings.templates?.focus());
	}
	async function editTemplate(template: TemplateRow) {
		editingTemplate = template.id;
		templateName = template.name;
		templateContent = (await templatesStore.contentFor(template.id)) ?? '';
		void tick().then(() => templateNameInput?.focus());
	}
	async function saveTemplate() {
		if (!editingTemplate || templateBusy) return;
		templateBusy = true;
		try {
			if (await templatesStore.update(editingTemplate, templateName, templateContent))
				finishTemplateEdit();
		} finally {
			templateBusy = false;
		}
	}
	async function deleteTemplate(id: string) {
		if (await promptStore.confirm({ title: t('templates.deleteConfirm'), danger: true })) {
			await templatesStore.delete(id);
			await tick();
			sectionHeadings.templates?.focus();
		}
	}
	async function runBackupAction(action: () => Promise<void>) {
		if (backupBusy) return;
		backupBusy = true;
		try {
			await action();
		} finally {
			backupBusy = false;
		}
	}
	function chooseBackup(verify: boolean) {
		if (backupBusy) return;
		verifyOnly = verify;
		importInput?.click();
	}

	async function refreshStorageHealth(): Promise<void> {
		// A health read is not a reminder action. Only an explicit dismissal or a
		// successful backup records the reminder timestamp.
		storageHealth = await getStorageHealth();
		backupChecks = readBackupChecks();
	}

	function formatBackupDate(value: number): string {
		return new Intl.DateTimeFormat(i18n.locale, {
			dateStyle: 'medium',
			timeStyle: 'short'
		}).format(value);
	}

	$effect(() => {
		if (!open || !browser) return;
		aiStore.load();
		imageImportSettings.load();
		if (IS_DESKTOP_EDITION) {
			if (!captureSettings.loaded) captureSettings.load();
			void captureSettings.refreshStatus();
		}
		tick().then(() => closeButton?.focus());
		void refreshStorageHealth();
		void templatesStore
			.load()
			.catch((error) =>
				reportError('load templates', error, { notifyUser: t('storage.loadFailed') })
			);
	});

	const themeOptions: { value: ThemePref; label: string }[] = $derived([
		{ value: 'system', label: t('settings.themeSystem') },
		{ value: 'light', label: t('settings.themeLight') },
		{ value: 'dark', label: t('settings.themeDark') }
	]);

	const widthPresets: { key: string; label: string; value: EditorWidth }[] = $derived([
		{ key: 'prose', label: t('settings.widthProse'), value: EDITOR.widthPresets.prose },
		{ key: 'narrow', label: t('settings.widthNarrow'), value: EDITOR.widthPresets.narrow },
		{ key: 'pdf', label: t('settings.widthPdf'), value: EDITOR.widthPresets.pdf },
		{ key: 'medium', label: t('settings.widthMedium'), value: EDITOR.widthPresets.medium },
		{ key: 'wide', label: t('settings.widthWide'), value: EDITOR.widthPresets.wide },
		{ key: 'full', label: t('settings.widthFull'), value: EDITOR.widthPresets.full }
	]);

	const pdfWidthHelp = $derived(
		t('settings.widthPdfHelp', {
			width: PRINT_TEXT_WIDTH_MM,
			margin: PRINT_PAGE.marginInlineMm
		})
	);

	const capabilitiesText = $derived(
		t('settings.editionCapabilities', {
			features: editionManifest()
				.features.slice(0, 6)
				.map((id) => t(`settings.feature.${id}` as MessageKey))
				.join(', ')
		})
	);

	const captureStatusText = $derived(
		captureSettings.status.registered
			? t('settings.captureRegistered', {
					shortcut: captureSettings.display(
						captureSettings.status.shortcut ?? captureSettings.shortcut
					)
				})
			: t('settings.captureNotRegistered')
	);

	const writingShortcuts = $derived([
		{
			id: 'bold',
			label: t('editor.bold'),
			context: t('settings.shortcutEditMode'),
			shortcuts: [formatKbd('⌘B')]
		},
		{
			id: 'italic',
			label: t('editor.italic'),
			context: t('settings.shortcutEditMode'),
			shortcuts: [formatKbd('⌘I')]
		},
		{
			id: 'link',
			label: t('editor.link'),
			context: t('settings.shortcutEditMode'),
			shortcuts: [formatKbd('⌘⇧K')]
		},
		{
			id: 'inline-code',
			label: t('settings.shortcutInlineCode'),
			context: t('settings.shortcutEditMode'),
			shortcuts: [formatKbd('⌘E')]
		},
		{
			id: 'strikethrough',
			label: t('editor.strikethrough'),
			context: t('settings.shortcutEditMode'),
			shortcuts: [formatKbd('⌘⌥X')]
		},
		{
			id: 'paragraph',
			label: t('settings.shortcutParagraph'),
			context: t('settings.shortcutEditMode'),
			shortcuts: [formatKbd('⌘⌥0')]
		},
		...Array.from({ length: 6 }, (_, index) => ({
			id: `heading-${index + 1}`,
			label: t('editor.heading', { n: index + 1 }),
			context: t('settings.shortcutEditMode'),
			shortcuts: [formatKbd(`⌘⌥${index + 1}`)]
		})),
		{
			id: 'blockquote',
			label: t('editor.quote'),
			context: t('settings.shortcutEditMode'),
			shortcuts: [formatKbd('⌘⇧B')]
		},
		{
			id: 'code-block',
			label: t('settings.shortcutCodeBlock'),
			context: t('settings.shortcutEditMode'),
			shortcuts: [formatKbd('⌘⌥C')]
		},
		{
			id: 'hard-break',
			label: t('settings.shortcutHardBreak'),
			context: t('settings.shortcutEditMode'),
			shortcuts: [formatKbd('⇧Enter')]
		},
		{
			id: 'bullet-list',
			label: t('editor.bulletList'),
			context: t('settings.shortcutEditMode'),
			shortcuts: [formatKbd('⌘⌥8')]
		},
		{
			id: 'ordered-list',
			label: t('editor.orderedList'),
			context: t('settings.shortcutEditMode'),
			shortcuts: [formatKbd('⌘⌥7')]
		},
		{
			id: 'insert-indentation',
			label: t('settings.shortcutInsertIndentation'),
			context: t('settings.shortcutEditMode'),
			shortcuts: ['Tab']
		},
		{
			id: 'release-focus',
			label: t('settings.shortcutReleaseFocus'),
			context: t('settings.shortcutEditMode'),
			shortcuts: ['Escape', 'Tab']
		},
		{
			id: 'formatting-toolbar',
			label: t('settings.shortcutFormattingToolbar'),
			context: t('settings.shortcutEditMode'),
			shortcuts: ['Alt+F10']
		},
		{
			id: 'new-list-item',
			label: t('settings.shortcutNewListItem'),
			context: t('settings.shortcutEditListContext'),
			shortcuts: ['Enter']
		},
		{
			id: 'indent-list-item',
			label: t('settings.shortcutIndentListItem'),
			context: t('settings.shortcutEditListContext'),
			shortcuts: ['Tab', formatKbd('⌘]')]
		},
		{
			id: 'outdent-list-item',
			label: t('settings.shortcutOutdentListItem'),
			context: t('settings.shortcutEditListContext'),
			shortcuts: [formatKbd('⇧Tab'), formatKbd('⌘[')]
		},
		{
			id: 'next-table-cell',
			label: t('settings.shortcutNextTableCell'),
			context: t('settings.shortcutEditTableContext'),
			shortcuts: ['Tab', formatKbd('⌘]')]
		},
		{
			id: 'previous-table-cell',
			label: t('settings.shortcutPreviousTableCell'),
			context: t('settings.shortcutEditTableContext'),
			shortcuts: [formatKbd('⇧Tab'), formatKbd('⌘[')]
		},
		{
			id: 'exit-table',
			label: t('settings.shortcutExitTable'),
			context: t('settings.shortcutEditTableContext'),
			shortcuts: ['Enter', formatKbd('⌘Enter')]
		},
		{
			id: 'indent-selection',
			label: t('settings.shortcutIndentSelection'),
			context: t('settings.shortcutSourceMode'),
			shortcuts: ['Tab']
		},
		{
			id: 'outdent-selection',
			label: t('settings.shortcutOutdentSelection'),
			context: t('settings.shortcutSourceMode'),
			shortcuts: [formatKbd('⇧Tab')]
		},
		{
			id: 'move-line-up',
			label: t('settings.shortcutMoveLineUp'),
			context: t('settings.shortcutSourceMode'),
			shortcuts: [formatKbd('⌥↑')]
		},
		{
			id: 'move-line-down',
			label: t('settings.shortcutMoveLineDown'),
			context: t('settings.shortcutSourceMode'),
			shortcuts: [formatKbd('⌥↓')]
		},
		{
			id: 'copy-line-up',
			label: t('settings.shortcutCopyLineUp'),
			context: t('settings.shortcutSourceMode'),
			shortcuts: [formatKbd('⇧⌥↑')]
		},
		{
			id: 'copy-line-down',
			label: t('settings.shortcutCopyLineDown'),
			context: t('settings.shortcutSourceMode'),
			shortcuts: [formatKbd('⇧⌥↓')]
		},
		{
			id: 'go-to-line',
			label: t('source.cmGoToLine'),
			context: t('settings.shortcutSourceMode'),
			shortcuts: [formatKbd('⌘⌥G')]
		},
		{
			id: 'select-next-occurrence',
			label: t('settings.shortcutSelectNextOccurrence'),
			context: t('settings.shortcutSourceMode'),
			shortcuts: [formatKbd('⌘D')]
		},
		{
			id: 'undo',
			label: t('desktopMenu.undo'),
			context: t('settings.shortcutEditAndSourceModes'),
			shortcuts: [formatKbd('⌘Z')]
		},
		{
			id: 'redo',
			label: t('desktopMenu.redo'),
			context: t('settings.shortcutEditAndSourceModes'),
			shortcuts: [formatKbd(isMac() ? '⌘⇧Z' : '⌘Y')]
		}
	]);

	/** Adds the named cause when the backup refused a document or a limit. */
	function exportFailureMessage(base: string, err: unknown): string {
		return err instanceof Error && err.name === 'BackupParseError'
			? `${base} ${err.message}`
			: base;
	}

	async function handleExportBackup(): Promise<void> {
		const controller = new AbortController();
		const dismiss = spinnerStore.show(t('settings.exportingBackup'), () => controller.abort());
		try {
			// Flush unflushed keystrokes before reading Dexie - backup is
			// IDB-sourced and would otherwise omit the last debounce window.
			await filesStore.flushPendingAwait();
			const ok = await downloadBackup(undefined, undefined, {
				signal: controller.signal,
				onExported: recordBackupExport
			});
			// Desktop dialog cancel returns false - do not claim success.
			if (ok) {
				recordExternalBackupSuccess();
				await refreshStorageHealth();
				notify.success(t('settings.backupExported'));
			}
		} catch (err) {
			// A cancelled export stops at the next page and writes no file.
			if (controller.signal.aborted) return;
			recordExternalBackupFailure();
			await refreshStorageHealth();
			reportError('backup export', err, {
				notifyUser: exportFailureMessage(t('settings.backupExportFailed'), err)
			});
		} finally {
			dismiss();
		}
	}

	// §2.8 - Encrypted export: asks for a passphrase, the file is unreadable
	// without it (AES-GCM). Forgotten passphrase = unrecoverable backup.
	async function handleExportEncrypted(): Promise<void> {
		const passphrase = await promptStore.prompt({
			title: t('settings.encryptBackupTitle'),
			message: t('settings.encryptBackupMessage'),
			placeholder: t('settings.passphrase'),
			inputType: 'password'
		});
		if (passphrase === null) return;
		if (!passphrase) {
			notify.error(t('settings.passphraseEmpty'));
			return;
		}
		const confirmation = await promptStore.prompt({
			title: t('settings.confirmPassphrase'),
			placeholder: t('settings.passphrase'),
			inputType: 'password'
		});
		if (confirmation === null) return;
		if (confirmation !== passphrase) {
			notify.error(t('settings.passphraseMismatch'));
			return;
		}
		const controller = new AbortController();
		const dismiss = spinnerStore.show(t('settings.exportingBackup'), () => controller.abort());
		try {
			await filesStore.flushPendingAwait();
			const ok = await downloadBackup(passphrase, undefined, {
				signal: controller.signal,
				onExported: recordBackupExport
			});
			if (ok) {
				recordExternalBackupSuccess();
				await refreshStorageHealth();
				notify.success(t('settings.encryptedBackupExported'));
			}
		} catch (err) {
			if (controller.signal.aborted) return;
			recordExternalBackupFailure();
			await refreshStorageHealth();
			reportError('encrypted backup export', err, {
				notifyUser: exportFailureMessage(t('settings.encryptedExportFailed'), err)
			});
		} finally {
			dismiss();
		}
	}

	async function handleImportFile(e: Event): Promise<void> {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = ''; // allows re-importing the same file afterward
		if (!file) return;
		if (file.size > IMPORT_LIMITS.maxBatchBytes) {
			notify.error(t('backup.tooLarge'));
			return;
		}

		// Reading the file can also fail (file became unreadable
		// between selection and reading): we route it to notify instead of
		// letting a silent rejection slip through.
		let text: string;
		try {
			// A check must name a damaged encoding, so it takes the exact bytes.
			if (verifyOnly) {
				await checkBackupBytes(new Uint8Array(await file.arrayBuffer()));
				return;
			}
			text = await readUtf8File(file, IMPORT_LIMITS.maxBatchBytes);
		} catch (err) {
			reportError('backup read', err, {
				notifyUser: t('settings.backupReadFailed')
			});
			return;
		}

		await restoreBackupText(text);
	}

	/** Returns `null` on a cancellation and `undefined` for a file without encryption. */
	async function backupPassphrase(text: string): Promise<string | null | undefined> {
		if (!isEncryptedBackup(text)) return undefined;
		return promptStore.prompt({
			title: t('settings.encryptedBackupTitle'),
			message: t('settings.encryptedBackupPrompt'),
			placeholder: t('settings.passphrase'),
			inputType: 'password'
		});
	}

	async function verifyBackupBytes(
		bytes: Uint8Array,
		passphrase: string | undefined
	): Promise<BackupVerifyReport> {
		const dismiss = spinnerStore.show(t('settings.checkingBackup'));
		try {
			const [{ verifyBackup }, { yieldToMainThread }] = await Promise.all([
				import('#lib/services/backup-verify.js'),
				import('#lib/services/backup.js')
			]);
			backupReport = await verifyBackup(bytes, {
				environment: verificationEnvironment(version),
				passphrase,
				pause: yieldToMainThread
			});
			return backupReport;
		} finally {
			dismiss();
		}
	}

	function backupSummary(exportedAt: number, counts: BackupVerifyCounts): string {
		return t('settings.backupProjectSummary', {
			date: formatBackupDate(exportedAt),
			drafts: counts.drafts,
			workspaces: counts.workspaces,
			templates: counts.templates,
			snippets: counts.snippets,
			projects: counts.projects,
			assets: counts.projectAssets
		});
	}

	/** Checks a file only. The library and the file stay the same. */
	async function checkBackupBytes(bytes: Uint8Array): Promise<void> {
		const passphrase = await backupPassphrase(new TextDecoder().decode(bytes));
		if (passphrase === null) return;
		const report = await verifyBackupBytes(bytes, passphrase);
		if (report.status === 'failed' || !report.backup) {
			notify.error(t(`backupIssue.${report.issues[0]!.code}`));
			return;
		}
		const exportedAt = Date.parse(report.backup.exportedAt);
		recordBackupCheck(exportedAt);
		backupChecks = readBackupChecks();
		await promptStore.confirm({
			title: t('settings.backupValid'),
			message: backupSummary(exportedAt, report.backup.counts),
			confirmLabel: t('settings.close')
		});
	}

	async function saveBackupReport(): Promise<void> {
		if (!backupReport) return;
		try {
			const { triggerDownload } = await import('#lib/services/export.js');
			await triggerDownload(
				new Blob([`${JSON.stringify(backupReport, null, 2)}\n`], { type: 'application/json' }),
				`deckmark-backup-report-${backupReport.verifiedAt.slice(0, 10)}.json`
			);
		} catch (error) {
			reportError('backup report', error, { notifyUser: t('settings.backupReportFailed') });
		}
	}

	async function guidedExport(): Promise<void> {
		const choice = await promptStore.choose({
			title: t('settings.backupGuideChoice'),
			message: t('settings.backupGuideChoiceMessage'),
			confirmLabel: t('settings.backupGuideEncrypt'),
			alternateLabel: t('settings.backupGuidePlain')
		});
		if (choice === 'primary') await handleExportEncrypted();
		else if (choice === 'alternate') await handleExportBackup();
	}

	async function restoreBackupText(text: string): Promise<void> {
		// §2.8 - Encrypted backup: ask for the passphrase first.
		let passphrase = await backupPassphrase(text);
		if (passphrase === null) return;

		let summary: string;
		let report: BackupVerifyReport;
		try {
			const bytes = new TextEncoder().encode(text);
			const { backup } = await inspectBackupText(text, passphrase);
			report = await verifyBackupBytes(bytes, passphrase);
			summary = backupSummary(backup.exportedAt, {
				drafts: backup.drafts.length,
				workspaces: backup.workspaces.length,
				templates: backup.templates.length,
				snippets: backup.snippets?.length ?? 0,
				projects: backup.projects?.length ?? 0,
				projectAssets: backup.projectAssets?.length ?? 0
			});
			// A damaged backup can be the last copy, so the user decides.
			if (report.status === 'failed') summary += `\n\n${t('settings.restoreDamageWarning')}`;
			text = serializeBackup(backup);
			passphrase = undefined;
		} catch (error) {
			reportError('backup inspection', error, {
				notifyUser: error instanceof Error ? error.message : t('settings.restoreFailed')
			});
			return;
		}
		// The file picker precedes the mode choice: we ask afterward.
		// Replacement, merge, and cancellation are separate decisions.
		const restoreChoice = await promptStore.choose({
			title: t('settings.restoreBackupTitle'),
			message: `${summary}\n\n${t('settings.restoreBackupMessage')}`,
			confirmLabel: t('settings.replace'),
			alternateLabel: t('settings.merge'),
			cancelLabel: t('prompt.cancel'),
			danger: true
		});
		if (restoreChoice === null) return;
		const replace = restoreChoice === 'primary';

		const dismiss = spinnerStore.show(t('settings.restoringBackup'));
		try {
			// The restore service saves pending edits before it changes persisted drafts.
			const counts = await restoreFromText(text, replace ? 'replace' : 'merge', passphrase);
			await Promise.all([
				filesStore.reload(),
				workspaceStore.reload(),
				templatesStore.reload(),
				snippetsStore.reload()
			]);
			// Partial restore: warn if corrupted entries were
			// skipped, so as not to imply a complete recovery.
			const skippedSuffix =
				counts.skipped > 0 ? t('settings.restoreSkippedSuffix', { n: counts.skipped }) : '';
			const unchanged =
				counts.unchanged.drafts +
				counts.unchanged.workspaces +
				counts.unchanged.templates +
				(counts.unchanged.snippets ?? 0) +
				(counts.unchanged.projects ?? 0) +
				(counts.unchanged.projectAssets ?? 0);
			const unchangedSuffix =
				unchanged > 0 ? t('settings.restoreUnchangedSuffix', { n: unchanged }) : '';
			notify.success(
				t('settings.backupProjectRestored', {
					drafts: counts.drafts,
					workspaces: counts.workspaces,
					snippets: counts.snippets,
					projects: counts.projects,
					assets: counts.projectAssets
				}) +
					skippedSuffix +
					unchangedSuffix
			);
		} catch (err) {
			reportError('backup restore', err, {
				notifyUser:
					err instanceof Error && (err.name === 'BackupParseError' || err.name === 'DecryptError')
						? err.message
						: t('settings.restoreFailed')
			});
		} finally {
			dismiss();
		}
	}
</script>

{#if open}
	<div
		bind:this={dialogEl}
		class="mdsh-settings fixed inset-0 z-[var(--z-dialog)] flex bg-page animate-fade-in"
		data-layout={layout}
		onkeydown={(e) => {
			if (isComposingKey(e) || e.defaultPrevented) return;
			if (isClosingEscape(e)) onClose();
		}}
		role="dialog"
		aria-modal="true"
		aria-labelledby="settings-title"
		inert={promptStore.open}
		aria-hidden={promptStore.open ? 'true' : undefined}
		tabindex="-1"
		use:focusTrap
		use:visualViewportPanel
	>
		<div class="mdsh-dialog-panel set-panel">
			{#if layout === 'phone'}
				<header class="set-phone-top">
					{#if shown}
						<button
							type="button"
							class="ui-icon-btn"
							aria-label={t('settings.title')}
							onclick={backToSections}
						>
							<ChevronLeft aria-hidden="true" />
						</button>
					{:else}
						<span class="set-phone-inset" aria-hidden="true"></span>
					{/if}
					<h2 id="settings-title" class="set-phone-title">{t('settings.title')}</h2>
					<button
						bind:this={closeButton}
						type="button"
						class="ui-icon-btn"
						aria-label={t('settings.close')}
						onclick={onClose}
					>
						<X aria-hidden="true" />
					</button>
				</header>
			{/if}

			<nav class="set-nav" aria-labelledby="settings-title" hidden={layout === 'phone' && !!shown}>
				{#if layout === 'desktop'}
					<header class="set-nav-back">
						<button
							bind:this={closeButton}
							type="button"
							class="ui-btn ui-btn--ghost"
							onclick={onClose}
						>
							<ArrowLeft aria-hidden="true" />
							<span>{t('settings.close')}</span>
							<kbd class="ui-btn-kbd" aria-hidden="true">{t('keys.esc')}</kbd>
						</button>
					</header>
					<h2 id="settings-title" class="set-nav-label">{t('settings.title')}</h2>
				{:else if layout === 'tablet'}
					<header class="set-nav-head">
						<h2 id="settings-title" class="set-nav-heading">{t('settings.title')}</h2>
						<button
							bind:this={closeButton}
							type="button"
							class="ui-icon-btn"
							aria-label={t('settings.close')}
							onclick={onClose}
						>
							<X aria-hidden="true" />
						</button>
					</header>
				{/if}
				<ul class="set-nav-list">
					{#each sectionIds as id (id)}
						{@const Icon = SECTION_ICONS[id]}
						<li>
							<button
								bind:this={navRows[id]}
								type="button"
								class="ui-row set-nav-row"
								aria-current={layout !== 'phone' && shown === id ? 'page' : undefined}
								data-settings-section={id}
								onclick={() => showSection(id)}
							>
								<Icon aria-hidden="true" />
								<span class="set-nav-row-label">{sectionLabel(id)}</span>
								{#if layout === 'phone'}
									<ChevronRight class="set-nav-chevron" aria-hidden="true" />
								{/if}
							</button>
						</li>
					{/each}
				</ul>
				{#if layout !== 'tablet'}
					<div class="set-nav-edition">
						<p class="set-nav-version" class:is-desktop={IS_DESKTOP_EDITION}>{editionLine}</p>
						{#if !(layout === 'desktop' && IS_DESKTOP_EDITION)}
							<p class="set-nav-privacy">{t('welcome.privacy')}</p>
						{/if}
					</div>
				{/if}
			</nav>

			<div class="set-content" bind:this={contentEl} hidden={layout === 'phone' && !shown}>
				<div class="set-column">
					<!-- Appearance -->
					<section
						class="set-section"
						hidden={shown !== 'appearance'}
						aria-labelledby="set-title-appearance"
					>
						{@render sectionHead('appearance')}
						<div class="set-row set-row--stack-phone">
							<span class="set-row-text">
								<span class="set-row-label">{t('settings.theme')}</span>
							</span>
							<div
								class="mdsh-segmented ui-seg"
								role="group"
								aria-label={t('settings.themeChoice')}
							>
								{#each themeOptions as opt (opt.value)}
									<button
										aria-pressed={themeStore.pref === opt.value}
										onclick={() => themeStore.set(opt.value)}
									>
										{opt.label}
									</button>
								{/each}
							</div>
						</div>
						<div class="set-row set-row--stack-phone">
							<span class="set-row-text">
								<span class="set-row-label">{t('settings.language')}</span>
							</span>
							<div class="mdsh-segmented ui-seg" role="group" aria-label={t('settings.language')}>
								{#each LOCALES as loc (loc)}
									<button aria-pressed={i18n.locale === loc} onclick={() => i18n.set(loc)}>
										{LOCALE_LABELS[loc]}
									</button>
								{/each}
							</div>
						</div>
					</section>

					<!-- AI connection -->
					<section class="set-section" hidden={shown !== 'ai'} aria-labelledby="set-title-ai">
						{@render sectionHead('ai', t('settings.aiHelp'))}
						<SettingsAiSection />
					</section>

					<!-- Agents: the local MCP server and its consent (desktop shell only) -->
					{#if isDesktop()}
						<section
							class="set-section"
							hidden={shown !== 'agents'}
							aria-labelledby="set-title-agents"
							data-testid="agents-settings"
						>
							{@render sectionHead('agents')}
							<SettingsAgentsSection />
						</section>
					{/if}

					<!-- Quick capture: opt-in global shortcut (Desktop Complete only) -->
					{#if IS_DESKTOP_EDITION}
						<section
							class="set-section"
							hidden={shown !== 'capture'}
							aria-labelledby="set-title-capture"
							data-testid="capture-settings"
						>
							{@render sectionHead('capture')}
							<label class="set-row">
								<span class="set-row-text">
									<span class="set-row-label">{t('settings.captureEnable')}</span>
									<span class="set-row-desc">{t('settings.captureHelp')}</span>
								</span>
								<input
									type="checkbox"
									class="ui-switch"
									checked={captureSettings.enabled}
									disabled={captureSettings.busy}
									onchange={(event) => void captureSettings.setEnabled(event.currentTarget.checked)}
									data-testid="capture-enabled"
								/>
							</label>
							<label class="set-row set-capture-row">
								<span class="set-row-text">
									<span class="set-row-label">{t('settings.captureShortcut')}</span>
									<span id="capture-shortcut-help" class="set-row-desc">
										{t('settings.captureShortcutHelp')}
									</span>
								</span>
								<input
									class="ui-field set-mono set-capture-field"
									readonly
									value={captureSettings.display()}
									aria-describedby="capture-shortcut-help"
									data-shortcut-capture
									onkeydown={recordCaptureShortcut}
									data-testid="capture-shortcut"
								/>
							</label>
							<div class="set-row set-capture-row">
								<span class="set-row-text">
									<span class="set-row-label" role="status" data-testid="capture-settings-status">
										{captureStatusText}
									</span>
									{#if captureSettings.error}
										<span
											class="set-row-desc text-danger"
											role="alert"
											data-testid="capture-settings-error"
										>
											{captureSettings.error}
										</span>
									{/if}
								</span>
								<button
									type="button"
									class="ui-btn"
									disabled={captureSettings.busy}
									onclick={() => void captureSettings.openWindow()}
									data-testid="capture-open"
								>
									{t('settings.captureOpen')}
								</button>
							</div>
						</section>
					{/if}

					<!-- Editor: width -->
					<section
						class="set-section"
						hidden={shown !== 'editor'}
						aria-labelledby="set-title-editor"
					>
						{@render sectionHead('editor')}
						<div class="set-stack">
							<span class="set-row-label">{t('settings.width')}</span>
							<div
								class="mdsh-segmented ui-seg set-seg-wide"
								role="group"
								aria-label={t('settings.editorWidth')}
							>
								{#each widthPresets as preset (preset.key)}
									<button
										aria-pressed={editorWidth.isActiveWidth(preset.value)}
										aria-describedby={preset.key === 'pdf' &&
										editorWidth.isActiveWidth(preset.value)
											? 'editor-width-pdf-help'
											: undefined}
										onclick={() => editorWidth.setEditorWidth(preset.value)}
									>
										{preset.label}
									</button>
								{/each}
							</div>
							{#if editorWidth.isActiveWidth(EDITOR.widthPresets.pdf)}
								<p id="editor-width-pdf-help" class="set-hint">{pdfWidthHelp}</p>
							{/if}
						</div>
						{@render imageImportGroup()}
					</section>

					<!-- Keyboard shortcuts -->
					<section
						class="set-section"
						hidden={shown !== 'shortcuts'}
						aria-labelledby="set-title-shortcuts"
						data-testid="shortcut-settings"
					>
						{@render sectionHead('shortcuts', t('settings.shortcutInstructions'))}
						<section aria-labelledby="application-shortcuts-title">
							<div class="set-list-head">
								<h4 id="application-shortcuts-title" class="set-group-title">
									{t('settings.applicationShortcuts')}
								</h4>
								<button
									type="button"
									class="ui-btn"
									onclick={() => showShortcutResult(keyboardStore.reset())}
								>
									<RotateCcw aria-hidden="true" />
									<span>{t('settings.shortcutReset')}</span>
								</button>
							</div>
							<p class="set-hint">
								{t(isDesktop() ? 'settings.shortcutsDesktop' : 'settings.shortcutsWeb')}
							</p>
							<p class="set-hint">{t('settings.fileNavigation')}</p>
							<p class="set-feedback" role="status">{shortcutFeedback}</p>
							<dl class="set-shortcuts">
								{#each coreCommands as command (command.id)}
									<div class="set-shortcut-row">
										<dt>{t(command.label)}</dt>
										<dd>
											<input
												class="ui-field set-mono set-shortcut-field"
												readonly
												value={keyboardStore.label(command.id) ?? t('settings.shortcutDisabled')}
												aria-label={t('settings.shortcutFor', { command: t(command.label) })}
												data-shortcut-capture
												onkeydown={(event) => captureShortcut(event, command.id)}
											/><button
												type="button"
												class="ui-btn ui-btn--ghost"
												onclick={() => showShortcutResult(keyboardStore.set(command.id, null))}
												aria-label={t('settings.disableShortcutFor', { command: t(command.label) })}
											>
												{t('settings.shortcutDisable')}
											</button>
										</dd>
									</div>
								{/each}
							</dl>
						</section>

						<section class="set-group" aria-labelledby="writing-shortcuts-title">
							<h4 id="writing-shortcuts-title" class="set-group-title">
								{t('settings.writingShortcuts')}
							</h4>
							<p class="set-hint">{t('settings.writingShortcutsHelp')}</p>
							<dl class="set-writing">
								{#each writingShortcuts as shortcut (shortcut.id)}
									<div class="set-writing-row" data-writing-shortcut={shortcut.id}>
										<dt>{shortcut.label}</dt>
										<dd>
											<span class="set-writing-context">{shortcut.context}</span>
											<span class="set-keys">
												{#each shortcut.shortcuts as binding (binding)}
													<kbd class="set-key">{keyNames(binding)}</kbd>
												{/each}
											</span>
										</dd>
									</div>
								{/each}
							</dl>
						</section>
					</section>

					<!-- Display: toggles -->
					<!-- The phone frame shows Display on the Appearance page too. -->
					<section
						class="set-section"
						hidden={shown !== 'display' && !(layout === 'phone' && shown === 'appearance')}
						aria-labelledby="set-title-display"
					>
						{@render sectionHead('display')}
						{@render toggleRow(
							'focus',
							t('settings.focusMode'),
							t('palette.focusModeHint'),
							prefs.focusMode,
							prefs.toggleFocusMode
						)}
						{@render toggleRow(
							'typewriter',
							t('settings.typewriterMode'),
							t('palette.typewriterHint'),
							prefs.typewriterMode,
							prefs.toggleTypewriterMode
						)}
						{@render toggleRow(
							'toc',
							t('settings.tableOfContents'),
							t('palette.tocHint'),
							prefs.tocVisible,
							prefs.toggleToc
						)}
					</section>

					<!-- Manage templates -->
					<section
						class="set-section"
						hidden={shown !== 'templates'}
						aria-labelledby="set-title-templates"
					>
						{@render sectionHead('templates', t('templates.help'))}
						<ul class="set-templates">
							{#each templatesStore.userTemplates as template (template.id)}
								<li class="set-template-row" class:is-selected={editingTemplate === template.id}>
									<LayoutTemplate aria-hidden="true" />
									<span class="set-template-name">{template.name}</span><button
										type="button"
										class="ui-btn ui-btn--ghost"
										onclick={() => void editTemplate(template)}
									>
										<Pencil aria-hidden="true" />
										<span>{t('templates.edit')}</span>
									</button><button
										type="button"
										class="ui-btn ui-btn--danger-ghost"
										onclick={() => void deleteTemplate(template.id)}
									>
										<Trash2 aria-hidden="true" />
										<span>{t('templates.delete')}</span>
									</button>
								</li>
							{:else}<li class="set-hint">{t('templates.none')}</li>{/each}
						</ul>
						{#if editingTemplate}
							<div class="set-form">
								<label class="block">
									<span class="ui-field-label">{t('templates.name')}</span><input
										bind:value={templateName}
										bind:this={templateNameInput}
										disabled={templateBusy}
										class="ui-field"
									/>
								</label>
								<label class="block">
									<span class="ui-field-label">{t('templates.content')}</span><textarea
										bind:value={templateContent}
										disabled={templateBusy}
										rows="8"
										class="ui-field set-mono set-template-content"></textarea>
								</label>
								<div class="set-actions">
									<button
										type="button"
										class="ui-btn ui-btn--primary"
										disabled={templateBusy || !templateName.trim()}
										onclick={() => void saveTemplate()}
									>
										{t('templates.save')}
									</button><button
										type="button"
										class="ui-btn"
										disabled={templateBusy}
										onclick={finishTemplateEdit}
									>
										{t('prompt.cancel')}
									</button>
								</div>
							</div>
						{/if}
					</section>

					<!-- Data: backup / restore -->
					<section class="set-section" hidden={shown !== 'data'} aria-labelledby="set-title-data">
						{@render sectionHead('data', t('settings.backupProjectScope'))}
						<div class="set-card set-health" aria-live="polite">
							<HardDrive class="set-health-icon" aria-hidden="true" />
							<div class="set-health-text">
								<h4 class="set-health-title">{t('settings.storageHealth')}</h4>
								{#if storageHealth}
									<ul>
										<li class="set-health-main">
											{storageHealth.persistence === 'persistent'
												? t('settings.storagePersistent')
												: storageHealth.persistence === 'best-effort'
													? t('settings.storageBestEffort')
													: t('settings.storageUnavailable')}
										</li>
										<li>
											{storageHealth.usage !== null && storageHealth.quota !== null
												? t('settings.storageUsage', {
														usage: formatStorageBytes(storageHealth.usage),
														quota: formatStorageBytes(storageHealth.quota)
													})
												: t('settings.storageUsageUnavailable')}
										</li>
										{#if storageHealth.projectAssetCount !== null && storageHealth.projectAssetBytes !== null}
											<li>
												{t('settings.projectAssetUsage', {
													count: storageHealth.projectAssetCount,
													usage: formatStorageBytes(storageHealth.projectAssetBytes)
												})}
											</li>
										{/if}
										<li>
											{storageHealth.lastExternalBackupAt
												? t('settings.lastBackup', {
														date: formatBackupDate(storageHealth.lastExternalBackupAt)
													})
												: t('settings.noBackup')}
										</li>
									</ul>
									{#if storageHealth.lastBackupErrorAt}
										<p class="set-health-alert text-danger" role="alert">
											{t('settings.backupHealthError')}
										</p>
									{/if}
									{#if storageHealth.backupReminderDue}
										<p class="set-health-alert">
											<TriangleAlert class="text-warning" aria-hidden="true" />
											<span>{t('settings.backupReminder')}</span>
										</p>
									{/if}
								{:else}
									<p class="set-health-main">{t('settings.storageUnavailable')}</p>
								{/if}
							</div>
						</div>
						<BackupStatus
							lastBackupAt={storageHealth?.lastExternalBackupAt ?? null}
							checks={backupChecks}
							report={backupReport}
							busy={backupBusy}
							formatDate={formatBackupDate}
							onExport={() => void runBackupAction(guidedExport)}
							onCheck={() => chooseBackup(true)}
							onSaveReport={() => void saveBackupReport()}
						/>
						<div class="set-backup-actions">
							<button
								type="button"
								class="ui-btn ui-btn--primary"
								aria-disabled={backupBusy}
								onclick={() => void runBackupAction(handleExportBackup)}
							>
								<Download aria-hidden="true" />
								<span>{t('settings.exportBackup')}</span>
							</button>
							<button
								type="button"
								class="ui-btn"
								aria-disabled={backupBusy}
								onclick={() => void runBackupAction(handleExportEncrypted)}
							>
								{#if layout !== 'desktop'}<Lock aria-hidden="true" />{/if}
								<span>{t('settings.exportEncrypted')}</span>
							</button>
							<button
								type="button"
								class="ui-btn"
								aria-disabled={backupBusy}
								onclick={() => chooseBackup(false)}
							>
								{#if layout !== 'desktop'}<Upload aria-hidden="true" />{/if}
								<span>{t('settings.importBackup')}</span>
							</button>
							<button
								type="button"
								class="ui-btn"
								aria-disabled={backupBusy}
								onclick={() => chooseBackup(true)}
							>
								{#if layout !== 'desktop'}<FileCheck aria-hidden="true" />{/if}
								<span>{t('settings.verifyBackup')}</span>
							</button>
						</div>
						<p class="set-hint set-hint--wide">{t('settings.backupDownloadHint')}</p>
						{#if IS_DESKTOP_EDITION}
							<div class="set-group" data-testid="desktop-backup-section">
								{#if DesktopBackupPanel}
									<DesktopBackupPanel onRestore={restoreBackupText} />
								{:else}
									<p class="set-hint">{t('settings.desktopBackupLoading')}</p>
								{/if}
							</div>
						{/if}
					</section>

					<!-- Diagnostics -->
					<section
						class="set-section"
						hidden={shown !== 'diagnostics'}
						aria-labelledby="set-title-diagnostics"
					>
						{@render sectionHead(
							'diagnostics',
							(i18n.locale === 'fr' ? diagnosticsFr : diagnosticsEn)['settings.diagnosticsHint']
						)}
						{#if DiagnosticsPanel}
							<DiagnosticsPanel />
						{/if}
					</section>

					<!-- Performance (issue 945): local-only dashboard, loaded on demand -->
					<section
						class="set-section"
						hidden={shown !== 'performance'}
						aria-labelledby="set-title-performance"
						data-testid="performance-section"
					>
						{@render sectionHead(
							'performance',
							(i18n.locale === 'fr' ? performanceFr : performanceEn)['settings.performanceHint']
						)}
						{#if shown === 'performance' && PerformancePanel}
							<!-- Remounted on each visit so the panel re-reads the samples. -->
							<PerformancePanel />
						{/if}
					</section>

					<!-- Host and local data -->
					<section
						class="set-section"
						hidden={shown !== 'host'}
						aria-labelledby="set-title-host"
						data-testid="host-section"
					>
						{@render sectionHead('host')}
						<div class="set-flow">
							<p class="set-lead set-lead--host" data-testid="host-identity">
								{hc.current(host.hostname, hc[host.role])}
							</p>
							<p class="set-body-text">{hc.relationship}</p>
							<p class="set-note set-note--warning" role="note">
								<TriangleAlert aria-hidden="true" />
								<span>{hc.originLocal}</span>
							</p>
							<p class="set-body-text set-body-text--muted">{hc.backupHint}</p>
							<div class="set-actions">
								<button
									type="button"
									class="ui-btn"
									data-testid="host-export"
									aria-disabled={backupBusy}
									onclick={() => void runBackupAction(handleExportBackup)}
								>
									<Download aria-hidden="true" />
									<span>{hc.export}</span>
								</button>
								<button
									type="button"
									class="ui-btn"
									data-testid="host-import"
									aria-disabled={backupBusy}
									onclick={() => chooseBackup(false)}
								>
									<Upload aria-hidden="true" />
									<span>{hc.import}</span>
								</button>
							</div>
							{#if host.otherUrl}
								<div class="set-actions">
									<button
										type="button"
										class="ui-btn"
										data-testid="host-other"
										onclick={() => window.open(host.otherUrl!, '_blank', 'noopener,noreferrer')}
									>
										<ExternalLink aria-hidden="true" />
										<span>{hc.openOther}</span>
									</button>
								</div>
							{/if}
						</div>
					</section>

					<!-- About -->
					<section class="set-section" hidden={shown !== 'about'} aria-labelledby="set-title-about">
						{@render sectionHead('about')}
						<div class="set-about-identity" class:set-about-identity--desktop={IS_DESKTOP_EDITION}>
							<span class="set-relay" aria-hidden="true">
								<img class="set-relay-dark" src={asset('brand/symbol-dark.svg')} alt="" />
								<img class="set-relay-light" src={asset('brand/symbol-light.svg')} alt="" />
							</span>
							<span class="set-about-text">
								<span class="set-about-version" data-testid="about-version">{editionLine}</span>
								{#if !IS_DESKTOP_EDITION}
									<span class="set-about-author" data-testid="about-author">
										{t('settings.authorCredit')}
									</span>
								{/if}
							</span>
							{#if pwaInstall.canInstall}
								<button
									type="button"
									class="ui-btn"
									data-testid="install-app"
									onclick={() => void pwaInstall.promptInstall()}
								>
									<Download aria-hidden="true" />
									<span>{t('settings.installApp')}</span>
								</button>
							{/if}
						</div>
						{#if IS_DESKTOP_EDITION}
							<p class="set-card set-card--text" data-testid="edition-capabilities">
								{capabilitiesText}
							</p>
							<div class="set-about-rows">
								{#if isDesktop()}
									<div class="set-row">
										<span class="set-row-text">
											<span class="set-row-label" data-testid="installed-version">
												{t('settings.installedVersion', { version })}
											</span>
										</span>
										<a
											class="set-link"
											href="https://github.com/ThomasCrouzet/deckmark/releases?q=desktop&expanded=true"
											target="_blank"
											rel="noopener noreferrer"
											data-testid="release-link"
										>
											<span>{t('settings.releaseLink')}</span><ExternalLink aria-hidden="true" />
										</a>
									</div>
								{/if}
								<div class="set-row">
									<span class="set-row-text">
										<span class="set-row-label" data-testid="about-author">
											{t('settings.authorCredit')}
										</span>
									</span>
									<a
										class="set-link"
										href="https://github.com/ThomasCrouzet"
										target="_blank"
										rel="noopener noreferrer"
										data-testid="about-github"
									>
										<span>{t('settings.githubProfile')}</span><ExternalLink aria-hidden="true" />
									</a>
								</div>
								<div class="set-row">
									<span class="set-row-text">{@render offlineStatus()}</span>
									{#if offlineState.status === 'ready'}
										<Check class="text-success" aria-hidden="true" />
									{/if}
								</div>
								<div class="set-row">
									<span class="set-row-text">
										<span class="set-row-label">{t('welcome.privacy')}</span>
									</span>
									<a
										class="set-link"
										href="https://github.com/ThomasCrouzet/deckmark/blob/main/docs/USER_GUIDE.md"
										target="_blank"
										rel="noopener noreferrer"
									>
										<span>{t('settings.userGuide')}</span><ExternalLink aria-hidden="true" />
									</a>
								</div>
								<div class="set-row">
									<span class="set-row-text">
										<span class="set-row-label">{t('brand.name')}</span>
									</span>
									<a
										class="set-link"
										href={GITHUB_URL}
										target="_blank"
										rel="noopener noreferrer"
										data-testid="about-source"
									>
										<span>{t('landing.githubLink')}</span><ExternalLink aria-hidden="true" />
									</a>
								</div>
							</div>
						{:else}
							<div class="set-fact">
								<Info aria-hidden="true" />
								<p data-testid="edition-capabilities">{capabilitiesText}</p>
							</div>
							<div class="set-fact">
								{#if offlineState.status === 'ready'}
									<Check class="text-success" aria-hidden="true" />
								{:else}
									<Info aria-hidden="true" />
								{/if}
								<div class="set-fact-text">{@render offlineStatus()}</div>
							</div>
							<div class="set-fact">
								<ShieldCheck aria-hidden="true" />
								<p>{t('welcome.privacy')}</p>
							</div>
							<div class="set-actions set-about-links">
								{#if isDesktop()}
									<p class="set-about-installed" data-testid="installed-version">
										{t('settings.installedVersion', { version })}
									</p>
									<a
										class="ui-btn"
										href="https://github.com/ThomasCrouzet/deckmark/releases?q=desktop&expanded=true"
										target="_blank"
										rel="noopener noreferrer"
										data-testid="release-link"
									>
										<ExternalLink aria-hidden="true" />
										<span>{t('settings.releaseLink')}</span>
									</a>
								{/if}
								<a
									class="ui-btn"
									href="https://github.com/ThomasCrouzet"
									target="_blank"
									rel="noopener noreferrer"
									data-testid="about-github"
								>
									<ExternalLink aria-hidden="true" />
									<span>{t('settings.githubProfile')}</span>
								</a>
								<a
									class="ui-btn"
									href="https://github.com/ThomasCrouzet/deckmark/blob/main/docs/USER_GUIDE.md"
									target="_blank"
									rel="noopener noreferrer"
								>
									<ExternalLink aria-hidden="true" />
									<span>{t('settings.userGuide')}</span>
								</a>
								{#if showDesktopLink}
									<a
										class="ui-btn"
										href={DESKTOP_RELEASES_URL}
										target="_blank"
										rel="noopener noreferrer"
										aria-describedby="about-desktop-hint"
										data-testid="about-desktop-link"
									>
										<Download aria-hidden="true" />
										<span>{t('landing.desktopLink')}</span>
									</a>
									<span id="about-desktop-hint" class="sr-only">{t('landing.desktopHint')}</span>
								{/if}
								<a
									class="ui-btn"
									href={GITHUB_URL}
									target="_blank"
									rel="noopener noreferrer"
									data-testid="about-source"
								>
									<ExternalLink aria-hidden="true" />
									<span>{t('landing.githubLink')}</span>
								</a>
							</div>
						{/if}
					</section>
				</div>
			</div>
		</div>
	</div>

	<input
		bind:this={importInput}
		type="file"
		accept="application/json,.json"
		class="hidden"
		onchange={(event) => void runBackupAction(() => handleImportFile(event))}
	/>
{/if}

{#snippet sectionHead(id: SectionId, lead?: string)}
	<div class="set-head">
		<h3 id="set-title-{id}" class="set-title" tabindex="-1" bind:this={sectionHeadings[id]}>
			{sectionLabel(id)}
		</h3>
	</div>
	{#if lead}<p class="set-lead">{lead}</p>{/if}
{/snippet}

{#snippet imageImportGroup()}
	<section
		class="set-group"
		aria-labelledby="image-import-title"
		data-testid="image-import-settings"
	>
		<h4 id="image-import-title" class="set-group-title">{t('settings.images')}</h4>
		{@render toggleRow(
			'image-optimize',
			t('settings.imageOptimize'),
			t('settings.imageOptimizeHint'),
			imageImportSettings.enabled,
			() => imageImportSettings.setEnabled(!imageImportSettings.enabled)
		)}
		<div class="set-stack">
			<span class="set-row-label">{t('settings.imageMaxEdge')}</span>
			<div
				class="mdsh-segmented ui-seg set-seg-wide"
				role="group"
				aria-label={t('settings.imageMaxEdge')}
				aria-describedby="image-max-edge-hint"
			>
				{#each IMAGE_MAX_EDGES as edge (edge)}
					<button
						type="button"
						aria-pressed={imageImportSettings.maxEdge === edge}
						disabled={!imageImportSettings.enabled}
						onclick={() => imageImportSettings.setMaxEdge(edge)}
					>
						{edge === 'original' ? t('settings.imageMaxEdgeOriginal') : edge}
					</button>
				{/each}
			</div>
			<p id="image-max-edge-hint" class="set-hint">{t('settings.imageMaxEdgeHint')}</p>
		</div>
		<div class="set-stack">
			<span class="set-row-label">{t('settings.imageQuality')}</span>
			<div
				class="mdsh-segmented ui-seg set-seg-wide"
				role="group"
				aria-label={t('settings.imageQuality')}
				aria-describedby="image-quality-hint"
			>
				{#each IMAGE_QUALITIES as quality (quality)}
					<button
						type="button"
						aria-pressed={imageImportSettings.quality === quality}
						disabled={!imageImportSettings.enabled}
						onclick={() => imageImportSettings.setQuality(quality)}
					>
						{t(QUALITY_LABELS[quality])}
					</button>
				{/each}
			</div>
			<p id="image-quality-hint" class="set-hint">{t('settings.imageQualityHint')}</p>
		</div>
	</section>
{/snippet}

{#snippet toggleRow(
	id: string,
	label: string,
	description: string,
	active: boolean,
	onToggle: () => void
)}
	<button
		type="button"
		class="set-row set-toggle"
		aria-pressed={active}
		aria-labelledby="set-toggle-{id}"
		aria-describedby="set-toggle-{id}-desc"
		onclick={onToggle}
	>
		<span class="set-row-text">
			<span id="set-toggle-{id}" class="set-row-label">{label}</span>
			<span id="set-toggle-{id}-desc" class="set-row-desc set-toggle-desc">{description}</span>
		</span>
		<span class="set-switch" class:is-on={active} aria-hidden="true"></span>
	</button>
{/snippet}

{#snippet offlineStatus()}
	<span class="set-row-label" role="status">
		{t(
			offlineState.status === 'ready'
				? 'pwa.ready'
				: offlineState.status === 'preparing'
					? 'pwa.preparing'
					: 'pwa.unavailable'
		)}
	</span>
	{#if offlineState.status !== 'ready'}
		<button
			type="button"
			class="ui-btn ui-btn--ghost set-retry"
			data-testid="retry-offline"
			onclick={retryOfflineSetup}
		>
			{t('pwa.retry')}
		</button>
	{/if}
{/snippet}

<style>
	[role='dialog'][aria-hidden='true'] {
		display: none;
	}
</style>
