// The agent as the authoritative machine. GNOME on Wayland doesn't tell anyone where its pointer is,
// so the agent grabs the real mouse and drives the pointer itself (absolute positions through the
// virtual tablet): it always knows where it is, and sees when it is pushed off the edge facing the Mac.
// Then the keyboard is grabbed too, and everything goes to the Mac until the Mac sends it back.
// Pure logic: main.ts wires it to mnm-capture, mnm-uinput and the socket.
import { OPPOSITE, moveWithin, pointOnEdge } from '../../src/core/pointer.ts';
import type { AgentInput } from '../../src/core/protocol.ts';
import type { Edge, Point, Rect } from '../../src/core/screens.ts';

/** Lines from mnm-capture, parsed. */
export type Captured =
	| { kind: 'move'; dx: number; dy: number }
	| { kind: 'wheel'; dy: number; dx: number }
	| { kind: 'button'; button: number; down: boolean; grabbed: boolean }
	| { kind: 'key'; code: number; value: 0 | 1 | 2; grabbed: boolean };

/** What to do on this machine. */
export type Local =
	| { kind: 'moveTo'; x: number; y: number } // fractions of the desktop, for the virtual tablet
	| { kind: 'button'; button: number; down: boolean }
	| { kind: 'wheel'; dy: number; dx: number }
	| { kind: 'key'; code: number; down: boolean };

export interface AuthorityResult {
	local: Local[];
	toMac: AgentInput[];
	/** The pointer just went to the Mac, at this spot along the edge. */
	cross?: number;
	/** Grab (true) or release (false) the keyboards now. */
	grabKeyboard?: boolean;
	/** Back here by Ctrl+Alt+Super+Esc: tell the Mac. */
	released?: boolean;
}

export interface Acceleration {
	/** Pixels per mouse count at slow speed. */
	base: number;
	/** Extra gain per count of speed (counts per report). */
	gain: number;
	/** Highest factor. */
	max: number;
}

// Close to GNOME's default feel for a plain 800–1000 dpi mouse at 1× logical pixels.
export const DEFAULT_ACCEL: Acceleration = { base: 0.9, gain: 0.07, max: 3 };

const KEY_ESC = 1;
const CTRL = [29, 97];
const ALT = [56, 100];
const SUPER = [125, 126];

export class Authority {
	/** GNOME's logical monitors. */
	monitors: Rect[] = [];
	/** Where the Mac is, seen from here. */
	macSide: Edge = 'left';
	accel: Acceleration = DEFAULT_ACCEL;

	where: 'local' | 'mac' = 'local';
	pos: Point = { x: 0, y: 0 };

	/** Keys down on devices GNOME still sees: the keyboard grab waits until they are up. */
	private localKeys = new Set<number>();
	private grabPending = false;
	private keyboardGrabbed = false;
	private buttons = new Set<number>();
	/** Keys sent to the Mac and not released yet (for the hotkey check). */
	private macKeys = new Set<number>();

	/** Puts the pointer in the middle of the desktop (when we start driving it). */
	center(): Local[] {
		const b = this.bounds();
		this.pos = { x: b.x + (b.width - 1) / 2, y: b.y + (b.height - 1) / 2 };
		this.where = 'local';
		return [this.moveTo()];
	}

	handle(events: Captured[]): AuthorityResult {
		const r: AuthorityResult = { local: [], toMac: [] };
		for (const e of events) {
			if (this.where === 'local') this.local(e, r);
			else this.mac(e, r);
		}
		return r;
	}

	/** The Mac sends the pointer back, at `at` along the edge facing it. */
	comeBack(at: number): AuthorityResult {
		const p = pointOnEdge(this.monitors, this.macSide, at);
		const inward = OPPOSITE[this.macSide];
		this.pos = {
			x: p.x + (inward === 'right' ? 1 : inward === 'left' ? -1 : 0),
			y: p.y + (inward === 'bottom' ? 1 : inward === 'top' ? -1 : 0)
		};
		return this.backHere();
	}

	/** Back here without the Mac's word: hotkey, lost connection. The pointer reappears where it left. */
	forceLocal(): AuthorityResult {
		if (this.where === 'local') {
			const r: AuthorityResult = { local: [], toMac: [] };
			if (this.grabPending) this.grabPending = false;
			return r;
		}
		return this.backHere();
	}

	private backHere(): AuthorityResult {
		this.where = 'local';
		this.grabPending = false;
		this.macKeys.clear();
		const r: AuthorityResult = { local: [this.moveTo()], toMac: [] };
		if (this.keyboardGrabbed) {
			this.keyboardGrabbed = false;
			r.grabKeyboard = false;
		}
		return r;
	}

