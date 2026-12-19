import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PointerAccel, adaptiveFactor, parseMouseDpi } from './accel.ts';

test('adaptive factor follows libinput: slow, plateau, incline, cap', () => {
	assert.ok(Math.abs(adaptiveFactor(0.05, 0) - 0.8) < 1e-9);
	assert.equal(adaptiveFactor(0.3, 0), 1);
	assert.ok(Math.abs(adaptiveFactor(1, 0) - (1.1 * 0.6 + 1)) < 1e-9);
	assert.equal(adaptiveFactor(10, 0), 2);
	// slower setting: later, lower ceiling
	assert.equal(adaptiveFactor(10, -1), 0.5);
	assert.ok(adaptiveFactor(1, -0.5) < adaptiveFactor(1, 0));
	assert.ok(adaptiveFactor(1, 0.5) > adaptiveFactor(1, 0));
});

test('the speed setting changes the motion', () => {
	const run = (speed: number) => {
		const a = new PointerAccel();
		a.settings.speed = speed;
		let x = 0;
		for (let i = 0; i < 10; i++) x += a.apply(10, 0, i * 8)[0];
		return x;
	};
	assert.ok(run(-0.8) < run(0));
	assert.ok(run(0) < run(0.8));
});

test('higher dpi moves less per count', () => {
	const a = new PointerAccel();
	const b = new PointerAccel();
	b.settings.dpi = 2000;
	assert.ok(b.apply(4, 0, 0)[0] < a.apply(4, 0, 0)[0]);
});

test('flat: a constant factor of 1 + speed', () => {
	const a = new PointerAccel();
	a.settings = { speed: -0.5, profile: 'flat', dpi: 1000 };
	assert.deepEqual(a.apply(10, -4, 0), [5, -2]);
	assert.deepEqual(a.apply(30, 0, 1), [15, 0]);
});

test('MOUSE_DPI parsing', () => {
	assert.equal(parseMouseDpi('800@125'), 800);
	assert.equal(parseMouseDpi('400@125 *800@125 1600@125'), 800);
	assert.equal(parseMouseDpi(''), undefined);
	assert.equal(parseMouseDpi(undefined), undefined);
});
