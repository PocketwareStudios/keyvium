// The Mac's end of the connection: a WebSocket server the Ubuntu agent connects to. One agent at a
// time. Every connection is encrypted with keys only a holder of the pairing code can derive
// (src/core/secure.ts): the agent's first encrypted frame, its hello, proves it has the code.
import { WebSocketServer, type ServerSocket } from 'svelte-appkit/server';
import { MAX_CLIP_CHARS } from '../core/clipboard.ts';
import {
	BONJOUR_TYPE,
	CLOSE_BAD_CODE,
	CLOSE_BAD_HELLO,
	CLOSE_BUSY,
	MAC_SILENCE_MS,
	PROTOCOL_VERSION,
	type AgentMessage,
	type Desktop,
	type MacMessage,
	type Role
} from '../core/protocol.ts';
import { rectsIn } from '../core/placement.ts';
import { SecureChannel, isKeyFrame, type Primitives } from '../core/secure.ts';

export interface Agent {
	name: string;
	address: string;
	desktop: Desktop;
}

export interface LinkEvents {
	listening(port: number, addresses: string[]): void;
	agent(agent: Agent | null): void;
	/** Messages after the hello (desktop changes are handled here). */
	message(message: AgentMessage): void;
	error(message: string): void;
}

const HELLO_TIMEOUT_MS = 5000;

export class Link {
	private server: WebSocketServer;
	private socket: ServerSocket | null = null;
	private channel: SecureChannel | null = null;
	private heardAt = 0;
	agent: Agent | null = null;

	constructor(
		port: number,
		private readonly crypto: Primitives,
		private readonly code: () => string,
		private readonly role: () => Role,
		private readonly on: LinkEvents,
		name: string
	) {
		// Clipboard text, UTF-8 then base64, plus JSON escaping: well under 8 characters per character.
		this.server = new WebSocketServer({ port, maxPayload: 8 * MAX_CLIP_CHARS, bonjour: { type: BONJOUR_TYPE, name } });
		this.server.on('listening', () => {
			const a = this.server.address();
			if (a) on.listening(a.port, a.addresses);
		});
		this.server.on('error', (e: Error) => on.error(e.message));
		this.server.on('connection', (socket: ServerSocket) => this.accept(socket));
		setInterval(() => {
			if (this.socket && Date.now() - this.heardAt > MAC_SILENCE_MS) this.forget();
		}, 2000);
	}

	/** Lets go of a connection that is dead or replaced: its close may never come by itself. */
	private forget() {
		const old = this.socket;
		this.socket = null;
		this.channel = null;
		this.agent = null;
		this.on.agent(null);
		old?.terminate();
	}

	send(message: MacMessage) {
		if (this.socket && this.channel?.ready) this.socket.send(this.channel.seal(JSON.stringify(message)));
	}

	/** Disconnects the agent (e.g. after a new pairing code). */
	drop(reason: string) {
		this.socket?.close(CLOSE_BAD_CODE, reason);
	}

	private accept(socket: ServerSocket) {
		let channel: SecureChannel | null = null;
		let hello = false;
		const timer = setTimeout(() => {
			if (!hello) socket.close(CLOSE_BAD_HELLO, 'no hello');
		}, HELLO_TIMEOUT_MS);

		socket.on('message', (data: string) => {
			const frame = String(data);
			// 1. The agent's ephemeral key, in clear; answer with ours.
			if (!channel) {
				let key: unknown;
				try {
					key = JSON.parse(frame);
				} catch {
					return socket.close(CLOSE_BAD_HELLO, 'bad handshake');
				}
				if (!isKeyFrame(key) || key.v !== PROTOCOL_VERSION) {
					return socket.close(CLOSE_BAD_HELLO, `needs protocol ${PROTOCOL_VERSION} (update the agent)`);
				}
				try {
					channel = new SecureChannel(this.crypto, 'mac', this.code());
					socket.send(channel.keyFrame());
					channel.start(key.key);
				} catch {
					return socket.close(CLOSE_BAD_HELLO, 'bad key');
				}
				return;
			}
			// 2. Everything else is encrypted.
			const text = channel.open(frame);
			if (text === null) {
				if (!hello) {
					this.on.error(`${socket.remoteAddress} doesn't have this pairing code`);
					return socket.close(CLOSE_BAD_CODE, 'wrong pairing code');
				}
				return socket.close(CLOSE_BAD_HELLO, 'bad frame');
			}
			let msg: AgentMessage;
			try {
				msg = JSON.parse(text);
			} catch {
				return socket.close(CLOSE_BAD_HELLO, 'bad message');
			}
			if (!hello) {
				if (msg.t !== 'hello' || msg.v !== PROTOCOL_VERSION || !validDesktop(msg.desktop)) {
					return socket.close(CLOSE_BAD_HELLO, 'bad hello');
				}
				const name = String(msg.name).slice(0, 64);
				if (this.socket) {
					// The same machine, with the code: it lost the old connection, whatever we believe.
					if (this.agent?.name !== name) return socket.close(CLOSE_BUSY, 'another agent is connected');
					this.forget();
				}
				hello = true;
				this.heardAt = Date.now();
				clearTimeout(timer);
				this.socket = socket;
				this.channel = channel;
				this.agent = { name, address: socket.remoteAddress, desktop: clean(msg.desktop) };
				this.on.agent(this.agent); // first: the placement in the role depends on its screens
				this.send({ t: 'welcome', name: 'Mac', ...this.role() });
				return;
			}
			if (this.socket !== socket) return;
			this.heardAt = Date.now();
			if (msg.t === 'ping') return this.send({ t: 'ping' });
			if (msg.t === 'desktop') {
				if (validDesktop(msg.desktop) && this.agent) {
					this.agent = { ...this.agent, desktop: clean(msg.desktop) };
					this.on.agent(this.agent);
				}
				return;
			}
			this.on.message(msg);
		});
		socket.on('close', () => {
			clearTimeout(timer);
			if (this.socket !== socket) return;
			this.socket = null;
			this.channel = null;
			this.agent = null;
			this.on.agent(null);
		});
	}
}

const clean = (d: Desktop): Desktop => ({ width: d.width, height: d.height, monitors: rectsIn(d.monitors) });

function validDesktop(d: unknown): d is Desktop {
	const x = d as Desktop;
	return !!x && rectsIn(x.monitors).length > 0 && Number.isFinite(x.width) && Number.isFinite(x.height) && x.width >= 100 && x.height >= 100 && x.width < 100000 && x.height < 100000;
}
