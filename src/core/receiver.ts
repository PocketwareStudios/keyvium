// The Mac's side when the agent is authoritative: the pointer arrives over the edge facing the agent,
// the agent's relative motion drives the Mac's cursor, and pushing back over that edge returns it.
// Pure logic: the app turns injections into CGEvents (Sources/InputCapture/Injector.swift).
import { evdevToMac } from './keys.ts';
import { OPPOSITE, moveWithin, pointOnEdge } from './pointer.ts';
import type { AgentInput } from './protocol.ts';
import type { Edge, Point, Screen } from './screens.ts';

export type Injection =
	| { kind: 'move'; x: number; y: number }
	| { kind: 'button'; button: number; down: boolean }
	| { kind: 'scroll'; dy: number; dx: number } // 1/120 notches, positive = up / right
	| { kind: 'key'; code: number; down: boolean; held?: boolean }; // macOS key code; held: still down (keeps the Mac's repeat going)

export interface ReceiveResult {
	inject: Injection[];
	/** The pointer went back to the agent, at this spot (0..1) along the edge. */
	back?: number;
}

export class Receiver {
	screens: Screen[] = [];
	/** Where the agent's screen is, seen from the Mac. */
	side: Edge = 'right';
	cmdAsCtrl = true;

	active = false;
	pos: Point = { x: 0, y: 0 };
	private keys = new Set<number>();
	private buttons = new Set<number>();

	/** The pointer arrives from the agent at `at` along the edge facing it. */
	cross(at: number): Injection[] {
		if (!this.screens.length) return [];
		const p = pointOnEdge(this.screens, this.side, at);
		// One pixel inside, so the first move back towards the agent is what returns it.
		const inward = OPPOSITE[this.side];
		this.pos = {
			x: p.x + (inward === 'right' ? 1 : inward === 'left' ? -1 : 0),
			y: p.y + (inward === 'bottom' ? 1 : inward === 'top' ? -1 : 0)
		};
		this.active = true;
		return [{ kind: 'move', ...this.pos }];
	}

	handle(events: AgentInput[]): ReceiveResult {
		const inject: Injection[] = [];
		if (!this.active) return { inject };
		for (const ev of events) {
			switch (ev[0]) {
				case 'r': {
					const moved = moveWithin(this.screens, this.pos, ev[1], ev[2]);
					this.pos = moved.point;
					inject.push({ kind: 'move', ...this.pos });
					if (moved.pushed === this.side && !this.buttons.size) {
						inject.push(...this.release());
						return { inject, back: moved.at ?? 0.5 };
					}
					break;
				}
				case 'b': {
					const down = ev[2] === 1;
					if (down) this.buttons.add(ev[1]);
					else if (!this.buttons.delete(ev[1])) break;
					inject.push({ kind: 'button', button: ev[1], down });
					break;
				}
				case 'w':
					inject.push({ kind: 'scroll', dy: ev[1], dx: ev[2] });
					break;
				case 'k': {
					const code = evdevToMac(ev[1], this.cmdAsCtrl);
					if (code === undefined) break;
					if (ev[2] === 2) {
						if (this.keys.has(code)) inject.push({ kind: 'key', code, down: true, held: true });
						break;
					}
					const down = ev[2] === 1;
					if (down) {
						if (this.keys.has(code)) break;
						this.keys.add(code);
					} else if (!this.keys.delete(code)) break;
					inject.push({ kind: 'key', code, down });
					break;
				}
			}
		}
		return { inject };
	}

	/** Lets go of everything still down here, and stops receiving. */
	release(): Injection[] {
		const inject: Injection[] = [];
		for (const button of this.buttons) inject.push({ kind: 'button', button, down: false });
		for (const code of this.keys) inject.push({ kind: 'key', code, down: false });
		this.buttons.clear();
		this.keys.clear();
		this.active = false;
		return inject;
	}
}
