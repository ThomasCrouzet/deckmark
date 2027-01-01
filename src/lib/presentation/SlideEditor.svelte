<script module lang="ts">
	import { SvelteMap } from 'svelte/reactivity';
	import { PresentationEditor } from './editor.svelte';
	// Keep unapplied source input when a file view is remounted.
	const sourceDrafts = new SvelteMap<string, { draft: string; base: string }>();
	// Retain failed local input if an external lifecycle removes its view.
	const pendingEditors = new SvelteMap<string, PresentationEditor>();
</script>

<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { focusTrap } from '#lib/a11y/focusTrap.js';
	import { t, type MessageKey } from '#lib/i18n/index.js';
	import { filesStore } from '#lib/files.svelte.js';
	import { isDiskOrigin, storageSyncKey } from '#lib/storage-status.js';
	import { notify } from '#lib/notify.svelte.js';
	import { promptStore } from '#lib/prompt.svelte.js';
	import { spinnerStore } from '#lib/spinner.svelte.js';
	import { reportError } from '#lib/report.js';
	import Toasts from '#lib/components/Toasts.svelte';
	import { documentKind } from '#lib/document-kind.js';
	import { keyboardStore } from '#lib/ui/keyboard.svelte.js';
	import { isComposingKey, isClosingEscape } from '#lib/ui/keyboard-escape.js';
	import { isFilesDrag } from '#lib/ui/image-drop.svelte.js';
	import { templatesStore } from '#lib/templates.svelte.js';
	import { nativeAudienceAvailable } from '#lib/presentation/audience-native.js';
	import { createPresentationGestures } from './gestures.svelte';
	import { createScreenWakeLock } from './wake-lock';
	import { createPresentationTextEdit } from './text-edit.svelte';
	import { PresentationClock, readTimerVisible, writeTimerVisible } from './session.svelte';
	import PresentIcon from './PresentIcon.svelte';
	import PresentTimer from './PresentTimer.svelte';
	import { AudienceWindow, audienceFrame, slideForKey } from './audience.svelte';
	import PresenterConsole from './PresenterConsole.svelte';
	import { serializePresentation, type PresentationElementType } from './model';
	import PresentationSourceEditor from './PresentationSourceEditor.svelte';
	import SlideContent from './SlideContent.svelte';
	import SlideThumbnail from './SlideThumbnail.svelte';
	import {
		indexPresentationElements,
		presentationElementBox,
		presentationElementStyle
	} from './render';
	import SlideInspector from './SlideInspector.svelte';
	import {
		Plus,
		X,
		Play,
		Undo2,
		Redo2,
		ChevronLeft,
		ChevronRight,
		SlidersHorizontal,
		Type,
		Image,
		Square,
		Circle,
		ArrowUpRight,
		Minus,
		Copy,
		CopyPlus,
		ClipboardPaste,
		Pencil,
		StickyNote,
		Presentation,
		Download,
		Settings2,
		Trash2,
		Code2,
		Maximize,
		ZoomIn,
		ZoomOut,
		ArrowUp,
		ArrowDown,
		Info,
		CircleAlert,
		LoaderCircle,
		FileText,
		Printer,
		LayoutTemplate
	} from '@lucide/svelte';

	let { onPresentingChange = () => {} }: { onPresentingChange?: (value: boolean) => void } =
		$props();
	const fileId = filesStore.active!.id;
	const fileStatus = $derived.by(() => {
		const file = filesStore.library.find((entry) => entry.id === fileId);
		return file ? filesStore.storageStatus(file) : null;
	});
	const guidanceId = $props.id();
	const editor =
		pendingEditors.get(fileId) ??
		new PresentationEditor(
			filesStore.active?.content ?? '',
			(source, base) => {
				// A reload or a backup restore recreates the FileItem with the same
				// id, so an object reference is not stable identity. The durable id
				// and the base this edit started from prove the target is unchanged.
				const file = filesStore.library.find((entry) => entry.id === fileId);
				if (!file || file.content !== base) throw new Error('Presentation source changed');
				if (documentKind(source) !== 'presentation') throw new Error('Presentation data missing');
				filesStore.updateContent(fileId, source);
			},
			(error) =>
				reportError('save presentation snapshot', error, { notifyUser: t('storage.saveFailed') })
		);
	let root = $state<HTMLDivElement | null>(null);
	let canvas = $state<HTMLDivElement | null>(null);
	let viewport = $state<HTMLDivElement | null>(null);
	let textInput = $state<HTMLTextAreaElement | null>(null);
	const textEdit = createPresentationTextEdit(editor, () => textInput);
	let imageInput = $state<HTMLInputElement | null>(null);
	let viewportWidth = $state(900);
	let viewportHeight = $state(600);
	let sourceOpen = $state(sourceDrafts.has(fileId) || editor.error);
	let sourceDraft = $state(sourceDrafts.get(fileId)?.draft ?? editor.source);
	let sourceBase = $state(sourceDrafts.get(fileId)?.base ?? editor.source);
	let sourceError = $state('');
	// Large decks use CodeMirror so a keystroke does not copy the full source
	// through a reactive textarea binding. Small decks keep the plain textarea.
	const LARGE_SOURCE = 512 * 1024;
	let sourceEditor = $state<PresentationSourceEditor | null>(null);
	let sourceUsesCodeMirror = $state(false);
	let sourceAlert = $state<HTMLParagraphElement | null>(null);
	let parseAlert = $state<HTMLParagraphElement | null>(null);
	let advancedOpen = $state(false);
	let exportOpen = $state(false);
	// Off for each opened deck: a shared HTML file must not surprise its author.
	let exportNotes = $state(false);
	let advancedSummary = $state<HTMLElement | null>(null);
	let presentButton = $state<HTMLButtonElement | null>(null);
	// Phone frames put every present control in one bottom bar
	// (op/screens/phone/present.jsx and present-landscape.jsx).
	const PRESENT_COMPACT_QUERY = '(max-width: 599px), (max-height: 520px)';
	let presentCompact = $state(
		typeof matchMedia === 'function' && matchMedia(PRESENT_COMPACT_QUERY).matches
	);
	const HEADER_INLINE_QUERY = '(max-width: 299px)';
	let headerInline = $state(
		typeof matchMedia === 'function' && matchMedia(HEADER_INLINE_QUERY).matches
	);
	let notesOpen = $state(true);
	let inspectorOpen = $state(true);
	// 'auto' follows the usable editor width. A manual toggle keeps the user
	// choice across later resizes.
	let inspectorPreference = $state<'auto' | 'open' | 'closed'>('auto');
	const INSPECTOR_SIDE_BREAKPOINT = 1000;
	let multiSelect = $state(false);
	let presenting = $state(false);
	const screenWakeLock = createScreenWakeLock();
	let fullscreenActive = $state(false);
	// Time of the last fullscreen exit that this editor requested.
	let selfExitAt = -Infinity;
	const SELF_EXIT_WINDOW_MS = 1500;
	// WebKit on macOS restores the web view after the page has the exit event. A
	// request before that end can leave the web view in no window (#1028). The
	// delay is shorter than the user activation that a request needs.
	const FULLSCREEN_SETTLE_MS = 500;
	let fullscreenLeftAt = -Infinity;
	let fullscreenTimer: ReturnType<typeof setTimeout> | undefined;
	let showNotes = $state(false);
	const clock = new PresentationClock();
	let showTimer = $state(readTimerVisible(fileId));
	let consoleOpen = $state(false);
	const audience = new AudienceWindow(
		(key) => {
			if (presenting) navigateByKey(key);
		},
		() => {
			if (presenting) exitPresent();
		}
	);
	// The audience window is a projection of the editor state. The frame
	// leaves the notes out, so they never enter the audience document.
	$effect(() => {
		if (audience.status !== 'open' || !audience.connection) return;
		audience.publish(
			audienceFrame(fileId, editor.index, editor.deck, editor.slide, audience.fullscreen)
		);
	});
	function openAudience(automatic = false) {
		const leave = () => {
			fullscreenActive = false;
			leaveFullscreen();
		};
		if (nativeAudienceAvailable()) {
			// Desktop keeps full screen on the second display and on no display.
			audience.open(automatic, leave);
			return;
		}
		// A browser leaves full screen when a page opens a window. Leave it
		// first, so the loss does not count as the end of the presentation.
		leave();
		audience.open(automatic);
	}
	function toggleConsole() {
		consoleOpen = !consoleOpen;
		if (consoleOpen && !audience.active && audience.secondDisplayKnown) openAudience(true);
	}
	function toggleTimer() {
		showTimer = !showTimer;
		writeTimerVisible(fileId, showTimer);
	}
	let busy = $state(false);
	let overflow = $state(false);
	let slideDragIndex: number | null = null;
	let thumbnailTouch: { pointerId: number; from: number; startY: number; startX: number } | null =
		null;
	// Present-mode slide navigation follows the exported deck: horizontal swipe
	// and a tap in the left or right third.
	let presentTouch: {
		pointerId: number;
		startX: number;
		startY: number;
		interactive: boolean;
	} | null = null;
	const PRESENT_SWIPE_PX = 48;
	const PRESENT_TAP_SLOP_PX = 12;
	const PRESENT_INTERACTIVE_SELECTOR =
		'a, button, [role="button"], input, select, textarea, summary';
	function insidePresentInteractive(target: EventTarget | null): boolean {
		const element =
			target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
		return element?.closest(PRESENT_INTERACTIVE_SELECTOR) != null;
	}
	let filmstrip: HTMLDivElement | null = $state(null);
	let filmstripWidth = $state(160);
	let filmstripHeight = $state(600);
	let filmstripScroll = $state(0);
	let filmstripHorizontal = $state(false);
	const FILMSTRIP_OVERSCAN = 4;
	const FILMSTRIP_SMALL_DECK = 40;
	const thumbnailItemHeight = $derived.by(() => {
		// Row: 12 px start padding, 16 px number, 8 px gap, 28 px end padding.
		// The phone landscape list (128 px) has no number column: 16 px each side.
		const previewWidth = Math.max(40, filmstripWidth - (filmstripWidth < 160 ? 32 : 64));
		const ratio = editor.deck.width / editor.deck.height;
		// 4 px block padding on each side and the 10 px gap between rows.
		return Math.max(56, Math.round(previewWidth / ratio + 18));
	});
	const thumbnailWindow = $derived.by(() => {
		const count = editor.deck.slides.length;
		if (filmstripHorizontal || count <= FILMSTRIP_SMALL_DECK)
			return { start: 0, end: count, virtual: false };
		const visible = Math.ceil(filmstripHeight / thumbnailItemHeight) + FILMSTRIP_OVERSCAN * 2;
		const start = Math.max(
			0,
			Math.floor(filmstripScroll / thumbnailItemHeight) - FILMSTRIP_OVERSCAN
		);
		return { start, end: Math.min(count, start + visible), virtual: true };
	});
	$effect(() => {
		const element = filmstrip;
		if (!element) return;
		const update = () => {
			filmstripWidth = element.clientWidth;
			filmstripHeight = element.clientHeight;
			const style = getComputedStyle(element);
			filmstripHorizontal = style.display === 'flex' && style.flexDirection === 'row';
		};
		update();
		const observer = new ResizeObserver(update);
		observer.observe(element);
		return () => observer.disconnect();
	});
	$effect(() => {
		const element = filmstrip;
		if (!element || filmstripHorizontal) return;
		const index = editor.index;
		untrack(() => {
			const top = index * thumbnailItemHeight;
			if (
				top < element.scrollTop ||
				top + thumbnailItemHeight > element.scrollTop + element.clientHeight
			) {
				element.scrollTop = Math.max(0, top - element.clientHeight / 2 + thumbnailItemHeight / 2);
				filmstripScroll = element.scrollTop;
			}
		});
	});
	let userMessage = $state('');
	type ClipboardShortcut = {
		kind: 'copy' | 'cut' | 'paste';
		payload: string | undefined;
		slideId: string;
		selectedIds: string[];
		nativeHandled: boolean;
		fallbackApplied: boolean;
	};
	let clipboardShortcut: ClipboardShortcut | null = null;
	let disposed = false;
	let focusFrame: number | null = null;
	let focusedViewportHeight = $state<number | undefined>();
	function focusedControl() {
		const field = document.activeElement;
		if (
			disposed ||
			!root ||
			!(field instanceof HTMLElement) ||
			!root.contains(field) ||
			field === root
		)
			return null;
		return field;
	}
	// A pointer click reaches an edited control such as the notes field. A
	// selected object is not a click target for this correction: its own key
	// handling keeps it in view, and measuring it inside a resize callback
	// forces a layout that delays the canvas resize.
	function isEditedControl(field: HTMLElement | null) {
		return (
			!!field &&
			(field instanceof HTMLInputElement ||
				field instanceof HTMLTextAreaElement ||
				field instanceof HTMLSelectElement ||
				field.isContentEditable)
		);
	}
	// The slide source panel keeps its action row at the bottom of the scroll
	// box. The row stays over the content that scrolls under it, so the
	// correction below must reserve its height. Without the reserve a narrow or
	// short viewport leaves the focused control under the row.
	function stickyActionRowHeight(field: HTMLElement) {
		const row = field.closest('.source-panel')?.querySelector('.source-actions');
		if (!(row instanceof HTMLElement) || row.contains(field)) return 0;
		return row.offsetHeight;
	}
	// Move the focused control into the part of the editor that a pointer can
	// reach: the editor box inside the visual viewport. The caller decides when
	// to run it, because a resize already changed the layout in this frame.
	function scrollFocusedControlIntoView() {
		const field = focusedControl();
		const element = root;
		if (!field || !element) return;
		const view = window.visualViewport;
		const bounds = element.getBoundingClientRect();
		const top = Math.max(bounds.top, view?.offsetTop ?? 0) + 4;
		const bottom =
			Math.min(bounds.bottom, (view?.offsetTop ?? 0) + (view?.height ?? window.innerHeight)) -
			4 -
			stickyActionRowHeight(field);
		if (bottom <= top) return;
		const box = field.getBoundingClientRect();
		const delta = box.top < top ? box.top - top : box.bottom > bottom ? box.bottom - bottom : 0;
		if (delta) element.scrollBy({ top: delta, behavior: 'instant' });
	}
	function keepFocusedControlVisible() {
		if (focusFrame !== null) return;
		focusFrame = window.requestAnimationFrame(() => {
			focusFrame = null;
			void tick().then(async () => {
				const field = focusedControl();
				if (!field || !root) {
					focusedViewportHeight = undefined;
					return;
				}
				const view = window.visualViewport;
				// A keyboard can reduce only the visual viewport, leaving the layout height unchanged.
				focusedViewportHeight =
					view && view.scale === 1 && view.offsetTop + view.height < window.innerHeight - 1
						? Math.max(0, view.offsetTop + view.height - root.getBoundingClientRect().top)
						: undefined;
				await tick();
				if (disposed || document.activeElement !== field) return;
				scrollFocusedControlIntoView();
			});
		});
	}
	const gestures = createPresentationGestures(
		editor,
		() => canvas,
		() => scale,
		() => textEdit.finish(),
		() => multiSelect
	);
	// The editor and the presenter view (Present with notes) keep a 24 px
	// margin round the slide (slides/presenter.jsx). Present without notes
	// fills the stage edge to edge (phone/present.jsx, slides/present.jsx).
	const stageMargin = $derived(presenting && (consoleOpen ? presentCompact : !showNotes) ? 0 : 48);
	const scale = $derived(
		Math.max(
			0.08,
			Math.min(
				(viewportWidth - stageMargin) / editor.deck.width,
				(viewportHeight - stageMargin) / editor.deck.height
			)
		) * gestures.zoom
	);
	const editingElement = $derived(textEdit.element);
	// One endpoint index and one style per element for this render pass.
	const renderedObjects = $derived.by(() => {
		const index = indexPresentationElements(editor.slide.elements);
		return editor.slide.elements.map((element, position) => ({
			element,
			position,
			style: presentationElementStyle(element, editor.slide, index)
		}));
	});
	const selectedBox = $derived.by(() => {
		const index = indexPresentationElements(editor.slide.elements);
		const elements = editor.elements.map((element) => {
			const box = presentationElementBox(element, editor.slide, index);
			return { ...element, x: box.left, y: box.top, width: box.width, height: box.height };
		});
		if (!elements.length) return null;
		const x = Math.min(...elements.map((element) => element.x));
		const y = Math.min(...elements.map((element) => element.y));
		return {
			x,
			y,
			width: Math.max(...elements.map((element) => element.x + element.width)) - x,
			height: Math.max(...elements.map((element) => element.y + element.height)) - y,
			rotation: elements.length === 1 ? elements[0]!.rotation : 0
		};
	});
	const selectionAnnouncement = $derived.by(() => {
		const slide = t('slides.slide', { n: editor.index + 1 });
		if (editor.selected.length === 0) return slide;
		if (editor.selected.length > 1)
			return `${slide}. ${t('slides.selectionCount', { n: editor.selected.length })}`;
		const primary = editor.primary;
		if (!primary) return slide;
		const index = editor.slide.elements.findIndex((element) => element.id === primary.id) + 1;
		return `${slide}. ${t('slides.object', {
			type: t(`slides.${primary.type}` as MessageKey),
			n: index
		})}`;
	});
	$effect(() => {
		onPresentingChange(presenting);
	});
	$effect(() => {
		if (sourceDraft !== sourceBase)
			sourceDrafts.set(fileId, { draft: sourceDraft, base: sourceBase });
		else sourceDrafts.delete(fileId);
	});
	$effect(() => {
		void editor.index;
		void tick().then(() =>
			root
				?.querySelector('[aria-current="true"]')
				?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
		);
	});

	$effect(() => {
		const current = filesStore.files.find((file) => file.id === fileId)?.content;
		untrack(() => {
			if (current !== undefined && current !== editor.source) {
				if (editor.pending && !editor.flush()) {
					userMessage = t('files.otherTabChanges');
					return;
				}
				gestures.cancel();
				textEdit.discard();
				const editingSource = sourceOpen || editor.error;
				editor.receive(current);
				if (!editingSource) {
					sourceDraft = current;
					sourceBase = current;
					if (editor.error) sourceOpen = true;
				}
				userMessage = t('slides.changedElsewhere');
			}
		});
	});
	// A store reload keeps the open document but replaces its FileItem object.
	// Retry a write that failed on the previous generation when the durable body
	// still matches this editor. A real divergence stays with the existing
	// source-changed handling above.
	let storeRevision = $state(filesStore.libraryRevision);
	$effect(() => {
		const revision = filesStore.libraryRevision;
		if (revision === storeRevision) return;
		storeRevision = revision;
		const file = filesStore.files.find((entry) => entry.id === fileId);
		if (!file || !editor.saveError || file.content !== editor.source) return;
		untrack(() => {
			if (editor.flush()) userMessage = '';
		});
	});
	$effect(() => {
		const element = viewport;
		if (!element) return;
		let frame: number | undefined;
		const observer = new ResizeObserver((entries) => {
			const box = entries[0]?.contentRect;
			if (box) {
				if (frame !== undefined) cancelAnimationFrame(frame);
				frame = requestAnimationFrame(() => {
					frame = undefined;
					viewportWidth = box.width;
					viewportHeight = box.height;
					keepFocusedControlVisible();
				});
			}
		});
		observer.observe(element);
		return () => {
			observer.disconnect();
			if (frame !== undefined) cancelAnimationFrame(frame);
		};
	});
	$effect(() => {
		const element = root;
		if (!element) return;
		const update = () => {
			const width = element.getBoundingClientRect().width;
			if (inspectorPreference !== 'auto') return;
			const next = width >= INSPECTOR_SIDE_BREAKPOINT;
			if (next === inspectorOpen) return;
			const active = document.activeElement;
			const hadFocus =
				active instanceof HTMLElement &&
				active !== element &&
				!!active.closest('[data-testid="slide-inspector"]');
			inspectorOpen = next;
			if (!next && hadFocus)
				void tick().then(() =>
					element.querySelector<HTMLButtonElement>('[data-testid="slide-properties"]')?.focus()
				);
		};
		update();
		const observer = new ResizeObserver(update);
		observer.observe(element);
		return () => observer.disconnect();
	});
	$effect(() => {
		void editor.source;
		void editor.revision;
		void editor.index;
		const timer = setTimeout(() => {
			overflow = Array.from(
				canvas?.querySelectorAll<HTMLElement>('.mdsh-slide-element-content') ?? []
			).some(
				(element) =>
					element.scrollHeight > element.clientHeight + 2 ||
					element.scrollWidth > element.clientWidth + 2
			);
		}, 500);
		return () => clearTimeout(timer);
	});
	onMount(() => {
		if (editor.error) parseAlert?.focus();
		else root?.focus();
		const nativeAction = (event: Event) => {
			const action = (event as CustomEvent<string>).detail;
			if (action === 'present') present();
			else if (action === 'source') openSource();
			else if (action === 'export-md') void exportFile('md');
			else if (action === 'export-html') void exportFile('html');
			else if (action === 'export-pdf') void exportFile('pdf');
			else if (action === 'save' || action === 'save-disk') {
				textEdit.finish();
				void filesStore.saveActive().catch((error) =>
					reportError('save presentation', error, {
						notifyUser: t('page.saveToDiskError')
					})
				);
			} else if (action === 'save-as') {
				textEdit.finish();
				void filesStore.saveActiveAs().catch((error) =>
					reportError('save presentation as', error, {
						notifyUser: t('page.saveToDiskError')
					})
				);
			}
		};
		window.addEventListener('mdsh:presentation-action', nativeAction);
		const flush = (event: Event) => {
			if (!editor.flush()) event.preventDefault();
		};
		window.addEventListener('mdsh:flush-editor', flush);
		// Escape is consumed by the browser to leave fullscreen, so WebKit sends
		// no keydown for it. The entry and the exit notification can also arrive
		// in one task, after the fullscreen element is already null. A session
		// therefore owns the fullscreen from the request, not from the entry
		// notification, and one loss ends the presentation either way.
		const onFullscreenChange = () => {
			if (!document.fullscreenElement) fullscreenLeftAt = performance.now();
			if (document.fullscreenElement === root) {
				// A request can complete after its presentation ended. Release
				// that fullscreen instead of leaving the editor in it.
				if (!presenting) leaveFullscreen();
				else fullscreenActive = true;
				return;
			}
			if (!fullscreenActive) return;
			fullscreenActive = false;
			// Change events arrive late. A loss that follows an exit that this
			// editor requested belongs to the previous session, so it must not
			// end the next presentation. Only a loss that the user caused, such
			// as Escape, ends the current one.
			if (performance.now() - selfExitAt < SELF_EXIT_WINDOW_MS) return;
			if (presenting) exitPresent();
		};
		document.addEventListener('fullscreenchange', onFullscreenChange);
		const onVisibilityChange = () => {
			if (document.visibilityState === 'hidden') screenWakeLock.release();
			else if (presenting) void screenWakeLock.acquire();
		};
		document.addEventListener('visibilitychange', onVisibilityChange);
		const onPageHide = () => audience.close();
		window.addEventListener('pagehide', onPageHide);
		const visualViewport = window.visualViewport;
		const resizeObserver = new ResizeObserver(() => {
			// ResizeObserver callbacks run after layout and before paint. Correct
			// the scroll in this frame, so a shrink of the editor box cannot leave
			// an edited control under the status bar where a tap reaches the
			// wrong element.
			if (isEditedControl(focusedControl())) scrollFocusedControlIntoView();
			keepFocusedControlVisible();
		});
		if (root) resizeObserver.observe(root);
		window.addEventListener('resize', keepFocusedControlVisible);
		visualViewport?.addEventListener('resize', keepFocusedControlVisible);
		// Mobile browser chrome and an open keyboard can move the visual viewport
		// without a resize. Recompute from both the viewport size and offset.
		visualViewport?.addEventListener('scroll', keepFocusedControlVisible);
		root?.addEventListener('focusin', keepFocusedControlVisible);
		root?.addEventListener('focusout', keepFocusedControlVisible);
		return () => {
			if (editor.flush()) pendingEditors.delete(fileId);
			else pendingEditors.set(fileId, editor);
			onPresentingChange(false);
			disposed = true;
			clipboardShortcut = null;
			clearFilmstripGesture();
			gestures.cancel();
			window.removeEventListener('mdsh:presentation-action', nativeAction);
			window.removeEventListener('mdsh:flush-editor', flush);
			document.removeEventListener('fullscreenchange', onFullscreenChange);
			document.removeEventListener('visibilitychange', onVisibilityChange);
			window.removeEventListener('pagehide', onPageHide);
			clock.stop();
			audience.close();
			screenWakeLock.release();
			leaveFullscreen();
			resizeObserver.disconnect();
			window.removeEventListener('resize', keepFocusedControlVisible);
			visualViewport?.removeEventListener('resize', keepFocusedControlVisible);
			visualViewport?.removeEventListener('scroll', keepFocusedControlVisible);
			root?.removeEventListener('focusin', keepFocusedControlVisible);
			root?.removeEventListener('focusout', keepFocusedControlVisible);
			if (focusFrame !== null) window.cancelAnimationFrame(focusFrame);
		};
	});

	function nativeHistory(event: InputEvent) {
		if ((event.target as HTMLElement).closest('input,textarea,[contenteditable="true"]')) return;
		if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') return;
		event.preventDefault();
		event.stopPropagation();
		textEdit.finish();
		if (event.inputType === 'historyUndo') editor.undo();
		else editor.redo();
	}

	function go(index: number) {
		textEdit.finish();
		if (!editor.commit()) return;
		// A pending filmstrip gesture belongs to the previous active slide.
		clearFilmstripGesture();
		editor.selectSlide(index);
		gestures.resetView();
	}
	function add(type: PresentationElementType) {
		textEdit.finish();
		if (type === 'image') {
			imageInput?.click();
			return;
		}
		const id = editor.add(type, '');
		// The text tool creates an editable object: open it for typing at once.
		if (type === 'text') void textEdit.begin(id);
	}
	async function insertImages(files: File[]) {
		if (!files.length) return;
		textEdit.finish();
		const slideId = editor.slide.id;
		let expectedSource = editor.source;
		function targetIsCurrent(): boolean {
			if (
				!disposed &&
				!editor.error &&
				!sourceOpen &&
				filesStore.activeId === fileId &&
				editor.slide.id === slideId &&
				editor.source === expectedSource &&
				filesStore.active?.content === expectedSource
			)
				return true;
			notify.error(t('slides.imageError'));
			return false;
		}
		try {
			const [{ embedImageFile }, { prepareImportedImage }] = await Promise.all([
				import('#lib/render/image-media.js'),
				import('#lib/render/image-optimize.js')
			]);
			if (!targetIsCurrent()) return;
			for (const file of files) {
				// Resize and recompress a new image. The source file is only read.
				const image = await embedImageFile(await prepareImportedImage(file));
				if (!targetIsCurrent()) return;
				const id = editor.add('image', image.dataUri);
				const element = editor.slide.elements.find((entry) => entry.id === id)!;
				element.width = Math.min(480, editor.deck.width / 2);
				element.height = Math.min(
					editor.deck.height / 2,
					(element.width * image.height) / image.width
				);
				element.width = (element.height * image.width) / image.height;
				editor.constrain(element);
				editor.publish();
				expectedSource = editor.source;
			}
		} catch (error) {
			reportError('insert slide image', error);
			notify.error(t('slides.imageError'));
		}
	}
	function dropImage(event: DragEvent) {
		if (!isFilesDrag(event)) return;
		const files = Array.from(event.dataTransfer?.files ?? []);
		// Mixed drops use the shared importer, which appends images to the imported note.
		if (!files.length || !files.every((file) => file.type.startsWith('image/'))) return;
		event.preventDefault();
		// Let the window handler clear the overlay without importing these files again.
		void insertImages(files);
	}
	function navigateByKey(key: string): boolean {
		const target = slideForKey(key, editor.index, editor.deck.slides.length);
		if (target === null) return false;
		go(target);
		return true;
	}
	function handleKey(event: KeyboardEvent) {
		const appShortcut = keyboardStore.match(event) || (event.ctrlKey && event.key === 'Tab');
		if (appShortcut && !presenting) return;
		event.stopPropagation();
		if (
			isComposingKey(event) ||
			(event.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')
		)
			return;
		// Keep native activation for buttons, links, and disclosure controls.
		if (
			['Enter', ' '].includes(event.key) &&
			(event.target as HTMLElement).closest('button, summary, a')
		)
			return;
		if (presenting) {
			// The notes region of the console used this key to scroll.
			if (event.defaultPrevented) return;
			if (navigateByKey(event.key)) event.preventDefault();
			else if (isClosingEscape(event)) {
				event.preventDefault();
				exitPresent();
			}
			return;
		}
		const modifier = event.ctrlKey || event.metaKey;
		// Object keys act only from the canvas, the object list or the editor
		// root. The selection toolbar also deletes. A thumbnail or a header
		// button keeps its own keys.
		const target = event.target as HTMLElement;
		const onObjects =
			target === root ||
			Boolean(target.closest('.slide-viewport, [data-testid="slide-object-list-item"]'));
		const onSelectionTools = onObjects || Boolean(target.closest('.selection-tools'));
		if (modifier && ['c', 'x', 'v'].includes(event.key.toLowerCase())) {
			startClipboardShortcut(event.key.toLowerCase());
		} else if (modifier && event.key.toLowerCase() === 'z') {
			event.preventDefault();
			textEdit.finish();
			if (event.shiftKey) editor.redo();
			else editor.undo();
		} else if (modifier && event.key.toLowerCase() === 'y') {
			event.preventDefault();
			textEdit.finish();
			editor.redo();
		} else if (modifier && event.key.toLowerCase() === 'd') {
			event.preventDefault();
			editor.duplicate();
		} else if (modifier && event.key.toLowerCase() === 'a') {
			event.preventDefault();
			editor.selected = editor.slide.elements.map((element) => element.id);
		} else if (modifier && event.key.toLowerCase() === 'p') {
			event.preventDefault();
			void exportFile('pdf');
		} else if (modifier && event.key.toLowerCase() === 's') {
			event.preventDefault();
			textEdit.finish();
			void filesStore.flushPendingAwait().catch((error) => reportError('save presentation', error));
		} else if (event.key === 'Delete' || event.key === 'Backspace') {
			if (editor.selected.length && onSelectionTools) {
				event.preventDefault();
				editor.remove();
			}
		} else if (isClosingEscape(event)) {
			if (editor.selected.length) editor.selected = [];
			else if (sourceOpen) cancelSource();
		} else if (event.key.startsWith('Arrow') && editor.selected.length && onObjects) {
			event.preventDefault();
			const step = event.shiftKey ? 10 : 1;
			editor.moveSelection(
				event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0,
				event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0
			);
		} else if (event.key === 'Enter' && editor.primary) {
			event.preventDefault();
			void textEdit.begin();
		}
	}
	// Decision D11: move the deck header into the app top bar slot. The block
	// is the only node of its {#if} branch, so Svelte removes it from the slot
	// when the branch ends. Without a slot (no app top bar) it stays in place.
	// Below 300 px the top bar has no space for the deck controls beside the
	// shell controls, so they stay as a row at the top of the editor.
	function toolbarSlot(node: HTMLElement, inline: boolean) {
		const home = document.createComment('presentation-header');
		node.before(home);
		const place = (keepInline: boolean) => {
			const slot = document.getElementById('app-toolbar-slot');
			if (slot && !keepInline) slot.appendChild(node);
			else home.after(node);
			node.classList.toggle('inline-row', !slot || keepInline);
		};
		place(inline);
		// Escape closes an open header menu and returns focus to its summary.
		node.addEventListener('keydown', headerKey);
		return {
			update: place,
			destroy() {
				node.removeEventListener('keydown', headerKey);
				node.remove();
				home.remove();
			}
		};
	}
	// The header row scrolls on a narrow top bar, so an open menu uses fixed
	// coordinates under its summary instead of the clipped row box.
	function placeMenu(details: HTMLDetailsElement) {
		const menu = details.querySelector<HTMLElement>('.action-menu');
		const summary = details.querySelector('summary');
		if (!menu || !summary) return;
		if (!details.open) {
			menu.style.removeProperty('top');
			menu.style.removeProperty('left');
			return;
		}
		if (details === advancedSummary?.parentElement) exportOpen = false;
		else advancedOpen = false;
		const box = summary.getBoundingClientRect();
		const view = document.documentElement.clientWidth;
		const width = menu.offsetWidth;
		let left = box.left;
		if (left + width > view - 8) left = Math.max(8, box.right - width);
		menu.style.top = `${Math.round(box.bottom + 4)}px`;
		menu.style.left = `${Math.round(left)}px`;
	}
	// The top bar stays inert until the shell sees the end of present mode, and
	// the present focus trap leaves focus on the editor root. For a few frames,
	// give focus back to the control while focus is on the body or the root.
	function focusHeaderControl(target: () => HTMLElement | null, frames = 10) {
		const element = target();
		const active = document.activeElement;
		if (
			element &&
			active !== element &&
			(!active || active === document.body || active === root || frames === 10)
		)
			element.focus();
		if (frames > 0) requestAnimationFrame(() => focusHeaderControl(target, frames - 1));
	}
	function headerKey(event: KeyboardEvent) {
		if (!isClosingEscape(event)) return;
		const details = (event.target as HTMLElement).closest('details');
		if (!details?.open) return;
		event.preventDefault();
		event.stopPropagation();
		details.open = false;
		details.querySelector('summary')?.focus();
	}
	function closeHeaderMenus(event: PointerEvent) {
		if (!advancedOpen && !exportOpen) return;
		const target = event.target as Node | null;
		const header = document.querySelector('.presentation-header');
		if (target && header?.contains(target)) return;
		advancedOpen = false;
		exportOpen = false;
	}
	$effect(() => {
		const query = matchMedia(PRESENT_COMPACT_QUERY);
		const inlineQuery = matchMedia(HEADER_INLINE_QUERY);
		const update = () => {
			presentCompact = query.matches;
			headerInline = inlineQuery.matches;
		};
		update();
		query.addEventListener('change', update);
		inlineQuery.addEventListener('change', update);
		return () => {
			query.removeEventListener('change', update);
			inlineQuery.removeEventListener('change', update);
		};
	});
	function focusClickedButton(event: MouseEvent) {
		if (event.button !== 0 || !(event.target instanceof Element)) return;
		const button = event.target.closest('button');
		if (button && !button.disabled) button.focus({ preventScroll: true });
	}
	function rovingToolbar(node: HTMLElement) {
		const selector = 'button, input, summary, [role="button"]';
		const disabled = (control: HTMLElement) =>
			(control as HTMLButtonElement).disabled ||
			control.getAttribute('aria-disabled') === 'true' ||
			control.hidden;
		const items = () => Array.from(node.querySelectorAll<HTMLElement>(selector));
		const controls = () => items().filter((control) => !disabled(control));
		const sync = (active?: HTMLElement) => {
			const all = items();
			let stop =
				active && all.includes(active) && !disabled(active)
					? active
					: all.find((item) => item.tabIndex === 0 && !disabled(item));
			if (!stop) stop = all.find((item) => !disabled(item));
			for (const item of all) item.tabIndex = item === stop ? 0 : -1;
		};
		const onFocus = (event: FocusEvent) => {
			sync(event.target as HTMLElement);
		};
		const onKey = (event: KeyboardEvent) => {
			const next = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'].includes(
				event.key
			);
			if (!next) return;
			const items = controls();
			if (!items.length || !items.includes(document.activeElement as HTMLElement)) return;
			event.preventDefault();
			event.stopPropagation();
			const current = items.indexOf(document.activeElement as HTMLElement);
			const target =
				event.key === 'Home'
					? 0
					: event.key === 'End'
						? items.length - 1
						: event.key === 'ArrowRight' || event.key === 'ArrowDown'
							? (current + 1) % items.length
							: (current - 1 + items.length) % items.length;
			sync(items[target]);
			items[target]!.focus();
		};
		const observer = new MutationObserver(() => sync());
		observer.observe(node, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ['disabled', 'aria-disabled', 'hidden']
		});
		node.addEventListener('focusin', onFocus);
		node.addEventListener('keydown', onKey);
		sync();
		return {
			destroy() {
				observer.disconnect();
				node.removeEventListener('focusin', onFocus);
				node.removeEventListener('keydown', onKey);
			}
		};
	}
	function copySelection() {
		const payload = editor.copy();
		if (typeof navigator.clipboard?.writeText === 'function')
			void navigator.clipboard.writeText(payload).catch(() => {
				// The internal object clipboard remains available if access is denied.
			});
		return payload;
	}
	function releaseClipboardShortcut(request: ClipboardShortcut) {
		setTimeout(() => {
			if (clipboardShortcut === request) clipboardShortcut = null;
		}, 0);
	}
	function startClipboardShortcut(key: string) {
		const kind = key === 'v' ? 'paste' : key === 'x' ? 'cut' : 'copy';
		if (kind !== 'paste' && !editor.selected.length) return;
		const request: ClipboardShortcut = {
			kind,
			payload: kind === 'paste' ? undefined : copySelection(),
			slideId: editor.slide.id,
			selectedIds: [...editor.selected],
			nativeHandled: false,
			fallbackApplied: false
		};
		clipboardShortcut = request;
		// Native clipboard events run before this fallback task.
		setTimeout(() => {
			if (disposed || request.nativeHandled) return;
			if (kind === 'paste') void pasteFromClipboard(request);
			else {
				request.fallbackApplied = true;
				if (kind === 'cut') cutSelection(request);
				releaseClipboardShortcut(request);
			}
		}, 0);
	}
	function cutSelection(request: ClipboardShortcut) {
		if (
			editor.slide.id === request.slideId &&
			editor.selected.length === request.selectedIds.length &&
			request.selectedIds.every((id) => editor.selectedSet.has(id))
		)
			editor.remove();
	}
	async function pasteFromClipboard(request: ClipboardShortcut) {
		const images: File[] = [];
		let text = '';
		let unavailable = false;
		try {
			if (typeof navigator.clipboard?.read === 'function') {
				const items = await navigator.clipboard.read();
				for (const item of items) {
					if (disposed || request.nativeHandled) return;
					const type = item.types.find((value) => value.startsWith('image/'));
					if (type) images.push(new File([await item.getType(type)], 'clipboard-image', { type }));
					else if (item.types.includes('text/plain'))
						text += await (await item.getType('text/plain')).text();
				}
			} else if (typeof navigator.clipboard?.readText === 'function')
				text = await navigator.clipboard.readText();
			else unavailable = true;
		} catch {
			images.length = 0;
			try {
				if (typeof navigator.clipboard?.readText === 'function')
					text = await navigator.clipboard.readText();
				else unavailable = true;
			} catch {
				unavailable = true;
			}
		}
		if (disposed || request.nativeHandled || editor.slide.id !== request.slideId) return;
		request.fallbackApplied = true;
		if (unavailable && !editor.clipboardAvailable) notify.error(t('palette.clipboardUnavailable'));
		else applyPaste(images, text);
		releaseClipboardShortcut(request);
	}
	function copy(event: ClipboardEvent) {
		if ((event.target as HTMLElement).closest('textarea,input,[contenteditable="true"]')) return;
		const request = clipboardShortcut?.kind === event.type ? clipboardShortcut : null;
		if (!request && !editor.selected.length) return;
		event.preventDefault();
		event.stopPropagation();
		if (request?.fallbackApplied) return;
		if (request) request.nativeHandled = true;
		event.clipboardData?.setData('text/plain', request?.payload ?? editor.copy());
		if (event.type === 'cut') {
			if (request) cutSelection(request);
			else editor.remove();
		}
		if (request) releaseClipboardShortcut(request);
	}
	function paste(event: ClipboardEvent) {
		if ((event.target as HTMLElement).closest('textarea,input,[contenteditable="true"]')) return;
		event.preventDefault();
		event.stopPropagation();
		const request = clipboardShortcut?.kind === 'paste' ? clipboardShortcut : null;
		if (request?.fallbackApplied) return;
		if (request) request.nativeHandled = true;
		const images = Array.from(event.clipboardData?.files ?? []).filter((file) =>
			file.type.startsWith('image/')
		);
		applyPaste(images, event.clipboardData?.getData('text/plain') ?? '');
		if (request) releaseClipboardShortcut(request);
	}
	function applyPaste(images: File[], text: string) {
		if (images.length) {
			void insertImages(images);
			return;
		}
		if (text.startsWith('mdsh-slide-elements\n')) editor.paste(text);
		else if (text) editor.add('text', text);
		else editor.paste();
	}
	async function saveAsTemplate() {
		if (busy || editor.error || !filesStore.active) return;
		advancedOpen = false;
		textEdit.finish();
		const name = await promptStore.prompt({
			title: t('palette.templateNamePrompt'),
			confirmLabel: t('templates.save'),
			defaultValue: filesStore.active.name.replace(/\.(md|markdown)$/i, ''),
			placeholder: t('palette.templateNamePlaceholder')
		});
		if (name === null) return;
		busy = true;
		try {
			if (await templatesStore.save(name, editor.source, 'presentation'))
				notify.success(t('palette.templateSaved'));
		} finally {
			busy = false;
		}
	}

	async function exportFile(kind: 'md' | 'html' | 'pdf') {
		if (busy || editor.error) return;
		exportOpen = false;
		textEdit.finish();
		busy = true;
		try {
			await filesStore.flushPendingAwait();
			if (kind === 'md') filesStore.export(fileId);
			else if (kind === 'html') await filesStore.exportHTML(fileId, { includeNotes: exportNotes });
			else await filesStore.exportPDF(fileId);
		} catch (error) {
			reportError('export presentation', error);
			notify.error(t('slides.exportError'));
		} finally {
			busy = false;
		}
	}
	function enterFullscreen() {
		const element = root;
		// This call runs in the click handler. A request without user activation
		// rejects, leaving the overlay as the fallback.
		if (!element || typeof element.requestFullscreen !== 'function') return;
		clearTimeout(fullscreenTimer);
		const wait = Math.max(fullscreenLeftAt, selfExitAt) + FULLSCREEN_SETTLE_MS - performance.now();
		if (wait > 0) {
			fullscreenTimer = setTimeout(enterFullscreen, wait);
			return;
		}
		// Claim the session before the request settles. WebKit can report the
		// entry and the exit in one task, after the fullscreen element is already
		// null, so a loss must not depend on having seen the entry notification.
		fullscreenActive = true;
		element.requestFullscreen().catch(() => {
			fullscreenActive = false;
		});
	}
	function leaveFullscreen() {
		clearTimeout(fullscreenTimer);
		if (document.fullscreenElement !== root) return;
		selfExitAt = performance.now();
		const request = document.exitFullscreen?.();
		if (request) void request.catch(() => {});
	}
	function toggleFullscreen() {
		if (document.fullscreenElement === root) leaveFullscreen();
		else enterFullscreen();
	}
	function present() {
		if (editor.error || sourceOpen) return;
		enterFullscreen();
		textEdit.finish();
		// The filmstrip hides during playback, so no filmstrip gesture survives it.
		clearFilmstripGesture();
		presenting = true;
		clock.start();
		presentTouch = null;
		void screenWakeLock.acquire();
		gestures.resetView();
		void tick().then(() => root?.focus());
	}
	function presentPointerUp(event: PointerEvent) {
		const touch = presentTouch;
		presentTouch = null;
		if (!presenting || !touch || touch.pointerId !== event.pointerId) return;
		if (event.pointerType === 'mouse') return;
		const dx = event.clientX - touch.startX;
		const dy = event.clientY - touch.startY;
		if (Math.abs(dx) >= PRESENT_SWIPE_PX && Math.abs(dx) > Math.abs(dy)) {
			go(editor.index + (dx < 0 ? 1 : -1));
			return;
		}
		if (Math.abs(dx) > PRESENT_TAP_SLOP_PX || Math.abs(dy) > PRESENT_TAP_SLOP_PX) return;
		if (touch.interactive || insidePresentInteractive(event.target)) return;
		const rect = viewport?.getBoundingClientRect();
		if (!rect || rect.width <= 0) return;
		const position = (event.clientX - rect.left) / rect.width;
		if (position >= 2 / 3) go(editor.index + 1);
		else if (position <= 1 / 3) go(editor.index - 1);
	}
	function exitPresent() {
		presenting = false;
		clock.stop();
		consoleOpen = false;
		audience.close();
		screenWakeLock.release();
		fullscreenActive = false;
		leaveFullscreen();
		void tick().then(() => focusHeaderControl(() => presentButton));
	}
	function openSource() {
		textEdit.finish();
		if (!editor.flush()) return;
		advancedOpen = false;
		if (!sourceOpen && !editor.error) {
			sourceDraft = editor.source;
			sourceBase = editor.source;
			sourceError = '';
		}
		sourceUsesCodeMirror = sourceDraft.length >= LARGE_SOURCE;
		sourceOpen = true;
		void tick().then(() => {
			if (sourceUsesCodeMirror) sourceEditor?.focus();
			else root?.querySelector<HTMLTextAreaElement>('[data-testid="slide-source-editor"]')?.focus();
		});
	}
	function cancelSource() {
		sourceDraft = editor.source;
		sourceBase = editor.source;
		sourceError = '';
		sourceUsesCodeMirror = false;
		sourceOpen = false;
		void tick().then(() => focusHeaderControl(() => advancedSummary));
	}
	function applySource() {
		const draft = sourceEditor?.getValue() ?? sourceDraft;
		sourceDraft = draft;
		if (documentKind(draft) !== 'presentation') sourceError = t('slides.sourceRequiresData');
		else if (editor.source !== sourceBase) sourceError = t('slides.sourceConflict');
		else {
			editor.writeSource(draft);
			sourceBase = editor.source;
			sourceError = '';
			if (!editor.error) {
				cancelSource();
				notify.success(t('slides.sourceApplied'));
			} else void tick().then(() => parseAlert?.focus());
			return;
		}
		void tick().then(() => sourceAlert?.focus());
	}
	function saveCopy() {
		const file = filesStore.library.find((entry) => entry.id === fileId);
		if (!file) return;
		try {
			const source = serializePresentation(editor.deck);
			editor.receive(file.content, true);
			pendingEditors.delete(fileId);
			filesStore.createNew(
				`${file.name.replace(/\.md$/i, '')} ${t('files.copySuffix')}.md`,
				source,
				{ kind: 'presentation' }
			);
		} catch (error) {
			reportError('recover presentation copy', error, { notifyUser: t('storage.saveFailed') });
		}
	}
	function clearFilmstripGesture() {
		thumbnailTouch = null;
		slideDragIndex = null;
	}
	function thumbnailPointerDown(event: PointerEvent, index: number) {
		if (event.pointerType === 'touch')
			thumbnailTouch = {
				pointerId: event.pointerId,
				from: index,
				startX: event.clientX,
				startY: event.clientY
			};
	}
	function thumbnailPointerUp(event: PointerEvent) {
		if (!thumbnailTouch || thumbnailTouch.pointerId !== event.pointerId) return;
		const target = document
			.elementFromPoint(event.clientX, event.clientY)
			?.closest<HTMLElement>('[data-slide-index]');
		if (
			target &&
			Math.hypot(event.clientX - thumbnailTouch.startX, event.clientY - thumbnailTouch.startY) > 20
		)
			editor.moveSlide(thumbnailTouch.from, Number(target.dataset.slideIndex));
		thumbnailTouch = null;
	}
	function thumbnailPointerCancel(event: PointerEvent) {
		if (thumbnailTouch?.pointerId === event.pointerId) thumbnailTouch = null;
	}
	function endThumbnailDrag() {
		slideDragIndex = null;
	}
	function dropThumbnail(event: DragEvent, index: number) {
		event.preventDefault();
		event.stopPropagation();
		const payload = event.dataTransfer?.getData('text/x-mdsh-slide') ?? '';
		const from = Number.parseInt(payload, 10);
		// Accept only a live filmstrip drag that started in this filmstrip. A
		// cancelled drag or an unrelated drop must not reuse a stale origin.
		if (slideDragIndex === null || from !== slideDragIndex) {
			slideDragIndex = null;
			return;
		}
		editor.moveSlide(from, index);
		slideDragIndex = null;
	}
	function cancelThumbnailDragOnEscape(event: KeyboardEvent) {
		if (isClosingEscape(event)) slideDragIndex = null;
	}
