import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Authority } from './authority.ts';

function setup() {
	const a = new Authority();
	a.monitors = [{ x: 0, y: 0, width: 1920, height: 1080 }];
	// A Mac whose screen ends where this one starts, 100 lower.
	a.macScreens = [{ x: 0, y: 0, width: 1470, height: 956 }];
	a.place = { x: 1470, y: -100 };
	a.accel.settings = { speed: 0, profile: 'flat', dpi: 1000 }; // no acceleration: exact numbers
	return a;
}

test('starts centred and drives the tablet', () => {
	const a = setup();
	assert.deepEqual(a.center(), [{ kind: 'moveTo', x: 0.5, y: 0.5 }]);
	const r = a.handle([{ kind: 'move', dx: 100, dy: 0 }]);
	assert.equal(r.local.length, 1);
	assert.ok(Math.abs((r.local[0] as { x: number }).x - (959.5 + 100) / 1919) < 1e-9);
});

test('pushing over the edge shared with the Mac crosses and grabs the keyboard', () => {
	const a = setup();
	a.center();
	const r = a.handle([{ kind: 'move', dx: -2000, dy: 0 }]);
	assert.deepEqual(r.cross, { x: 1468, y: 439.5 });
	assert.equal(r.grabKeyboard, true);
	assert.equal(a.where, 'mac');
	const m = a.handle([
		{ kind: 'move', dx: 3, dy: -4 },
		{ kind: 'button', button: 0, down: true, grabbed: true },
		{ kind: 'key', code: 30, value: 1, grabbed: true },
		{ kind: 'key', code: 30, value: 2, grabbed: true },
		{ kind: 'key', code: 31, value: 2, grabbed: true }, // repeat of a key not sent: dropped
		{ kind: 'wheel', dy: -120, dx: 0 }
	]);
	assert.deepEqual(m.toMac, [['r', 3, -4], ['b', 0, 1], ['k', 30, 1], ['k', 30, 2], ['w', -120, 0]]);
	assert.deepEqual(m.local, []);
});

test('the other edges just stop the pointer', () => {
	const a = setup();
	a.center();
	const r = a.handle([{ kind: 'move', dx: 5000, dy: 0 }]);
	assert.equal(r.cross, undefined);
	assert.equal(a.pos.x, 1919);
});

test('the keyboard grab waits for keys held on the local keyboard', () => {
	const a = setup();
	a.center();
	a.handle([{ kind: 'key', code: 42, value: 1, grabbed: false }]); // Shift held
	const r = a.handle([{ kind: 'move', dx: -2000, dy: 0 }]);
	assert.equal(r.grabKeyboard, undefined);
	const up = a.handle([{ kind: 'key', code: 42, value: 0, grabbed: false }]);
	assert.equal(up.grabKeyboard, true);
});

test('the Mac sends it back: pointer at that spot here, keyboard released', () => {
	const a = setup();
	a.center();
	a.handle([{ kind: 'move', dx: -2000, dy: 0 }]);
	const r = a.comeBack({ x: 1471, y: 20 });
	assert.deepEqual(r.local, [{ kind: 'moveTo', x: 1 / 1919, y: 120 / 1079 }]);
	assert.equal(r.grabKeyboard, false);
	assert.equal(a.where, 'local');
});

test('Ctrl+Alt+Super+Esc brings it back and releases the modifiers on the Mac', () => {
	const a = setup();
	a.center();
	a.handle([{ kind: 'move', dx: -2000, dy: 0 }]);
	const r = a.handle([
		{ kind: 'key', code: 29, value: 1, grabbed: true },
		{ kind: 'key', code: 56, value: 1, grabbed: true },
		{ kind: 'key', code: 125, value: 1, grabbed: true },
		{ kind: 'key', code: 1, value: 1, grabbed: true }
	]);
	assert.equal(a.where, 'local');
	assert.equal(r.grabKeyboard, false);
	assert.equal(r.released, true);
	assert.deepEqual(r.toMac.slice(-3), [['k', 29, 0], ['k', 56, 0], ['k', 125, 0]]);
});
