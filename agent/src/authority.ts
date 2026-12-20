// The agent as the authoritative machine. GNOME on Wayland doesn't tell anyone where its pointer is,
// so the agent grabs the real mouse and drives the pointer itself (absolute positions through the
// virtual tablet): it always knows where it is, and sees when it is pushed over an edge shared with the Mac.
// Then the keyboard is grabbed too, and everything goes to the Mac until the Mac sends it back.
// Pure logic: main.ts wires it to keyvium-capture, keyvium-uinput and the socket.
import { bounds, move, onScreen, shift } from '../../src/core/placement.ts';
import type { AgentInput } from '../../src/core/protocol.ts';
import type { Point, Rect } from '../../src/core/screens.ts';
import { PointerAccel } from './accel.ts';

/** Lines from keyvium-capture, parsed. */
export type Captured =
	| { kind: 'move'; dx: number; dy: number; t?: number } // t: event time in ms
	| { kind: 'wheel'; dy: number; dx: number }
	| { kind: 'button'; button: number; down: boolean; grabbed: boolean }
	| { kind: 'key'; code: number; value: 0 | 1 | 2; grabbed: boolean };

/** What to do on this machine. */
export type Local =
	| { kind: 'moveTo'; x: number; y: number } // fractions of the desktop, for the virtual tablet
	| { kind: 'push'; dx: number; dy: number } // against an edge, as the mouse moved, for the virtual mouse
	| { kind: 'button'; button: number; down: boolean }
	| { kind: 'wheel'; dy: number; dx: number }
	| { kind: 'key'; code: number; down: boolean };

export interface AuthorityResult {
	local: Local[];
	toMac: AgentInput[];
	/** The pointer just went to the Mac, to this point of the shared space. */
	cross?: Point;
	/** Grab (true) or release (false) the keyboards now. */
	grabKeyboard?: boolean;
	/** Back here by Ctrl+Alt+Super+Esc: tell the Mac. */
	released?: boolean;
}


const KEY_ESC = 1;
const CTRL = [29, 97];
const ALT = [56, 100];
const SUPER = [125, 126];

export class Authority {
	/** GNOME's logical monitors. */
	monitors: Rect[] = [];
	/** The Mac's screens, and where this desktop is next to them, in the Mac's coordinates. */
	macScreens: Rect[] = [];
	place: Point = { x: 0, y: 0 };
	/** libinput-like acceleration, following GNOME's mouse settings (accel.ts). */
	readonly accel = new PointerAccel();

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

	/** The Mac sends the pointer back, to this point of the shared space. */
	comeBack(at: Point): AuthorityResult {
		const o = this.origin();
		this.pos = onScreen(this.monitors, { x: at.x - o.x, y: at.y - o.y });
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
				const [dx, dy] = this.accel.apply(e.dx, e.dy, e.t);
				const o = this.origin();
				const from = this.pos;
				const moved = move(this.monitors, shift(this.macScreens, { x: -o.x, y: -o.y }), this.pos, dx, dy);
				this.pos = moved.point;
				if (moved.cross && !this.buttons.size) {
					this.where = 'mac';
					r.cross = { x: moved.cross.x + o.x, y: moved.cross.y + o.y };
					this.requestKeyboardGrab(r);
					return;
				}
				r.local.push(this.moveTo());
				// Held at an edge: GNOME sees the push itself, which opens hidden docks and hot corners. Not
				// accelerated: libinput does that for the virtual mouse.
				const push = { dx: moved.point.x === from.x + dx ? 0 : e.dx, dy: moved.point.y === from.y + dy ? 0 : e.dy };
				if (push.dx || push.dy) r.local.push({ kind: 'push', ...push });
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
				const [dx, dy] = this.accel.apply(e.dx, e.dy, e.t);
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
				// Repeats (2) go too: the Mac repeats at its own rate while they keep coming.
				if (e.value === 2) {
					if (this.macKeys.has(e.code)) r.toMac.push(['k', e.code, 2]);
					return;
				}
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

	private bounds(): Rect {
		return bounds(this.monitors.length ? this.monitors : [{ x: 0, y: 0, width: 1920, height: 1080 }]);
	}

	/** What to add to GNOME's coordinates to get the shared space. */
	private origin(): Point {
		const b = this.bounds();
		return { x: this.place.x - b.x, y: this.place.y - b.y };
	}

	/** The virtual tablet spans the whole desktop's bounding box. */
	private moveTo(): Local {
		const b = this.bounds();
		return { kind: 'moveTo', x: (this.pos.x - b.x) / Math.max(1, b.width - 1), y: (this.pos.y - b.y) / Math.max(1, b.height - 1) };
	}
}
