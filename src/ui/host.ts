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
	screens: () => []
};

export const native: NativeInput = globalThis.__mnm ?? absent;

export function onInput(fn: (batch: InputEvent[]) => void) {
	globalThis.__mnmEvents = fn;
}

export function onScreensChanged(fn: () => void) {
	globalThis.__mnmScreensChanged = fn;
}
