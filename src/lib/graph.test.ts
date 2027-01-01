import { describe, it, expect } from 'vitest';
import { buildGraph, computeLayout } from './graph';

const files = [
	{ id: 'a', label: 'Alpha' },
	{ id: 'b', label: 'Beta' },
	{ id: 'c', label: 'Gamma' }
];

describe('buildGraph', () => {
	it('converts wiki links to edges', () => {
		const targets: Record<string, string[]> = { a: ['Beta'], b: ['Gamma'], c: [] };
		const resolve = (t: string) => ({ Alpha: 'a', Beta: 'b', Gamma: 'c' })[t] ?? null;
		const g = buildGraph(files, (id) => targets[id] ?? [], resolve);
		expect(g.edges).toEqual([
			{ source: 'a', target: 'b' },
			{ source: 'b', target: 'c' }
		]);
	});

	it('ignores self-loops and unresolved or external targets', () => {
		const targets: Record<string, string[]> = { a: ['Alpha', 'Inconnu', 'Beta'], b: [], c: [] };
		const resolve = (t: string) => ({ Alpha: 'a', Beta: 'b' })[t] ?? null;
		const g = buildGraph(files, (id) => targets[id] ?? [], resolve);
		expect(g.edges).toEqual([{ source: 'a', target: 'b' }]); // pas a→a, pas Inconnu
	});

	it('removes duplicate bidirectional edges', () => {
		const targets: Record<string, string[]> = { a: ['Beta'], b: ['Alpha'], c: [] };
		const resolve = (t: string) => ({ Alpha: 'a', Beta: 'b' })[t] ?? null;
		const g = buildGraph(files, (id) => targets[id] ?? [], resolve);
		expect(g.edges).toHaveLength(1); // a↔b compté une seule fois
	});
});

describe('computeLayout', () => {
	const data = buildGraph(
		files,
		(id) => (id === 'a' ? ['Beta'] : []),
		(t) => (t === 'Beta' ? 'b' : null)
	);

	it('positions each node', () => {
		const pos = computeLayout(data, { width: 400, height: 300, iterations: 20 });
		expect(pos).toHaveLength(3);
		expect(pos.map((p) => p.id).sort()).toEqual(['a', 'b', 'c']);
	});

	it('keeps positions in the frame', () => {
		const pos = computeLayout(data, { width: 400, height: 300, iterations: 50 });
		for (const p of pos) {
			expect(p.x).toBeGreaterThanOrEqual(8);
			expect(p.x).toBeLessThanOrEqual(392);
			expect(p.y).toBeGreaterThanOrEqual(8);
			expect(p.y).toBeLessThanOrEqual(292);
		}
	});

	it('returns the same positions for the same input', () => {
		const a = computeLayout(data, { width: 400, height: 300, iterations: 30 });
		const b = computeLayout(data, { width: 400, height: 300, iterations: 30 });
		expect(a).toEqual(b);
	});
});

// Issue #1051. A link that crosses an unrelated node reads as two links.
describe('computeLayout of a small graph', () => {
	const size = { width: 900, height: 620, iterations: 120 };
	/** Deterministic pseudo-random values, so a failure is repeatable. */
	function random(seed: number) {
		let state = seed;
		return () => (state = (state * 48271) % 2147483647) / 2147483647;
	}
	function graphs() {
		const list = [];
		for (let n = 3; n <= 10; n += 1) {
			const ids = Array.from({ length: n }, (_, i) => `n${i}`);
			const all = ids.flatMap((a, i) => ids.slice(i + 1).map((b) => ({ source: a, target: b })));
			const nodes = ids.map((id) => ({ id, label: id }));
			const path = all.filter((e) => Number(e.target.slice(1)) === Number(e.source.slice(1)) + 1);
			const star = all.filter((e) => e.source === 'n0');
			for (const edges of [[], all, path, star]) list.push({ nodes, edges });
			const next = random(n * 7919);
			for (let sample = 0; sample < 60; sample += 1) {
				const density = next();
				list.push({ nodes, edges: all.filter(() => next() < density) });
			}
		}
		return list;
	}
	/** Distance from a point to a segment. */
	function distance(
		p: { x: number; y: number },
		a: { x: number; y: number },
		b: { x: number; y: number }
	) {
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
		return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
	}

	it('draws no link through an unrelated node', () => {
		for (const data of graphs()) {
			const positions = computeLayout(data, size);
			const at = new Map(positions.map((p) => [p.id, p]));
			for (const edge of data.edges) {
				for (const node of positions) {
					if (node.id === edge.source || node.id === edge.target) continue;
					// A dot has a radius of 9 at most.
					expect(
						distance(node, at.get(edge.source)!, at.get(edge.target)!),
						`${JSON.stringify(data.edges)} crosses ${node.id}`
					).toBeGreaterThan(24);
				}
			}
		}
	});

	it('centers the nodes, keeps room for the labels and is deterministic', () => {
		for (const data of graphs()) {
			const positions = computeLayout(data, size);
			expect(computeLayout(data, size)).toEqual(positions);
			const xs = positions.map((p) => p.x);
			const ys = positions.map((p) => p.y);
			expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(size.width / 2, 5);
			expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(size.height / 2, 5);
			// A label of 24 characters is about 165 wide and 16 high. It goes
			// away from the center.
			const boxes = positions.map((p) => {
				const left = p.x < size.width / 2 - 1;
				return { x: left ? p.x - 180 : p.x + 15, y: p.y - 8, w: 165, h: 16 };
			});
			for (const [i, a] of boxes.entries()) {
				expect(a.x).toBeGreaterThanOrEqual(0);
				expect(a.x + a.w).toBeLessThanOrEqual(size.width);
				for (const [j, b] of boxes.entries()) {
					if (j <= i) continue;
					const apart =
						a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
					expect(apart, `labels ${i} and ${j} of ${data.nodes.length}`).toBe(true);
				}
			}
		}
	});
});
