// The Mac's end of the connection: a WebSocket server the Ubuntu agent connects to. One agent at a
// time, which must send the pairing code in its hello. Not encrypted yet (milestone 5): the code only
// keeps other devices on the network from receiving this Mac's input by connecting first.
import { WebSocketServer, type ServerSocket } from 'svelte-appkit/server';
import {
	BONJOUR_TYPE,
	CLOSE_BAD_CODE,
	CLOSE_BAD_HELLO,
	CLOSE_BUSY,
	PROTOCOL_VERSION,
	type AgentMessage,
	type Desktop,
	type MacMessage
} from '../core/protocol.ts';

export interface Agent {
	name: string;
	address: string;
	desktop: Desktop;
}

export interface LinkEvents {
	listening(port: number, addresses: string[]): void;
	agent(agent: Agent | null): void;
	error(message: string): void;
}

const HELLO_TIMEOUT_MS = 5000;

export class Link {
	private server: WebSocketServer;
	private socket: ServerSocket | null = null;
	agent: Agent | null = null;

	constructor(
		port: number,
		private readonly code: () => string,
		private readonly on: LinkEvents,
		name: string
	) {
		this.server = new WebSocketServer({ port, maxPayload: 64 * 1024, bonjour: { type: BONJOUR_TYPE, name } });
		this.server.on('listening', () => {
			const a = this.server.address();
			if (a) on.listening(a.port, a.addresses);
		});
		this.server.on('error', (e: Error) => on.error(e.message));
		this.server.on('connection', (socket: ServerSocket) => this.accept(socket));
	}

	send(message: MacMessage) {
		this.socket?.send(JSON.stringify(message));
	}

	private accept(socket: ServerSocket) {
		if (this.socket) {
			socket.close(CLOSE_BUSY, 'another agent is connected');
			return;
		}
		let hello = false;
		const timer = setTimeout(() => {
			if (!hello) socket.close(CLOSE_BAD_HELLO, 'no hello');
		}, HELLO_TIMEOUT_MS);

		socket.on('message', (data: string) => {
			let msg: AgentMessage;
			try {
				msg = JSON.parse(String(data));
			} catch {
				return socket.close(CLOSE_BAD_HELLO, 'bad message');
			}
			if (!hello) {
				if (msg.t !== 'hello' || msg.v !== PROTOCOL_VERSION || !validDesktop(msg.desktop)) {
					return socket.close(CLOSE_BAD_HELLO, 'bad hello');
				}
				if (msg.code !== this.code()) {
					this.on.error(`${socket.remoteAddress} sent a wrong pairing code`);
					return socket.close(CLOSE_BAD_CODE, 'wrong pairing code');
				}
				if (this.socket) return socket.close(CLOSE_BUSY, 'another agent is connected');
				hello = true;
				clearTimeout(timer);
				this.socket = socket;
				this.agent = { name: String(msg.name).slice(0, 64), address: socket.remoteAddress, desktop: msg.desktop };
				this.send({ t: 'welcome', name: 'Mac' });
				this.on.agent(this.agent);
				return;
			}
			if (msg.t === 'desktop' && validDesktop(msg.desktop) && this.agent) {
				this.agent = { ...this.agent, desktop: msg.desktop };
				this.on.agent(this.agent);
			}
		});
		socket.on('close', () => {
			clearTimeout(timer);
			if (this.socket !== socket) return;
			this.socket = null;
			this.agent = null;
			this.on.agent(null);
		});
	}
}

function validDesktop(d: unknown): d is Desktop {
	const x = d as Desktop;
	return !!x && Number.isFinite(x.width) && Number.isFinite(x.height) && x.width >= 100 && x.height >= 100 && x.width < 100000 && x.height < 100000;
}

/** A new 6-digit pairing code. */
export function newCode(): string {
	return String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
}
