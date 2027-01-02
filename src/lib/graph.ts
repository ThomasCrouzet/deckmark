// §2.9 - Graph of links between files (pure, testable logic).
//
// Nodes = library documents; edges = wiki-links `[[Target]]` resolved to an existing
// file. IN-HOUSE force-directed layout (simplified Fruchterman-Reingold) - no
// graph library (d3/cytoscape would blow up the bundle budget). Deterministic:
// initial positions on a circle (indexed), no Math.random - same input ⇒ same
// rendering (testable, and reproducible between openings).

export interface GraphNode {
	id: string;
	label: string;
}
export interface GraphEdge {
	source: string;
	target: string;
}
export interface GraphData {
	nodes: GraphNode[];
	edges: GraphEdge[];
}

/**
 * Builds the graph from the files + the wiki-link resolvers.
 * - `getTargets(id)`: the file's outgoing `[[…]]` targets.
 * - `resolve(target)`: id of the targeted file, or null if not found.
 * Self-loops and duplicate edges are eliminated; only edges between existing
 * nodes are kept.
 */
export function buildGraph(
	files: ReadonlyArray<{ id: string; label: string }>,
	getTargets: (id: string) => string[],
	resolve: (target: string) => string | null
): GraphData {
	const nodes: GraphNode[] = files.map((f) => ({ id: f.id, label: f.label }));
	const ids = new Set(nodes.map((n) => n.id));
	const seen = new Set<string>();
	const edges: GraphEdge[] = [];
	for (const f of files) {
		for (const target of getTargets(f.id)) {
			const toId = resolve(target);
			if (!toId || toId === f.id || !ids.has(toId)) continue;
			// Undirected dedup: a single edge between two nodes.
			const key = f.id < toId ? `${f.id}|${toId}` : `${toId}|${f.id}`;
			if (seen.has(key)) continue;
			seen.add(key);
			edges.push({ source: f.id, target: toId });
		}
	}
	return { nodes, edges };
}

export interface PositionedNode extends GraphNode {
	x: number;
	y: number;
}

export interface LayoutOptions {
	width: number;
	height: number;
	iterations?: number;
}

/** Largest graph that the ring layout draws. */
export const SMALL_GRAPH = 10;

/** Node indexes in link order, so that linked nodes are often neighbors. */
function linkOrder(data: GraphData): number[] {
	const index = new Map(data.nodes.map((node, i) => [node.id, i]));
	const links: number[][] = data.nodes.map(() => []);
	for (const edge of data.edges) {
		const source = index.get(edge.source);
		const target = index.get(edge.target);
		if (source === undefined || target === undefined) continue;
		links[source]!.push(target);
		links[target]!.push(source);
	}
	const order = new Set<number>();
	const visit = (i: number) => {
		if (order.has(i)) return;
		order.add(i);
		for (const next of links[i]!) visit(next);
	};
	// The sort is stable: equal nodes keep the order of the library.
	[...links.keys()].sort((a, b) => links[b]!.length - links[a]!.length).forEach(visit);
	return [...order];
}

/**
 * Puts the nodes of a small graph on an ellipse, centered in the frame. No
 * three points of an ellipse are on one line, so a link cannot cross a third
 * node and read as two links.
 */
function ringLayout(data: GraphData, width: number, height: number): PositionedNode[] {
	const n = data.nodes.length;
	// The ellipse grows with the node count.
	const grow = Math.max(0, n - 3) / (SMALL_GRAPH - 3);
	const rx = n > 1 ? width * (0.18 + 0.11 * grow) : 0;
	const ry = n > 2 ? height * (0.21 + 0.16 * grow) : 0;
	// Two nodes are side by side.
	const start = n === 2 ? Math.PI : -Math.PI / 2;
	const points = data.nodes.map((node) => ({ ...node, x: 0, y: 0 }));
	linkOrder(data).forEach((node, i) => {
		const angle = start + (2 * Math.PI * i) / n;
		points[node]!.x = Math.cos(angle) * rx;
		points[node]!.y = Math.sin(angle) * ry;
	});
	// An odd count is not symmetrical. Center the drawn bounds.
	for (const [axis, size] of [
		['x', width],
		['y', height]
	] as const) {
		const values = points.map((point) => point[axis]);
		const shift = size / 2 - (Math.min(...values) + Math.max(...values)) / 2;
		for (const point of points) point[axis] += shift;
	}
	return points;
}

/**
 * Computes a deterministic force-directed layout. Repulsion between all nodes +
 * attraction along edges, with linear cooling.
 * O(n² × iterations) - bounded by the app's file cap (~hundreds).
 */
