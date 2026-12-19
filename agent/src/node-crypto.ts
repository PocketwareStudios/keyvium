// The secure channel's primitives on node:crypto (src/core/secure.ts). Raw X25519 keys go through JWK.
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomInt } from 'node:crypto';
import type { Primitives } from '../../src/core/secure.ts';

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
const raw = (s: string) => Buffer.from(s, 'base64');

function nonce(counter: number): Buffer {
	const n = Buffer.alloc(12);
	n.writeBigUInt64BE(BigInt(counter), 4);
	return n;
}

// Raw 32-byte X25519 keys wrapped in their fixed DER headers (RFC 8410).
const PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const SPKI = Buffer.from('302a300506032b656e032100', 'hex');

export const nodeCrypto: Primitives = {
	x25519() {
		const { privateKey, publicKey } = generateKeyPairSync('x25519');
		const priv = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(PKCS8.length);
		const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(SPKI.length);
		return { priv: b64(priv), pub: b64(pub) };
	},
	shared(priv, peerPub) {
		const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8, raw(priv)]), format: 'der', type: 'pkcs8' });
		const publicKey = createPublicKey({ key: Buffer.concat([SPKI, raw(peerPub)]), format: 'der', type: 'spki' });
		return b64(diffieHellman({ privateKey, publicKey }));
	},
	hkdf(ikm, salt, info, length) {
		return b64(new Uint8Array(hkdfSync('sha256', raw(ikm), Buffer.from(salt, 'utf8'), Buffer.from(info, 'utf8'), length)));
	},
	seal(key, counter, plaintext) {
		const c = createCipheriv('chacha20-poly1305', raw(key), nonce(counter), { authTagLength: 16 });
		const out = Buffer.concat([c.update(plaintext, 'utf8'), c.final(), c.getAuthTag()]);
		return out.toString('base64');
	},
	open(key, counter, sealed) {
		const data = raw(sealed);
		if (data.length < 16) return null;
		try {
			const d = createDecipheriv('chacha20-poly1305', raw(key), nonce(counter), { authTagLength: 16 });
			d.setAuthTag(data.subarray(data.length - 16));
			return Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]).toString('utf8');
		} catch {
			return null;
		}
	}
};

/** A new pairing code: 25 characters (125 bits) from the Crockford base32 alphabet, in groups of 5. */
export function newStrongCode(): string {
	const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
	let s = '';
	for (let i = 0; i < 25; i++) s += (i && i % 5 === 0 ? '-' : '') + alphabet[randomInt(32)];
	return s;
}
