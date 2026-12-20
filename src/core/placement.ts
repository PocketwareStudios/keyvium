// Where the two desktops are next to each other, and the pointer going from one to the other.
//
// Everything is in one shared space: the Mac's display coordinates. `place` is where the top-left corner
// of the Ubuntu desktop is in it. A desktop is a group of screens that moves as one. The pointer goes
// over only where a screen of one touches a screen of the other, and comes out at the same spot.
// Used by the Mac app, the agent, and (compiled) the Ubuntu window, so all three agree.
import { contains, screenAt, type Edge, type Point, type Rect } from './screens.ts';

const EDGES: Edge[] = ['left', 'right', 'top', 'bottom'];
/** Placed screens share at least this much of an edge (or half of the shorter one). */
const MIN_TOUCH = 100;

export function shift(screens: Rect[], by: Point): Rect[] {
	return screens.map(({ x, y, width, height }) => ({ x: x + by.x, y: y + by.y, width, height }));
}

export function bounds(screens: Rect[]): Rect {
	if (!screens.length) return { x: 0, y: 0, width: 0, height: 0 };
	const x = Math.min(...screens.map((s) => s.x));
	const y = Math.min(...screens.map((s) => s.y));
	return {
		x,
		y,
		width: Math.max(...screens.map((s) => s.x + s.width)) - x,
		height: Math.max(...screens.map((s) => s.y + s.height)) - y
	};
}

/** The screens with their desktop's top-left corner at 0, 0. */
export function normalized(screens: Rect[]): Rect[] {
	const b = bounds(screens);
	return shift(screens, { x: -b.x, y: -b.y });
}

const overlap = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export interface Seam {
	from: Point;
	to: Point;
}

/** The stretches of edge the two desktops share: where the pointer goes over. */
export function seams(a: Rect[], b: Rect[]): Seam[] {
	const found: Seam[] = [];
	for (const s of a) {
		for (const t of b) {
			const x = s.x + s.width === t.x ? t.x : t.x + t.width === s.x ? s.x : undefined;
			const y = s.y + s.height === t.y ? t.y : t.y + t.height === s.y ? s.y : undefined;
			const [x0, x1] = [Math.max(s.x, t.x), Math.min(s.x + s.width, t.x + t.width)];
			const [y0, y1] = [Math.max(s.y, t.y), Math.min(s.y + s.height, t.y + t.height)];
			if (x !== undefined && y1 > y0) found.push({ from: { x, y: y0 }, to: { x, y: y1 } });
			if (y !== undefined && x1 > x0) found.push({ from: { x: x0, y }, to: { x: x1, y } });
		}
	}
	return found;
}

/**
 * The position for `moving` nearest to `want` where it touches `fixed` without covering it. Within
 * `magnet` pixels of lined-up tops, bottoms, sides or centres, it lines up.
 */
export function arrange(fixed: Rect[], moving: Rect[], want: Point, magnet = 0): Point {
	if (!fixed.length || !moving.length) return want;
	const pairs = fixed.flatMap((f) => moving.map((m) => ({ f, m })));
	// Along the edge, per axis: at `want`, lined up, or just clear of another screen.
	const slides = (axis: 'x' | 'y', size: 'width' | 'height') => {
		const aligned = pairs.flatMap(({ f, m }) => [f[axis] - m[axis], f[axis] + f[size] - m[axis] - m[size], f[axis] + (f[size] - m[size]) / 2 - m[axis]]);
		const near = aligned.filter((v) => Math.abs(v - want[axis]) < magnet).sort((a, b) => Math.abs(a - want[axis]) - Math.abs(b - want[axis]))[0];
		const clear = pairs.flatMap(({ f, m }) => [f[axis] - m[axis] - m[size], f[axis] + f[size] - m[axis]]);
		return [near ?? want[axis], ...clear];
	};
	const slideX = slides('x', 'width');
	const slideY = slides('y', 'height');
	let best: Point | undefined;
	let bestDistance = Infinity;
	const consider = (x: number, y: number) => {
		const p = { x: Math.round(x), y: Math.round(y) };
		const d = Math.hypot(p.x - want.x, p.y - want.y);
		if (d >= bestDistance) return;
		const placed = shift(moving, p);
		if (fixed.some((f) => placed.some((m) => overlap(f, m)))) return;
		best = p;
		bestDistance = d;
	};
	for (const { f, m } of pairs) {
		// Keeps enough of the edge shared.
		const touchY = Math.min(MIN_TOUCH, f.height / 2, m.height / 2);
		const touchX = Math.min(MIN_TOUCH, f.width / 2, m.width / 2);
		for (const v of slideY) {
			const y = clamp(v, f.y - m.y - m.height + touchY, f.y + f.height - m.y - touchY);
			consider(f.x - m.x - m.width, y);
			consider(f.x + f.width - m.x, y);
		}
		for (const v of slideX) {
			const x = clamp(v, f.x - m.x - m.width + touchX, f.x + f.width - m.x - touchX);
			consider(x, f.y - m.y - m.height);
			consider(x, f.y + f.height - m.y);
		}
	}
	return best ?? want;
}

