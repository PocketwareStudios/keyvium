import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SecureChannel, normalizeCode, strongCode } from '../../src/core/secure.ts';
import { newStrongCode, nodeCrypto } from './node-crypto.ts';

function pair(agentCode: string, macCode: string) {
	const a = new SecureChannel(nodeCrypto, 'agent', agentCode);
	const m = new SecureChannel(nodeCrypto, 'mac', macCode);
	a.start(m.pub);
	m.start(a.pub);
	return { a, m };
}

test('both directions carry messages with the same code', () => {
	const code = newStrongCode();
	const { a, m } = pair(code, code.toLowerCase().replace(/-/g, ' '));
	assert.equal(m.open(a.seal('{"t":"hello"}')), '{"t":"hello"}');
	assert.equal(a.open(m.seal('{"t":"welcome","é":"✓"}')), '{"t":"welcome","é":"✓"}');
	assert.equal(m.open(a.seal('second')), 'second');
});

test('a wrong code fails the first frame', () => {
	const { a, m } = pair(newStrongCode(), newStrongCode());
	assert.equal(m.open(a.seal('{"t":"hello"}')), null);
});

test('replayed, reordered and tampered frames fail', () => {
	const code = newStrongCode();
	const { a, m } = pair(code, code);
	const f1 = a.seal('one');
	const f2 = a.seal('two');
	assert.equal(m.open(f2), null); // out of order
	assert.equal(m.open(f1), 'one');
	assert.equal(m.open(f1), null); // replay
	const bad = Buffer.from(f2, 'base64');
	bad[0] ^= 1;
	assert.equal(m.open(bad.toString('base64')), null);
	assert.equal(m.open(f2), 'two');
	// a frame from one direction doesn't open in the other
	assert.equal(a.open(a.seal('x')), null);
});

test('codes: new ones are strong, the old 6-digit ones are not', () => {
	const c = newStrongCode();
	assert.match(c, /^([0-9A-Z]{5}-){4}[0-9A-Z]{5}$/);
	assert.ok(strongCode(c));
	assert.ok(!strongCode('123456'));
	assert.equal(normalizeCode('ab-cd oi l'), 'ABCD011');
});
