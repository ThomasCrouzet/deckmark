import { t } from '#lib/i18n/index.js';
import { isMac } from '#lib/platform.js';

/**
 * Link insertion in Edit mode (Milkdown only). Source mode, code files and
 * code blocks keep the CodeMirror `Shift-Mod-k` binding (delete line).
 */
export const LINK_SHORTCUT = {
	/** ProseMirror keymap notation. */
	key: 'Mod-Shift-k',
	/** Title suffix, in the Crepe toolbar format (`⇧⌘K` or `Ctrl+Shift+K`). */
	display: (): string => (isMac() ? '⇧⌘K' : 'Ctrl+Shift+K'),
	/** `aria-keyshortcuts` value. */
	aria: (): string => (isMac() ? 'Meta+Shift+K' : 'Control+Shift+K')
};

type IconNode = [tag: string, attributes: Record<string, string>][];

/**
 * Lucide icon data (ISC license, `@lucide/svelte`). Crepe takes each icon as an
 * SVG string, so the editor widgets use the same icon set as the rest of the
 * interface. The `mdsh-icon` class gives the stroke look in `milkdown.css`.
 */
const ICONS = {
	type: [
		['path', { d: 'M12 4v16' }],
		['path', { d: 'M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2' }],
		['path', { d: 'M9 20h6' }]
	],
	'heading-1': [
		['path', { d: 'M4 12h8' }],
		['path', { d: 'M4 18V6' }],
		['path', { d: 'M12 18V6' }],
		['path', { d: 'm17 12 3-2v8' }]
	],
	'heading-2': [
		['path', { d: 'M4 12h8' }],
		['path', { d: 'M4 18V6' }],
		['path', { d: 'M12 18V6' }],
		['path', { d: 'M21 18h-4c0-4 4-3 4-6 0-1.5-2-2.5-4-1' }]
	],
	'heading-3': [
		['path', { d: 'M4 12h8' }],
		['path', { d: 'M4 18V6' }],
		['path', { d: 'M12 18V6' }],
		['path', { d: 'M17.5 10.5c1.7-1 3.5 0 3.5 1.5a2 2 0 0 1-2 2' }],
		['path', { d: 'M17 17.5c2 1.5 4 .3 4-1.5a2 2 0 0 0-2-2' }]
	],
	'heading-4': [
		['path', { d: 'M12 18V6' }],
		['path', { d: 'M17 10v3a1 1 0 0 0 1 1h3' }],
		['path', { d: 'M21 10v8' }],
		['path', { d: 'M4 12h8' }],
		['path', { d: 'M4 18V6' }]
	],
	'heading-5': [
		['path', { d: 'M4 12h8' }],
		['path', { d: 'M4 18V6' }],
		['path', { d: 'M12 18V6' }],
		['path', { d: 'M17 13v-3h4' }],
		['path', { d: 'M17 17.7c.4.2.8.3 1.3.3 1.5 0 2.7-1.1 2.7-2.5S19.8 13 18.3 13H17' }]
	],
	'heading-6': [
		['path', { d: 'M4 12h8' }],
		['path', { d: 'M4 18V6' }],
		['path', { d: 'M12 18V6' }],
		['circle', { cx: '19', cy: '16', r: '2' }],
		['path', { d: 'M20 10c-2 2-3 3.5-3 6' }]
	],
	'text-quote': [
		['path', { d: 'M17 5H3' }],
		['path', { d: 'M21 12H8' }],
		['path', { d: 'M21 19H8' }],
		['path', { d: 'M3 12v7' }]
	],
	minus: [['path', { d: 'M5 12h14' }]],
	list: [
		['path', { d: 'M3 5h.01' }],
		['path', { d: 'M3 12h.01' }],
		['path', { d: 'M3 19h.01' }],
		['path', { d: 'M8 5h13' }],
		['path', { d: 'M8 12h13' }],
		['path', { d: 'M8 19h13' }]
	],
	'list-ordered': [
		['path', { d: 'M11 5h10' }],
		['path', { d: 'M11 12h10' }],
		['path', { d: 'M11 19h10' }],
		['path', { d: 'M4 4h1v5' }],
		['path', { d: 'M4 9h2' }],
		['path', { d: 'M6.5 20H3.4c0-1 2.6-1.925 2.6-3.5a1.5 1.5 0 0 0-2.6-1.02' }]
	],
	'list-checks': [
		['path', { d: 'M13 5h8' }],
		['path', { d: 'M13 12h8' }],
		['path', { d: 'M13 19h8' }],
		['path', { d: 'm3 17 2 2 4-4' }],
		['path', { d: 'm3 7 2 2 4-4' }]
	],
	image: [
		['rect', { width: '18', height: '18', x: '3', y: '3', rx: '2', ry: '2' }],
		['circle', { cx: '9', cy: '9', r: '2' }],
		['path', { d: 'm21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21' }]
	],
	'code-xml': [
		['path', { d: 'm18 16 4-4-4-4' }],
		['path', { d: 'm6 8-4 4 4 4' }],
		['path', { d: 'm14.5 4-5 16' }]
	],
	table: [
		['path', { d: 'M12 3v18' }],
		['rect', { width: '18', height: '18', x: '3', y: '3', rx: '2' }],
		['path', { d: 'M3 9h18' }],
		['path', { d: 'M3 15h18' }]
	],
	sigma: [
		[
			'path',
			{
				d: 'M18 7V5a1 1 0 0 0-1-1H6.5a.5.5 0 0 0-.4.8l4.5 6a2 2 0 0 1 0 2.4l-4.5 6a.5.5 0 0 0 .4.8H17a1 1 0 0 0 1-1v-2'
			}
		]
	],
	bold: [['path', { d: 'M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8' }]],
	italic: [
		['line', { x1: '19', x2: '10', y1: '4', y2: '4' }],
		['line', { x1: '14', x2: '5', y1: '20', y2: '20' }],
		['line', { x1: '15', x2: '9', y1: '4', y2: '20' }]
	],
	strikethrough: [
		['path', { d: 'M16 4H9a3 3 0 0 0-2.83 4' }],
		['path', { d: 'M14 12a4 4 0 0 1 0 8H6' }],
		['line', { x1: '4', x2: '20', y1: '12', y2: '12' }]
	],
	code: [
		['path', { d: 'm16 18 6-6-6-6' }],
		['path', { d: 'm8 6-6 6 6 6' }]
	],
	link: [
		['path', { d: 'm11 6 1.5-1.5a5 5 0 0 1 8.415 3.51A5 5 0 0 1 19.5 11.5L18 13' }],
		['path', { d: 'm13 18-1.5 1.5a5 5 0 0 1-8.415-3.51A5 5 0 0 1 4.5 12.5L6 11' }],
		['path', { d: 'm9 15 6-6' }]
	],
	plus: [
		['path', { d: 'M5 12h14' }],
		['path', { d: 'M12 5v14' }]
	],
	'grip-vertical': [
		['circle', { cx: '9', cy: '12', r: '1' }],
		['circle', { cx: '9', cy: '5', r: '1' }],
		['circle', { cx: '9', cy: '19', r: '1' }],
		['circle', { cx: '15', cy: '12', r: '1' }],
		['circle', { cx: '15', cy: '5', r: '1' }],
		['circle', { cx: '15', cy: '19', r: '1' }]
	],
	'align-left': [
		['path', { d: 'M21 5H3' }],
		['path', { d: 'M15 12H3' }],
		['path', { d: 'M17 19H3' }]
	],
	'align-center': [
		['path', { d: 'M21 5H3' }],
		['path', { d: 'M17 12H7' }],
		['path', { d: 'M19 19H5' }]
	],
	'align-right': [
		['path', { d: 'M21 5H3' }],
		['path', { d: 'M21 12H9' }],
		['path', { d: 'M21 19H7' }]
	],
	trash: [
		['path', { d: 'M10 11v6' }],
		['path', { d: 'M14 11v6' }],
		['path', { d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6' }],
		['path', { d: 'M3 6h18' }],
		['path', { d: 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' }]
	],
	'chevron-down': [['path', { d: 'm6 9 6 6 6-6' }]],
	search: [
		['path', { d: 'm21 21-4.34-4.34' }],
		['circle', { cx: '11', cy: '11', r: '8' }]
	],
	x: [
		['path', { d: 'M18 6 6 18' }],
		['path', { d: 'm6 6 12 12' }]
	],
	copy: [
		['rect', { width: '14', height: '14', x: '8', y: '8', rx: '2', ry: '2' }],
		['path', { d: 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2' }]
	],
	captions: [
		['rect', { width: '18', height: '14', x: '3', y: '5', rx: '2', ry: '2' }],
		['path', { d: 'M7 15h4m4 0h2M7 11h2m4 0h4' }]
	],
	check: [['path', { d: 'M20 6 9 17l-5-5' }]]
} satisfies Record<string, IconNode>;

export type EditorIconName = keyof typeof ICONS;

/** Node data of one icon, for Svelte markup. */
export function editorIconNode(name: EditorIconName): IconNode {
	return ICONS[name];
}

/** One Lucide icon as an SVG string for a Crepe config. */
export function editorIcon(name: EditorIconName): string {
	const children = (ICONS[name] as IconNode)
		.map(
			([tag, attributes]) =>
				`<${tag} ${Object.entries(attributes)
					.map(([key, value]) => `${key}="${value}"`)
					.join(' ')}/>`
		)
		.join('');
	return `<svg class="mdsh-icon" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${children}</svg>`;
}

function headingLabel(level: number): string {
	// Crepe searches the label text. Keep both aliases in each translated label.
	return `${t('editor.heading', { n: level })} (/h${level}, /t${level})`;
}

export function blockEditLabels() {
	return {
		handleAddIcon: editorIcon('plus'),
		handleDragIcon: editorIcon('grip-vertical'),
		textGroup: {
			label: t('editor.text'),
			text: { label: t('editor.text'), icon: editorIcon('type') },
			h1: { label: headingLabel(1), icon: editorIcon('heading-1') },
			h2: { label: headingLabel(2), icon: editorIcon('heading-2') },
			h3: { label: headingLabel(3), icon: editorIcon('heading-3') },
			h4: { label: headingLabel(4), icon: editorIcon('heading-4') },
			h5: { label: headingLabel(5), icon: editorIcon('heading-5') },
			h6: { label: headingLabel(6), icon: editorIcon('heading-6') },
			quote: { label: t('editor.quote'), icon: editorIcon('text-quote') },
			divider: { label: t('editor.divider'), icon: editorIcon('minus') }
		},
		listGroup: {
			label: t('editor.lists'),
			bulletList: { label: t('editor.bulletList'), icon: editorIcon('list') },
			orderedList: { label: t('editor.orderedList'), icon: editorIcon('list-ordered') },
			taskList: { label: t('editor.taskList'), icon: editorIcon('list-checks') }
		},
		advancedGroup: {
			label: t('editor.advanced'),
			image: { label: t('editor.image'), icon: editorIcon('image') },
			codeBlock: { label: t('editor.codeBlock'), icon: editorIcon('code-xml') },
			table: { label: t('editor.table'), icon: editorIcon('table') },
			math: { label: t('editor.math'), icon: editorIcon('sigma') }
		}
	};
}

export function toolbarLabels() {
	return {
		boldIcon: editorIcon('bold'),
		italicIcon: editorIcon('italic'),
		strikethroughIcon: editorIcon('strikethrough'),
		codeIcon: editorIcon('code'),
		latexIcon: editorIcon('sigma'),
		linkIcon: editorIcon('link'),
		boldLabel: t('editor.bold'),
		italicLabel: t('editor.italic'),
		codeLabel: t('editor.codeBlock'),
		linkLabel: t('editor.link'),
		strikethroughLabel: t('editor.strikethrough'),
		latexLabel: t('editor.math')
	};
}

/** Lucide icons for the table controls of the Crepe table feature. */
export function tableIcons() {
	return {
		addRowIcon: editorIcon('plus'),
		addColIcon: editorIcon('plus'),
		deleteRowIcon: editorIcon('trash'),
		deleteColIcon: editorIcon('trash'),
		alignLeftIcon: editorIcon('align-left'),
		alignCenterIcon: editorIcon('align-center'),
		alignRightIcon: editorIcon('align-right'),
		colDragHandleIcon: editorIcon('grip-vertical'),
		rowDragHandleIcon: editorIcon('grip-vertical')
	};
}

/**
 * Syntax colors of CodeMirror's default highlight style, mapped to the theme
 * Syn tokens (`--syntax-*`). Edit mode code blocks, Source mode and code files
 * share this map. Plain identifiers, punctuation and operators keep the text
 * color (Ink), so they stay legible in Paper and Graphite.
 */
const SYNTAX_COLORS: Record<string, string> = {
	'#404740': 'var(--syntax-comment)',
	'#940': 'var(--syntax-comment)',
	'#708': 'var(--syntax-keyword)',
	'#219': 'var(--syntax-number)',
	'#164': 'var(--syntax-number)',
	'#a11': 'var(--syntax-string)',
	'#e40': 'var(--syntax-string)',
	'#00f': 'var(--syntax-title)',
	'#167': 'var(--syntax-title)',
	'#085': 'var(--syntax-name)',
	'#256': 'var(--syntax-name)',
	'#00c': 'var(--syntax-name)',
	'#30a': 'var(--color-ink)',
	'#f00': 'var(--color-danger)'
};

interface HighlightSpecLike {
	color?: unknown;
	fontWeight?: unknown;
	textDecoration?: unknown;
	[key: string]: unknown;
}

/**
 * Give each spec of `defaultHighlightStyle` a theme color. Pass the result to
 * `HighlightStyle.define`. A heading (bold and underlined in the default style)
 * gets the title color and weight 600 without the underline; a link gets the
 * string color.
 */
export function themedHighlightSpecs<S extends HighlightSpecLike>(specs: readonly S[]): S[] {
	return specs.map((spec) => {
		if (typeof spec.color === 'string') {
			return { ...spec, color: SYNTAX_COLORS[spec.color] ?? 'var(--color-ink)' };
		}
		if (spec.fontWeight === 'bold' && spec.textDecoration === 'underline') {
			return {
				...spec,
				color: 'var(--syntax-title)',
				textDecoration: 'none',
				fontWeight: '600'
			};
		}
		if (spec.textDecoration === 'underline' && spec.fontWeight === undefined) {
			return { ...spec, color: 'var(--syntax-string)' };
		}
		return spec;
	});
}

/** Lucide icons for the code block header and the language picker. */
export function codeBlockIcons() {
	return {
		expandIcon: editorIcon('chevron-down'),
		searchIcon: editorIcon('search'),
		clearSearchIcon: editorIcon('x'),
		copyIcon: editorIcon('copy')
	};
}
