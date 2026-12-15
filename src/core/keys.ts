// macOS virtual key codes (kVK_*, Carbon HIToolbox/Events.h) and the Linux evdev key code
// (KEY_*, linux/input-event-codes.h) on the same physical key. US ANSI layout; the Linux side
// applies its own keyboard layout to the evdev code, as for a real keyboard.

// [mac code, name, evdev code]
const TABLE: [number, string, number][] = [
	[0x00, 'A', 30], [0x01, 'S', 31], [0x02, 'D', 32], [0x03, 'F', 33], [0x04, 'H', 35], [0x05, 'G', 34],
	[0x06, 'Z', 44], [0x07, 'X', 45], [0x08, 'C', 46], [0x09, 'V', 47], [0x0a, '§', 86], [0x0b, 'B', 48],
	[0x0c, 'Q', 16], [0x0d, 'W', 17], [0x0e, 'E', 18], [0x0f, 'R', 19], [0x10, 'Y', 21], [0x11, 'T', 20],
	[0x12, '1', 2], [0x13, '2', 3], [0x14, '3', 4], [0x15, '4', 5], [0x16, '6', 7], [0x17, '5', 6],
	[0x18, '=', 13], [0x19, '9', 10], [0x1a, '7', 8], [0x1b, '-', 12], [0x1c, '8', 9], [0x1d, '0', 11],
	[0x1e, ']', 27], [0x1f, 'O', 24], [0x20, 'U', 22], [0x21, '[', 26], [0x22, 'I', 23], [0x23, 'P', 25],
	[0x24, 'Return', 28], [0x25, 'L', 38], [0x26, 'J', 36], [0x27, "'", 40], [0x28, 'K', 37], [0x29, ';', 39],
	[0x2a, '\\', 43], [0x2b, ',', 51], [0x2c, '/', 53], [0x2d, 'N', 49], [0x2e, 'M', 50], [0x2f, '.', 52],
	[0x30, 'Tab', 15], [0x31, 'Space', 57], [0x32, '`', 41], [0x33, 'Delete', 14], [0x35, 'Escape', 1],
	[0x40, 'F17', 187], [0x41, 'Keypad .', 83], [0x43, 'Keypad *', 55], [0x45, 'Keypad +', 78],
	[0x47, 'Clear', 69], [0x48, 'Volume Up', 115], [0x49, 'Volume Down', 114], [0x4a, 'Mute', 113],
	[0x4b, 'Keypad /', 98], [0x4c, 'Enter', 96], [0x4e, 'Keypad -', 74], [0x4f, 'F18', 188], [0x50, 'F19', 189],
	[0x51, 'Keypad =', 117], [0x52, 'Keypad 0', 82], [0x53, 'Keypad 1', 79], [0x54, 'Keypad 2', 80],
	[0x55, 'Keypad 3', 81], [0x56, 'Keypad 4', 75], [0x57, 'Keypad 5', 76], [0x58, 'Keypad 6', 77],
	[0x59, 'Keypad 7', 71], [0x5a, 'F20', 190], [0x5b, 'Keypad 8', 72], [0x5c, 'Keypad 9', 73],
	[0x60, 'F5', 63], [0x61, 'F6', 64], [0x62, 'F7', 65], [0x63, 'F3', 61], [0x64, 'F8', 66], [0x65, 'F9', 67],
	[0x67, 'F11', 87], [0x69, 'F13', 183], [0x6a, 'F16', 186], [0x6b, 'F14', 184], [0x6d, 'F10', 68],
	[0x6f, 'F12', 88], [0x71, 'F15', 185], [0x72, 'Help', 110], [0x73, 'Home', 102], [0x74, 'Page Up', 104],
	[0x75, 'Forward Delete', 111], [0x76, 'F4', 62], [0x77, 'End', 107], [0x78, 'F2', 60], [0x79, 'Page Down', 109],
	[0x7a, 'F1', 59], [0x7b, '←', 105], [0x7c, '→', 106], [0x7d, '↓', 108], [0x7e, '↑', 103]
];

