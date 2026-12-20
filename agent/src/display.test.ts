import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Authority } from './authority.ts';
import { boundingDesktop, parseCurrentState } from './display.ts';

test('the iMac 2019 with an ultrawide on its right: both monitors are found', () => {
	const text = readFileSync(new URL('../fixtures/ubuntu-imac-displayconfig.txt', import.meta.url), 'utf8');
	const monitors = parseCurrentState(text);
	assert.deepEqual(monitors, [
		{ connector: 'eDP-1', x: 0, y: 0, width: 1920, height: 1080, scale: 2 },
		{ connector: 'DP-3', x: 1920, y: 0, width: 5120, height: 1440, scale: 1 }
	]);

	// The Mac is under the middle of the ultrawide: only that screen's bottom edge leads to it.
	const push = (x: number, y: number) => {
		const a = new Authority();
		a.monitors = monitors;
		a.macScreens = [{ x: 0, y: 0, width: 1470, height: 956 }];
		a.place = { x: -3745, y: -1440 };
		a.pos = { x, y };
		return a.handle([{ kind: 'move', dx: 0, dy: 50 }]).cross;
	};
	assert.deepEqual(push(4480, 1439), { x: 735, y: 1 });
	assert.equal(push(960, 1079), undefined); // the iMac's own screen
	assert.equal(push(2000, 1439), undefined); // the ultrawide, left of the Mac
});

test('pushing against an edge that leads nowhere reaches GNOME, for its hidden dock', () => {
	const a = new Authority();
	a.monitors = [
		{ x: 0, y: 0, width: 1920, height: 1080 },
		{ x: 1920, y: 0, width: 5120, height: 1440 }
	];
	const pushed = (x: number, y: number, dx: number, dy: number) => {
		a.pos = { x, y };
		return a.handle([{ kind: 'move', dx, dy }]).local.filter((l) => l.kind === 'push');
	};
	assert.deepEqual(pushed(960, 1079, 3, 20), [{ kind: 'push', dx: 0, dy: 20 }]); // only the blocked direction
	assert.deepEqual(pushed(960, 500, 3, 20), []);
	assert.deepEqual(pushed(1919, 500, 20, 0), []); // on to the next monitor
});

test('two side-by-side monitors make one wide desktop', () => {
	assert.deepEqual(
		boundingDesktop([
			{ connector: 'A', x: 0, y: 0, width: 1920, height: 1080, scale: 2 },
			{ connector: 'B', x: 1920, y: -200, width: 2560, height: 1440, scale: 1 }
		]),
		{
			width: 4480,
			height: 1440,
			// from the desktop's top-left corner
			monitors: [
				{ x: 0, y: 200, width: 1920, height: 1080 },
				{ x: 1920, y: 0, width: 2560, height: 1440 }
			]
		}
	);
});
