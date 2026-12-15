import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textToKeys } from './keymap.ts';

test('letters, shift and punctuation map to evdev codes', () => {
	assert.deepEqual(textToKeys('aZ1!'), [
		{ code: 30, shift: false }, // KEY_A
		{ code: 44, shift: true }, // KEY_Z
		{ code: 2, shift: false }, // KEY_1
		{ code: 2, shift: true }
	]);
	assert.deepEqual(textToKeys(' /'), [{ code: 57, shift: false }, { code: 53, shift: false }]);
	assert.deepEqual(textToKeys('é'), []);
});
