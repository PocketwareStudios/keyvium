// The native side, installed by the macOS host before the bundle runs (Sources/MisterNetMouse/Bridge.swift).
import type { InputEvent } from '../core/events.ts';
import type { Screen } from '../core/screens.ts';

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
	/** The pasteboard's text, "" when it holds none. */
	clipboard(): string;
	setClipboard(text: string): void;
}

declare global {
	var __mnm: NativeInput | undefined;
	var __mnmEvents: ((batch: InputEvent[]) => void) | undefined;
	var __mnmScreensChanged: (() => void) | undefined;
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
	clipboard: () => '',
	setClipboard: () => {}
};

export const native: NativeInput = globalThis.__mnm ?? absent;

export function onInput(fn: (batch: InputEvent[]) => void) {
	globalThis.__mnmEvents = fn;
}

export function onScreensChanged(fn: () => void) {
	globalThis.__mnmScreensChanged = fn;
}
