// The editor adapters of the live collaboration link (issue #976,
// docs/CONNECT-YOUR-AGENT.md).
//
// Each adapter applies one agent edit as ONE editor transaction with its own
// undo step. The editor surface flashes the agent class for a few seconds, and
// the agent marks show the text that changed (mark-store.ts). The
// selection of the user stays in place, so the next keystroke of the user
// cannot replace the agent text.
//
// Both adapters replace the first occurrence of `before` in the LIVE
// content, computed at apply time, so a keystroke the user typed while the
// agent worked survives when the before text is still present.

import { EditorView } from '@codemirror/view';
import { StateEffect, Transaction } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import type { EditorView as ProseView } from '@milkdown/kit/prose/view';
import type { AgentRanges } from '#lib/milkdown-agent-marks.js';
import { filesStore } from '#lib/files.svelte.js';
import { noteTextOrigin, textOrigin, type AgentEditorAdapter } from './editor-bridge';
import { alignRendered, isSpace, renderedRuns } from './mark-align';
import { agentText, newTextElement } from './mark-labels';
import { showInCodeMirror } from './mark-source';
import { lineFeeds, type AgentMark } from './marks';

/** The attribution flash class and its duration. */
export const AGENT_FLASH_CLASS = 'mdsh-agent-flash';
const FLASH_MS = 3000;
const flashTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** Marks the editor surface as carrying an agent change for a few seconds. */
export function flashAgentAttribution(dom: HTMLElement): void {
	dom.classList.add(AGENT_FLASH_CLASS);
	const existing = flashTimers.get(dom);
	if (existing) clearTimeout(existing);
	flashTimers.set(
		dom,
		setTimeout(() => {
			dom.classList.remove(AGENT_FLASH_CLASS);
			flashTimers.delete(dom);
		}, FLASH_MS)
	);
}

/** The Source mode adapter: one CodeMirror transaction, isolated history. */
export function createSourceAdapter(view: EditorView, documentId: string): AgentEditorAdapter {
	// The marks follow the text of the user by this origin (issue #1031).
	view.dispatch({
		effects: StateEffect.appendConfig.of(
			EditorView.updateListener.of((update) => {
				for (const transaction of update.transactions) {
					if (!transaction.docChanged || transaction.isUserEvent('input.agent')) continue;
					if (transaction.isUserEvent('undo') || transaction.isUserEvent('redo'))
						noteTextOrigin(documentId, 'history');
					else if (transaction.annotation(Transaction.addToHistory) !== false)
						noteTextOrigin(documentId, 'typed');
				}
			})
		)
	});
	return {
		documentId,
		mode: 'source',
		liveContent: () => view.state.doc.toString(),
		applyAgentTransaction(before, after) {
			const content = view.state.doc.toString();
			const from = before ? content.indexOf(before) : content.length;
			if (from === -1) return { ok: false, reason: 'before-not-found' };
			const to = from + before.length;
			// One transaction: the change and the history isolation that keeps
			// the agent change its own undo step.
			view.dispatch({
				changes: { from, to, insert: after },
				annotations: [isolateHistory.of('full'), Transaction.userEvent.of('input.agent')]
			});
			// Publish now. The marks follow the published text.
			filesStore.documentSnapshot(documentId);
			flashAgentAttribution(view.dom);
			return { ok: true, content: view.state.doc.toString() };
		},
		showAgentText(_content, marks, preview) {
			showInCodeMirror(view, marks, preview);
			return true;
		},
		revealAgentText(_content, range) {
			const anchor = Math.min(range.from, view.state.doc.length);
			view.dispatch({
				selection: { anchor },
				effects: EditorView.scrollIntoView(anchor, { y: 'center' })
			});
			return true;
		}
	};
}

/** The visible text of the editor, and the position of each character. */
interface EditText {
	text: string;
	positions: number[];
	codeBlocks: { position: number; from: number; to: number }[];
}

function editText(doc: ProseNode): EditText {
	const shown: string[] = [];
	const positions: number[] = [];
	const codeBlocks: EditText['codeBlocks'] = [];
	doc.descendants((node, position) => {
		if (node.type.spec.code)
			codeBlocks.push({
				position,
				from: shown.length,
				to: shown.length + node.textContent.replace(/\s/g, '').length
			});
		const text = node.text ?? '';
		for (let index = 0; index < text.length; index += 1) {
			if (isSpace(text.charCodeAt(index))) continue;
			shown.push(text[index]!);
			positions.push(position + index);
		}
	});
	return { text: shown.join(''), positions, codeBlocks };
}

/** Equal blocks, without the heading id that the editor adds after a parse. */
function sameBlock(left: ProseNode, right: ProseNode): boolean {
	return (
		left.eq(right) ||
		(left.type.name === 'heading' &&
			left.type === right.type &&
			left.attrs.level === right.attrs.level &&
			left.content.eq(right.content))
	);
}

