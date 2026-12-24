import type { DeckLoss, DeckLossCode } from './types';

const MAX_DETAILS = 12;
const MAX_DETAIL_CHARS = 120;

/** Collects what a conversion could not map, with a bounded list of examples. */
export class LossLog {
	private readonly entries = new Map<DeckLossCode, { count: number; details: Set<string> }>();

	add(code: DeckLossCode, detail = ''): void {
		let entry = this.entries.get(code);
		if (!entry) this.entries.set(code, (entry = { count: 0, details: new Set() }));
		entry.count++;
		const value = detail.replace(/\s+/g, ' ').trim();
		if (value && entry.details.size < MAX_DETAILS)
			entry.details.add(
				value.length > MAX_DETAIL_CHARS ? `${value.slice(0, MAX_DETAIL_CHARS)}...` : value
			);
	}

	list(): DeckLoss[] {
		return [...this.entries].map(([code, entry]) => ({
			code,
			count: entry.count,
			details: [...entry.details]
		}));
	}
}
