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
	import { createPresentationGestures } from './gestures.svelte';
	import { createScreenWakeLock } from './wake-lock';
	import { createPresentationTextEdit } from './text-edit.svelte';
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
		Download,
		Settings2,
		Trash2,
		Code2,
		Maximize,
		ZoomIn,
		ZoomOut
	} from '@lucide/svelte';

	let { onPresentingChange = () => {} }: { onPresentingChange?: (value: boolean) => void } =
		$props();
	const fileId = filesStore.active!.id;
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
	let showNotes = $state(false);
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
		const previewWidth = Math.max(40, filmstripWidth - 43);
		const ratio = editor.deck.width / editor.deck.height;
		return Math.max(56, Math.round(previewWidth / ratio + 24));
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
	const scale = $derived(
		Math.max(
			0.08,
			Math.min((viewportWidth - 48) / editor.deck.width, (viewportHeight - 48) / editor.deck.height)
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
		const id = editor.add(type, type === 'text' ? t('slides.newText') : '');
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
			const { embedImageFile } = await import('#lib/render/image-media.js');
			if (!targetIsCurrent()) return;
			for (const file of files) {
				const image = await embedImageFile(file);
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
			if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(event.key)) {
				event.preventDefault();
				go(editor.index + 1);
			} else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(event.key)) {
				event.preventDefault();
				go(editor.index - 1);
			} else if (event.key === 'Home') go(0);
			else if (event.key === 'End') go(editor.deck.slides.length - 1);
			else if (isClosingEscape(event)) {
				event.preventDefault();
				exitPresent();
			}
			return;
		}
		const modifier = event.ctrlKey || event.metaKey;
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
			if (editor.selected.length) {
				event.preventDefault();
				editor.remove();
			}
		} else if (isClosingEscape(event)) {
			if (editor.selected.length) editor.selected = [];
			else if (sourceOpen) cancelSource();
		} else if (event.key.startsWith('Arrow') && editor.selected.length) {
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
			else if (kind === 'html') await filesStore.exportHTML(fileId);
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
		// This call runs in the click handler. A deferred request loses user
		// activation and rejects, leaving the overlay as the fallback.
		if (!element || typeof element.requestFullscreen !== 'function') return;
		// Claim the session before the request settles. WebKit can report the
		// entry and the exit in one task, after the fullscreen element is already
		// null, so a loss must not depend on having seen the entry notification.
		fullscreenActive = true;
		element.requestFullscreen().catch(() => {
			fullscreenActive = false;
		});
	}
	function leaveFullscreen() {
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
		screenWakeLock.release();
		fullscreenActive = false;
		leaveFullscreen();
		void tick().then(() =>
			root?.querySelector<HTMLButtonElement>('[data-testid="slide-present"]')?.focus()
		);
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
		void tick().then(() =>
			root?.querySelector<HTMLButtonElement>('[data-testid="slide-advanced"]')?.focus()
		);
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
	Icon: typeof Copy | undefined = undefined
)}
	<button
		type="button"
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
	<header class="presentation-header">
		{#if !presenting}
			<div class="header-actions">
				<details bind:open={advancedOpen}>
					<summary
						data-testid="slide-advanced"
						aria-label={t('slides.advanced')}
						title={t('slides.advanced')}
					>
						<Settings2 size={18} /><span class="compact-label">{t('slides.advanced')}</span>
					</summary>
					<div class="action-menu">
						{@render action('source', 'slides.source', openSource)}
						{@render action(
							'save-template',
							'palette.saveAsTemplate',
							() => void saveAsTemplate(),
							busy || editor.error
						)}
					</div>
				</details>
				<details bind:open={exportOpen}>
					<summary
						data-testid="slide-export"
						aria-label={t('slides.export')}
						title={t('slides.export')}
					>
						<Download size={17} /><span class="compact-label">{t('slides.export')}</span>
					</summary>
					<div class="action-menu">
						{@render action(
							'export-md',
							'slides.exportMarkdown',
							() => void exportFile('md'),
							busy || editor.error
						)}
						{@render action(
							'export-html',
							'slides.exportHtml',
							() => void exportFile('html'),
							busy || editor.error
						)}
						{@render action(
							'export-pdf',
							'slides.exportPdf',
							() => void exportFile('pdf'),
							busy || editor.error
						)}
					</div>
				</details>
				<button
					data-testid="slide-notes-toggle"
					aria-label={t('slides.notes')}
					title={t('slides.notes')}
					aria-pressed={notesOpen}
					onclick={() => (notesOpen = !notesOpen)}
				>
					<StickyNote size={17} /><span class="compact-label">{t('slides.notes')}</span>
				</button>
				<button
					class="primary"
					data-testid="slide-present"
					onclick={present}
					aria-describedby={sourceOpen ? `${guidanceId}-present` : undefined}
					disabled={editor.error || sourceOpen}
				>
					<Play size={15} />{t('slides.present')}
				</button>
			</div>
		{:else}
			<span class="present-count">{editor.index + 1} / {editor.deck.slides.length}</span>
			{@render action('present-notes', showNotes ? 'slides.hideNotes' : 'slides.showNotes', () => {
				showNotes = !showNotes;
			})}
			{#if typeof root?.requestFullscreen === 'function'}<button
					data-testid="slide-present-fullscreen"
					title={t('slides.fullscreen')}
					aria-label={t('slides.fullscreen')}
					aria-pressed={fullscreenActive}
					onclick={toggleFullscreen}
				>
					<Maximize size={18} />
				</button>{/if}
		{/if}
		{#if presenting}<button
				class="icon-button"
				data-testid="slide-present-exit"
				onclick={exitPresent}
			>
				<X size={20} />{t('slides.exitPresent')}
			</button>{/if}
	</header>
	{#if !presenting && sourceOpen}<p id={`${guidanceId}-present`} class="action-hint">
			{t('slides.presentSourceHint')}
		</p>{/if}
	<p class="sr-only" role="status" aria-live="polite" data-testid="slide-selection-status">
		{selectionAnnouncement}
	</p>
	{#if presenting}<Toasts embedded />{/if}
	{#if userMessage}<p class="message" role="status">
			{userMessage}<button
				aria-label={t('slides.close')}
				onclick={() => {
					userMessage = '';
				}}
			>
				×
			</button>
		</p>{/if}
	{#if editor.error}<p
			bind:this={parseAlert}
			tabindex="-1"
			class="error"
			role="alert"
			data-testid="slide-source-error"
		>
			{t('slides.invalidSource')}
		</p>{/if}
	{#if busy && spinnerStore.visible}
		<div class="message" role="status">
			{spinnerStore.message}
			{#if spinnerStore.cancel}<button onclick={spinnerStore.cancel}>
					{t('export.cancel')}
				</button>{/if}
		</div>
	{/if}
	{#if !presenting && !sourceOpen && !editor.error}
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
				<Undo2 size={18} />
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
				<Redo2 size={18} />
			</button>
			<span class="tool-separator"></span>
			<button
				data-testid="slide-add-text"
				aria-label={t('slides.text')}
				title={t('slides.text')}
				onclick={() => add('text')}
			>
				<Type size={17} /><span class="compact-label">{t('slides.text')}</span>
			</button>
			<button
				data-testid="slide-add-image"
				aria-label={t('slides.image')}
				title={t('slides.image')}
				onclick={() => add('image')}
			>
				<Image size={17} /><span class="compact-label">{t('slides.image')}</span>
			</button>
			<button
				data-testid="slide-add-rectangle"
				aria-label={t('slides.rectangle')}
				title={t('slides.rectangle')}
				onclick={() => add('rectangle')}
			>
				<Square size={17} /><span class="compact-label">{t('slides.rectangle')}</span>
			</button>
			<button
				data-testid="slide-add-rounded-rectangle"
				aria-label={t('slides.rounded-rectangle')}
				title={t('slides.rounded-rectangle')}
				onclick={() => add('rounded-rectangle')}
			>
				<svg
					width="17"
					height="17"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					aria-hidden="true"
				>
					<rect x="3" y="3" width="18" height="18" rx="6" />
				</svg><span class="compact-label">{t('slides.rounded-rectangle')}</span>
			</button>
			<button
				data-testid="slide-add-ellipse"
				aria-label={t('slides.ellipse')}
				title={t('slides.ellipse')}
				onclick={() => add('ellipse')}
			>
				<Circle size={17} /><span class="compact-label">{t('slides.ellipse')}</span>
			</button>
			<button
				data-testid="slide-add-line"
				aria-label={t('slides.line')}
				title={t('slides.line')}
				onclick={() => add('line')}
			>
				<Minus size={17} /><span class="compact-label">{t('slides.line')}</span>
			</button>
			<button
				data-testid="slide-add-arrow"
				aria-label={t('slides.arrow')}
				title={t('slides.arrow')}
				onclick={() => add('arrow')}
			>
				<ArrowUpRight size={17} /><span class="compact-label">{t('slides.arrow')}</span>
			</button>
			<span class="tool-separator"></span>
			<button
				data-testid="slide-properties"
				aria-label={t('slides.properties')}
				title={t('slides.properties')}
				aria-pressed={inspectorOpen}
				onclick={() => {
					inspectorOpen = !inspectorOpen;
					inspectorPreference = inspectorOpen ? 'open' : 'closed';
				}}
			>
				<SlidersHorizontal size={17} /><span class="compact-label">{t('slides.properties')}</span>
			</button>
		</div>
	{/if}
	{#if sourceOpen || editor.error}
		<div class="source-panel">
			<p id={`${guidanceId}-source`}><Code2 size={18} />{t('slides.sourceHint')}</p>
			{#if sourceError}<p bind:this={sourceAlert} tabindex="-1" role="alert">{sourceError}</p>{/if}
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
				<button class="primary" data-testid="slide-source-apply" onclick={applySource}>
					{t('slides.apply')}
				</button>
				<button data-testid="slide-source-cancel" onclick={cancelSource}>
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
							data-testid="slide-add"
							onclick={() => {
								textEdit.finish();
								editor.addSlide();
							}}
						>
							<Plus size={16} />{t('slides.add')}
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
							<ChevronLeft size={16} />
						</button>
						<button
							data-testid="slide-move-next"
							aria-label={t('slides.nextSlide')}
							title={t('slides.nextSlide')}
							disabled={editor.index === editor.deck.slides.length - 1}
							onclick={() => editor.moveSlide(editor.index, editor.index + 1)}
						>
							<ChevronRight size={16} />
						</button>
					</div>
				</aside>
			{/if}
			<div class="stage-column">
				{#if !presenting}<div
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
								aria-label={t('slides.snap')}
								bind:checked={gestures.snap}
							/><span class="snap-label">{t('slides.snap')}</span>
						</label>
					</div>{/if}
				{#if !presenting && !editor.selected.length}<p
						id={`${guidanceId}-selection`}
						class="action-hint"
					>
						{t('slides.selectToEdit')}
					</p>{/if}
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
										>
											↻
										</button>
									</div>
								{/if}
								{#if editingElement}
									<textarea
										class="slide-text-editor"
										bind:this={textInput}
										data-testid="slide-text-editor"
										aria-label={t('slides.editText')}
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
							class="primary"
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
				{:else if presenting && showNotes}<div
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
	<footer class="presentation-footer">
		{#if presenting}
			<button
				data-testid="slide-present-prev"
				aria-label={t('slides.previous')}
				disabled={editor.index === 0}
				onclick={() => go(editor.index - 1)}
			>
				<ChevronLeft size={20} />
			</button><span>{editor.index + 1} / {editor.deck.slides.length}</span>
			<button
				data-testid="slide-present-next"
				aria-label={t('slides.next')}
				disabled={editor.index === editor.deck.slides.length - 1}
				onclick={() => go(editor.index + 1)}
			>
				<ChevronRight size={20} />
			</button>
		{:else}
			<span>{t('slides.slide', { n: editor.index + 1 })} / {editor.deck.slides.length}</span>
			<span class="save-state" role="status">
				{editor.saveError || filesStore.saveErrorIds.includes(fileId)
					? t('statusBar.saveFailed')
					: editor.pending || filesStore.hasPendingSave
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
	.presentation-editor {
		overflow-y: auto;
		position: relative;
		height: 100%;
		min-width: 0;
		min-height: 0;
		container-type: inline-size;
		display: flex;
		flex-direction: column;
		background: var(--color-bg);
		color: var(--color-fg);
		font-family: var(--font-sans, system-ui, sans-serif);
		outline: none;
	}
	.presentation-editor.presenting {
		overflow: hidden;
		position: fixed;
		inset: 0;
		z-index: var(--z-presenting);
		height: 100dvh;
	}
	details {
		position: relative;
	}
	summary {
		cursor: pointer;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		padding: 6px 10px;
		min-height: 44px;
		min-width: 44px;
		border-radius: 6px;
		font-size: 12px;
		list-style: none;
		white-space: nowrap;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	summary:hover,
	details[open] > summary,
	button[aria-pressed='true'] {
		background: var(--color-bg-3);
		/* The light theme accent keeps 4.5:1 on raised surfaces but only 4.05:1
		   on this pressed background, so the dimmed accent keeps the state AA. */
		color: var(--color-accent-dim);
	}
	summary:focus-visible {
		outline: 2px solid var(--color-focus);
	}
	.action-menu {
		position: absolute;
		top: 100%;
		left: 0;
		z-index: var(--z-menu);
		display: flex;
		flex-direction: column;
		padding: 6px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-bg-1);
		box-shadow: var(--shadow-float);
	}
	.source-actions {
		display: flex;
		gap: 8px;
		position: sticky;
		bottom: 0;
		background: var(--color-bg);
	}
	.next-slide {
		position: relative;
		width: 160px;
		aspect-ratio: 16 / 9;
		overflow: hidden;
	}
	button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		min-height: 44px;
		min-width: 44px;
		padding: 6px 10px;
		border: 1px solid transparent;
		border-radius: 6px;
		font:
			12px/1.3 system-ui,
			sans-serif;
		color: inherit;
		background: transparent;
		cursor: pointer;
		white-space: nowrap;
	}
	button:hover {
		background: var(--color-bg-3);
	}
	button:disabled {
		opacity: 0.35;
		cursor: default;
	}
	button:focus-visible,
	input:focus-visible,
	textarea:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	button.primary {
		background: var(--color-accent);
		color: var(--color-on-accent);
		padding-inline: 15px;
		font-weight: 650;
	}
	.presentation-header {
		display: flex;
		align-items: center;
		gap: 4px;
		min-height: 48px;
		padding: 1px 8px;
		border-bottom: 1px solid var(--color-border);
		background: var(--color-bg-1);
		flex: none;
	}
	.header-actions {
		width: 100%;
		display: flex;
		align-items: center;
		gap: 3px;
	}
	.header-actions > * {
		flex: none;
	}
	.header-actions .primary {
		margin-left: auto;
	}
	.action-hint {
		margin: 0;
		padding: 6px 10px;
		flex: none;
		font-size: 12px;
		line-height: 1.5;
		color: var(--color-fg-muted);
		overflow-wrap: anywhere;
	}
	.icon-button {
		padding: 8px;
	}
	.presentation-tools {
		min-width: 0;
		width: 100%;
		display: flex;
		align-items: center;
		gap: 3px;
		padding: 2px 8px;
		border-bottom: 1px solid var(--color-border);
		overflow-x: auto;
		scrollbar-width: thin;
		scroll-padding-inline: 8px;
		flex: none;
	}
	.tool-separator {
		height: 22px;
		width: 1px;
		background: var(--color-border);
		margin: 0 3px;
		flex: none;
	}
	.presentation-tools > button,
	.selection-tools > button {
		flex: none;
	}
	button :global(svg) {
		flex: none;
	}
	.presentation-workspace {
		display: flex;
		flex: 1;
		min-height: 240px;
		min-width: 0;
	}
	.slide-filmstrip {
		width: 174px;
		display: flex;
		flex-direction: column;
		border-right: 1px solid var(--color-border);
		background: var(--color-bg-1);
		flex: none;
	}
	.filmstrip-actions {
		padding: 10px 6px;
		border-bottom: 1px solid var(--color-border);
	}
	.filmstrip-actions button {
		width: 100%;
		border-color: var(--color-border);
	}
	.thumbnails {
		flex: 1;
		min-height: 0;
		overflow: auto;
		padding: 12px 8px;
	}
	.slide-thumbnail {
		display: flex;
		box-sizing: border-box;
		align-items: flex-start;
		width: 100%;
		gap: 7px;
		padding: 6px 3px;
		margin-bottom: 10px;
		white-space: normal;
		border: 1px solid transparent;
		border-radius: 6px;
	}
	.slide-thumbnail.current {
		border-color: var(--color-accent);
		background: var(--color-bg-3);
	}
	.slide-number {
		font-size: 10px;
		width: 14px;
		flex: none;
		text-align: center;
		padding-top: 2px;
		color: var(--color-fg-muted);
	}
	.thumbnail-preview {
		position: relative;
		display: block;
		width: 100%;
		overflow: hidden;
		box-shadow: 0 1px 4px #0002;
		pointer-events: none;
	}
	.filmstrip-bottom {
		display: flex;
		justify-content: center;
		padding: 5px;
		border-top: 1px solid var(--color-border);
	}
	.filmstrip-bottom button {
		padding: 6px;
	}
	.stage-column {
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
		flex: 1;
	}
	.selection-tools {
		container: selection / inline-size;
		display: flex;
		align-items: center;
		min-width: 0;
		flex: none;
		overflow: auto;
		padding: 2px 8px;
		gap: 2px;
		scrollbar-width: thin;
		scroll-padding-inline: 8px;
		background: var(--color-bg-1);
		border-bottom: 1px solid var(--color-border);
	}
	.selection-tools button {
		font-size: 12px;
	}
	@container selection (max-width: 720px) {
		.selection-tools .compact-label,
		.snap-control .snap-label {
			display: none;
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
	.presenting .presentation-workspace {
		min-height: 0;
	}
	.presenting .slide-viewport {
		touch-action: pan-y;
	}
	.snap-control {
		margin-left: auto;
		min-height: 44px;
		flex: none;
		padding: 0 8px;
		display: flex;
		gap: 6px;
		align-items: center;
		font-size: 12px;
		white-space: nowrap;
	}
	.slide-viewport {
		flex: 1;
		min-height: 80px;
		min-width: 0;
		display: flex;
		justify-content: center;
		align-items: center;
		overflow: hidden;
		background: var(--color-bg-2);
		touch-action: none;
		user-select: none;
	}
	.slide-positioner {
		flex: none;
		position: relative;
	}
	.slide-canvas {
		position: relative;
		transform-origin: top left;
		flex: none;
		box-shadow: 0 2px 12px #0003;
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
	button.slide-object:hover {
		outline: calc(1px / var(--slide-scale)) solid #2563eb80;
	}
	button.slide-object.selected {
		outline: calc(1px / var(--slide-scale)) solid #2563eb;
	}
	button.slide-object:focus-visible {
		outline: calc(2px / var(--slide-scale)) solid #2563eb;
	}
	.selection-box {
		position: absolute;
		pointer-events: none;
		outline: calc(1px / var(--slide-scale)) solid #2563eb;
		z-index: var(--z-float);
	}
	button.resize-handle {
		position: absolute;
		width: calc(12px / var(--slide-scale));
		height: calc(12px / var(--slide-scale));
		min-height: 0;
		padding: 0;
		border: calc(1.5px / var(--slide-scale)) solid #2563eb;
		border-radius: 0;
		background: #fff;
		pointer-events: auto;
		touch-action: none;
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
		position: absolute;
		left: 50%;
		top: calc(-30px / var(--slide-scale));
		width: calc(22px / var(--slide-scale));
		height: calc(22px / var(--slide-scale));
		min-height: 0;
		padding: 0;
		border: calc(1px / var(--slide-scale)) solid #2563eb;
		border-radius: 50%;
		background: #fff;
		color: #1d4ed8;
		font-size: calc(16px / var(--slide-scale));
		pointer-events: auto;
		touch-action: none;
		transform: translateX(-50%);
		cursor: grab;
	}
	.slide-text-editor {
		position: absolute;
		z-index: var(--z-control);
		resize: none;
		border: 2px solid #2563eb;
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
		color: #64748b;
		pointer-events: none;
	}
	.guide {
		position: absolute;
		z-index: var(--z-float);
		pointer-events: none;
		background: #e11d48;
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
		border: 1px solid #2563eb;
		background: #2563eb20;
		pointer-events: none;
		z-index: var(--z-float);
	}
	.notes {
		/* A label is inline by default: its block textarea would overflow the box and
		   let the footer overlap it on short viewports. */
		display: block;
		border-top: 1px solid var(--color-border);
		padding: 8px 14px;
		background: var(--color-bg-1);
		flex: none;
	}
	.notes span {
		display: block;
		font-size: 12px;
		color: var(--color-fg-muted);
		margin-bottom: 4px;
	}
	.notes textarea {
		display: block;
		width: 100%;
		min-height: 38px;
		max-height: 120px;
		resize: vertical;
		background: transparent;
		border: 0;
		color: var(--color-fg);
		font:
			12px/1.4 system-ui,
			sans-serif;
	}
	.text-tools {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 6px 12px;
		background: var(--color-bg-1);
		flex: none;
	}
	.text-tools span {
		font-size: 12px;
		color: var(--color-fg-muted);
		margin-left: auto;
	}
	.presentation-footer {
		display: flex;
		flex-wrap: wrap;
		min-height: 38px;
		gap: 14px;
		align-items: center;
		padding: 3px 14px;
		font-size: 12px;
		border-top: 1px solid var(--color-border);
		background: var(--color-bg-1);
		flex: none;
	}
	.save-state {
		color: var(--color-fg-muted);
		white-space: nowrap;
	}
	.footer-hint {
		color: var(--color-fg-muted);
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
		min-height: 44px;
		padding: 3px 7px;
	}
	.source-panel {
		display: flex;
		flex-direction: column;
		flex: 1 0 auto;
		padding: 16px;
		gap: 12px;
	}
	.source-panel p {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 12px;
		color: var(--color-fg-muted);
	}
	.source-panel textarea {
		flex: 1;
		min-height: 6em;
		width: 100%;
		padding: 16px;
		border: 1px solid var(--color-border);
		border-radius: 6px;
		resize: none;
		background: var(--color-bg-1);
		color: var(--color-fg);
		font: 13px/1.6 var(--font-mono, monospace);
	}
	.message,
	.error,
	.overflow-warning {
		padding: 8px 14px;
		margin: 0;
		font-size: 12px;
		flex: none;
		background: var(--color-bg-3);
		color: var(--color-fg);
	}
	.error {
		color: var(--color-danger);
	}
	.message button {
		float: right;
		min-height: 20px;
		padding: 0 6px;
	}
	.presenting .presentation-header {
		min-height: 48px;
	}
	.presenting .presentation-footer {
		justify-content: center;
	}
	.present-count {
		flex: 1;
		text-align: center;
	}
	.present-notes {
		padding: 16px;
		white-space: pre-wrap;
		max-height: 25dvh;
		overflow: auto;
		font-size: 14px;
	}
	@media (max-width: 1100px) {
		.footer-hint {
			display: none;
		}
	}
	@media (hover: hover) and (pointer: fine) {
		.presentation-header button,
		.presentation-header summary,
		.presentation-tools button,
		.selection-tools button,
		.snap-control {
			min-height: 34px;
			min-width: 34px;
		}
		.presentation-tools,
		.selection-tools {
			padding-block: 3px;
		}
	}
	@container (max-width: 910px) {
		.compact-label {
			display: none;
		}
		.header-actions button:not(.primary),
		.header-actions summary,
		.presentation-tools button,
		.selection-tools button {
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
		.snap-control {
			min-height: 44px;
			min-width: 44px;
		}
	}
	@container (max-width: 260px) {
		.header-actions,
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

	@media (max-height: 520px) and (min-width: 560px) {
		.presenting .presentation-header,
		.presenting .presentation-footer {
			position: absolute;
			left: 0;
			right: 0;
			z-index: var(--z-raised);
			background: color-mix(in srgb, var(--color-bg-1) 82%, transparent);
		}
		.presenting .presentation-header {
			top: 0;
		}
		.presenting .presentation-footer {
			bottom: 0;
		}
		.presenting .presentation-footer > span {
			display: none;
		}
	}
	@container (max-width: 800px) {
		/* Keep space for the canvas between the filmstrip and the notes. */
		.slide-viewport {
			min-height: 40px;
		}
	}
	@container (max-width: 800px) {
		.presentation-workspace {
			flex-direction: column;
			min-height: 360px;
		}
		.slide-filmstrip {
			width: 100%;
			height: 96px;
			flex-direction: row;
			border-right: 0;
			border-bottom: 1px solid var(--color-border);
		}
		.filmstrip-actions {
			display: flex;
			align-items: center;
			width: 62px;
			padding: 5px;
			border: 0;
		}
		.filmstrip-actions button {
			white-space: normal;
			flex-direction: column;
			font-size: 10px;
			height: 76px;
			padding: 4px;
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
			padding: 5px 2px;
			flex: none;
		}
		.slide-number {
			width: 10px;
		}
		.filmstrip-bottom {
			display: grid;
			grid-template-columns: repeat(2, 44px);
			grid-template-rows: repeat(2, 44px);
			width: 96px;
			flex: none;
			padding: 3px;
			border: 0;
		}
		.filmstrip-bottom button {
			min-height: 44px;
			padding: 5px;
		}
		.notes {
			padding: 6px 10px;
		}
		.notes textarea {
			min-height: 24px;
			height: 24px;
		}
		.presentation-footer {
			padding: 3px 7px;
			gap: 8px;
			font-size: 12px;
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
		.presentation-header {
			min-height: 44px;
			padding-block: 0;
		}
		.slide-filmstrip {
			height: 54px;
		}
		.filmstrip-actions {
			width: 52px;
			padding: 2px 4px;
		}
		.filmstrip-actions button {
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
			padding: 4px;
		}
		.notes {
			display: flex;
			align-items: center;
			gap: 8px;
			padding: 2px 8px;
		}
		.notes span {
			display: block;
			flex: none;
			margin: 0;
			white-space: nowrap;
		}
		.notes textarea {
			flex: 1;
			min-width: 0;
			width: auto;
			min-height: 26px;
			height: 26px;
			padding: 2px 4px;
		}
		.presentation-tools,
		.selection-tools {
			padding-block: 1px;
		}
		.presentation-footer {
			flex-wrap: nowrap;
			gap: 4px;
			padding: 3px 6px;
		}
		.zoom-controls button {
			min-width: 34px;
			padding: 3px 4px;
		}
	}
</style>
