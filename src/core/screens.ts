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