function* layoutSteps(
	data: GraphData,
	opts: LayoutOptions
): Generator<PositionedNode[], PositionedNode[]> {
	const { width, height } = opts;
	const n = data.nodes.length;
	if (n === 0) return [];
	if (n <= SMALL_GRAPH) return ringLayout(data, width, height);

	const iterations = opts.iterations ?? 120;
	const area = width * height;
	const k = Math.sqrt(area / n); // ideal distance between nodes
	const cx = width / 2;
	const cy = height / 2;

	// Initial positions on a circle (deterministic, well distributed). We keep a
	// strictly positive radius even if k (ideal distance) exceeds the half-
	// dimension on a small dense graph - otherwise the circle would be inverted.
	const radius = Math.max(1, Math.min(width, height) / 2 - k);
	const pos = data.nodes.map((node, i) => {
		const angle = (2 * Math.PI * i) / n;
		return {
			...node,
			x: cx + Math.cos(angle) * radius,
			y: cy + Math.sin(angle) * radius
		};
	});

	const index = new Map(pos.map((p, i) => [p.id, i]));
	const ends: number[] = [];
	for (const edge of data.edges) {
		const source = index.get(edge.source);
		const target = index.get(edge.target);
		if (source !== undefined && target !== undefined) ends.push(source, target);
	}
	// The pair loop runs n² / 2 times per iteration. Flat number arrays and a
	// plain square root keep it free of property reads and `Math.hypot` calls.
	const xs = Float64Array.from(pos, (p) => p.x);
	const ys = Float64Array.from(pos, (p) => p.y);
	const dispX = new Float64Array(n);
	const dispY = new Float64Array(n);
	const k2 = k * k;
	let temp = Math.min(width, height) / 10;
	const cool = temp / (iterations + 1);

	for (let it = 0; it < iterations; it++) {
		dispX.fill(0);
		dispY.fill(0);

		// Repulsion (all pairs).
		for (let i = 0; i < n; i++) {
			const x = xs[i]!;
			const y = ys[i]!;
			let sumX = dispX[i]!;
			let sumY = dispY[i]!;
			for (let j = i + 1; j < n; j++) {
				let dx = x - xs[j]!;
				let dy = y - ys[j]!;
				let dist2 = dx * dx + dy * dy;
				if (dist2 < 0.0001) {
					// Overlapping nodes: push along a stable axis (index).
					dx = (i - j) * 0.1 + 0.05;
					dy = 0.05;
					dist2 = dx * dx + dy * dy;
				}
				const scale = k2 / dist2;
				const fx = dx * scale;
				const fy = dy * scale;
				sumX += fx;
				sumY += fy;
				dispX[j]! -= fx;
				dispY[j]! -= fy;
			}
			dispX[i] = sumX;
			dispY[i] = sumY;
		}

		// Attraction (along the edges).
		for (let e = 0; e < ends.length; e += 2) {
			const si = ends[e]!;
			const ti = ends[e + 1]!;
			const dx = xs[si]! - xs[ti]!;
			const dy = ys[si]! - ys[ti]!;
			const dist = Math.sqrt(dx * dx + dy * dy) || 0.01;
			const fx = (dx * dist) / k;
			const fy = (dy * dist) / k;
			dispX[si]! -= fx;
			dispY[si]! -= fy;
			dispX[ti]! += fx;
			dispY[ti]! += fy;
		}

		// Displacement bounded by the temperature + clamp within the frame.
		for (let i = 0; i < n; i++) {
			const dx = dispX[i]!;
			const dy = dispY[i]!;
			const len = Math.sqrt(dx * dx + dy * dy) || 0.01;
			const step = Math.min(len, temp) / len;
			xs[i] = Math.max(8, Math.min(width - 8, xs[i]! + dx * step));
			ys[i] = Math.max(8, Math.min(height - 8, ys[i]! + dy * step));
		}
		temp -= cool;
		// The caller may stop between iterations. It reads positions at the end.
		yield pos;
	}

	for (let i = 0; i < n; i++) {
		pos[i]!.x = xs[i]!;
		pos[i]!.y = ys[i]!;
	}
	return pos;
}

export function computeLayout(data: GraphData, opts: LayoutOptions): PositionedNode[] {
	const steps = layoutSteps(data, opts);
	let next = steps.next();
	while (!next.done) next = steps.next();
	return next.value;
}

/** Cooperative fallback: one force iteration per task, never a full UI block. */
export async function computeLayoutAsync(
	data: GraphData,
	opts: LayoutOptions,
	signal?: AbortSignal
): Promise<PositionedNode[]> {
	const steps = layoutSteps(data, opts);
	let next = steps.next();
	while (!next.done) {
		if (signal?.aborted) throw new DOMException('Graph layout cancelled', 'AbortError');
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
		if (signal?.aborted) throw new DOMException('Graph layout cancelled', 'AbortError');
		next = steps.next();
	}
	return next.value;
}