/** Replaces only the part that differs, so the caret and the scroll stay. */
function replaceChanged(view: ProseView, next: ProseNode): void {
	const doc = view.state.doc;
	const shared = Math.min(doc.childCount, next.childCount);
	let head = 0;
	let from = 0;
	while (head < shared && sameBlock(doc.child(head), next.child(head))) {
		from += doc.child(head).nodeSize;
		head += 1;
	}
	let tail = 0;
	let after = 0;
	while (
		tail < shared - head &&
		sameBlock(doc.child(doc.childCount - 1 - tail), next.child(next.childCount - 1 - tail))
	) {
		after += doc.child(doc.childCount - 1 - tail).nodeSize;
		tail += 1;
	}
	let nextFrom = 0;
	for (let index = 0; index < head; index += 1) nextFrom += next.child(index).nodeSize;
	let nextAfter = 0;
	for (let index = 0; index < tail; index += 1)
		nextAfter += next.child(next.childCount - 1 - index).nodeSize;
	let to = doc.content.size - after;
	let nextTo = next.content.size - nextAfter;
	const old = head < doc.childCount ? doc.child(head) : null;
	const fresh = head < next.childCount ? next.child(head) : null;
	if (
		old?.isTextblock &&
		fresh &&
		doc.childCount - head - tail === 1 &&
		next.childCount - head - tail === 1 &&
		old.type === fresh.type &&
		(old.type.name !== 'heading' || old.attrs.level === fresh.attrs.level) &&
		!old.type.spec.code
	) {
		const start = old.content.findDiffStart(fresh.content);
		const end = old.content.findDiffEnd(fresh.content);
		if (start !== null && end) {
			const overlap = Math.max(0, start - Math.min(end.a, end.b));
			to = from + 1 + end.a + overlap;
			nextTo = nextFrom + 1 + end.b + overlap;
			from += 1 + start;
			nextFrom += 1 + start;
		}
	}
	if (from === to && nextFrom === nextTo) return;
	view.dispatch(view.state.tr.replace(from, to, next.slice(nextFrom, nextTo)));
}

/** The parts of the mounted editor that the Edit adapter uses. */
export interface EditSurface {
	view: ProseView;
	parse: (markdown: string) => ProseNode | null;
	closeHistory: (transaction: ProseView['state']['tr']) => ProseView['state']['tr'];
	/** Sends the ranges to the plugin of milkdown-agent-marks.ts. */
	showRanges: (ranges: AgentRanges) => void;
	createSelection: (doc: ProseNode, position: number) => ProseView['state']['selection'];
	/** Makes `markdown` the accepted source, and calls `replace` for the view. */
	acceptMarkdown: (markdown: string, replace: (editorMarkdown: string) => void) => void;
}

/**
 * The Edit mode adapter. The live content is the published source and not the
 * raw serializer output, so the agent text and the saved file stay equal.
 */
