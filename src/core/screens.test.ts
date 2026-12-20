import { test } from 'node:test';
import assert from 'node:assert/strict';
import { screenAt } from './screens.ts';

test('the screen a point is on; its right and bottom sides are excluded', () => {
	const laptop = { x: 0, y: 0, width: 1512, height: 982 };
	assert.equal(screenAt([laptop], { x: 1511.5, y: 0 }), laptop);
	assert.equal(screenAt([laptop], { x: 1512, y: 10 }), undefined);
	assert.equal(screenAt([laptop], { x: -5, y: 10 }), undefined);
});
