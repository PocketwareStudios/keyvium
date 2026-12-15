// Decides where the pointer is (this Mac or the remote desktop) from the Mac's input events, and
// turns them into input for the remote while it is there. Pure logic: the app wires it to the event
// tap and the socket (src/ui/App.svelte).
import type { InputEvent } from './events.ts';
import { MAC_CAPS_LOCK, MODIFIER_KEYS, macToEvdev } from './keys.ts';
import type { Desktop, RemoteInput } from './protocol.ts';
import { alongEdge, outerEdgeAt, screenAt, type Edge, type Point, type Screen } from './screens.ts';

export interface SwitcherConfig {
	/** Which side of this Mac's desktop the remote one is on. */
	side: Edge;
	/** ⌘ types Ctrl on the remote (and ⌃ types Super), so ⌘C copies there too. */
	cmdAsCtrl: boolean;
	/** Remote pointer speed: remote pixels per Mac point. */
	speed: number;
	/** Wheel: 1/120 notches per Mac scroll point. */
	wheelPerPoint: number;
}

export const DEFAULT_CONFIG: SwitcherConfig = { side: 'right', cmdAsCtrl: true, speed: 1, wheelPerPoint: 12 };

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
	screens: Screen[] = [];
	/** Null while no agent is connected: the pointer stays here. */
	desktop: Desktop | null = null;

	where: 'local' | 'remote' = 'local';
	/** Remote pointer in remote pixels. */
	rx = 0;
	ry = 0;

	private from: Screen | undefined;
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
		const edge = outerEdgeAt(this.screens, p);
		if (!this.armed) {
			if (edge !== this.config.side) this.armed = true;
			return;
		}
		// No crossing during a drag: the button would stay down on this Mac.
		if (!this.desktop || this.localButtons.size || edge !== this.config.side || !PUSH[edge](e)) return;

		const screen = screenAt(this.screens, p)!;
		const t = alongEdge(screen, edge, p);
		const { width, height } = this.desktop;
		this.from = screen;
		this.where = 'remote';
		this.rx = edge === 'left' ? width - 1 : edge === 'right' ? 0 : t * (width - 1);
		this.ry = edge === 'top' ? height - 1 : edge === 'bottom' ? 0 : t * (height - 1);
		result.entered = true;
		result.input.push(this.position());
	}

	private remote(e: InputEvent, result: SwitchResult) {
		const desktop = this.desktop;
		if (!desktop) return; // forceLocal is called on disconnect
		switch (e.type) {
			case 'move': {
				const { width, height } = desktop;
				const x = this.rx + e.dx * this.config.speed;
				const y = this.ry + e.dy * this.config.speed;
				// Back over the edge we came in by (the one facing the Mac)?
				const side = this.config.side;
				const back =
					(side === 'right' && x < 0) ||
					(side === 'left' && x > width - 1) ||
					(side === 'bottom' && y < 0) ||
					(side === 'top' && y > height - 1);
				if (back && !this.remoteButtons.size) {
					// The return spot uses this move too (clamped), not only the last position.
					this.rx = Math.min(width - 1, Math.max(0, x));
					this.ry = Math.min(height - 1, Math.max(0, y));
					result.input.push(...this.releaseAll());
					result.left = this.returnPoint();
					this.where = 'local';
					return;
				}
				this.rx = Math.min(width - 1, Math.max(0, x));
				this.ry = Math.min(height - 1, Math.max(0, y));
				result.input.push(this.position());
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

	/** Just inside the edge we left from, at the same relative spot along it. */
	private returnPoint(): Point {
		const s = this.from ?? this.screens.find((x) => x.main) ?? this.screens[0];
		const { width, height } = this.desktop!;
		const ty = this.ry / Math.max(1, height - 1);
		const tx = this.rx / Math.max(1, width - 1);
		switch (this.config.side) {
			case 'right':
				return { x: s.x + s.width - 2, y: s.y + ty * (s.height - 1) };
			case 'left':
				return { x: s.x + 1, y: s.y + ty * (s.height - 1) };
			case 'bottom':
				return { x: s.x + tx * (s.width - 1), y: s.y + s.height - 2 };
			case 'top':
				return { x: s.x + tx * (s.width - 1), y: s.y + 1 };
		}
	}
}
