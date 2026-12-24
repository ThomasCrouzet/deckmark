/** `rules` is a file that the user selected as a deck and that names no tool. */
export type DeckFormat = 'marp' | 'reveal' | 'slidev' | 'rules';

/** Source features that the version 1 presentation format cannot hold. */
export type DeckLossCode =
	| 'theme'
	| 'style'
	| 'script'
	| 'class'
	| 'layout'
	| 'animation'
	| 'background'
	| 'image'
	| 'asset-path'
	| 'attributes'
	| 'code-highlight'
	| 'component'
	| 'include'
	| 'hidden'
	| 'vertical'
	| 'paginate'
	| 'separator'
	| 'config'
	| 'overflow';

export interface DeckLoss {
	code: DeckLossCode;
	count: number;
	details: string[];
}

export interface DeckConversion {
	markdown: string;
	slides: number;
	/** Slides that received presenter notes. */
	notes: number;
	losses: DeckLoss[];
}

export interface DeckReportEntry extends Omit<DeckConversion, 'markdown'> {
	path: string;
	/** Document that holds the unchanged source text. */
	original: string;
	format: DeckFormat;
}

export type DeckRefusalReason = 'slides' | 'capacity' | 'invalid';

export interface DeckImportReport {
	decks: DeckReportEntry[];
	refused: Array<{ path: string; reason: DeckRefusalReason }>;
}
