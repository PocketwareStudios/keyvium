// The window's line to the agent: a Unix socket in the user's private runtime directory, one JSON
// object per line. The agent sends its state on connection and at every change; the window
// (linux/ui/main.js) sends:
//   {"t":"set", "authority"|"place"|"clip"|"cmdAsCtrl": …}  a setting, passed on to the Mac
//   {"t":"tray", "on": true|false}                          this computer's top-bar icon
//   {"t":"connect", "server"?: "ws://…", "code"?: "…"}      save and connect again
// The pairing code goes in, never out: the state only says whether there is one.
import { chmodSync, rmSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_PORT, type Desktop, type Role } from '../../src/core/protocol.ts';

export interface AgentState {
	server: string;
	/** There is a full pairing code. */
	paired: boolean;
	connected: boolean;
	/** Why not connected, in words. */
	problem: string;
	pointer: 'here' | 'mac';
	/** The Mac's settings; null until the first connection. */
	settings: Required<Role> | null;
	desktop: Desktop | null;
	/** The top-bar icon is on. */
	tray: boolean;
	/** Real mice and keyboards, when this machine shares them. */
	devices: { node: string; kind: string; name: string }[];
	/** Newest first. */
	log: { at: number; text: string }[];
}

export interface ControlEvents {
	set(patch: Record<string, unknown>): void;
	tray(on: boolean): void;
	connect(server: string | undefined, code: string | undefined): void;
}

const MAX_LINE = 64 * 1024;

export function controlPath(): string {
	return join(process.env.XDG_RUNTIME_DIR ?? tmpdir(), 'mister-net-mouse.sock');
}

export class ControlServer {
	private readonly server: Server;
	private readonly clients = new Set<Socket>();
	private readonly state: () => AgentState;
	private queued = false;
	private readonly path: string;

	constructor(path: string, state: () => AgentState, on: ControlEvents) {
		this.path = path;
		this.state = state;
		this.server = createServer((client) => {
			this.clients.add(client);
			client.on('close', () => this.clients.delete(client));
			client.on('error', () => client.destroy());
			client.setEncoding('utf8');
			client.write(this.line());
			let pending = '';
			client.on('data', (chunk: string) => {
				const lines = (pending + chunk).split('\n');
				pending = lines.pop()!;
				if (pending.length > MAX_LINE) return client.destroy();
				for (const line of lines) {
					let m: Record<string, unknown>;
					try {
						m = JSON.parse(line);
					} catch {
						continue;
					}
					if (m?.t === 'set') on.set(m);
					else if (m?.t === 'tray') on.tray(m.on === true);
					else if (m?.t === 'connect') on.connect(text(m.server), text(m.code));
				}
			});
		});
		this.server.on('error', (e) => console.error(`no window control: ${e.message}`));
	}

	listen(ready?: () => void) {
		rmSync(this.path, { force: true }); // left by an agent that was killed
		this.server.listen(this.path, () => {
			chmodSync(this.path, 0o600);
			ready?.();
		});
	}

	/** Sends the state, once for changes made together. */
	changed() {
		if (this.queued) return;
		this.queued = true;
		setImmediate(() => {
			this.queued = false;
			for (const c of this.clients) c.write(this.line());
		});
	}

	close() {
		for (const c of this.clients) c.destroy();
		this.server.close();
	}

	private line(): string {
		return JSON.stringify(this.state()) + '\n';
	}
}

/** What someone types for the Mac ("macbook.local", "192.168.1.5:24801") as a WebSocket address. */
export function serverAddress(typed: string): string {
	const host = typed.trim().replace(/^wss?:\/\//, '').replace(/\/.*$/, '');
	return `ws://${/:\d+$/.test(host) ? host : `${host}:${DEFAULT_PORT}`}`;
}

function text(x: unknown): string | undefined {
	return typeof x === 'string' && x.trim() ? x.trim() : undefined;
}
