// Decides where the pointer is (this Mac or the remote desktop) from the Mac's input events, and
// turns them into input for the remote while it is there. Pure logic: the app wires it to the event
// tap and the socket (src/ui/App.svelte).
import type { InputEvent } from './events.ts';
import { MAC_CAPS_LOCK, MODIFIER_KEYS, macToEvdev } from './keys.ts';
import type { Desktop, RemoteInput } from './protocol.ts';
import { comeOut, facing, move, onScreen, shift } from './placement.ts';
import type { Edge, Point, Rect } from './screens.ts';

export interface SwitcherConfig {
	/** ⌘ types Ctrl on the remote (and ⌃ types Super), so ⌘C copies there too. */
	cmdAsCtrl: boolean;
	/** Remote pointer speed: remote pixels per Mac point. */
	speed: number;
	/** Wheel: 1/120 notches per Mac scroll point. */
	wheelPerPoint: number;
}

export const DEFAULT_CONFIG: SwitcherConfig = { cmdAsCtrl: true, speed: 1, wheelPerPoint: 12 };

export interface SwitchResult {
	/** Input to send to the remote, in order. */
	input: RemoteInput[];
	/** The pointer just went over to the remote: the host freezes and hides this Mac's input. */
	entered?: boolean;
	/** The pointer just came back: the host gives input back to this Mac, cursor at this point. */
	left?: Point;
}

const PUSH: Record<Edge, (e: { dx: number; dy: number }) => boolean> = {
	left: (e) => e.dx < 0,
	right: (e) => e.dx > 0,
	top: (e) => e.dy < 0,
	bottom: (e) => e.dy > 0
};

export class Switcher {
	config: SwitcherConfig;
	screens: Rect[] = [];
	/** Null while no agent is connected: the pointer stays here. */
	desktop: Desktop | null = null;
	/** Where the remote desktop is, in this Mac's coordinates. */
	place: Point = { x: 0, y: 0 };

	where: 'local' | 'remote' = 'local';
	/** Remote pointer in remote pixels. */
	rx = 0;
	ry = 0;

	private localButtons = new Set<number>();
	/** After a forced return, the pointer must leave the edge before it can cross again. */
	private armed = true;
	/** evdev keys and buttons down on the remote, to release them when leaving. */
	private remoteKeys = new Set<number>();
	private remoteButtons = new Set<number>();

	constructor(config: SwitcherConfig = DEFAULT_CONFIG) {
		this.config = { ...config };
	}

	handle(batch: InputEvent[]): SwitchResult {
		const result: SwitchResult = { input: [] };
		for (const e of batch) {
			if (this.where === 'local') this.local(e, result);
			else this.remote(e, result);
		}
		return result;
	}

	/** Back to this Mac without moving its cursor (connection lost, watchdog, hotkey). */
	forceLocal(): SwitchResult {
		const result: SwitchResult = { input: this.releaseAll() };
		if (this.where === 'remote') {
			this.where = 'local';
			this.armed = false;
		}
		return result;
	}

	private local(e: InputEvent, result: SwitchResult) {
		if (e.type === 'down') this.localButtons.add(e.button);
		else if (e.type === 'up') this.localButtons.delete(e.button);
		if (e.type !== 'move') return;

		const p = { x: e.x, y: e.y };
		const edges = facing(this.screens, this.agentScreens(), p);
		if (!this.armed) {
			if (!edges.length) this.armed = true;
			return;
		}
		const edge = edges.find((x) => PUSH[x](e));
		// No crossing during a drag: the button would stay down on this Mac.
		if (!edge || !this.desktop || this.localButtons.size) return;
		this.where = 'remote';
		this.at(onScreen(this.agentScreens(), comeOut(p, edge)));
		result.entered = true;
		result.input.push(this.position());
	}

	private remote(e: InputEvent, result: SwitchResult) {
		if (!this.desktop) return; // forceLocal is called on disconnect
		switch (e.type) {
			case 'move': {
				const from = { x: this.rx + this.place.x, y: this.ry + this.place.y };
				const dx = e.dx * this.config.speed;
				const dy = e.dy * this.config.speed;
				const moved = move(this.agentScreens(), this.screens, from, dx, dy);
				this.at(moved.point);
				if (moved.cross && !this.remoteButtons.size) {
					result.input.push(...this.releaseAll());
					result.left = onScreen(this.screens, moved.cross);
					this.where = 'local';
					return;
				}
				result.input.push(this.position());
				// Held at an edge: the remote sees the push too (agent/src/authority.ts does the same).
				const pushX = moved.point.x === from.x + dx ? 0 : dx;
				const pushY = moved.point.y === from.y + dy ? 0 : dy;
				if (pushX || pushY) result.input.push(['m', pushX, pushY]);
				return;
			}
			case 'down':
			case 'up': {
				const down = e.type === 'down';
				if (down) this.remoteButtons.add(e.button);
				else if (!this.remoteButtons.delete(e.button)) return; // pressed on the Mac
				result.input.push(['b', e.button, down ? 1 : 0]);
				return;
			}
			case 'scroll': {
				const dy = Math.round(e.dy * this.config.wheelPerPoint);
				const dx = Math.round(-e.dx * this.config.wheelPerPoint);
				if (dy || dx) result.input.push(['w', dy, dx]);
				return;
			}
			case 'keydown':
			case 'keyup': {
				if (e.repeat) return; // the remote repeats held keys itself
				const code = macToEvdev(e.code);
				if (code === undefined) return;
				this.key(code, e.type === 'keydown', result);
				return;
			}
			case 'flags': {
				if (e.code === MAC_CAPS_LOCK) {
					// One flagsChanged per press, whatever the lock state: tap it on the remote.
					this.key(58, true, result);
					this.key(58, false, result);
					return;
				}
				const mod = MODIFIER_KEYS[e.code];
				if (!mod) return;
				this.key(mod.evdev(this.config.cmdAsCtrl), (e.flags & mod.bit) !== 0, result);
				return;
			}
			default:
				return;
		}
	}

	private key(code: number, down: boolean, result: SwitchResult) {
		if (down) {
			if (this.remoteKeys.has(code)) return;
			this.remoteKeys.add(code);
		} else if (!this.remoteKeys.delete(code)) return; // went down on the Mac
		result.input.push(['k', code, down ? 1 : 0]);
	}

	private releaseAll(): RemoteInput[] {
		const input: RemoteInput[] = [];
		for (const b of this.remoteButtons) input.push(['b', b, 0]);
		for (const k of this.remoteKeys) input.push(['k', k, 0]);
		this.remoteButtons.clear();
		this.remoteKeys.clear();
		return input;
	}

	private position(): RemoteInput {
		const { width, height } = this.desktop!;
		return ['a', this.rx / Math.max(1, width - 1), this.ry / Math.max(1, height - 1)];
	}

	/** The agent's screens in the Mac's coordinates. */
	private agentScreens(): Rect[] {
		return shift(this.desktop?.monitors ?? [], this.place);
	}

	private at(p: Point) {
		this.rx = p.x - this.place.x;
		this.ry = p.y - this.place.y;
	}
}