const NAMES = new Map(TABLE.map(([mac, name]) => [mac, name]));
const EVDEV = new Map(TABLE.map(([mac, , evdev]) => [mac, evdev]));

export const KEY_LEFTCTRL = 29;
export const KEY_RIGHTCTRL = 97;
export const KEY_LEFTSHIFT = 42;
export const KEY_RIGHTSHIFT = 54;
export const KEY_LEFTALT = 56;
export const KEY_RIGHTALT = 100;
export const KEY_LEFTMETA = 125;
export const KEY_RIGHTMETA = 126;
export const KEY_CAPSLOCK = 58;

/**
 * Modifier keys. macOS reports them as flagsChanged events: the key code says which key changed and
 * the device-dependent bit of the flags (IOLLEvent.h, NX_DEVICE*KEYMASK) whether it is now down.
 */
export interface Modifier {
	name: string;
	bit: number;
	/** evdev code; with ⌘ as Ctrl the ⌘ and ⌃ keys swap. */
	evdev: (cmdAsCtrl: boolean) => number;
}

export const MODIFIER_KEYS: Record<number, Modifier> = {
	0x38: { name: '⇧', bit: 0x02, evdev: () => KEY_LEFTSHIFT },
	0x3c: { name: 'Right ⇧', bit: 0x04, evdev: () => KEY_RIGHTSHIFT },
	0x3b: { name: '⌃', bit: 0x01, evdev: (c) => (c ? KEY_LEFTMETA : KEY_LEFTCTRL) },
	0x3e: { name: 'Right ⌃', bit: 0x2000, evdev: (c) => (c ? KEY_RIGHTMETA : KEY_RIGHTCTRL) },
	0x3a: { name: '⌥', bit: 0x20, evdev: () => KEY_LEFTALT },
	0x3d: { name: 'Right ⌥', bit: 0x40, evdev: () => KEY_RIGHTALT },
	0x37: { name: '⌘', bit: 0x08, evdev: (c) => (c ? KEY_LEFTCTRL : KEY_LEFTMETA) },
	0x36: { name: 'Right ⌘', bit: 0x10, evdev: (c) => (c ? KEY_RIGHTCTRL : KEY_RIGHTMETA) }
};
export const MAC_CAPS_LOCK = 0x39;
export const MAC_FN = 0x3f;

export function keyName(code: number): string {
	return NAMES.get(code) ?? MODIFIER_KEYS[code]?.name ?? (code === MAC_CAPS_LOCK ? 'Caps Lock' : code === MAC_FN ? 'fn' : `key 0x${code.toString(16).padStart(2, '0')}`);
}

/** evdev code of a non-modifier macOS key, if it has one. */
export function macToEvdev(code: number): number | undefined {
	return EVDEV.get(code);
}

const MAC_BY_EVDEV = new Map(TABLE.map(([mac, , evdev]) => [evdev, mac]));

/**
 * macOS key code for an evdev key, the reverse of the tables above (for input from Linux).
 * With ⌘ as Ctrl, Linux Ctrl types ⌘ and Super types ⌃.
 */
export function evdevToMac(code: number, cmdAsCtrl: boolean): number | undefined {
	for (const [mac, mod] of Object.entries(MODIFIER_KEYS)) {
		if (mod.evdev(cmdAsCtrl) === code) return Number(mac);
	}
	if (code === KEY_CAPSLOCK) return MAC_CAPS_LOCK;
	return MAC_BY_EVDEV.get(code);
}

/** Linux button codes (BTN_LEFT…BTN_EXTRA) as button numbers 0..4. */
export const BTN_LEFT = 0x110;
export function buttonIndex(btn: number): number | undefined {
	const i = btn - BTN_LEFT;
	return i >= 0 && i <= 4 ? i : undefined;
}