	private local(e: Captured, r: AuthorityResult) {
		switch (e.kind) {
			case 'move': {
				const [dx, dy] = this.accelerate(e.dx, e.dy);
				const moved = moveWithin(this.monitors, this.pos, dx, dy);
				this.pos = moved.point;
				if (moved.pushed === this.macSide && !this.buttons.size) {
					this.where = 'mac';
					r.cross = moved.at ?? 0.5;
					this.requestKeyboardGrab(r);
					return;
				}
				r.local.push(this.moveTo());
				return;
			}
			case 'wheel':
				r.local.push({ kind: 'wheel', dy: e.dy, dx: e.dx });
				return;
			case 'button':
				if (e.down) this.buttons.add(e.button);
				else this.buttons.delete(e.button);
				r.local.push({ kind: 'button', button: e.button, down: e.down });
				return;
			case 'key':
				if (e.grabbed) {
					// From a grabbed device (a mouse with keys, or the keyboard while the grab ends): replay it.
					if (e.value !== 2) r.local.push({ kind: 'key', code: e.code, down: e.value === 1 });
				} else if (e.value === 1) this.localKeys.add(e.code);
				else if (e.value === 0) this.localKeys.delete(e.code);
				return;
		}
	}

	private mac(e: Captured, r: AuthorityResult) {
		switch (e.kind) {
			case 'move': {
				const [dx, dy] = this.accelerate(e.dx, e.dy);
				r.toMac.push(['r', Math.round(dx * 100) / 100, Math.round(dy * 100) / 100]);
				return;
			}
			case 'wheel':
				r.toMac.push(['w', e.dy, e.dx]);
				return;
			case 'button':
				r.toMac.push(['b', e.button, e.down ? 1 : 0]);
				return;
			case 'key': {
				if (!e.grabbed) {
					// Still going to GNOME (grab waiting for keys to be up).
					if (e.value === 1) this.localKeys.add(e.code);
					else if (e.value === 0) this.localKeys.delete(e.code);
					if (this.grabPending && !this.localKeys.size) this.grabKeyboardNow(r);
					return;
				}
				if (e.value === 2) return; // the Mac repeats held keys itself
				if (e.value === 1) this.macKeys.add(e.code);
				else this.macKeys.delete(e.code);
				if (e.value === 1 && e.code === KEY_ESC && this.hotkeyHeld()) {
					// Ctrl+Alt+Super+Esc: back here whatever the Mac says.
					const up: AgentInput[] = [...this.macKeys].filter((k) => k !== KEY_ESC).map((k) => ['k', k, 0]);
					r.toMac.push(...up);
					const back = this.forceLocal();
					r.local.push(...back.local);
					if (back.grabKeyboard === false) r.grabKeyboard = false;
					r.released = true;
					return;
				}
				r.toMac.push(['k', e.code, e.value]);
				return;
			}
		}
	}

	private hotkeyHeld(): boolean {
		const any = (codes: number[]) => codes.some((c) => this.macKeys.has(c));
		return any(CTRL) && any(ALT) && any(SUPER);
	}

	private requestKeyboardGrab(r: AuthorityResult) {
		if (this.localKeys.size) this.grabPending = true;
		else this.grabKeyboardNow(r);
	}

	private grabKeyboardNow(r: AuthorityResult) {
		this.grabPending = false;
		this.keyboardGrabbed = true;
		r.grabKeyboard = true;
	}

	private accelerate(dx: number, dy: number): [number, number] {
		const speed = Math.hypot(dx, dy);
		const f = Math.min(this.accel.max, this.accel.base * (1 + this.accel.gain * speed));
		return [dx * f, dy * f];
	}

	private bounds(): Rect {
		const m = this.monitors.length ? this.monitors : [{ x: 0, y: 0, width: 1920, height: 1080 }];
		const x = Math.min(...m.map((s) => s.x));
		const y = Math.min(...m.map((s) => s.y));
		return {
			x,
			y,
			width: Math.max(...m.map((s) => s.x + s.width)) - x,
			height: Math.max(...m.map((s) => s.y + s.height)) - y
		};
	}

	/** The virtual tablet spans the whole desktop's bounding box. */
	private moveTo(): Local {
		const b = this.bounds();
		return { kind: 'moveTo', x: (this.pos.x - b.x) / Math.max(1, b.width - 1), y: (this.pos.y - b.y) / Math.max(1, b.height - 1) };
	}
}
