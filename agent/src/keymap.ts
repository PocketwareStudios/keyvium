// Linux evdev key codes (linux/input-event-codes.h) for typing plain text on a US layout: enough for
// the spike. Milestone 3 maps macOS key codes to these (src/core/keys.ts), not characters.

export const KEY_LEFTSHIFT = 42;
export const KEY_ENTER = 28;

const ROWS: [string, number][] = [
	['1234567890-=', 2],
	['qwertyuiop[]', 16],
	["asdfghjkl;'`", 30],
	['\\zxcvbnm,./', 43]
];
const SHIFTED_ROWS = ['!@#$%^&*()_+', 'QWERTYUIOP{}', 'ASDFGHJKL:"~', '|ZXCVBNM<>?'];

const CODES = new Map<string, { code: number; shift: boolean }>([
	[' ', { code: 57, shift: false }],
	['\n', { code: KEY_ENTER, shift: false }]
]);
ROWS.forEach(([chars, first], row) => {
	[...chars].forEach((c, i) => {
		CODES.set(c, { code: first + i, shift: false });
		CODES.set(SHIFTED_ROWS[row][i], { code: first + i, shift: true });
	});
});

/** Key presses that type `text` on a US layout; characters it can't type are skipped. */
export function textToKeys(text: string): { code: number; shift: boolean }[] {
	return [...text].flatMap((c) => CODES.get(c) ?? []);
}
