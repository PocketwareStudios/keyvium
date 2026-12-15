// Input events as the macOS host sends them (Sources/InputCapture/InputTap.swift), in batches.
// Moves and scrolls are coalesced between batches: dx/dy are the sums since the last batch.

export type InputEvent =
	| { type: 'move'; x: number; y: number; dx: number; dy: number; drag: boolean; count: number }
	| { type: 'down' | 'up'; button: number; x: number; y: number; clicks: number }
	| { type: 'scroll'; dx: number; dy: number }
	| { type: 'keydown' | 'keyup'; code: number; repeat: boolean; flags: number }
	| { type: 'flags'; code: number; flags: number }
	// The host gave input back to the Mac on its own: ⌃⌥⌘Esc, or no heartbeat for 2 s.
	| { type: 'forcedLocal'; reason: 'hotkey' | 'watchdog' };

/** CGEventFlags bits, for display. */
export const MODIFIERS: [number, string][] = [
	[0x00020000, '⇧'],
	[0x00040000, '⌃'],
	[0x00080000, '⌥'],
	[0x00100000, '⌘'],
	[0x00010000, '⇪'],
	[0x00800000, 'fn']
];

export function modifierText(flags: number): string {
	return MODIFIERS.filter(([bit]) => flags & bit)
		.map(([, s]) => s)
		.join('');
}

export const BUTTONS = ['left', 'right', 'middle'];

export function buttonName(n: number): string {
	return BUTTONS[n] ?? `button ${n + 1}`;
}
