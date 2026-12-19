import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Receiver } from './receiver.ts';

const mac = { id: 1, name: 'Built-in', main: true, x: 0, y: 0, width: 1470, height: 956 };

function setup(side: 'left' | 'right' = 'right') {
	const r = new Receiver();
	r.screens = [mac];
	r.side = side;
	return r;
}

test('arrives one pixel inside the edge facing the agent', () => {
	const r = setup('right');
	assert.deepEqual(r.cross(0.5), [{ kind: 'move', x: 1468, y: 477.5 }]);
	assert.equal(r.active, true);
	const l = setup('left');
	assert.deepEqual(l.cross(0), [{ kind: 'move', x: 1, y: 0 }]);
});

test('moves, clicks and keys are injected; Ctrl types ⌘', () => {
	const r = setup();
	r.cross(0.5);
	const out = r.handle([
		['r', -100, 10],
		['b', 0, 1],
		['b', 0, 0],
		['k', 29, 1], // Ctrl
		['k', 46, 1], // C
		['k', 46, 0],
		['k', 29, 0],
		['w', 120, 0]
	]);
	assert.deepEqual(out.inject, [
		{ kind: 'move', x: 1368, y: 487.5 },
		{ kind: 'button', button: 0, down: true },
		{ kind: 'button', button: 0, down: false },
		{ kind: 'key', code: 0x37, down: true },
		{ kind: 'key', code: 0x08, down: true },
		{ kind: 'key', code: 0x08, down: false },
		{ kind: 'key', code: 0x37, down: false },
		{ kind: 'scroll', dy: 120, dx: 0 }
	]);
	assert.equal(out.back, undefined);
});

test('pushing back over the edge facing the agent returns, releasing what is down', () => {
	const r = setup();
	r.cross(0.5);
	r.handle([['k', 42, 1]]);
	const out = r.handle([['r', 5, 0]]);
	assert.ok(out.back !== undefined && Math.abs(out.back - 0.5) < 0.01);
	assert.deepEqual(out.inject.slice(1), [{ kind: 'key', code: 0x38, down: false }]);
	assert.equal(r.active, false);
});

test('no return during a drag; other edges just stop the pointer', () => {
	const r = setup();
	r.cross(0.5);
	r.handle([['b', 0, 1]]);
	assert.equal(r.handle([['r', 50, 0]]).back, undefined);
	assert.equal(r.handle([['r', 0, -5000]]).back, undefined);
	assert.equal(r.pos.y, 0);
});

test('a held key: still-held signals pass only while it is down', () => {
	const r = setup();
	r.cross(0.5);
	const out = r.handle([
		['k', 30, 2], // never pressed here: dropped
		['k', 30, 1],
		['k', 30, 2],
		['k', 30, 0],
		['k', 30, 2]
	]);
	assert.deepEqual(out.inject, [
		{ kind: 'key', code: 0x00, down: true },
		{ kind: 'key', code: 0x00, down: true, held: true },
		{ kind: 'key', code: 0x00, down: false }
	]);
});