</script>

<svelte:window
	onpointerdowncapture={closeHeaderMenus}
	onpointermove={gestures.pointerMove}
	onpointerup={(event) => {
		gestures.pointerEnd(event);
		thumbnailPointerUp(event);
	}}
	onpointercancel={(event) => {
		gestures.pointerEnd(event, true);
		thumbnailPointerCancel(event);
	}}
	onkeydown={cancelThumbnailDragOnEscape}
/>

{#snippet action(
	id: string,
	label: MessageKey,
	run: () => void,
	disabled = false,
	describedBy: string | undefined = undefined,
	Icon: typeof Copy | undefined = undefined,
	on = false
)}
	<button
		type="button"
		class:on
		data-testid={'slide-' + id}
		onclick={run}
		{disabled}
		title={t(label)}
		aria-label={Icon ? t(label) : undefined}
		aria-describedby={describedBy}
	>
		{#if Icon}<Icon size={16} />{/if}<span class:compact-label={!!Icon}>{t(label)}</span>
	</button>
{/snippet}

{#snippet timerToggle(size: number)}
	{@const label = t(showTimer ? 'slides.hideTimer' : 'slides.showTimer')}
	<button
		type="button"
		class="present-icon"
		class:on={showTimer}
		data-testid="slide-present-timer-toggle"
		aria-label={label}
		title={label}
		aria-pressed={showTimer}
		onclick={toggleTimer}
	>
		<PresentIcon name="clock" {size} />
	</button>
{/snippet}

<div
	bind:this={root}
	class="presentation-editor"
	class:presenting
	style:max-height={focusedViewportHeight === undefined ? undefined : `${focusedViewportHeight}px`}
	role={presenting ? 'dialog' : 'region'}
	aria-modal={presenting ? 'true' : undefined}
	aria-label={t('slides.title')}
	tabindex="-1"
	data-testid="presentation-editor"
	onclickcapture={focusClickedButton}
	onkeydown={handleKey}
	oncopy={copy}
	oncut={copy}
	onpaste={paste}
	onbeforeinput={nativeHistory}
	inert={promptStore.open}
	use:focusTrap={{ active: presenting }}
>
	{#if presenting}<h1 class="sr-only">{t('slides.title')}</h1>{/if}
	{#if !presenting}
		<!-- Decision D11: the deck header controls live in the app top bar slot.
		     The block moves into #app-toolbar-slot and keeps its own handlers. -->
		<div
			class="presentation-header"
			use:toolbarSlot={headerInline}
			onclickcapture={focusClickedButton}
		>
			<div class="header-actions">
				<details bind:open={advancedOpen} ontoggle={(event) => placeMenu(event.currentTarget)}>
					<summary
						bind:this={advancedSummary}
						class="deck-btn"
						data-testid="slide-advanced"
						aria-label={t('slides.advanced')}
						title={t('slides.advanced')}
					>
						<Settings2 size={16} /><span class="compact-label">{t('slides.advanced')}</span>
					</summary>
					<div class="action-menu">
						{@render action('source', 'slides.source', openSource, false, undefined, Code2)}
						{@render action(
							'save-template',
							'palette.saveAsTemplate',
							() => void saveAsTemplate(),
							busy || editor.error,
							undefined,
							LayoutTemplate
						)}
					</div>
				</details>
				<details bind:open={exportOpen} ontoggle={(event) => placeMenu(event.currentTarget)}>
					<summary
						class="deck-btn"
						data-testid="slide-export"
						aria-label={t('slides.export')}
						title={t('slides.export')}
					>
						<Download size={16} /><span class="compact-label">{t('slides.export')}</span>
					</summary>
					<div class="action-menu">
						{@render action(
							'export-md',
							'slides.exportMarkdown',
							() => void exportFile('md'),
							busy || editor.error,
							undefined,
							FileText
						)}
						{@render action(
							'export-html',
							'slides.exportHtml',
							() => void exportFile('html'),
							busy || editor.error,
							undefined,
							Code2
						)}
						<!-- A closed menu keeps no extra input in the top bar. -->
						{#if exportOpen}<label class="export-option">
								<input
									type="checkbox"
									class="ui-check"
									data-testid="slide-export-notes"
									disabled={busy || editor.error}
									bind:checked={exportNotes}
								/><span>{t('slides.exportNotes')}</span>
							</label>{/if}
						{@render action(
							'export-pdf',
							'slides.exportPdf',
							() => void exportFile('pdf'),
							busy || editor.error,
							undefined,
							Printer
						)}
					</div>
				</details>
				<button
					class="deck-icon-btn"
					data-testid="slide-notes-toggle"
					aria-label={t('slides.notes')}
					title={t('slides.notes')}
					aria-pressed={notesOpen}
					onclick={() => (notesOpen = !notesOpen)}
				>
					<StickyNote size={16} />
				</button>
				<button
					bind:this={presentButton}
					class="ui-btn ui-btn--primary present-button"
					data-testid="slide-present"
					onclick={present}
					aria-describedby={sourceOpen ? `${guidanceId}-present` : undefined}
					disabled={editor.error || sourceOpen}
				>
					<Play size={16} /><span class="present-label">{t('slides.present')}</span>
				</button>
			</div>
		</div>
	{:else if !presentCompact}
		<header class="present-header">
			<!-- Firefox shows its full-screen notice over the top center. A control
			     under that notice ends the presentation, so these stay at the edge. -->
			<button
				type="button"
				class:on={consoleOpen}
				data-testid="slide-present-console"
				aria-label={t('slides.console')}
				title={t('slides.console')}
				aria-pressed={consoleOpen}
				onclick={toggleConsole}
			>
				<Presentation size={16} /><span class="console-label">{t('slides.console')}</span>
			</button>
			{#if !consoleOpen}{@render timerToggle(16)}{/if}
			<span class="header-spacer"></span>
			{#if !consoleOpen}
				{@render action(
					'present-notes',
					showNotes ? 'slides.hideNotes' : 'slides.showNotes',
					() => {
						showNotes = !showNotes;
					},
					false,
					undefined,
					StickyNote,
					showNotes
				)}
			{/if}
			{#if typeof root?.requestFullscreen === 'function'}<button
					class="present-icon"
					data-testid="slide-present-fullscreen"
					title={t('slides.fullscreen')}
					aria-label={t('slides.fullscreen')}
					aria-pressed={fullscreenActive}
					onclick={toggleFullscreen}
				>
					<Maximize size={16} />
				</button>{/if}
			<button class="present-exit" data-testid="slide-present-exit" onclick={exitPresent}>
				<X size={16} />{t('slides.exitPresent')}
			</button>
		</header>
	{/if}
	<p class="sr-only" role="status" aria-live="polite" data-testid="slide-selection-status">
		{selectionAnnouncement}
	</p>
	{#if presenting}<Toasts embedded />{/if}
	{#if userMessage}<p class="message" role="status">
			<Info size={16} aria-hidden="true" /><span>{userMessage}</span><button
				class="message-close"
				aria-label={t('slides.close')}
				onclick={() => {
					userMessage = '';
				}}
			>
				<X size={16} />
			</button>
		</p>{/if}
	{#if editor.error}<p
			bind:this={parseAlert}
			tabindex="-1"
			class="error"
			role="alert"
			data-testid="slide-source-error"
		>
			<CircleAlert size={16} aria-hidden="true" /><span>{t('slides.invalidSource')}</span>
		</p>{/if}
	{#if busy && spinnerStore.visible}
		<div class="message busy" role="status">
			<LoaderCircle size={16} aria-hidden="true" /><span>{spinnerStore.message}</span>
			{#if spinnerStore.cancel}<button class="ui-btn" onclick={spinnerStore.cancel}>
					{t('export.cancel')}
				</button>{/if}
		</div>
	{/if}
	{#if sourceOpen || editor.error}
		<div class="source-panel">
			<div class="source-hint">
				<Info size={16} aria-hidden="true" />
				<p id={`${guidanceId}-source`}>{t('slides.sourceHint')}</p>
				{#if sourceOpen}<p id={`${guidanceId}-present`} class="present-hint">
						{t('slides.presentSourceHint')}
					</p>{/if}
			</div>
			{#if sourceError}<p class="source-error" bind:this={sourceAlert} tabindex="-1" role="alert">
					<CircleAlert size={16} aria-hidden="true" /><span>{sourceError}</span>
				</p>{/if}
			{#if sourceUsesCodeMirror}
				<PresentationSourceEditor
					bind:this={sourceEditor}
					initial={sourceDraft}
					ariaLabel={t('slides.source')}
					ariaDescribedBy={sourceOpen
						? `${guidanceId}-present ${guidanceId}-source`
						: `${guidanceId}-source`}
					onchange={(value) => (sourceDraft = value)}
				/>
			{:else}
				<textarea
					data-testid="slide-source-editor"
					aria-label={t('slides.source')}
					aria-describedby={sourceOpen
						? `${guidanceId}-present ${guidanceId}-source`
						: `${guidanceId}-source`}
					bind:value={sourceDraft}
					spellcheck="false"></textarea>
			{/if}
			<div class="source-actions">
				<button
					class="ui-btn ui-btn--primary"
					data-testid="slide-source-apply"
					onclick={applySource}
				>
					{t('slides.apply')}
				</button>
				<button class="ui-btn" data-testid="slide-source-cancel" onclick={cancelSource}>
					{t('slides.cancel')}
				</button>
			</div>
		</div>
	{:else}
		<div class="presentation-workspace">
			{#if !presenting}
				<aside class="slide-filmstrip" aria-label={t('slides.slides')}>
					<div class="filmstrip-actions">
						<button
							class="add-slide"
							data-testid="slide-add"
							title={t('slides.add')}
							onclick={() => {
								textEdit.finish();
								editor.addSlide();
							}}
						>
							<Plus size={16} /><span class="add-slide-label">{t('slides.add')}</span>
						</button>
					</div>
					<div
						class="thumbnails"
						bind:this={filmstrip}
						onscroll={(event) =>
							(filmstripScroll = (event.currentTarget as HTMLDivElement).scrollTop)}
					>
						{#if thumbnailWindow.virtual && thumbnailWindow.start > 0}
							<div
								aria-hidden="true"
								style:height={`${thumbnailWindow.start * thumbnailItemHeight}px`}
							></div>
						{/if}
						{#each editor.deck.slides.slice(thumbnailWindow.start, thumbnailWindow.end) as slide, offset (slide.id)}
							{@const index = thumbnailWindow.start + offset}
							<button
								class="slide-thumbnail"
								class:current={index === editor.index}
								style:height={thumbnailWindow.virtual ? `${thumbnailItemHeight - 10}px` : undefined}
								data-testid="slide-thumbnail"
								data-slide-id={slide.id}
								data-slide-index={index}
								aria-current={index === editor.index ? 'true' : undefined}
								draggable="true"
								onclick={() => go(index)}
								onpointerdown={(event) => thumbnailPointerDown(event, index)}
								ondragstart={(event) => {
									slideDragIndex = index;
									event.dataTransfer?.setData('text/x-mdsh-slide', String(index));
									event.stopPropagation();
								}}
								ondragend={endThumbnailDrag}
								ondragover={(event) => {
									event.preventDefault();
									event.stopPropagation();
								}}
								ondrop={(event) => dropThumbnail(event, index)}
							>
								<span class="sr-only">{t('slides.slide', { n: index + 1 })}</span><span
									class="slide-number"
									aria-hidden="true"
								>
									{index + 1}
								</span><span
									class="thumbnail-preview"
									aria-hidden="true"
									style:aspect-ratio={editor.deck.width / editor.deck.height}
									style:background={slide.background}
								>
									<SlideThumbnail
										deck={editor.deck}
										{slide}
										{fileId}
										pinned={index === editor.index}
									/>
								</span>
							</button>
						{/each}
						{#if thumbnailWindow.virtual && thumbnailWindow.end < editor.deck.slides.length}
							<div
								aria-hidden="true"
								style:height={`${(editor.deck.slides.length - thumbnailWindow.end) * thumbnailItemHeight}px`}
							></div>
						{/if}
					</div>
					<div class="filmstrip-bottom">
						<button
							data-testid="slide-duplicate-slide"
							aria-label={t('slides.duplicateSlide')}
							title={t('slides.duplicateSlide')}
							onclick={() => {
								textEdit.finish();
								editor.duplicateSlide();
							}}
						>
							<Copy size={16} />
						</button>
						<button
							data-testid="slide-delete-slide"
							aria-label={t('slides.deleteSlide')}
							title={t('slides.deleteSlide')}
							onclick={() => {
								textEdit.finish();
								editor.deleteSlide();
							}}
						>
							<Trash2 size={16} />
						</button>
						<button
							data-testid="slide-move-prev"
							aria-label={t('slides.previousSlide')}
							title={t('slides.previousSlide')}
							disabled={editor.index === 0}
							onclick={() => editor.moveSlide(editor.index, editor.index - 1)}
						>
							<ArrowUp size={16} class="axis-v" /><ChevronLeft size={16} class="axis-h" />
						</button>
						<button
							data-testid="slide-move-next"
							aria-label={t('slides.nextSlide')}
							title={t('slides.nextSlide')}
							disabled={editor.index === editor.deck.slides.length - 1}
							onclick={() => editor.moveSlide(editor.index, editor.index + 1)}
						>
							<ArrowDown size={16} class="axis-v" /><ChevronRight size={16} class="axis-h" />
						</button>
					</div>
				</aside>
			{/if}
			<div class="stage-column" style:--deck-ratio={editor.deck.width / editor.deck.height}>
				{#if !presenting}
					<div
						class="presentation-tools"
						role="toolbar"
						aria-label={t('slides.insert')}
						use:rovingToolbar
					>
						<button
							class="icon-button"
							data-testid="slide-undo"
							aria-label={t('slides.undo')}
							title={t('slides.undo')}
							onclick={() => {
								textEdit.finish();
								editor.undo();
							}}
							disabled={!editor.undoEntries.length}
						>
							<Undo2 size={16} />
						</button>
						<button
							class="icon-button"
							data-testid="slide-redo"
							aria-label={t('slides.redo')}
							title={t('slides.redo')}
							onclick={() => {
								textEdit.finish();
								editor.redo();
							}}
							disabled={!editor.redoEntries.length}
						>
							<Redo2 size={16} />
						</button>
						<span class="tool-separator"></span>
						<button
							data-testid="slide-add-text"
							aria-label={t('slides.text')}
							title={t('slides.text')}
							onclick={() => add('text')}
						>
							<Type size={16} /><span class="compact-label">{t('slides.text')}</span>
						</button>
						<button
							data-testid="slide-add-image"
							aria-label={t('slides.image')}
							title={t('slides.image')}
							onclick={() => add('image')}
						>
							<Image size={16} /><span class="compact-label">{t('slides.image')}</span>
						</button>
						<span class="tool-separator"></span>
						<button
							class="icon-button"
							data-testid="slide-add-rectangle"
							aria-label={t('slides.rectangle')}
							title={t('slides.rectangle')}
							onclick={() => add('rectangle')}
						>
							<Square size={16} />
						</button>
						<button
							class="icon-button"
							data-testid="slide-add-rounded-rectangle"
							aria-label={t('slides.rounded-rectangle')}
							title={t('slides.rounded-rectangle')}
							onclick={() => add('rounded-rectangle')}
						>
							<svg
								width="16"
								height="16"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="2"
								aria-hidden="true"
							>
								<rect x="3" y="3" width="18" height="18" rx="6" />
							</svg>
						</button>
						<button
							class="icon-button"
							data-testid="slide-add-ellipse"
							aria-label={t('slides.ellipse')}
							title={t('slides.ellipse')}
							onclick={() => add('ellipse')}
						>
							<Circle size={16} />
						</button>
						<button
							class="icon-button"
							data-testid="slide-add-line"
							aria-label={t('slides.line')}
							title={t('slides.line')}
							onclick={() => add('line')}
						>
							<Minus size={16} />
						</button>
						<button
							class="icon-button"
							data-testid="slide-add-arrow"
							aria-label={t('slides.arrow')}
							title={t('slides.arrow')}
							onclick={() => add('arrow')}
						>
							<ArrowUpRight size={16} />
						</button>
						<span class="tool-separator"></span>
						<button
							class="properties-toggle"
							data-testid="slide-properties"
							aria-label={t('slides.properties')}
							title={t('slides.properties')}
							aria-pressed={inspectorOpen}
							onclick={() => {
								inspectorOpen = !inspectorOpen;
								inspectorPreference = inspectorOpen ? 'open' : 'closed';
							}}
						>
							<SlidersHorizontal size={16} /><span class="compact-label">
								{t('slides.properties')}
							</span>
						</button>
					</div>
				{/if}
				{#if !presenting}<div class="selection-bar">
						<div
							class="selection-tools"
							role="toolbar"
							tabindex={editor.selected.length ? undefined : 0}
							aria-label={t('slides.objects')}
							aria-describedby={!editor.selected.length ? `${guidanceId}-selection` : undefined}
							use:rovingToolbar
						>
							{@render action(
								'copy',
								'slides.copy',
								() => {
									copySelection();
								},
								!editor.selected.length,
								!editor.selected.length ? `${guidanceId}-selection` : undefined,
								Copy
							)}
							{@render action(
								'paste',
								'slides.paste',
								() => editor.paste(),
								!editor.clipboardAvailable,
								undefined,
								ClipboardPaste
							)}
							{@render action(
								'duplicate',
								'slides.duplicate',
								() => editor.duplicate(),
								!editor.selected.length,
								!editor.selected.length ? `${guidanceId}-selection` : undefined,
								CopyPlus
							)}
							{@render action(
								'delete',
								'slides.delete',
								() => editor.remove(),
								!editor.selected.length,
								!editor.selected.length ? `${guidanceId}-selection` : undefined,
								Trash2
							)}
							{@render action(
								'edit-text',
								'slides.editText',
								() => void textEdit.begin(),
								!editor.primary || ['image', 'line', 'arrow'].includes(editor.primary.type),
								!editor.selected.length ? `${guidanceId}-selection` : undefined,
								Pencil
							)}
							<label class="snap-control">
								<input
									type="checkbox"
									class="ui-check"
									aria-label={t('slides.snap')}
									bind:checked={gestures.snap}
								/><span class="snap-label">{t('slides.snap')}</span>
							</label>
						</div>
						<!-- The hint is outside the toolbar row: on a narrow editor it takes a
					     line of its own and the toolbar keeps one row. -->
						{#if !editor.selected.length}<span id={`${guidanceId}-selection`} class="action-hint">
								{t('slides.selectToEdit')}
							</span>{/if}
					</div>{/if}
				<div
					class="slide-viewport"
					bind:this={viewport}
					role="group"
					aria-label={t('slides.canvas')}
					onpointerdown={(event) => {
						if (!presenting) {
							gestures.startBackground(event);
							return;
						}
						if (event.pointerType !== 'mouse') {
							presentTouch = {
								pointerId: event.pointerId,
								startX: event.clientX,
								startY: event.clientY,
								interactive: insidePresentInteractive(event.target)
							};
						}
					}}
					onpointerup={presentPointerUp}
					onpointercancel={() => (presentTouch = null)}
					ondragover={(event) => {
						if (isFilesDrag(event)) event.preventDefault();
					}}
					ondrop={dropImage}
				>
					<div
						class="slide-positioner"
						style:width={`${editor.deck.width * scale}px`}
						style:height={`${editor.deck.height * scale}px`}
						style:transform={`translate(${gestures.pan.x}px, ${gestures.pan.y}px)`}
					>
						<div
							class="slide-canvas"
							bind:this={canvas}
							data-testid="slide-canvas"
							style:width={`${editor.deck.width}px`}
							style:height={`${editor.deck.height}px`}
							style:transform={`scale(${scale})`}
							style:background={editor.slide.background}
							style:--slide-scale={scale}
						>
							<div class="slide-render">
								<SlideContent
									slide={editor.slide}
									deck={editor.deck}
									{fileId}
									priority="active"
									suppressPlaceholder={presenting}
									{...presenting ? {} : { emptyTextHint: t('slides.newText') }}
									{...textEdit.editingId ? { hideTextId: textEdit.editingId } : {}}
								/>
							</div>
							{#if !presenting}
								{#each renderedObjects as { element, position, style } (element.id)}
									<button
										type="button"
										class="slide-object"
										class:selected={editor.selectedSet.has(element.id)}
										data-testid="slide-object"
										data-object-id={element.id}
										data-object-type={element.type}
										aria-label={t('slides.object', {
											type: t(`slides.${element.type}`),
											n: position + 1
										})}
										aria-pressed={editor.selectedSet.has(element.id)}
										{style}
										onpointerdown={(event) => {
											if (textEdit.editingId !== element.id) gestures.startObject(event, element);
										}}
										onclick={(event) => {
											if (event.detail === 0) editor.select(element.id, event.shiftKey);
										}}
										onkeydown={(event) => {
											if (event.key === 'Enter' || event.key === ' ') {
												event.preventDefault();
												event.stopPropagation();
												editor.select(element.id, event.shiftKey || event.ctrlKey || event.metaKey);
											} else if (event.key === 'F2') {
												event.preventDefault();
												event.stopPropagation();
												void textEdit.begin(element.id);
											}
										}}
										ondblclick={() => void textEdit.begin(element.id)}
									></button>
								{/each}
								{#if !editor.slide.elements.length}<p class="empty-slide">
										{t('slides.empty')}
									</p>{/if}
								{#if selectedBox && !textEdit.editingId}
									<div
										class="selection-box"
										style:left={`${selectedBox.x}px`}
										style:top={`${selectedBox.y}px`}
										style:width={`${selectedBox.width}px`}
										style:height={`${selectedBox.height}px`}
										style:transform={`rotate(${selectedBox.rotation}deg)`}
									>
										{#each ['nw', 'ne', 'sw', 'se'] as handle (handle)}<button
												class="resize-handle {handle}"
												data-testid={'slide-resize-' + handle}
												aria-label={t('slides.resize', { handle })}
												onpointerdown={(event) =>
													gestures.startHandle(
														event,
														'resize',
														handle as 'nw' | 'ne' | 'sw' | 'se'
													)}
											></button>{/each}
										<button
											class="rotate-handle"
											data-testid="slide-rotate"
											aria-label={t('slides.rotate')}
											onpointerdown={(event) => gestures.startHandle(event, 'rotate')}
										></button>
									</div>
								{/if}
								{#if editingElement}
									<textarea
										class="slide-text-editor"
										bind:this={textInput}
										data-testid="slide-text-editor"
										aria-label={t('slides.editText')}
										placeholder={t('slides.newText')}
										value={editingElement.content}
										style:left={`${editingElement.x}px`}
										style:top={`${editingElement.y}px`}
										style:width={`${editingElement.width}px`}
										style:height={`${editingElement.height}px`}
										style:font-size={`${editingElement.fontSize}px`}
										style:color={editingElement.color}
										style:background={editor.slide.background}
										style:transform={`rotate(${editingElement.rotation}deg)`}
										onkeydown={(event) => textEdit.handleKey(event, () => root?.focus())}
										onpointerdown={(event) => event.stopPropagation()}
										oninput={(event) => textEdit.update(event.currentTarget.value)}></textarea>
								{/if}
								{#if gestures.guideX !== null}<div
										class="guide vertical"
										style:left={`${gestures.guideX}px`}
									></div>{/if}
								{#if gestures.guideY !== null}<div
										class="guide horizontal"
										style:top={`${gestures.guideY}px`}
									></div>{/if}
								{#if gestures.marquee}<div
										class="marquee"
										style:left={`${gestures.marquee.x}px`}
										style:top={`${gestures.marquee.y}px`}
										style:width={`${gestures.marquee.width}px`}
										style:height={`${gestures.marquee.height}px`}
									></div>{/if}
							{/if}
						</div>
					</div>
				</div>
				{#if textEdit.editingId}<div class="text-tools">
						{@render action('text-bold', 'slides.bold', () =>
							textEdit.format('**')
						)}{@render action('text-italic', 'slides.italic', () =>
							textEdit.format('*')
						)}{@render action('text-list', 'slides.bulletList', () => textEdit.format('- '))}
						<span>{t('slides.textHint')}</span><button
							class="ui-btn ui-btn--primary"
							data-testid="slide-text-done"
							onclick={() => textEdit.finish()}
						>
							{t('slides.textDone')}
						</button>
					</div>{/if}
				{#if overflow && !presenting}<p
						class="overflow-warning"
						role="status"
						data-testid="slide-overflow"
					>
						{t('slides.overflow')}
					</p>{/if}
				{#if !presenting && notesOpen}<label class="notes">
						<span>{t('slides.notes')}</span><textarea
							data-testid="slide-notes"
							placeholder={t('slides.notesPlaceholder')}
							value={editor.slide.notes}
							onfocus={() => {
								textEdit.finish();
								editor.begin();
							}}
							oninput={(event) => {
								if (editor.slide.notes === event.currentTarget.value) return;
								editor.slide.notes = event.currentTarget.value;
								editor.markChanged();
							}}
							onblur={() => editor.commit(false)}></textarea>
					</label>
				{:else if presenting && showNotes && !consoleOpen}<div
						class="present-notes"
						data-testid="slide-presenter-notes"
					>
						<p>{editor.slide.notes}</p>
						{#if editor.deck.slides[editor.index + 1]}<div
								class="next-slide"
								aria-label={t('slides.next')}
							>
								<SlideThumbnail
									deck={editor.deck}
									slide={editor.deck.slides[editor.index + 1]!}
									{fileId}
								/>
							</div>{/if}
					</div>{/if}
			</div>
			{#if presenting && consoleOpen}<PresenterConsole
					{editor}
					{clock}
					{audience}
					{fileId}
					onToggleAudience={() => (audience.active ? audience.close() : openAudience())}
				/>{/if}
			{#if inspectorOpen && !presenting}<SlideInspector
					onToggleMultiSelect={() => (multiSelect = !multiSelect)}
					{editor}
					{multiSelect}
					onClose={() => {
						inspectorOpen = false;
						inspectorPreference = 'closed';
						void tick().then(() =>
							root?.querySelector<HTMLButtonElement>('[data-testid="slide-properties"]')?.focus()
						);
					}}
				/>{/if}
		</div>
	{/if}
	<footer
		class="presentation-footer"
		class:present-bar={presenting && presentCompact}
		class:console-bar={presenting && consoleOpen}
	>
		{#if presenting}
			<button
				class="present-icon"
				data-testid="slide-present-prev"
				aria-label={t('slides.previous')}
				title={t('slides.previous')}
				disabled={editor.index === 0}
				onclick={() => go(editor.index - 1)}
			>
				<ChevronLeft size={presentCompact ? 20 : 16} />
			</button><span class="present-position" data-testid="slide-present-position">
				{editor.index + 1} / {editor.deck.slides.length}
			</span>
			<button
				class="present-icon"
				data-testid="slide-present-next"
				aria-label={t('slides.next')}
				title={t('slides.next')}
				disabled={editor.index === editor.deck.slides.length - 1}
				onclick={() => go(editor.index + 1)}
			>
				<ChevronRight size={presentCompact ? 20 : 16} />
			</button>
			{#if showTimer && !consoleOpen}<div class="present-clock">
					<PresentTimer elapsed={clock.elapsed} durationMinutes={editor.deck.durationMinutes} />
				</div>{/if}
			{#if presentCompact}
				<!-- Phone frames (op/screens/phone/present.jsx, present-landscape.jsx):
				     one bar with the position, notes, fullscreen and exit controls. -->
				<span class="present-divider" aria-hidden="true"></span>
				<button
					class="present-icon"
					class:on={consoleOpen}
					data-testid="slide-present-console"
					aria-label={t('slides.console')}
					title={t('slides.console')}
					aria-pressed={consoleOpen}
					onclick={toggleConsole}
				>
					<Presentation size={20} />
				</button>
				{#if !consoleOpen}
					{@render timerToggle(20)}
					<button
						class="present-icon"
						class:on={showNotes}
						data-testid="slide-present-notes"
						aria-label={t(showNotes ? 'slides.hideNotes' : 'slides.showNotes')}
						title={t(showNotes ? 'slides.hideNotes' : 'slides.showNotes')}
						onclick={() => (showNotes = !showNotes)}
					>
						<StickyNote size={20} />
					</button>
				{/if}
				{#if typeof root?.requestFullscreen === 'function'}<button
						class="present-icon"
						data-testid="slide-present-fullscreen"
						title={t('slides.fullscreen')}
						aria-label={t('slides.fullscreen')}
						aria-pressed={fullscreenActive}
						onclick={toggleFullscreen}
					>
						<Maximize size={20} />
					</button>{/if}
				<span class="present-spacer" aria-hidden="true"></span>
				<button class="present-exit" data-testid="slide-present-exit" onclick={exitPresent}>
					<X size={20} /><span class="present-exit-label">{t('slides.exitPresent')}</span>
				</button>
			{/if}
		{:else}
			<span>{t('slides.slide', { n: editor.index + 1 })} / {editor.deck.slides.length}</span>
			<span class="save-state" role="status">
				{editor.saveError || filesStore.saveErrorIds.includes(fileId)
					? t('statusBar.saveFailed')
					: fileStatus && isDiskOrigin(fileStatus)
						? t(editor.pending ? 'storage.syncPending' : storageSyncKey(fileStatus))
						: editor.pending || fileStatus?.sync === 'saving'
							? t('statusBar.saving')
							: t('stats.saved')}
			</span>
			{#if editor.saveError || filesStore.saveErrorIds.includes(fileId)}<button
					data-testid="slide-retry-save"
					onclick={() =>
						void filesStore
							.flushPendingAwait()
							.catch((error) => reportError('retry slide save', error))}
				>
					{t('statusBar.retrySave')}
				</button>{/if}
			{#if editor.saveError}<button data-testid="slide-save-copy" onclick={saveCopy}>
					{t('palette.editCopy')}
				</button>{/if}
			<span class="footer-hint" title={t('slides.shortcuts')}>{t('slides.selectionHint')}</span>
			<div class="zoom-controls">
				<button
					aria-label={t('slides.zoom') + ' -'}
					onclick={() => {
						gestures.zoom = Math.max(0.5, gestures.zoom - 0.25);
					}}
				>
					<ZoomOut size={16} />
				</button>
				<button data-testid="slide-fit" onclick={gestures.resetView}>
					{gestures.zoom === 1 ? t('slides.fit') : `${Math.round(gestures.zoom * 100)}%`}
				</button>
				<button
					aria-label={t('slides.zoom') + ' +'}
					onclick={() => {
						gestures.zoom = Math.min(4, gestures.zoom + 0.25);
					}}
				>
					<ZoomIn size={16} />
				</button>
			</div>
		{/if}
	</footer>
	<input
		bind:this={imageInput}
		data-testid="slide-image-input"
		type="file"
		accept="image/*"
		multiple
		hidden
		onchange={(event) => {
			void insertImages(Array.from(event.currentTarget.files ?? []));
			event.currentTarget.value = '';
		}}
	/>
</div>

<style>
	/* DeckMark 4 slide editor (op/screens/slides/_lib.jsx). The deck colours
	   stay the deck theme (decision D2); only the chrome uses app tokens. */
	.presentation-editor {
		overflow-y: auto;
		position: relative;
		height: 100%;
		min-width: 0;
		min-height: 0;
		container-type: inline-size;
		display: flex;
		flex-direction: column;
		background: var(--color-page);
		color: var(--color-ink);
		font-family: var(--font-sans, system-ui, sans-serif);
		font-size: var(--text-ui, 13px);
		outline: none;
	}
	.presentation-editor.presenting {
		overflow: hidden;
		position: fixed;
		inset: 0;
		z-index: var(--z-presenting);
		height: 100dvh;
		/* The global short-viewport dialog padding (app.css) must not shrink
		   the presentation stage. */
		padding: 0;
		background: var(--color-chrome);
	}
	/* Present: notices float over the top of the stage. In the flow they
	   pushed the slide down and made it smaller ("Presentation created" is
	   a visible toast since decision D11). */
	.presenting > :global(.mdsh-toasts) {
		position: absolute;
		inset: 0 0 auto;
		z-index: var(--z-control);
		align-items: center;
		pointer-events: none;
	}

	/* Shared quiet control: 32 high (44 on touch), radius 4, Ink label. The
	   primitive buttons (.ui-btn) keep their own look. */
	button:where(:not(.ui-btn)) {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-height: 32px;
		min-width: 32px;
		padding: 0 8px;
		border: 1px solid transparent;
		border-radius: var(--radius-control, 4px);
		font: inherit;
		font-size: 13px;
		font-weight: 500;
		line-height: 1.3;
		color: var(--color-ink);
		background: transparent;
		cursor: pointer;
		white-space: nowrap;
	}
	button:not(.ui-btn):hover:not(:disabled) {
		background: var(--color-hover);
	}
	button:where(:not(.ui-btn)):disabled {
		opacity: 0.55;
		cursor: default;
	}
	button:not(.ui-btn)[aria-pressed='true'],
	button.on {
		background: var(--color-selected);
		color: var(--color-ink);
	}
	button:focus-visible,
	input:focus-visible,
	textarea:focus-visible,
	summary:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	button :global(svg) {
		flex: none;
	}
	.icon-button {
		padding: 0;
		width: 32px;
	}
	.ui-btn {
		white-space: nowrap;
	}

	/* Deck header in the app top bar (DeckApp extra: Advanced, Export,
	   Presenter notes, then Present). */
	/* The title shrinks first (to its 72 px minimum), then this row. */
	.presentation-header {
		display: flex;
		flex: 0 1 auto;
		min-width: 0;
		align-items: center;
	}
	.header-actions {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.header-actions > * {
		flex: none;
	}
	details {
		position: relative;
	}
	summary {
		list-style: none;
		cursor: pointer;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	.deck-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-width: 32px;
		height: var(--control-h, 32px);
		padding: 0 12px;
		border: 1px solid var(--color-edge);
		border-radius: var(--radius-control, 4px);
		background: var(--color-raised);
		color: var(--color-ink);
		font-size: 13px;
		font-weight: 500;
		white-space: nowrap;
	}
	.deck-btn:hover,
	details[open] > .deck-btn {
		background: var(--color-selected);
	}
	.deck-icon-btn {
		width: 32px;
		height: 32px;
		padding: 0;
		color: var(--color-muted);
	}
	.deck-icon-btn[aria-pressed='true'] {
		color: var(--color-ink);
	}
	.present-button {
		min-width: 104px;
	}
	.action-menu {
		position: fixed;
		z-index: var(--z-menu);
		display: flex;
		flex-direction: column;
		width: 264px;
		max-width: calc(100vw - 16px);
		padding: 4px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-surface, 8px);
		background: var(--color-raised);
		box-shadow: var(--shadow-float);
	}
	.action-menu button {
		justify-content: flex-start;
		width: 100%;
		min-height: 32px;
		padding: 0 8px;
		font-weight: 400;
		text-align: start;
		white-space: normal;
	}
	/* The HTML option sits under its command, aligned with the command text. */
	.export-option {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 32px;
		padding: 0 8px 0 32px;
		cursor: pointer;
	}
	.action-menu button :global(svg) {
		color: var(--color-muted);
	}
	/* Touch top bar (op/screens/tablet/_lib.jsx TTop, phone PTop): 44 px. */
	:global(:is(.is-touch, .is-phone)) .deck-btn,
	:global(:is(.is-touch, .is-phone)) .deck-icon-btn {
		min-width: 44px;
		height: 44px;
	}
	:global(:is(.is-touch, .is-phone)) .present-button {
		min-height: 44px;
	}
	:global(:is(.is-touch, .is-phone)) .header-actions {
		gap: 2px;
	}
	:global(:is(.is-touch, .is-phone)) .export-option,
	:global(:is(.is-touch, .is-phone)) .action-menu button {
		min-height: 44px;
		font-size: 15px;
	}
	/* Phone top bar (op/screens/phone/deck-editor.jsx): four 44 px icon
	   buttons. The visible Present text stays as the accessible name. */
	:global(.is-phone) .presentation-header .compact-label,
	:global(.is-phone) .present-label {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	/* The phone top bar keeps the shell Actions and palette buttons, so the
	   deck row scrolls. It is anchored to its end: Present stays in view and
	   only the start of Advanced can be clipped. */
	/* The phone title gives space to the deck controls: four 44 px controls fit
	   beside the shell controls in a 390 px top bar. */
	:global(#app-toolbar.is-phone:has(.presentation-header) .document-title) {
		min-width: 60px;
	}
	/* The title shrinks first: the row keeps the four controls (180 px) while
	   the window leaves 210 px for the shell controls and a 60 px title. */
	:global(.is-phone) .presentation-header:not(:global(.inline-row)) {
		min-width: min(180px, calc(100vw - 210px));
	}
	/* Below 300 px the controls are a wrapping row at the top of the editor. */
	.presentation-header:global(.inline-row) {
		flex: none;
		justify-content: flex-end;
		min-height: 48px;
		padding: 2px 8px;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-chrome);
		/* The row wraps, so it does not scroll or clip its menus. */
		overflow: visible;
	}
	.presentation-header:global(.inline-row) .header-actions {
		flex-wrap: wrap;
		justify-content: flex-end;
	}
	:global(.is-phone) .presentation-header {
		overflow-x: auto;
		overflow-y: hidden;
		scrollbar-width: none;
		direction: rtl;
		/* Slack for sub-pixel row widths: a scrolled control is fully visible. */
		padding-inline: 2px;
		scroll-padding-inline: 2px;
	}
	:global(.is-phone) .header-actions {
		flex-direction: row-reverse;
		gap: 0;
	}
	:global(.is-phone) .header-actions > * {
		direction: ltr;
	}
	:global(.is-phone) .presentation-header :is(button, summary):focus-visible {
		outline-offset: -2px;
	}
	:global(.is-phone) .deck-btn {
		width: 44px;
		padding: 0;
		border-color: transparent;
		background: transparent;
	}
	:global(.is-phone) .present-button {
		min-width: 44px;
		width: 44px;
		padding: 0;
		color: var(--color-ink);
	}
	:global(.is-phone) .present-button:not(:disabled)::before {
		display: none;
	}
	:global(.is-phone) .present-button:hover:not(:disabled) {
		background: var(--color-hover);
	}
	@container (max-width: 899px) {
		.presentation-header .compact-label {
			display: none;
		}
		.deck-btn {
			padding: 0 8px;
		}
	}
	/* A narrow top bar keeps every deck control on one scrolling row. */
	@container (max-width: 520px) {
		.presentation-header {
			overflow-x: auto;
			overflow-y: hidden;
			scrollbar-width: none;
			padding-inline: 2px;
			scroll-padding-inline: 2px;
		}
		.presentation-header :is(button, summary):focus-visible {
			outline-offset: -2px;
		}
	}

	/* Message strips (DeckMessage): min 44, px 16, gap 12, bottom Line. */
	.message,
	.error,
	.overflow-warning {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		margin: 0;
		padding: 6px 16px;
		flex: none;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-accent-tint);
		color: var(--color-ink);
		font-size: 13px;
		font-weight: 500;
	}
	.message > span,
	.error > span {
		flex: 1;
		min-width: 0;
	}
	.message :global(svg),
	.error :global(svg) {
		flex: none;
	}
	.error {
		background: var(--color-danger-tint);
		color: var(--color-danger);
	}
	.message-close {
		width: 32px;
		padding: 0;
		color: var(--color-muted);
	}
	@media (prefers-reduced-motion: no-preference) {
		.busy > :global(svg) {
			animation: deck-spin 1s linear infinite;
		}
	}
	@keyframes deck-spin {
		to {
			transform: rotate(360deg);
		}
	}

	/* Insert and object toolbars (Stage: Insert, Objects): 44 high, px 8,
	   gap 2, Page, bottom Line. */
	.selection-bar {
		display: flex;
		align-items: center;
		flex: none;
		width: 100%;
		min-width: 0;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-page);
		container: selection / inline-size;
	}
	.selection-bar > .selection-tools {
		flex: 1 1 auto;
		width: auto;
		border-bottom: 0;
	}
	.presentation-tools,
	.selection-tools {
		min-width: 0;
		width: 100%;
		display: flex;
		align-items: center;
		gap: 2px;
		min-height: 44px;
		padding: 0 8px;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-page);
		overflow-x: auto;
		scrollbar-width: thin;
		scroll-padding-inline: 8px;
		flex: none;
	}
	.tool-separator {
		height: 20px;
		width: 1px;
		background: var(--color-line);
		margin: 0 4px;
		flex: none;
	}
	.presentation-tools > button,
	.selection-tools > button {
		flex: none;
	}
	.presentation-tools > button:not(.icon-button):not(.properties-toggle) {
		padding: 0 12px;
	}
	.properties-toggle {
		margin-left: auto;
		padding: 0 12px;
		border-color: var(--color-edge);
		background: var(--color-raised);
	}
	.presentation-tools {
		container: insert / inline-size;
	}
	.selection-tools button {
		padding: 0 12px;
	}
	.action-hint {
		flex: none;
		order: -1;
		margin-left: auto;
		padding: 0 4px 0 12px;
		color: var(--color-dim);
		font-size: 12px;
		white-space: nowrap;
	}
	/* The hint sits left of the toolbar end on a wide editor (Stage: Objects). */
	.selection-bar:has(.action-hint) > .selection-tools {
		order: -2;
		flex: 0 1 auto;
	}
	/* With the hint, labelled actions need about 800 px: below that the
	   actions are icons with their names as tooltips. */
	@container selection (max-width: 800px) {
		.selection-tools .compact-label {
			display: none;
		}
		.selection-tools button {
			padding: 0 8px;
		}
	}
	@container selection (max-width: 720px) {
		.selection-bar {
			flex-wrap: wrap;
		}
		.selection-bar:has(.action-hint) > .selection-tools {
			flex: 1 1 100%;
		}
		.action-hint {
			flex: 1 1 100%;
			margin: 0;
			padding: 0 12px 8px;
			white-space: normal;
		}
		.selection-tools .compact-label,
		.snap-control .snap-label {
			display: none;
		}
		.selection-tools button {
			padding: 0 8px;
		}
		.snap-control {
			justify-content: center;
			gap: 0;
			min-width: 44px;
			padding: 0 4px;
		}
	}
	.selection-tools:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
	.snap-control {
		margin-left: auto;
		min-height: 32px;
		flex: none;
		padding: 0 4px;
		display: flex;
		gap: 6px;
		align-items: center;
		font-size: 13px;
		white-space: nowrap;
	}

	/* Workspace and slide list (Filmstrip: 200 wide, Chrome, right Line). */
	.presentation-workspace {
		display: flex;
		flex: 1;
		min-height: 240px;
		min-width: 0;
	}
	.presenting .presentation-workspace {
		min-height: 0;
	}
	@media (max-width: 719px) and (orientation: portrait) {
		.presenting .presentation-workspace {
			flex-direction: column;
		}
		.presenting .stage-column:has(+ :global(.console)) {
			flex: none;
			width: 100%;
			max-height: 45%;
			aspect-ratio: var(--deck-ratio);
		}
	}
	.slide-filmstrip {
		width: 200px;
		display: flex;
		flex-direction: column;
		border-right: 1px solid var(--color-line);
		background: var(--color-chrome);
		flex: none;
	}
	/* A docked sidebar on a tablet leaves a narrow editor: the canvas keeps
	   the width. */
	@container (max-width: 920px) {
		.slide-filmstrip {
			width: 176px;
		}
	}
	.filmstrip-actions {
		display: flex;
		align-items: center;
		min-height: 48px;
		padding: 0 12px;
		border-bottom: 1px solid var(--color-line);
	}
	.add-slide {
		width: 100%;
		min-width: 0;
		padding: 0 12px;
		border-color: var(--color-edge);
		background: var(--color-raised);
	}
	.add-slide-label {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.thumbnails {
		flex: 1;
		min-height: 0;
		overflow: auto;
		padding: 6px 0;
	}
	.slide-thumbnail {
		display: flex;
		box-sizing: border-box;
		align-items: flex-start;
		justify-content: flex-start;
		width: 100%;
		gap: 8px;
		padding: 4px 28px 4px 12px;
		margin-bottom: 10px;
		white-space: normal;
		border: 0;
		border-radius: 0;
	}
	.slide-thumbnail.current {
		background: var(--color-selected);
	}
	.slide-number {
		width: 16px;
		flex: none;
		text-align: right;
		font-family: var(--font-mono);
		font-size: 12px;
		font-weight: 400;
		color: var(--color-dim);
	}
	.slide-thumbnail.current .slide-number {
		color: var(--color-ink);
	}
	.thumbnail-preview {
		position: relative;
		display: block;
		flex: 1;
		min-width: 0;
		overflow: hidden;
		border: 1px solid var(--color-line);
		border-radius: 4px;
		pointer-events: none;
	}
	.slide-thumbnail.current .thumbnail-preview {
		border: 2px solid var(--color-focus);
	}
	.filmstrip-bottom {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 4px;
		min-height: 44px;
		border-top: 1px solid var(--color-line);
	}
	.filmstrip-bottom button {
		width: 32px;
		padding: 0;
		color: var(--color-muted);
	}
	.filmstrip-bottom :global(.axis-h) {
		display: none;
	}

	/* Stage column: canvas on Hover, slide with a 1 px Line, no shadow. */
	.stage-column {
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
		flex: 1;
	}
	.slide-viewport {
		flex: 1;
		min-height: 80px;
		min-width: 0;
		display: flex;
		justify-content: center;
		align-items: center;
		overflow: hidden;
		background: var(--color-hover);
		touch-action: none;
		user-select: none;
	}
	.presenting .slide-viewport {
		touch-action: pan-y;
	}
	.slide-positioner {
		flex: none;
		position: relative;
		outline: 1px solid var(--color-line);
	}
	.presenting .slide-positioner {
		outline: 0;
	}
	.slide-canvas {
		position: relative;
		transform-origin: top left;
		flex: none;
		isolation: isolate;
	}
	.slide-render {
		position: absolute;
		inset: 0;
		overflow: hidden;
		pointer-events: none;
	}
	.presenting .slide-render {
		pointer-events: auto;
	}
	button.slide-object {
		position: absolute;
		min-height: 0;
		min-width: 0;
		padding: 0;
		border: 0;
		border-radius: 0;
		background: transparent;
		cursor: move;
		touch-action: none;
	}
	/* A text object opens for editing on double-click, so its hover cue is a
	   text cursor rather than the move cursor used by shapes. */
	button.slide-object[data-object-type='text'] {
		cursor: text;
	}
	/* Selection on any deck theme: a Focus line with a Raised halo, so one of
	   the two colours keeps contrast on a light or a dark slide. */
	button.slide-object:hover:not(:disabled) {
		background: transparent;
		outline: calc(1px / var(--slide-scale)) solid
			color-mix(in srgb, var(--color-focus) 60%, transparent);
	}
	button.slide-object.selected {
		outline: calc(2px / var(--slide-scale)) solid var(--color-focus);
		box-shadow: 0 0 0 calc(3px / var(--slide-scale)) var(--color-raised);
	}
	button.slide-object[aria-pressed='true'] {
		background: transparent;
	}
	button.slide-object:focus-visible {
		outline: calc(2px / var(--slide-scale)) solid var(--color-focus);
		outline-offset: calc(2px / var(--slide-scale));
	}
	.selection-box {
		position: absolute;
		pointer-events: none;
		outline: calc(2px / var(--slide-scale)) solid var(--color-focus);
		box-shadow: 0 0 0 calc(3px / var(--slide-scale)) var(--color-raised);
		z-index: var(--z-float);
	}
	/* Handles: 10 px, radius 2, Raised fill, 1.5 px Focus border. The hit
	   area is 24 px (44 on a coarse pointer) through ::after. */
	button.resize-handle,
	button.rotate-handle {
		position: absolute;
		min-height: 0;
		min-width: 0;
		padding: 0;
		border: calc(1.5px / var(--slide-scale)) solid var(--color-focus);
		background: var(--color-raised);
		pointer-events: auto;
		touch-action: none;
	}
	button.resize-handle:hover:not(:disabled),
	button.rotate-handle:hover:not(:disabled) {
		background: var(--color-raised);
	}
	button.resize-handle::after,
	button.rotate-handle::after {
		content: '';
		position: absolute;
		left: 50%;
		top: 50%;
		width: calc(24px / var(--slide-scale));
		height: calc(24px / var(--slide-scale));
		transform: translate(-50%, -50%);
	}
	button.resize-handle {
		width: calc(12px / var(--slide-scale));
		height: calc(12px / var(--slide-scale));
		border-radius: calc(2px / var(--slide-scale));
		transform: translate(-50%, -50%);
	}
	.resize-handle.nw {
		left: 0;
		top: 0;
		cursor: nwse-resize;
	}
	.resize-handle.ne {
		left: 100%;
		top: 0;
		cursor: nesw-resize;
	}
	.resize-handle.sw {
		left: 0;
		top: 100%;
		cursor: nesw-resize;
	}
	.resize-handle.se {
		left: 100%;
		top: 100%;
		cursor: nwse-resize;
	}
	button.rotate-handle {
		left: 50%;
		top: calc(-34px / var(--slide-scale));
		width: calc(12px / var(--slide-scale));
		height: calc(12px / var(--slide-scale));
		border-radius: 50%;
		transform: translateX(-50%);
		cursor: grab;
	}
	@media (pointer: coarse) {
		button.resize-handle::after,
		button.rotate-handle::after {
			width: calc(44px / var(--slide-scale));
			height: calc(44px / var(--slide-scale));
		}
	}
	.slide-text-editor {
		position: absolute;
		z-index: var(--z-control);
		resize: none;
		border: 2px solid var(--color-focus);
		padding: 12px;
		line-height: 1.35;
		font-family: system-ui, sans-serif;
		user-select: text;
		touch-action: auto;
	}
	.empty-slide {
		position: absolute;
		top: 45%;
		left: 8%;
		width: 84%;
		text-align: center;
		font-size: 28px;
		color: #5b6474;
		pointer-events: none;
	}
	.guide {
		position: absolute;
		z-index: var(--z-float);
		pointer-events: none;
		background: var(--color-focus);
	}
	.guide.vertical {
		top: 0;
		height: 100%;
		width: calc(1px / var(--slide-scale));
	}
	.guide.horizontal {
		left: 0;
		width: 100%;
		height: calc(1px / var(--slide-scale));
	}
	.marquee {
		position: absolute;
		border: calc(1px / var(--slide-scale)) solid var(--color-focus);
		background: color-mix(in srgb, var(--color-focus) 12%, transparent);
		pointer-events: none;
		z-index: var(--z-float);
	}

	/* Text tools while a text box is edited: 48 high, px 12, gap 8, Page,
	   top Line; the hint follows the three buttons. */
	.text-tools {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 48px;
		padding: 0 12px;
		border-top: 1px solid var(--color-line);
		background: var(--color-page);
		flex: none;
	}
	.text-tools > button:not(.ui-btn) {
		padding: 0 12px;
		border-color: var(--color-edge);
		background: var(--color-raised);
		/* Default buttons: Ink, medium (slides/deck-text-edit.jsx). */
		color: var(--color-ink);
		font-weight: 500;
	}
	.text-tools span {
		flex: 1;
		min-width: 0;
		padding-left: 8px;
		font-size: 12px;
		color: var(--color-dim);
	}
	.text-tools .ui-btn--primary {
		min-width: 72px;
	}

	/* Presenter notes: min 124 high, px 24, py 12, gap 6, Page, top Line. */
	.notes {
		/* A label is inline by default: its block textarea would overflow the box and
		   let the footer overlap it on short viewports. */
		display: block;
		border-top: 1px solid var(--color-line);
		padding: 12px 24px;
		background: var(--color-page);
		flex: none;
	}
	.notes span {
		display: block;
		font-size: 12px;
		font-weight: 500;
		color: var(--color-dim);
		margin-bottom: 6px;
	}
	.notes textarea {
		display: block;
		width: 100%;
		height: 76px;
		min-height: 38px;
		max-height: 120px;
		resize: vertical;
		padding: 8px 10px;
		border: 1px solid var(--color-edge);
		border-radius: var(--radius-control, 4px);
		background: var(--color-raised);
		color: var(--color-ink);
		font:
			14px/1.5 var(--font-sans, system-ui),
			sans-serif;
	}
	.notes textarea::placeholder {
		color: var(--color-dim);
	}

	/* Footer (DeckFooter): 40 high, pl 12, pr 4, gap 12, Chrome, top Line. */
	.presentation-footer {
		display: flex;
		flex-wrap: wrap;
		min-height: 40px;
		gap: 12px;
		align-items: center;
		padding: 0 4px 0 12px;
		font-size: 12px;
		border-top: 1px solid var(--color-line);
		background: var(--color-chrome);
		flex: none;
	}
	.save-state {
		color: var(--color-dim);
		white-space: nowrap;
	}
	.presentation-footer > button:not(.present-icon):not(.present-exit) {
		font-size: 12px;
		border-color: var(--color-edge);
		background: var(--color-raised);
	}
	.footer-hint {
		flex: 1;
		min-width: 0;
		padding-left: 12px;
		color: var(--color-dim);
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.zoom-controls {
		display: flex;
		align-items: center;
		margin-left: auto;
		flex: none;
	}
	.zoom-controls button {
		color: var(--color-muted);
	}
	.zoom-controls button[data-testid='slide-fit'] {
		padding: 0 12px;
		color: var(--color-ink);
	}

	/* Source panel (SourcePanel): hint row, error strip, editor, actions. */
	.source-panel {
		display: flex;
		flex-direction: column;
		flex: 1 0 auto;
		background: var(--color-page);
	}
	.source-hint {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		padding: 0 16px;
		border-bottom: 1px solid var(--color-line);
		color: var(--color-dim);
	}
	.source-hint :global(svg) {
		flex: none;
	}
	.source-hint p {
		flex: 1;
		min-width: 0;
		margin: 0;
		color: var(--color-muted);
		font-size: 13px;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.source-hint .present-hint {
		flex: none;
		color: var(--color-dim);
		font-size: 12px;
	}
	/* A narrow editor wraps the hints: the Present hint must stay readable. */
	@container (max-width: 720px) {
		.source-hint {
			flex-wrap: wrap;
			padding-block: 6px;
		}
		.source-hint p {
			white-space: normal;
		}
		.source-hint .present-hint {
			flex: 1 1 100%;
			padding-left: 24px;
		}
	}
	.source-error {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		margin: 0;
		padding: 6px 16px;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-danger-tint);
		color: var(--color-danger);
		font-weight: 500;
	}
	.source-error :global(svg) {
		flex: none;
	}
	.source-panel textarea {
		flex: 1;
		min-height: 6em;
		width: 100%;
		padding: 16px 16px 16px 24px;
		border: 0;
		border-radius: 0;
		resize: none;
		background: var(--color-page);
		color: var(--color-ink);
		font: 13px/1.6 var(--font-mono, monospace);
	}
	.source-panel textarea:focus-visible {
		outline-offset: -2px;
	}
	.source-actions {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 56px;
		padding: 0 16px;
		position: sticky;
		bottom: 0;
		border-top: 1px solid var(--color-line);
		background: var(--color-page);
	}
	.source-actions .ui-btn--primary {
		min-width: 88px;
	}

	/* Present mode (PresentView): header 48 and footer 48 on Chrome, canvas
	   on Hover, position in mono 13. */
	.present-header {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 8px;
		min-height: 48px;
		padding: 0 8px;
		border-bottom: 1px solid var(--color-line);
		background: var(--color-chrome);
		flex: none;
	}
	.header-spacer {
		flex: 1;
	}
	@media (max-width: 760px) {
		.console-label {
			display: none;
		}
	}
	.present-header > button:not(.present-icon),
	.present-exit {
		padding: 0 12px;
		border-color: var(--color-edge);
		background: var(--color-raised);
	}
	.present-icon {
		width: 32px;
		padding: 0;
		color: var(--color-muted);
	}
	.present-icon[aria-pressed='true'] {
		color: var(--color-ink);
	}
	.present-header > button.on {
		background: var(--color-selected);
	}
	.presenting .presentation-footer {
		justify-content: center;
		gap: 8px;
		min-height: 48px;
		padding: 0 8px;
	}
	.present-position {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 56px;
		height: 32px;
		font-family: var(--font-mono);
		font-size: 13px;
		color: var(--color-ink);
	}
	.present-clock {
		display: inline-flex;
		align-items: center;
		min-height: 32px;
		padding: 0 8px;
		border-left: 1px solid var(--color-line);
	}
	.present-notes {
		display: flex;
		align-items: flex-start;
		gap: 24px;
		height: 156px;
		max-height: 25dvh;
		padding: 16px 32px;
		overflow: auto;
		border-top: 1px solid var(--color-line);
		background: var(--color-page);
		font-size: 14px;
		line-height: 1.6;
		flex: none;
	}
	.present-notes p {
		flex: 1;
		min-width: 0;
		margin: 0;
		white-space: pre-wrap;
	}
	.next-slide {
		position: relative;
		flex: none;
		width: 160px;
		aspect-ratio: 16 / 9;
		overflow: hidden;
		border: 1px solid var(--color-line);
		border-radius: 4px;
	}
	/* Phone present bar (op/screens/phone/present.jsx): one 56 px Chrome bar,
	   44 px controls, the letterbox on the Scrim token (decision D15). */
	.presenting:has(.present-bar) .slide-viewport {
		background: var(--color-scrim);
	}
	.presentation-footer.present-bar {
		position: relative;
		flex-wrap: nowrap;
		justify-content: flex-start;
		gap: 2px;
		min-height: 56px;
		padding: 0 8px calc(var(--mdsh-safe-bottom, 0px)) 8px;
		border-top: 0;
	}
	.present-bar .present-icon {
		width: 44px;
		height: 44px;
	}
	.present-bar .present-position {
		height: 44px;
	}
	/* The phone bar has no free width: the clock floats above it. */
	.present-bar .present-clock {
		position: absolute;
		right: 8px;
		bottom: calc(100% + 8px);
		border: 1px solid var(--color-line);
		border-radius: var(--radius-control, 4px);
		background: var(--color-raised);
		pointer-events: none;
	}
	.present-divider {
		display: none;
		width: 1px;
		height: 24px;
		margin: 0 4px;
		background: var(--color-line);
		flex: none;
	}
	.present-spacer {
		flex: 1;
		min-width: 0;
	}
	.present-bar .present-exit {
		min-width: 44px;
		min-height: 44px;
		padding: 0 16px;
		font-size: 15px;
		overflow: hidden;
	}
	.present-exit-label {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	/* With the Fullscreen control a phone bar has no room for the exit text:
	   it stays as the accessible name. */
	@media (max-width: 459px) {
		.present-bar:has([data-testid='slide-present-fullscreen']) .present-exit {
			padding: 0;
		}
		.present-bar:has([data-testid='slide-present-fullscreen']) .present-exit-label {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
	}
	/* The narrowest phones: the position floats above the bar, so every
	   control keeps its 44 px target. */
	@media (max-width: 459px) {
		.presentation-footer.present-bar {
			gap: 0;
			padding-inline: 4px;
		}
		.present-bar:not(.console-bar) .present-position {
			position: absolute;
			left: 8px;
			bottom: calc(100% + 8px);
			height: 32px;
			padding: 0 8px;
			border: 1px solid var(--color-line);
			border-radius: var(--radius-control, 4px);
			background: var(--color-raised);
			pointer-events: none;
		}
	}
	/* Phone landscape (present-landscape.jsx): a floating Raised bar above
	   the slide, centred, radius 8, 1 px Line. */
	@media (max-height: 520px) and (min-width: 560px) {
		.presentation-footer.present-bar:not(.console-bar) {
			position: absolute;
			left: 50%;
			bottom: calc(21px + var(--mdsh-safe-bottom, 0px));
			z-index: var(--z-raised);
			transform: translateX(-50%);
			width: max-content;
			max-width: calc(100% - 32px);
			min-height: 52px;
			padding: 0 4px;
			border: 1px solid var(--color-line);
			border-radius: var(--radius-surface, 8px);
			background: var(--color-raised);
		}
		.present-divider {
			display: block;
		}
		.present-spacer {
			flex: none;
			width: 8px;
		}
	}

	/* Phone landscape (op/screens/phone/deck-landscape.jsx): a 128 px slide
	   list with 96 px thumbnails and no numbers. */
	@media (max-height: 500px) and (orientation: landscape) {
		.slide-filmstrip {
			width: 128px;
		}
		.filmstrip-actions {
			padding: 0 8px;
		}
		.slide-number {
			display: none;
		}
		.slide-thumbnail {
			padding: 4px 16px;
		}
		.filmstrip-bottom {
			flex-wrap: wrap;
		}
		/* The landscape frame keeps the canvas: the notes are one row. */
		.notes {
			display: flex;
			align-items: center;
			gap: 8px;
			padding: 4px 16px;
		}
		.notes span {
			flex: none;
			margin: 0;
			white-space: nowrap;
		}
		.notes textarea {
			flex: 1;
			min-width: 0;
			min-height: 32px;
			height: 32px;
			padding: 4px 8px;
		}
	}
	@media (max-width: 1100px) {
		.footer-hint {
			display: none;
		}
	}
	@container insert (max-width: 560px) {
		.presentation-tools .compact-label {
			display: none;
		}
		.presentation-tools > button:not(.icon-button),
		.properties-toggle {
			padding-inline: 8px;
		}
	}
	@media (max-width: 640px) {
		/* Issue #741: keep one compact row with 44 px touch targets on a narrow
		   screen. The density spec requires a single row at every width and at
		   real 200 percent zoom, so the row scrolls instead of wrapping. */
		.presentation-tools {
			flex-wrap: nowrap;
		}
		.presentation-tools button,
		.selection-tools button,
		.snap-control {
			min-height: 44px;
			min-width: 44px;
			flex: none;
		}
	}
	@media (pointer: coarse) {
		.presentation-tools button,
		.selection-tools button,
		.snap-control,
		.filmstrip-bottom button,
		.zoom-controls button,
		.present-icon {
			min-height: 44px;
			min-width: 44px;
		}
		.presentation-tools,
		.selection-tools {
			min-height: 48px;
		}
		.presentation-tools :global(svg),
		.selection-tools :global(svg) {
			width: 20px;
			height: 20px;
		}
		.add-slide {
			min-height: 44px;
		}
		.notes textarea,
		.source-panel textarea {
			font-size: 16px;
		}
	}
	@container (max-width: 260px) {
		.presentation-tools,
		.selection-tools {
			flex-wrap: wrap;
		}
	}
	@container (max-width: 320px) {
		.source-actions {
			flex-wrap: wrap;
		}
		button {
			max-width: 100%;
			white-space: normal;
			overflow-wrap: anywhere;
		}
		.presentation-editor:not(.presenting) .presentation-workspace {
			flex: none;
		}
		.presentation-editor:not(.presenting) .stage-column {
			/* Keep the canvas usable without forcing overflow into the footer on a
			   keyboard-shrunk viewport. */
			min-height: min(280px, 45dvh);
		}
		.source-panel textarea {
			padding: 8px;
		}
	}
	/* A keyboard-shrunk viewport must let the canvas absorb the loss, otherwise
	   the notes overflow their column and the footer overlaps them. */
	@media (max-height: 520px) {
		.slide-viewport {
			min-height: 0;
		}
	}
	@container (max-width: 800px) {
		/* Keep space for the canvas between the filmstrip and the notes. */
		.slide-viewport {
			min-height: 40px;
		}
		.presentation-workspace {
			flex-direction: column;
			/* 360 px for the slide list and the stage, plus the insert toolbar
			   row that is now part of the stage column. */
			min-height: 408px;
		}
		.slide-filmstrip {
			width: 100%;
			height: 96px;
			flex-direction: row;
			border-right: 0;
			border-bottom: 1px solid var(--color-line);
		}
		.filmstrip-actions {
			display: flex;
			align-items: center;
			width: 62px;
			padding: 5px;
			border: 0;
		}
		.add-slide {
			white-space: normal;
			flex-direction: column;
			gap: 4px;
			font-size: 10px;
			height: 76px;
			padding: 4px;
		}
		.add-slide-label {
			overflow-wrap: anywhere;
		}
		.thumbnails {
			display: flex;
			gap: 6px;
			padding: 6px;
			overflow-x: auto;
			overflow-y: hidden;
		}
		.slide-thumbnail {
			width: 118px;
			margin: 0;
			padding: 4px;
			gap: 4px;
			flex: none;
		}
		.slide-number {
			width: 10px;
		}
		.filmstrip-bottom {
			display: grid;
			grid-template-columns: repeat(2, 44px);
			grid-template-rows: repeat(2, 44px);
			gap: 0;
			width: 96px;
			flex: none;
			padding: 3px;
			border: 0;
		}
		.filmstrip-bottom button {
			width: 44px;
			min-height: 44px;
		}
		.filmstrip-bottom :global(.axis-v) {
			display: none;
		}
		.filmstrip-bottom :global(.axis-h) {
			display: block;
		}
		.notes {
			padding: 6px 10px;
		}
		.notes textarea {
			min-height: 24px;
			height: 24px;
			padding: 2px 8px;
		}
		.presentation-footer {
			padding: 0 7px;
			gap: 8px;
		}
		.text-tools {
			flex-wrap: wrap;
		}
		.text-tools span {
			display: none;
		}
		button.resize-handle {
			width: calc(20px / var(--slide-scale));
			height: calc(20px / var(--slide-scale));
		}
	}
	@container (max-width: 600px) {
		.add-slide-label {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
		/* Phone frame (op/screens/phone/deck-editor.jsx): the slide list sits
		   under the stage. */
		.slide-filmstrip {
			order: 2;
			height: 54px;
			border-top: 1px solid var(--color-line);
			border-bottom: 0;
		}
		.filmstrip-actions {
			width: 52px;
			padding: 2px 4px;
		}
		.add-slide {
			height: 50px;
			min-width: 44px;
			padding: 3px;
		}
		.thumbnails {
			padding: 2px 6px;
		}
		.slide-thumbnail {
			width: 92px;
			padding: 3px 2px;
		}
		.filmstrip-bottom {
			display: flex;
			width: auto;
			padding: 2px 3px;
			gap: 0;
		}
		.filmstrip-bottom button {
			width: 44px;
		}
		/* The row wraps when a long label (French) leaves the field less than
		   96 px, for example at 160 CSS px (320 px at 200 percent zoom). */
		.notes {
			display: flex;
			flex-wrap: wrap;
			align-items: center;
			gap: 2px 8px;
			padding: 2px 8px;
		}
		.notes span {
			display: block;
			flex: none;
			margin: 0;
			white-space: nowrap;
		}
		.notes textarea {
			flex: 1 1 96px;
			min-width: 0;
			width: auto;
			min-height: 26px;
			height: 26px;
			padding: 2px 4px;
		}
		.presentation-footer {
			flex-wrap: nowrap;
			gap: 4px;
			padding: 0 6px;
		}
		.zoom-controls button {
			min-width: 34px;
			padding: 0 4px;
		}
		/* A tall phone has room under the canvas: the label sits above a two
		   line field, as op/screens/phone/deck-editor.jsx. */
		@media (min-height: 640px) {
			.notes {
				display: block;
				padding: 8px 12px;
			}
			.notes span {
				margin-bottom: 4px;
			}
			.notes textarea {
				width: 100%;
				min-height: 48px;
				height: 64px;
				padding: 6px 10px;
			}
		}
	}
</style>
