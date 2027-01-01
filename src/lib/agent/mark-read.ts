// The agent text in the Read view (issue #1031). The view wraps the rendered
// text after each render. A copy from the view has no wrapper.

import { alignRendered, isSpace, renderedRuns } from './mark-align';
import { agentText } from './mark-labels';
import { lineFeeds, type AgentMark } from './marks';

const MARK = 'mdsh-agent-mark';
/** Elements whose text is not the text of the source. */
const SKIPPED = '.katex, .mdsh-anchor, svg, button, style, script, [data-mermaid-idx]';
const copyHandled = new WeakSet<HTMLElement>();

function unwrap(root: ParentNode & Node): void {
	const marks = root.querySelectorAll(`.${MARK}`);
	if (!marks.length) return;
	for (const mark of marks) mark.replaceWith(...mark.childNodes);
	root.normalize();
}

interface RenderedText {
	text: string;
	nodes: { node: Text; from: number; places: number[] }[];
}

function renderedText(article: HTMLElement): RenderedText {
	const walker = document.createTreeWalker(
		article,
		NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
		{
			acceptNode: (node) =>
				node instanceof Element && node.matches(SKIPPED)
					? NodeFilter.FILTER_REJECT
					: NodeFilter.FILTER_ACCEPT
		}
	);
	const shown: string[] = [];
	const nodes: RenderedText['nodes'] = [];
	while (walker.nextNode()) {
		const node = walker.currentNode;
		if (!(node instanceof Text)) continue;
		const places: number[] = [];
		const from = shown.length;
		for (let index = 0; index < node.data.length; index += 1) {
			if (isSpace(node.data.charCodeAt(index))) continue;
			places.push(index);
			shown.push(node.data[index]!);
		}
		if (places.length) nodes.push({ node, from, places });
	}
	return { text: shown.join(''), nodes };
}

/** A copy of marked text holds the same HTML as a copy of plain text. */
function copyWithoutMarks(event: ClipboardEvent): void {
	const selection = getSelection();
	if (!event.clipboardData || !selection?.rangeCount || selection.isCollapsed) return;
	const holder = document.createElement('div');
	for (let index = 0; index < selection.rangeCount; index += 1)
		holder.append(selection.getRangeAt(index).cloneContents());
	if (!holder.querySelector(`.${MARK}`)) return;
	unwrap(holder);
	event.clipboardData.setData('text/html', holder.innerHTML);
	event.clipboardData.setData('text/plain', selection.toString());
	event.preventDefault();
}

export function markReadView(
	article: HTMLElement,
	content: string,
	marks: readonly AgentMark[]
): void {
	unwrap(article);
	if (!marks.length) return;
	if (!copyHandled.has(article)) {
		copyHandled.add(article);
		article.addEventListener('copy', copyWithoutMarks);
	}
	const { text, nodes } = renderedText(article);
	const runs = renderedRuns(alignRendered(lineFeeds(content), text), marks);
	let first = 0;
	let labelled = -1;
	for (const { node, from, places } of nodes) {
		while (first < runs.length && runs[first]!.to <= from) first += 1;
		const parts: Node[] = [];
		let cursor = 0;
		for (let index = first; index < runs.length; index += 1) {
			const run = runs[index]!;
			if (run.from >= from + places.length) break;
			const start = places[Math.max(0, run.from - from)]!;
			const end = places[Math.min(places.length, run.to - from) - 1]! + 1;
			const mark = document.createElement('span');
			mark.className = MARK;
			if (labelled !== run.mark) mark.dataset.agentLabel = agentText('agent.markLabel');
			labelled = run.mark;
			mark.textContent = node.data.slice(start, end);
			parts.push(document.createTextNode(node.data.slice(cursor, start)), mark);
			cursor = end;
		}
		if (!parts.length) continue;
		parts.push(document.createTextNode(node.data.slice(cursor)));
		node.replaceWith(...parts.filter((part) => part.textContent));
	}
}

export function revealInReadView(article: HTMLElement, content: string, range: AgentMark): boolean {
	const { text, nodes } = renderedText(article);
	const run = renderedRuns(alignRendered(lineFeeds(content), text), [range])[0];
	const target = run && nodes.findLast(({ from }) => from <= run.from)?.node.parentElement;
	target?.scrollIntoView({ block: 'center' });
	return !!target;
}
