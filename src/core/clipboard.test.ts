import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ClipSync, MAX_CLIP_CHARS } from './clipboard.ts';

test('sends a new copy once', () => {
	const c = new ClipSync();
	assert.equal(c.outgoing('hello'), 'hello');
	assert.equal(c.outgoing('hello'), undefined);
	assert.equal(c.outgoing('world'), 'world');
});

test('does not send back what it received', () => {
	const c = new ClipSync();
	assert.equal(c.incoming('from the other side'), 'from the other side');
	assert.equal(c.outgoing('from the other side'), undefined);
	assert.equal(c.outgoing('new here'), 'new here');
});

test('skips empty, missing and oversized text', () => {
	const c = new ClipSync();
	assert.equal(c.outgoing(''), undefined);
	assert.equal(c.outgoing(null), undefined);
	const big = 'x'.repeat(MAX_CLIP_CHARS + 1);
	assert.equal(c.outgoing(big), undefined);
	assert.equal(c.tooLarge, true);
	assert.equal(c.outgoing('small'), 'small');
	assert.equal(c.tooLarge, false);
	assert.equal(c.incoming(big), undefined);
	assert.equal(c.incoming(42), undefined);
	assert.equal(c.last, 'small');
});
