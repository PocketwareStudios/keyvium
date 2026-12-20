// The native side, installed by the macOS host before the bundle runs (Sources/Keyvium/main.swift).
import type { InputEvent } from '../core/events.ts';
import type { Seam } from '../core/placement.ts';
import type { Point, Rect, Screen } from '../core/screens.ts';
import type { Primitives } from '../core/secure.ts';

/** What the map of the screens shows, all in the Mac's display coordinates. */
export interface ScreenMap {
	fixed: Rect[];
	fixedName: string;
	/** The screens that can be dragged, where they are now. */
	moving: Rect[];
	movingName: string;
	place: Point;
	seams: Seam[];
}

/** CryptoKit (Sources/InputCapture/Crypto.swift): failures return "". */
interface NativeCrypto {
	x25519(): [string, string];
	shared(priv: string, peerPub: string): string;
	hkdf(ikm: string, salt: string, info: string, length: number): string;
	seal(key: string, counter: number, plaintext: string): string;
	open(key: string, counter: number, sealed: string): string;
	/** A new 25-character pairing code from the secure random generator. */
	newCode(): string;
}

interface NativeInput {
	/** Accessibility permission, needed for the event tap. */
	trusted(): boolean;
	/** Shows the system prompt that leads to Privacy & Security › Accessibility. */
	requestTrust(): void;
	/** Starts the event tap; false if it could not be created (no permission). */
	start(): boolean;
	stop(): void;
	screens(): Screen[];
	/** On: swallow input, freeze the cursor. Off: input back to the Mac, cursor at x, y (NaN: where it is). */
	setRemote(on: boolean, x: number, y: number): void;
	/** Call at least every 2 s while remote, or the host gives input back to the Mac. */
	heartbeat(): void;
	/** Posts an event on this Mac: "move" x y · "button" n down · "scroll" dy dx · "key" macCode state
	 *  (0 up, 1 down, 2 still held: keeps the repeat of a held key going). */
	inject(kind: 'move' | 'button' | 'scroll' | 'key', a: number, b: number): void;
	/** The status line at the top of the menu bar menu. */
	setStatus(text: string): void;
	/** Being pictured (--snapshot): no secrets on screen. */
	picture?: boolean;
	setMap(map: ScreenMap): void;
	/** Shows or hides the menu bar item. */
	setTray(on: boolean): void;
	/** A dropdown menu under the pointer; use `pick`. */
	showMenu(titles: string[], selected: number): void;
	/** The pasteboard's text, "" when it holds none. */
	clipboard(): string;
	setClipboard(text: string): void;
	crypto?: NativeCrypto;
}

declare global {
	var __keyvium: NativeInput | undefined;
	var __keyviumEvents: ((batch: InputEvent[]) => void) | undefined;
	var __keyviumScreensChanged: (() => void) | undefined;
	var __keyviumMapDrag: ((x: number, y: number, magnet: number, done: boolean) => void) | undefined;
	var __keyviumPicked: ((index: number) => void) | undefined;
}

/** Stand-in when the bundle runs without the host (e.g. a future Linux UI): nothing is captured. */
const absent: NativeInput = {
	trusted: () => false,
	requestTrust: () => {},
	start: () => false,
	stop: () => {},
	screens: () => [],
	setRemote: () => {},
	heartbeat: () => {},
	inject: () => {},
	setStatus: () => {},
	setMap: () => {},
	setTray: () => {},
	showMenu: () => {},
	clipboard: () => '',
	setClipboard: () => {}
};

export const native: NativeInput = globalThis.__keyvium ?? absent;

/** The secure channel's primitives, or null without the host (no encryption, no link). */
export function primitives(): Primitives | null {
	const c = native.crypto;
	if (!c) return null;
	return {
		x25519: () => {
			const [priv, pub] = c.x25519();
			return { priv, pub };
		},
		shared: (priv, pub) => {
			const s = c.shared(priv, pub);
			if (!s) throw new Error('bad public key');
			return s;
		},
		hkdf: (ikm, salt, info, length) => c.hkdf(ikm, salt, info, length),
		seal: (key, counter, text) => c.seal(key, counter, text),
		open: (key, counter, sealed) => c.open(key, counter, sealed) || null
	};
}

/** A new pairing code (the host's secure random generator). */
export function newCode(): string {
	return native.crypto?.newCode() ?? '';
}

/** The screens in the map are dragged: to x, y, lining up within `magnet` pixels; `done` when let go. */
export function onMapDrag(fn: (x: number, y: number, magnet: number, done: boolean) => void) {
	globalThis.__keyviumMapDrag = fn;
}

/** Opens a dropdown under the pointer; `picked` gets the index of the choice, if one is made. */
export function pick(titles: string[], selected: number, picked: (index: number) => void) {
	globalThis.__keyviumPicked = picked;
	native.showMenu(titles, selected);
}

export function onInput(fn: (batch: InputEvent[]) => void) {
	globalThis.__keyviumEvents = fn;
}

export function onScreensChanged(fn: () => void) {
	globalThis.__keyviumScreensChanged = fn;
}
