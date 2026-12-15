import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alongEdge, outerEdgeAt, screenAt } from './screens.ts';

const laptop = { x: 0, y: 0, width: 1512, height: 982 };
// An external display to the right, taller and starting higher.
const external = { x: 1512, y: -200, width: 2560, height: 1440 };

test('one screen: each side is an outer edge', () => {
	const screens = [laptop];
	assert.equal(outerEdgeAt(screens, { x: 0, y: 500 }), 'left');
	assert.equal(outerEdgeAt(screens, { x: 1511, y: 500 }), 'right');
	assert.equal(outerEdgeAt(screens, { x: 700, y: 0 }), 'top');
	assert.equal(outerEdgeAt(screens, { x: 700, y: 981 }), 'bottom');
	assert.equal(outerEdgeAt(screens, { x: 700, y: 500 }), undefined);
});

test('the side shared with another local screen is not an outer edge', () => {
	const screens = [laptop, external];
	assert.equal(outerEdgeAt(screens, { x: 1511, y: 500 }), undefined);
	assert.equal(outerEdgeAt(screens, { x: 1512, y: 500 }), undefined);
	assert.equal(outerEdgeAt(screens, { x: 4071, y: 500 }), 'right');
	// Above the laptop's top there is the external display only to the right: the laptop's top stays an edge.
	assert.equal(outerEdgeAt(screens, { x: 700, y: 0 }), 'top');
});

test('margin widens the edge zone', () => {
	assert.equal(outerEdgeAt([laptop], { x: 2, y: 500 }), undefined);
	assert.equal(outerEdgeAt([laptop], { x: 2, y: 500 }, 2), 'left');
});

test('outside every screen: no screen, no edge', () => {
	assert.equal(screenAt([laptop], { x: -5, y: 10 }), undefined);
	assert.equal(outerEdgeAt([laptop], { x: -5, y: 10 }), undefined);
});

test('alongEdge gives 0..1 along the side', () => {
	assert.equal(alongEdge(laptop, 'right', { x: 1511, y: 0 }), 0);
	assert.equal(alongEdge(laptop, 'right', { x: 1511, y: 981 }), 1);
	assert.equal(alongEdge(laptop, 'top', { x: 1511, y: 0 }), 1);
});
