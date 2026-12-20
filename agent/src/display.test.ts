import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boundingDesktop, parseCurrentState } from './display.ts';

test("the iMac 2019's 4K panel at 200% is a 1920×1080 desktop", () => {
	const text = readFileSync(new URL('../fixtures/ubuntu-imac-displayconfig.txt', import.meta.url), 'utf8');
	const monitors = parseCurrentState(text);
	assert.deepEqual(monitors, [{ connector: 'eDP-1', x: 0, y: 0, width: 1920, height: 1080, scale: 2 }]);
	assert.deepEqual(boundingDesktop(monitors), { width: 1920, height: 1080, monitors: [{ x: 0, y: 0, width: 1920, height: 1080 }] });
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
