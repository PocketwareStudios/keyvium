// Milestone 2 spike: inject pointer motion and key presses on this Ubuntu machine through uinput.
//
//   node agent/src/spike.ts            draw a square with the pointer, jump to the middle, tap Shift
//   node agent/src/spike.ts --verify   same, and check that the kernel delivered every event (exit 0/1)
//   node agent/src/spike.ts --type "hello world"   also type this text (focus a text field first)
//   node agent/src/spike.ts --click    also click the left button in the middle of the desktop
//
// Needs build/mnm-uinput (linux/build.sh) and access to /dev/uinput (linux/setup-uinput.sh).
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { EV_ABS, EV_KEY, EV_REL, EventReader, type InputEvent } from './evdev.ts';
import { textToKeys, KEY_LEFTSHIFT } from './keymap.ts';
import { ABS_MAX, Uinput } from './uinput.ts';

const { values: opts } = parseArgs({
	options: {
		verify: { type: 'boolean', default: false },
		type: { type: 'string' },
		click: { type: 'boolean', default: false }
	}
});

// build/mnm-uinput, found by going up from this file: agent/src/ in the repo, agent/agent/src/ once deployed.
function findHelper(): string | undefined {
	if (process.env.MNM_UINPUT) return process.env.MNM_UINPUT;
	let dir = dirname(fileURLToPath(import.meta.url));
	for (let i = 0; i < 4; i++) {
		dir = dirname(dir);
		const candidate = join(dir, 'build', 'mnm-uinput');
		if (existsSync(candidate)) return candidate;
	}
}
const helper = findHelper();
if (!helper) {
	console.error('build/mnm-uinput is missing: run linux/build.sh (or set MNM_UINPUT)');
	process.exit(1);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let ui: Uinput;
try {
	ui = await Uinput.start(helper);
} catch (e) {
	console.error((e as Error).message);
	process.exit(1);
}
console.log('devices:', ui.nodes);

const readers = opts.verify
	? await Promise.all([ui.nodes.keyboard, ui.nodes.pointer, ui.nodes.tablet].map((n) => EventReader.open(n)))
	: [];

// The compositor picks up new devices asynchronously; events sent before that are lost to it.
await sleep(1000);

const expected: InputEvent[][] = [[], [], []]; // keyboard, pointer, tablet

console.log('pointer: a 200 px square');
for (const [dx, dy] of [[10, 0], [0, 10], [-10, 0], [0, -10]]) {
	for (let i = 0; i < 20; i++) {
		ui.move(dx, dy);
		if (dx) expected[1].push({ type: EV_REL, code: 0, value: dx });
		if (dy) expected[1].push({ type: EV_REL, code: 1, value: dy });
		await sleep(8);
	}
}

console.log('pointer: jump to the middle of the desktop (absolute)');
ui.moveTo(0.5, 0.5);
const mid = Math.round(0.5 * ABS_MAX);
expected[2].push({ type: EV_ABS, code: 0, value: mid }, { type: EV_ABS, code: 1, value: mid });
await sleep(300);

if (opts.click) {
	console.log('pointer: left click');
	ui.button(0, true);
	ui.button(0, false);
	expected[1].push({ type: EV_KEY, code: 0x110, value: 1 }, { type: EV_KEY, code: 0x110, value: 0 });
}

console.log('keyboard: tap Shift');
ui.key(KEY_LEFTSHIFT, 'down');
ui.key(KEY_LEFTSHIFT, 'up');
expected[0].push({ type: EV_KEY, code: KEY_LEFTSHIFT, value: 1 }, { type: EV_KEY, code: KEY_LEFTSHIFT, value: 0 });

if (opts.type) {
	console.log(`keyboard: type ${JSON.stringify(opts.type)}`);
	for (const { code, shift } of textToKeys(opts.type)) {
		if (shift) ui.key(KEY_LEFTSHIFT, 'down');
		ui.key(code, 'down');
		ui.key(code, 'up');
		if (shift) ui.key(KEY_LEFTSHIFT, 'up');
		if (shift) expected[0].push({ type: EV_KEY, code: KEY_LEFTSHIFT, value: 1 });
		expected[0].push({ type: EV_KEY, code, value: 1 }, { type: EV_KEY, code, value: 0 });
		if (shift) expected[0].push({ type: EV_KEY, code: KEY_LEFTSHIFT, value: 0 });
		await sleep(15);
	}
}

await sleep(300);
await ui.close();

if (opts.verify) {
	await Promise.all(readers.map((r) => r.close()));
	const names = ['keyboard', 'pointer', 'tablet'];
	let ok = true;
	readers.forEach((r, i) => {
		// The kernel may add autorepeat events (EV_REP / value 2) on the keyboard: ignore those.
		const got = r.events.filter((e) => !(e.type === EV_KEY && e.value === 2));
		const want = expected[i];
		const same = got.length === want.length && got.every((e, j) => e.type === want[j].type && e.code === want[j].code && e.value === want[j].value);
		console.log(`${same ? 'PASS' : 'FAIL'} ${names[i]}: ${got.length}/${want.length} events`);
		if (!same) {
			ok = false;
			console.log('  first difference:', want.findIndex((w, j) => !got[j] || got[j].code !== w.code || got[j].value !== w.value), { got: got.slice(0, 6), want: want.slice(0, 6) });
		}
	});
	process.exit(ok ? 0 : 1);
}
