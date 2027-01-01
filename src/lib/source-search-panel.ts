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
	searchPanelOpen,
	selectMatches,
	setSearchQuery
} from '@codemirror/search';
import { Prec, StateEffect, StateField } from '@codemirror/state';
import {
	Decoration,
	EditorView,
	runScopeHandlers,
	type Panel,
	type ViewUpdate
} from '@codemirror/view';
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

interface Match {
	from: number;
	to: number;
}

/**
 * The first match of a query that the user types, as in Edit mode. It is a
 * mark only. The selection, the focus and the undo history do not change until
 * the user goes to a match.
 */
const setShown = StateEffect.define<Match | null>();
const shownMatch = StateField.define<Match | null>({
	create: () => null,
	update(value, transaction) {
		for (const effect of transaction.effects) if (effect.is(setShown)) return effect.value;
		return transaction.docChanged ||
			transaction.selection ||
			transaction.reconfigured ||
			!searchPanelOpen(transaction.state)
			? null
			: value;
	},
	provide: (field) =>
		EditorView.decorations.from(field, (match) =>
			match
				? Decoration.set(
						Decoration.mark({ class: 'cm-searchMatch-selected' }).range(match.from, match.to)
					)
				: Decoration.none
		)
});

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
	let matches: Match[] = [];
	let truncated = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	/** The next count shows the first match: after a typed query, or on open. */
	let wanted: 'typed' | 'opened' | null = null;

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
	const previous = button('prev', 'navigation.previous', () => go(findPrevious), 'prev');
	const next = button('next', 'navigation.next', () => go(findNext), 'next');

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
			button('replace', 'source.cmReplaceAction', replaceShown),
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
		// The replacement text moves no match: the one that shows stays ready.
		const sameMatches =
			value.search === query.search &&
			value.caseSensitive === query.caseSensitive &&
			value.regexp === query.regexp &&
			value.wholeWord === query.wholeWord;
		query = value;
		if (sameMatches) {
			view.dispatch({ effects: setSearchQuery.of(value) });
			return;
		}
		wanted = 'typed';
		view.dispatch({ effects: [setSearchQuery.of(value), setShown.of(null)] });
		schedule();
	}

	const shown = () => view.state.field(shownMatch, false) ?? null;

	/** Moves from the match that shows. Without one, it moves from the cursor. */
	function go(move: (view: EditorView) => boolean) {
		// The user did not see a match of this query yet: show the first one.
		const early = timer !== undefined;
		if (early) {
			clearTimeout(timer);
			recount();
		}
		const match = shown();
		if (match)
			view.dispatch({ selection: { anchor: match.from, head: early ? match.from : match.to } });
		move(view);
	}

	function replaceShown() {
		const match = shown();
		if (match) view.dispatch({ selection: { anchor: match.from, head: match.to } });
		replaceNext(view);
	}

	function showCount() {
		const { from, to } = shown() ?? view.state.selection.main;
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
		const reason = wanted;
		const first = reason ? matches[0] : undefined;
		wanted = null;
		if (first) {
			if (view.state.field(shownMatch, false) === undefined)
				view.dispatch({ effects: StateEffect.appendConfig.of(Prec.highest(shownMatch)) });
			view.dispatch({
				effects: [
					setShown.of(first),
					// The panel can open with an old query. The text then stays in place.
					...(reason === 'typed' ? [EditorView.scrollIntoView(first.from, { y: 'center' })] : [])
				]
			});
		}
		showCount();
	}

	function schedule() {
		clearTimeout(timer);
		timer = setTimeout(recount, COUNT_DELAY_MS);
	}

	dom.addEventListener('keydown', (event) => {
		const move = event.shiftKey ? findPrevious : findNext;
		// The CodeMirror keys for the next match start at the cursor.
		if (
			shown() &&
			(event.key === 'F3' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'g'))
		) {
			event.preventDefault();
			go(move);
		} else if (runScopeHandlers(view, event, 'search-panel')) {
			event.preventDefault();
		} else if (event.key === 'Enter' && event.target === search) {
			event.preventDefault();
			go(move);
		} else if (event.key === 'Enter' && event.target === replace) {
			event.preventDefault();
			replaceShown();
		}
	});

	recount();
	// A panel cannot change the editor while it opens.
	if (matches.length && count.textContent!.startsWith('0/')) {
		wanted = 'opened';
		schedule();
	}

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
