import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrange, beside, bounds, facing, move, normalized, onScreen, rectsIn, seams, shift } from './placement.ts';

const laptop = { x: 0, y: 0, width: 1470, height: 956 };
const external = { x: 1470, y: -200, width: 2560, height: 1440 }; // right of the laptop, higher and taller
const imac = [{ x: 0, y: 0, width: 1920, height: 1080 }];
const ultrawide = { x: 1920, y: 0, width: 5120, height: 1440 };

test('beside: centred on that side, touching', () => {
	assert.deepEqual(beside([laptop], imac, 'top'), { x: -225, y: -1080 });
	assert.deepEqual(beside([laptop], imac, 'right'), { x: 1470, y: -62 });
	// The external display is in the way of "centred on the right": beyond it.
	assert.equal(beside([laptop, external], imac, 'right').x, 4030);
});

test('arrange: a valid place stays, anything else goes to the nearest one that touches', () => {
	assert.deepEqual(arrange([laptop], imac, { x: 300, y: -1080 }), { x: 300, y: -1080 });
	assert.deepEqual(arrange([laptop], imac, { x: 300, y: -1500 }), { x: 300, y: -1080 });
	assert.deepEqual(arrange([laptop], imac, { x: 1400, y: 50 }), { x: 1470, y: 50 });
	// Past the corner: still shares some of the edge.
	assert.deepEqual(arrange([laptop], imac, { x: 5000, y: -1080 }), { x: 1470, y: -980 });
	assert.deepEqual(arrange([laptop], imac, { x: 1440, y: -1300 }), { x: 1370, y: -1080 });
});

test('arrange: lines up within the magnet', () => {
	assert.deepEqual(arrange([laptop], imac, { x: 30, y: -1090 }, 40), { x: 0, y: -1080 });
	assert.deepEqual(arrange([laptop], imac, { x: -240, y: -1090 }, 40), { x: -225, y: -1080 });
	assert.deepEqual(arrange([laptop], imac, { x: 100, y: -1090 }, 40), { x: 100, y: -1080 });
});

test('arrange: always touches and never covers, whatever the screens', () => {
	const groups = [[laptop], [laptop, external], [external, laptop, { x: -1200, y: 300, width: 1200, height: 1920 }]];
	const movings = [imac, [...imac, ultrawide], [{ x: 0, y: 500, width: 1080, height: 1920 }, { x: 1080, y: 0, width: 2560, height: 1440 }]];
	for (const fixed of groups) {
		for (const moving of movings) {
			for (let x = -6000; x <= 6000; x += 430) {
				for (let y = -5000; y <= 5000; y += 370) {
					const p = arrange(fixed, moving, { x, y }, 50);
					const placed = shift(moving, p);
					const covers = fixed.some((f) => placed.some((m) => f.x < m.x + m.width && m.x < f.x + f.width && f.y < m.y + m.height && m.y < f.y + f.height));
					assert.ok(!covers, `covers at ${x}, ${y}`);
					const shared = seams(fixed, placed).reduce((n, s) => n + Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y), 0);
					assert.ok(shared >= 100, `shares ${shared} at ${x}, ${y}`);
					assert.deepEqual(arrange(fixed, moving, p), p); // the other computer agrees
				}
			}
		}
	}
});

test('move: over the shared edge and back to the same spot', () => {
	const there = shift(imac, { x: 300, y: -1080 });
	const up = move([laptop], there, { x: 700, y: 3 }, 0, -10);
	assert.deepEqual(up, { point: { x: 700, y: 0 }, cross: { x: 700, y: -2 } });
	const down = move(there, [laptop], up.cross!, 0, 10);
	assert.deepEqual(down.cross, { x: 700, y: 1 });
});

test('move: nothing to go to where the screens do not touch, or from another edge', () => {
	const there = shift(imac, { x: 300, y: -1080 });
	assert.deepEqual(move([laptop], there, { x: 200, y: 3 }, 0, -10), { point: { x: 200, y: 0 } });
	assert.deepEqual(move([laptop], there, { x: 700, y: 950 }, 0, 50), { point: { x: 700, y: 955 } });
	assert.deepEqual(move([laptop], [], { x: 700, y: 3 }, 0, -10), { point: { x: 700, y: 0 } });
});

test('move: in a corner, the edge that leads somewhere counts', () => {
	const there = shift(imac, { x: 0, y: -1080 });
	assert.deepEqual(move([laptop], there, { x: 2, y: 2 }, -10, -10).cross, { x: 0, y: -2 });
});

test('move: stays among the screens of one desktop', () => {
	assert.deepEqual(move([laptop, external], [], { x: 1460, y: 100 }, 20, 0), { point: { x: 1480, y: 100 } });
	// The iMac above the laptop: the external display's top is not a way to it.
	const there = shift(imac, { x: -600, y: -1080 });
	assert.deepEqual(facing([laptop, external], there, { x: 2000, y: -200 }), []);
	assert.deepEqual(facing([laptop, external], there, { x: 500, y: 0 }), ['top']);
});

test('screens: bounds, corner at zero, nearest point, only valid ones from outside', () => {
	assert.deepEqual(bounds([laptop, external]), { x: 0, y: -200, width: 4030, height: 1440 });
	assert.deepEqual(normalized([external])[0], { x: 0, y: 0, width: 2560, height: 1440 });
	assert.deepEqual(onScreen([laptop], { x: 1600, y: 100 }), { x: 1469, y: 100 });
	assert.deepEqual(rectsIn([laptop, { x: 'a' }, null, { x: 0, y: 0, width: 5, height: 5 }]), [laptop]);
	assert.deepEqual(rectsIn('no'), []);
});
