// Moving a pointer we own over a set of screens: used by whichever side receives relative motion and
// has to know where the pointer is (the Mac when the iMac is authoritative, and the agent, which
// drives GNOME's pointer itself once it grabs the real mouse).
import { alongEdge, outerEdgeAt, screenAt, type Edge, type Point, type Rect } from './screens.ts';

export interface Moved {
	point: Point;
	/** The move pushed past this outer edge of the desktop (the point stays on the edge). */
	pushed?: Edge;
	/** Where along that edge, 0..1 (see alongEdge). */
	at?: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Moves `from` by dx, dy. Into another screen if the target is on one; otherwise it stops at the side
 * of the current screen, and if that side is an outer edge of the desktop, reports it as pushed.
 */
export function moveWithin(screens: Rect[], from: Point, dx: number, dy: number): Moved {
	const target = { x: from.x + dx, y: from.y + dy };
	if (screenAt(screens, target)) return { point: target };
	const s = screenAt(screens, from) ?? screens[0];
	if (!s) return { point: from };
	const point = { x: clamp(target.x, s.x, s.x + s.width - 1), y: clamp(target.y, s.y, s.y + s.height - 1) };
	const over: Edge[] = [];
	if (target.x < s.x) over.push('left');
	if (target.x > s.x + s.width - 1) over.push('right');
	if (target.y < s.y) over.push('top');
	if (target.y > s.y + s.height - 1) over.push('bottom');
	const edge = outerEdgeAt(screens, point);
	// Only an outer edge counts (another screen may continue past this side elsewhere along it).
	for (const e of over) {
		if (edge === e || (outerEdgeAt([s], point) === e && !screenAt(screens, step(point, e)))) {
			return { point, pushed: e, at: alongEdge(s, e, point) };
		}
	}
	return { point };
}

function step(p: Point, e: Edge): Point {
	return { x: p.x + (e === 'left' ? -1 : e === 'right' ? 1 : 0), y: p.y + (e === 'top' ? -1 : e === 'bottom' ? 1 : 0) };
}

/** The point on `edge` of the desktop at `at` (0..1) along it: on the screen that has that outer edge there. */
export function pointOnEdge(screens: Rect[], edge: Edge, at: number): Point {
	// The screens whose side `edge` is outermost in that direction.
	const extreme =
		edge === 'left' ? Math.min(...screens.map((s) => s.x)) :
		edge === 'right' ? Math.max(...screens.map((s) => s.x + s.width - 1)) :
		edge === 'top' ? Math.min(...screens.map((s) => s.y)) :
		Math.max(...screens.map((s) => s.y + s.height - 1));
	const candidates = screens.filter((s) =>
		edge === 'left' ? s.x === extreme : edge === 'right' ? s.x + s.width - 1 === extreme : edge === 'top' ? s.y === extreme : s.y + s.height - 1 === extreme
	);
	const s = candidates[0] ?? screens[0];
	const t = clamp(at, 0, 1);
	switch (edge) {
		case 'left':
			return { x: s.x, y: s.y + t * (s.height - 1) };
		case 'right':
			return { x: s.x + s.width - 1, y: s.y + t * (s.height - 1) };
		case 'top':
			return { x: s.x + t * (s.width - 1), y: s.y };
		case 'bottom':
			return { x: s.x + t * (s.width - 1), y: s.y + s.height - 1 };
	}
}

export const OPPOSITE: Record<Edge, Edge> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };

/** Pushing towards `edge`? */
export function pushes(edge: Edge, dx: number, dy: number): boolean {
	return edge === 'left' ? dx < 0 : edge === 'right' ? dx > 0 : edge === 'top' ? dy < 0 : dy > 0;
}
