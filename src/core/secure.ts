// The encrypted channel between the Mac and the agent (since protocol v3).
//
// The pairing code is a pre-shared secret of about 125 bits, shown in the Mac app and given once to
// the agent (--code). Each connection:
//
//   agent → Mac   {"t":"e","v":4,"key":<agent ephemeral X25519 public key>}   (clear)
//   Mac → agent   {"t":"e","v":4,"key":<Mac ephemeral X25519 public key>}     (clear)
//   then every frame, both ways: base64(ChaCha20-Poly1305(JSON message))
//
// Keys: HKDF-SHA256(ikm = X25519(ephemeral, peer ephemeral), salt = the code, info = label and both
// public keys), one key per direction; the nonce is a per-direction counter, so a replayed, dropped or
// reordered frame fails. Only someone with the code derives the keys: the agent's first frame (the
// hello) proves it to the Mac, the Mac's welcome proves it to the agent. Fresh ephemeral keys give
// every connection new keys (forward secrecy). Like Noise NNpsk0, without a library.
//
// The primitives come from CryptoKit on the Mac (Sources/MisterNetMouse/Crypto.swift) and from
// node:crypto in the agent (agent/src/node-crypto.ts). Binary values are base64 strings.

export const SECURE_VERSION = 4;
const LABEL = 'mister-net-mouse/3';

export interface Primitives {
	/** A new X25519 key pair (raw 32-byte keys, base64). */
	x25519(): { priv: string; pub: string };
	/** X25519 shared secret, base64. */
	shared(priv: string, peerPub: string): string;
	/** HKDF-SHA256: ikm base64, salt and info as UTF-8 text; `length` bytes, base64. */
	hkdf(ikm: string, salt: string, info: string, length: number): string;
	/** ChaCha20-Poly1305 with nonce = 4 zero bytes + 8-byte big-endian counter; ciphertext‖tag, base64. */
	seal(key: string, counter: number, plaintext: string): string;
	/** The plaintext, or null if the frame doesn't authenticate. */
	open(key: string, counter: number, sealed: string): string | null;
}

/** The clear handshake frame. */
export interface KeyFrame {
	t: 'e';
	v: number;
	key: string;
}

export function isKeyFrame(x: unknown): x is KeyFrame {
	const f = x as KeyFrame;
	return !!f && f.t === 'e' && typeof f.key === 'string' && f.key.length > 0 && f.key.length < 100;
}

/** The code as keyed in: case, spaces and dashes don't matter; O and I/L read as 0 and 1. */
export function normalizeCode(code: string): string {
	return code
		.toUpperCase()
		.replace(/[\s-]/g, '')
		.replace(/O/g, '0')
		.replace(/[IL]/g, '1');
}

/** A code is long enough only if it can't be guessed offline: the old 6-digit codes are refused. */
export function strongCode(code: string): boolean {
	return /^[0-9A-Z]{25,}$/.test(normalizeCode(code));
}

export class SecureChannel {
	readonly pub: string;
	private readonly priv: string;
	private sendKey: string | null = null;
	private receiveKey: string | null = null;
	private sent = 0;
	private received = 0;
	private readonly p: Primitives;
	private readonly role: 'agent' | 'mac';
	private readonly code: string;

	constructor(p: Primitives, role: 'agent' | 'mac', code: string) {
		this.p = p;
		this.role = role;
		this.code = code;
		const k = p.x25519();
		this.priv = k.priv;
		this.pub = k.pub;
	}

	get ready() {
		return this.sendKey !== null;
	}

	/** This side's clear handshake frame. */
	keyFrame(): string {
		return JSON.stringify({ t: 'e', v: SECURE_VERSION, key: this.pub } satisfies KeyFrame);
	}

	/** With the peer's public key: derives both directions' keys. */
	start(peerPub: string) {
		const shared = this.p.shared(this.priv, peerPub);
		const [agentPub, macPub] = this.role === 'agent' ? [this.pub, peerPub] : [peerPub, this.pub];
		const salt = normalizeCode(this.code);
		const info = `${LABEL} ${agentPub} ${macPub}`;
		const toMac = this.p.hkdf(shared, salt, `${info} agent->mac`, 32);
		const toAgent = this.p.hkdf(shared, salt, `${info} mac->agent`, 32);
		this.sendKey = this.role === 'agent' ? toMac : toAgent;
		this.receiveKey = this.role === 'agent' ? toAgent : toMac;
	}

	seal(text: string): string {
		if (!this.sendKey) throw new Error('secure channel not started');
		return this.p.seal(this.sendKey, this.sent++, text);
	}

	/** The next frame's plaintext; null if it doesn't authenticate (wrong code, tampered, replayed). */
	open(frame: string): string | null {
		if (!this.receiveKey) return null;
		const text = this.p.open(this.receiveKey, this.received, frame);
		if (text !== null) this.received++;
		return text;
	}
}
