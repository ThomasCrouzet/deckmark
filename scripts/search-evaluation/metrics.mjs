// Relevance and latency figures. Each figure is a plain mean over queries.

/** Rounds a figure for a stable and readable report. */
export const round = (value, digits = 3) => Number(value.toFixed(digits));

/** Scores one ranked list against the expected documents. */
export function scoreQuery(ranked, relevant) {
	const expected = new Set(relevant);
	const found = (limit) => ranked.slice(0, limit).filter((path) => expected.has(path)).length;
	const first = ranked.slice(0, 10).findIndex((path) => expected.has(path));
	return {
		p1: found(1),
		p3: found(3) / 3,
		recall10: found(10) / expected.size,
		mrr10: first === -1 ? 0 : 1 / (first + 1)
	};
}

/** The best values that any ranking can reach for these queries. */
export function ceiling(queries) {
	return mean(queries.map((query) => scoreQuery(query.relevant, query.relevant)));
}

export function mean(scores) {
	const result = { queries: scores.length };
	for (const key of ['p1', 'p3', 'recall10', 'mrr10'])
		result[key] = round(scores.reduce((sum, score) => sum + score[key], 0) / scores.length);
	return result;
}

/** Nearest-rank percentile. */
export function percentile(samples, fraction) {
	const sorted = [...samples].sort((left, right) => left - right);
	return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
}
