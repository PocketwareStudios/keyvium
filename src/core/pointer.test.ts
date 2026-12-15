import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveWithin, pointOnEdge } from './pointer.ts';

const a = { x: 0, y: 0, width: 1000, height: 800 };
const b = { x: 1000, y: -100, width: 500, height: 400 }; // to the right, higher and shorter

test('moves freely inside, and across into a neighbour screen', () => {
	assert.deepEqual(moveWithin([a, b], { x: 10, y: 10 }, 5, 5), { point: { x: 15, y: 15 } });
	assert.deepEqual(moveWithin([a, b], { x: 990, y: 100 }, 20, 0), { point: { x: 1010, y: 100 } });
});

test('stops at a side shared with nothing and reports an outer edge as pushed', () => {
	const r = moveWithin([a, b], { x: 10, y: 400 }, -30, 0);
	assert.deepEqual(r.point, { x: 0, y: 400 });
	assert.equal(r.pushed, 'left');
	assert.ok(Math.abs(r.at! - 400 / 799) < 1e-9);
});

test("a's right side below b is an outer edge; beside b it is not", () => {
	assert.equal(moveWithin([a, b], { x: 995, y: 600 }, 20, 0).pushed, 'right');
	assert.deepEqual(moveWithin([a, b], { x: 995, y: 100 }, 20, 0), { point: { x: 1015, y: 100 } });
});

test('pointOnEdge picks the outermost screen on that side', () => {
	assert.deepEqual(pointOnEdge([a, b], 'right', 0), { x: 1499, y: -100 });
	assert.deepEqual(pointOnEdge([a, b], 'left', 1), { x: 0, y: 799 });
});