export function createWysiwygAdapter(documentId: string, surface: EditSurface): AgentEditorAdapter {
	const { view } = surface;
	const codeViews = new WeakSet<EditorView>();
	let lastShown: Parameters<AgentEditorAdapter['showAgentText']> | null = null;
	/** The label of the marks while the editor moves them, or an empty text. */
	let movedLabel = '';
	// A code block starts its own editor only near the visible area.
	const codeStarts = new MutationObserver((records) => {
		const started = records.some((record) =>
			[...record.addedNodes].some(
				(node) =>
					node instanceof Element &&
					(node.matches('.cm-editor') || node.querySelector('.cm-editor'))
			)
		);
		if (!started || !lastShown || view.isDestroyed) return;
		movedLabel = '';
		adapter.showAgentText(...lastShown);
	});

	const liveContent = (): string => {
		window.dispatchEvent(new Event('mdsh:flush-editor', { cancelable: true }));
		return filesStore.documentSnapshot(documentId)?.text ?? '';
	};

	const adapter: AgentEditorAdapter = {
		documentId,
		mode: 'wysiwyg',
		liveContent,
		applyAgentTransaction(before, after) {
			const live = liveContent();
			const index = before ? live.indexOf(before) : live.length;
			if (index === -1) return { ok: false, reason: 'before-not-found' };
			const next = live.slice(0, index) + after + live.slice(index + before.length);
			// An empty transaction before and after the change closes the history
			// group, so one undo removes only the agent change.
			view.dispatch(surface.closeHistory(view.state.tr));
			surface.acceptMarkdown(next, (markdown) => {
				const doc = surface.parse(markdown);
				if (doc) replaceChanged(view, doc);
			});
			view.dispatch(surface.closeHistory(view.state.tr));
			filesStore.updateContent(documentId, next);
			flashAgentAttribution(view.dom);
			return { ok: true, content: next };
		},
		showAgentText(content, marks, preview) {
			// A search for the marks reads the complete note. While the user types,
			// it must not run on each save: the editor moves the marks that it shows.
			const label = agentText('agent.markLabel');
			const [shownContent, shownMarks, shownPreview] = lastShown ?? ['', [], null];
			const empty = !marks.length && !shownMarks.length;
			const typed = content !== shownContent && textOrigin(documentId) === 'typed';
			// The new place of the marks arrives after the text, in a second call.
			const again =
				movedLabel === label &&
				content === shownContent &&
				marks.length === shownMarks.length &&
				marks.every(({ from, to }, index) => {
					const shown = shownMarks[index]!;
					return shown.from === from && shown.to === to;
				});
			const moved = !!marks.length && !!shownMarks.length && (typed || again);
			lastShown = [content, marks, preview];
			movedLabel = moved && !preview && !shownPreview ? label : '';
			if (!preview && !shownPreview && (empty || moved)) return true;
			const doc = view.state.doc;
			const { text, positions, codeBlocks } = editText(doc);
			const offsets =
				marks.length || preview ? alignRendered(lineFeeds(content), text) : new Int32Array();
			const markRuns = renderedRuns(offsets, marks);
			const removedRuns =
				preview && preview.to > preview.from ? renderedRuns(offsets, [preview]) : [];
			const range = (run: { from: number; to: number }): AgentMark => ({
				from: positions[run.from]!,
				to: positions[run.to - 1]! + 1
			});
			const last = removedRuns.at(-1);
			const place = last ? range(last).to : doc.content.size;
			const visible = !preview || !!last || preview.to === preview.from;
			let inCode = false;
			codeStarts.disconnect();
			if (
				codeBlocks.some((block) =>
					[...markRuns, ...removedRuns].some((run) => run.from < block.to && run.to > block.from)
				)
			)
				codeStarts.observe(view.dom, { childList: true, subtree: true });
			for (const block of codeBlocks) {
				const dom = view.nodeDOM(block.position);
				const host =
					dom instanceof HTMLElement ? dom.querySelector<HTMLElement>('.cm-editor') : null;
				const code = host && EditorView.findFromDOM(host);
				if (!code) continue;
				const inside = (runs: typeof markRuns): AgentMark[] =>
					runs
						.filter((run) => run.from < block.to && run.to > block.from)
						.map((run) => {
							const part = range({
								from: Math.max(run.from, block.from),
								to: Math.min(run.to, block.to)
							});
							return { from: part.from - block.position - 1, to: part.to - block.position - 1 };
						});
				const codeMarks = inside(markRuns);
				const removed = inside(removedRuns);
				const endsHere = !!last && last.to > block.from && last.to <= block.to;
				if (endsHere && last.from >= block.from) inCode = true;
				if (!codeMarks.length && !removed.length && !codeViews.has(code)) continue;
				codeViews.add(code);
				showInCodeMirror(
					code,
					codeMarks,
					preview && removed.length
						? {
								from: removed[0]!.from,
								to: removed.at(-1)!.to,
								after: inCode && endsHere ? preview.after : ''
							}
						: null
				);
			}
			const added = preview?.after && visible && !inCode ? preview.after : '';
			const block = added.includes('\n') || !last;
			const ranges: AgentRanges = {
				marks: markRuns.map(range),
				removed: removedRuns.map(range),
				added: added
					? {
							at: block && last ? doc.resolve(place).after(1) : place,
							text: added,
							element: () => newTextElement(added, block)
						}
					: null,
				markLabel: agentText('agent.markLabel'),
				removedLabel: agentText('agent.currentText')
			};
			surface.showRanges(ranges);
			return visible;
		},
		revealAgentText(content, range) {
			const doc = view.state.doc;
			const { text, positions } = editText(doc);
			const run =
				range.to > range.from
					? renderedRuns(alignRendered(lineFeeds(content), text), [range])[0]
					: undefined;
			if (!run && range.to > range.from) return false;
			const position = run ? positions[run.from]! : doc.content.size;
			if (run && !doc.resolve(position).parent.type.spec.code)
				view.dispatch(view.state.tr.setSelection(surface.createSelection(doc, position)));
			const scroll = () => {
				if (view.isDestroyed) return;
				const { node, offset } = view.domAtPos(Math.min(position, view.state.doc.content.size));
				const child = node.childNodes[Math.min(offset, node.childNodes.length - 1)] ?? node;
				const target =
					node instanceof Text || !(child instanceof Element) ? node.parentElement : child;
				(target ?? view.dom).scrollIntoView({ block: 'center' });
			};
			scroll();
			// A long note can measure its blocks only after the first scroll.
			requestAnimationFrame(scroll);
			return true;
		}
	};
	return adapter;
}
