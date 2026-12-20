import { test } from 'node:test';
import { beside } from './placement.ts';
import assert from 'node:assert/strict';
import type { InputEvent } from './events.ts';
import { Switcher, DEFAULT_CONFIG } from './switcher.ts';

const mac = { id: 1, name: 'Built-in', main: true, x: 0, y: 0, width: 1470, height: 956 };

function setup(side: 'left' | 'right' | 'top' | 'bottom' = 'right') {
	const s = new Switcher(DEFAULT_CONFIG);
	s.screens = [mac];
	const monitors = [{ x: 0, y: 0, width: 1920, height: 1080 }];
	s.desktop = { width: 1920, height: 1080, monitors };
	s.place = beside([mac], monitors, side); // centred: 62 higher when on the left or right
	return s;
}

const move = (x: number, y: number, dx: number, dy: number): InputEvent => ({ type: 'move', x, y, dx, dy, drag: false, count: 1 });

test('stays local away from the edge, or with no agent', () => {
	const s = setup();
	assert.deepEqual(s.handle([move(700, 400, 5, 0)]), { input: [] });
	s.desktop = null;
	assert.equal(s.handle([move(1469, 400, 5, 0)]).entered, undefined);
	assert.equal(s.where, 'local');
});

test('pushing against the right edge enters on the remote left edge, lined up with the Mac', () => {
	const s = setup();
	const r = s.handle([move(1469, 478, 5, 0)]);
	assert.equal(r.entered, true);
	assert.equal(s.where, 'remote');
	const [a] = r.input;
	assert.equal(a[0], 'a');
	assert.equal(a[1], 1 / 1919);
	assert.equal(a[2], (478 + 62) / 1079);
});

test('touching the edge without pushing towards it does not cross', () => {
	const s = setup();
	assert.equal(s.handle([move(1469, 478, 0, 5)]).entered, undefined);
});

test('no crossing while a button is held on the Mac', () => {
	const s = setup();
	s.handle([{ type: 'down', button: 0, x: 1000, y: 400, clicks: 1 }]);
	assert.equal(s.handle([move(1469, 400, 5, 0)]).entered, undefined);
	s.handle([{ type: 'up', button: 0, x: 1469, y: 400, clicks: 1 }]);
	assert.equal(s.handle([move(1469, 400, 5, 0)]).entered, true);
});

test('moves on the remote are clamped, and going back over the left edge returns to the Mac', () => {
	const s = setup();
	s.handle([move(1469, 478, 5, 0)]);
	let r = s.handle([move(1469, 478, 100, -2000)]);
	assert.deepEqual(r.input, [['a', 101 / 1919, 0], ['m', 0, -2000]]);
	r = s.handle([move(1469, 478, -150, 539.5)]);
	assert.equal(s.where, 'local');
	assert.ok(r.left);
	assert.equal(r.left.x, 1468);
	assert.equal(r.left.y, 539.5 - 62);
});

test('pushing against a remote edge that leads nowhere is sent, only in the blocked direction', () => {
	const s = setup();
	s.handle([move(1469, 478, 5, 0)]);
	s.handle([move(1469, 478, 900, 2000)]); // down to the bottom edge
	assert.deepEqual(s.handle([move(1469, 478, 3, 20)]).input, [['a', 904 / 1919, 1], ['m', 0, 20]]);
	assert.deepEqual(s.handle([move(1469, 478, 3, -20)]).input, [['a', 907 / 1919, 1059 / 1079]]);
});

test('keys and modifiers are mapped, ⌘ as Ctrl, repeats dropped', () => {
	const s = setup();
	s.handle([move(1469, 400, 5, 0)]);
	const r = s.handle([
		{ type: 'flags', code: 0x37, flags: 0x100008 }, // ⌘ down
		{ type: 'keydown', code: 0x08, repeat: false, flags: 0x100008 }, // C
		{ type: 'keydown', code: 0x08, repeat: true, flags: 0x100008 },
		{ type: 'keyup', code: 0x08, repeat: false, flags: 0x100008 },
		{ type: 'flags', code: 0x37, flags: 0 } // ⌘ up
	]);
	assert.deepEqual(r.input, [
		['k', 29, 1],
		['k', 46, 1],
		['k', 46, 0],
		['k', 29, 0]
	]);
});

test('a key pressed on the Mac before crossing is not released on the remote', () => {
	const s = setup();
	s.handle([move(1469, 400, 5, 0)]);
	assert.deepEqual(s.handle([{ type: 'keyup', code: 0x00, repeat: false, flags: 0 }]).input, []);
});

test('leaving releases what is still down on the remote', () => {
	const s = setup();
	s.handle([move(1469, 400, 5, 0)]);
	s.handle([{ type: 'keydown', code: 0x00, repeat: false, flags: 0 }]);
	const r = s.forceLocal();
	assert.deepEqual(r.input, [['k', 30, 0]]);
	assert.equal(s.where, 'local');
	// After a forced return the pointer has to leave the edge before crossing again.
	assert.equal(s.handle([move(1469, 400, 5, 0)]).entered, undefined);
	s.handle([move(1400, 400, -5, 0)]);
	assert.equal(s.handle([move(1469, 400, 5, 0)]).entered, true);
});

test('a remote on the left: enter on its right edge, come back moving right', () => {
	const s = setup('left');
	s.handle([move(0, 0, -5, 0)]);
	assert.equal(s.rx, 1918);
	assert.equal(s.ry, 62);
	const r = s.handle([move(0, 0, 10, 0)]);
	assert.deepEqual(r.left, { x: 1, y: 0 });
});