/** Centred on a side of `fixed`: the placement before anything was dragged. */
export function beside(fixed: Rect[], moving: Rect[], side: Edge): Point {
	const f = bounds(fixed);
	const m = bounds(moving);
	const x = side === 'left' ? f.x - m.width : side === 'right' ? f.x + f.width : f.x + (f.width - m.width) / 2;
	const y = side === 'top' ? f.y - m.height : side === 'bottom' ? f.y + f.height : f.y + (f.height - m.height) / 2;
	return arrange(fixed, moving, { x: x - m.x, y: y - m.y });
}

function step(p: Point, e: Edge, by = 1): Point {
	return { x: p.x + (e === 'left' ? -by : e === 'right' ? by : 0), y: p.y + (e === 'top' ? -by : e === 'bottom' ? by : 0) };
}

/** The edges where p, on the side of its own screen, faces a screen of the other desktop. */
export function facing(here: Rect[], there: Rect[], p: Point): Edge[] {
	const s = screenAt(here, p);
	if (!s) return [];
	const touching = {
		left: p.x <= s.x,
		right: p.x >= s.x + s.width - 1,
		top: p.y <= s.y,
		bottom: p.y >= s.y + s.height - 1
	};
	return EDGES.filter((e) => touching[e] && !screenAt(here, step(p, e)) && !!screenAt(there, step(p, e)));
}

/** Where the pointer comes out: a pixel past the edge, so it takes a push to go back. */
export function comeOut(p: Point, e: Edge): Point {
	return step(p, e, 2);
}

export interface Moved {
	/** Where it is on `here`. */
	point: Point;
	/** It goes over to the other desktop, to this point. */
	cross?: Point;
}

/** Moves a pointer by dx, dy over `here`'s screens: stopped at their edges, or over to `there`. */
export function move(here: Rect[], there: Rect[], from: Point, dx: number, dy: number): Moved {
	const target = { x: from.x + dx, y: from.y + dy };
	if (screenAt(here, target)) return { point: target };
	const s = screenAt(here, from) ?? here[0];
	if (!s) return { point: from };
	const point = { x: clamp(target.x, s.x, s.x + s.width - 1), y: clamp(target.y, s.y, s.y + s.height - 1) };
	const pushed = { left: target.x < s.x, right: target.x > s.x + s.width - 1, top: target.y < s.y, bottom: target.y > s.y + s.height - 1 };
	const edge = facing(here, there, point).find((e) => pushed[e]);
	return edge ? { point, cross: comeOut(point, edge) } : { point };
}

/** p, or the nearest point on a screen (the other side's idea of the screens may be a moment old). */
export function onScreen(screens: Rect[], p: Point): Point {
	if (!screens.length || screens.some((s) => contains(s, p))) return p;
	const points = screens.map((s) => ({ x: clamp(p.x, s.x, s.x + s.width - 1), y: clamp(p.y, s.y, s.y + s.height - 1) }));
	return points.sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
}

/** Screens from a message or a settings file: the valid ones. */
export function rectsIn(x: unknown): Rect[] {
	if (!Array.isArray(x)) return [];
	const ok = (v: unknown, max: number) => typeof v === 'number' && Math.abs(v) < max;
	return x
		.slice(0, 16)
		.filter((r) => r && ok(r.x, 1e5) && ok(r.y, 1e5) && ok(r.width, 1e5) && ok(r.height, 1e5) && r.width >= 100 && r.height >= 100)
		.map((r) => ({ x: r.x, y: r.y, width: r.width, height: r.height }));
}

export function pointIn(x: unknown): Point | undefined {
	const p = x as Point;
	return p && Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) < 1e6 && Math.abs(p.y) < 1e6 ? { x: p.x, y: p.y } : undefined;
}
