/**
 * Search panel of the source editor and code files. It has the place, labels
 * and control order of the Edit mode find bar (DocumentNavigator.svelte), with
 * a second row for replacement. The queries, commands and key bindings are the
 * CodeMirror ones. It stays in the lazy CodeMirror chunk.
 */
import {
	SearchQuery,
	closeSearchPanel,
	findNext,
	findPrevious,
	getSearchQuery,
	replaceAll,
	replaceNext,
	selectMatches,
	setSearchQuery
} from '@codemirror/search';
import { runScopeHandlers, type EditorView, type Panel, type ViewUpdate } from '@codemirror/view';
import { t, type MessageKey } from './i18n';

/** The count stops here and shows a "+", so one keystroke has a bounded cost. */
const MATCH_LIMIT = 10_000;
/** Same delay as the Edit mode find bar. */
const COUNT_DELAY_MS = 120;

const ICONS = {
	search: ['M21 21l-4.34-4.34', 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z'],
	prev: ['M5 12l7-7 7 7', 'M12 19V5'],
	next: ['M12 5v14', 'M19 12l-7 7-7-7'],
	close: ['M18 6 6 18', 'M6 6l12 12']
};

function icon(name: keyof typeof ICONS): SVGSVGElement {
	const ns = 'http://www.w3.org/2000/svg';
	const svg = document.createElementNS(ns, 'svg');
	for (const [key, value] of Object.entries({
		viewBox: '0 0 24 24',
		width: '16',
		height: '16',
		fill: 'none',
		stroke: 'currentColor',
		'stroke-width': '2',
		'stroke-linecap': 'round',
		'stroke-linejoin': 'round',
		'aria-hidden': 'true'
	}))
		svg.setAttribute(key, value);
	for (const d of ICONS[name]) {
		const path = document.createElementNS(ns, 'path');
		path.setAttribute('d', d);
		svg.append(path);
	}
	return svg;
}

function element<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className: string,
	...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	node.className = className;
	node.append(...children);
	return node;
}

export function createSearchPanel(view: EditorView): Panel {
	let query = getSearchQuery(view.state);
	let matches: { from: number; to: number }[] = [];
	let truncated = false;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const field = (name: string, label: MessageKey, value: string) => {
		const input = element('input', 'ui-field mdsh-search-field');
		input.name = name;
		input.value = value;
		input.placeholder = t(label);
		input.setAttribute('aria-label', t(label));
		input.setAttribute('form', '');
		input.addEventListener('input', commit);
		return input;
	};
	const button = (name: string, label: MessageKey, run: () => void, glyph?: keyof typeof ICONS) => {
		const node = element('button', glyph ? 'ui-icon-btn' : 'ui-btn');
		node.type = 'button';
		node.name = name;
		if (glyph) {
			node.setAttribute('aria-label', t(label));
			node.title = t(label);
			node.append(icon(glyph));
		} else node.textContent = t(label);
		node.addEventListener('click', run);
		return node;
	};
	const option = (name: string, label: MessageKey, checked: boolean) => {
		const input = element('input', 'ui-check');
		input.type = 'checkbox';
		input.name = name;
		input.checked = checked;
		input.addEventListener('change', commit);
		return [input, element('label', '', input, t(label))] as const;
	};

	const search = field('search', 'navigation.find', query.search);
	search.type = 'search';
	// CodeMirror selects this field when the panel opens.
	search.setAttribute('main-field', 'true');
	const replace = field('replace', 'source.cmReplace', query.replace);
	const [caseBox, caseLabel] = option('case', 'source.cmMatchCase', query.caseSensitive);
	const [regexpBox, regexpLabel] = option('re', 'source.cmRegexp', query.regexp);
	const [wordBox, wordLabel] = option('word', 'source.cmByWord', query.wholeWord);
	const count = element('span', 'mdsh-search-count', '0/0');
	count.setAttribute('role', 'status');
	const previous = button('prev', 'navigation.previous', () => findPrevious(view), 'prev');
	const next = button('next', 'navigation.next', () => findNext(view), 'next');

	const findRow = element(
		'div',
		'mdsh-search-row',
		element('span', 'mdsh-search-input', icon('search'), search),
		count,
		previous,
		next,
		button('close', 'navigation.close', () => closeSearchPanel(view), 'close')
	);
	findRow.dataset.searchRow = 'find';
	const replaceRow = element('div', 'mdsh-search-row');
	replaceRow.dataset.searchRow = 'replace';
	if (!view.state.readOnly)
		replaceRow.append(
			replace,
			button('replace', 'source.cmReplaceAction', () => replaceNext(view)),
			button('replaceAll', 'source.cmReplaceAll', () => replaceAll(view))
		);
	replaceRow.append(
		button('select', 'source.cmAll', () => selectMatches(view)),
		caseLabel,
		regexpLabel,
		wordLabel
	);
	const dom = element('div', 'cm-search', findRow, replaceRow);

	function commit() {
		const value = new SearchQuery({
			search: search.value,
			replace: replace.value,
			caseSensitive: caseBox.checked,
			regexp: regexpBox.checked,
			wholeWord: wordBox.checked
		});
		if (value.eq(query)) return;
		query = value;
		view.dispatch({ effects: setSearchQuery.of(value) });
		schedule();
	}

	function showCount() {
		const { from, to } = view.state.selection.main;
		const current = matches.findIndex((match) => match.from === from && match.to === to) + 1;
		const text = `${current}/${matches.length}${truncated ? '+' : ''}`;
		// A new text node makes a screen reader speak again.
		if (count.textContent !== text) count.textContent = text;
		previous.disabled = next.disabled = !query.valid;
	}

	function recount() {
		timer = undefined;
		matches = [];
		truncated = false;
		if (query.valid) {
			const cursor = query.getCursor(view.state);
			for (let step = cursor.next(); !step.done; step = cursor.next()) {
				if (matches.length === MATCH_LIMIT) {
					truncated = true;
					break;
				}
				matches.push(step.value);
			}
		}
		showCount();
	}

	function schedule() {
		clearTimeout(timer);
		timer = setTimeout(recount, COUNT_DELAY_MS);
	}

	dom.addEventListener('keydown', (event) => {
		if (runScopeHandlers(view, event, 'search-panel')) {
			event.preventDefault();
		} else if (event.key === 'Enter' && event.target === search) {
			event.preventDefault();
			(event.shiftKey ? findPrevious : findNext)(view);
		} else if (event.key === 'Enter' && event.target === replace) {
			event.preventDefault();
			replaceNext(view);
		}
	});

	recount();

	return {
		dom,
		top: true,
		mount: () => search.select(),
		update(update: ViewUpdate) {
			let changed = update.docChanged;
			for (const transaction of update.transactions)
				for (const effect of transaction.effects)
					if (effect.is(setSearchQuery) && !effect.value.eq(query)) {
						query = effect.value;
						search.value = query.search;
						replace.value = query.replace;
						caseBox.checked = query.caseSensitive;
						regexpBox.checked = query.regexp;
						wordBox.checked = query.wholeWord;
						changed = true;
					}
			if (changed) schedule();
			// A pending count has stale positions.
			else if (update.selectionSet && timer === undefined) showCount();
		},
		destroy: () => clearTimeout(timer)
	};
}
