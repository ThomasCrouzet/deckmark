import type { DeckFormat, DeckLossCode, DeckRefusalReason } from '../../deck-import/types';

export type DeckImportMessageKey =
	| 'title'
	| 'intro'
	| 'slides'
	| 'notes'
	| 'original'
	| 'unmapped'
	| 'refused'
	| 'more'
	| `format.${DeckFormat}`
	| `loss.${DeckLossCode}`
	| `reason.${DeckRefusalReason}`;

export const deckImportEn: Record<DeckImportMessageKey, string> = {
	title: 'Slide deck report',
	intro: 'Each deck is now a DeckMark presentation. The unchanged source stays beside it.',
	slides: '{format}: {n} {n|slide|slides}',
	notes: '{n} {n|slide|slides} with presenter notes',
	original: 'Original: {path}',
	unmapped: 'Not converted: {n} {n|type|types} of element',
	refused: 'Kept as notes',
	more: '{n} more {n|deck|decks}',
	'format.marp': 'Marp',
	'format.reveal': 'reveal.js',
	'format.slidev': 'Slidev',
	'format.rules': 'Markdown',
	'loss.theme': 'Theme',
	'loss.style': 'Custom CSS',
	'loss.script': 'Scripts',
	'loss.class': 'CSS classes',
	'loss.layout': 'Layouts',
	'loss.animation': 'Animations and transitions',
	'loss.background': 'Colors and backgrounds',
	'loss.image': 'Image size and filter options',
	'loss.asset-path': 'Paths from the public folder',
	'loss.attributes': 'Element attributes',
	'loss.code-highlight': 'Line highlights in code',
	'loss.component': 'Components',
	'loss.include': 'Included files',
	'loss.hidden': 'Hidden slides, now visible',
	'loss.vertical': 'Vertical slides, now in sequence',
	'loss.paginate': 'Page numbers',
	'loss.separator': 'Slide separator patterns',
	'loss.config': 'Deck settings',
	'loss.overflow': 'Slides with more text than space',
	'reason.slides': 'more than 1,000 slides',
	'reason.capacity': 'no room in the project for the deck and its original',
	'reason.invalid': 'the content does not fit the presentation format'
};
