// Tables of the HTML and PDF exports. An exported page cannot scroll a table, so
// the print stylesheet lets each cell break at any point. That also cuts short
// words (#1050). A table that has room for its longest words gets a class that
// keeps them whole.

import type { ExportProfile } from '../export-profiles';

/** A string this long, such as a URL or a hash, can break inside a cell. */
const LONG_STRING = /\S{25,}/;
/** Widths in CSS pixels for the 10pt text and the cell padding of print.css. */
const WIDE_CHARACTER = 12;
const CHARACTER = 8.5;
const CELL_PADDING = 20;
/** Left indent of a list item or a quotation. */
const INDENT = 30;

/** Upper estimate, because the page that shows the export is not available. */
function wordWidth(text: string): number {
	let widest = 0;
	for (const word of text.split(/\s+/)) {
		let width = 0;
		for (const character of word)
			width += /[a-ln-vx-z0-9.,:;'()-]/.test(character) ? CHARACTER : WIDE_CHARACTER;
		widest = Math.max(widest, width);
	}
	return widest;
}

/** Text width of the exported page on screen: 21cm less the padding of print.css. */
const SCREEN_WIDTH_MM = 174;

/** Marks each table whose longest words fit in the page of the export. */
export function keepTableWords(html: string, profile: ExportProfile | null): string {
	if (!html.includes('<table')) return html;
	const pageMm = profile
		? (profile.pageSize === 'A4' ? 210 : 215.9) - 2 * profile.marginMm
		: SCREEN_WIDTH_MM;
	const textWidth = (Math.min(pageMm, SCREEN_WIDTH_MM) * 96) / 25.4;
	const template = document.createElement('template');
	template.innerHTML = html;
	for (const table of template.content.querySelectorAll('table')) {
		// The text of these nodes does not give their width.
		if (table.querySelector('table, img, svg, .katex, [colspan]')) continue;
		const columns: number[] = [];
		for (const row of table.rows)
			for (const [index, cell] of [...row.cells].entries()) {
				const text = cell.textContent ?? '';
				const long = LONG_STRING.test(text);
				if (long) cell.classList.add('mdsh-breakable');
				columns[index] = Math.max(columns[index] ?? 0, long ? 0 : wordWidth(text));
			}
		let room = textWidth;
		for (let parent = table.parentElement; parent; parent = parent.parentElement)
			if (parent.matches('li, blockquote, .mdsh-alert')) room -= INDENT;
		const needed = columns.reduce((total, width) => total + width + CELL_PADDING, 0);
		if (needed <= room) table.classList.add('mdsh-whole-words');
	}
	return template.innerHTML;
}
