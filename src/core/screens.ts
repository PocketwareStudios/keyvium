// Screens and edges, in global display coordinates: origin at the top-left of the main display,
// y grows downwards (the coordinates CGEvent locations and CGDisplayBounds use).

export interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface Screen extends Rect {
	id: number;
	name: string;
	main: boolean;
}

export interface Point {
	x: number;
	y: number;
}

export type Edge = 'left' | 'right' | 'top' | 'bottom';

export function contains(r: Rect, p: Point): boolean {
	return p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;
}

export function screenAt<S extends Rect>(screens: S[], p: Point): S | undefined {
	return screens.find((s) => contains(s, p));
}

/**
 * The outer edge of the desktop the point is touching, if any: the side of its screen it is on
 * (within `margin` pixels), when no other screen continues past that side at the same spot.
 * An edge between two local screens is not an outer edge.
 */
export function outerEdgeAt(screens: Rect[], p: Point, margin = 0): Edge | undefined {
	const s = screenAt(screens, p);
	if (!s) return undefined;
	const right = s.x + s.width - 1;
	const bottom = s.y + s.height - 1;
	const sides: [Edge, boolean, Point][] = [
		['left', p.x <= s.x + margin, { x: s.x - 1, y: p.y }],
		['right', p.x >= right - margin, { x: right + 1, y: p.y }],
		['top', p.y <= s.y + margin, { x: p.x, y: s.y - 1 }],
		['bottom', p.y >= bottom - margin, { x: p.x, y: bottom + 1 }]
	];
	for (const [edge, touching, beyond] of sides) {
		if (touching && !screenAt(screens, beyond)) return edge;
	}
	return undefined;
}

/** Position along an edge, 0 at the top/left end, 1 at the bottom/right end: where to enter the next computer. */
export function alongEdge(s: Rect, edge: Edge, p: Point): number {
	const t = edge === 'left' || edge === 'right' ? (p.y - s.y) / (s.height - 1) : (p.x - s.x) / (s.width - 1);
	return Math.min(1, Math.max(0, t));
}
