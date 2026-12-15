// The Ubuntu agent: connects to the Mac app's WebSocket server and replays its input through uinput.
//
//   node agent/agent/src/main.js --server ws://MacBook.local:24801 --code 123456
//
// --server and --code are saved to ~/.config/mister-net-mouse/agent.json, so later runs (and the
// systemd user service) need no flags. Reconnects every 2 s while the Mac is away.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { PROTOCOL_VERSION, type AgentMessage, type Desktop, type MacMessage, type RemoteInput } from '../../src/core/protocol.ts';
import { queryDesktop } from './display.ts';
import { Uinput, findHelper, type Button } from './uinput.ts';

const RECONNECT_MS = 2000;
const DESKTOP_POLL_MS = 5000;
/** When GNOME can't be asked: a common size, so motion still works (speed may be off). */
const FALLBACK_DESKTOP: Desktop = { width: 1920, height: 1080 };

interface Config {
	server?: string;
	code?: string;
}

const configDir = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'mister-net-mouse');
const configFile = join(configDir, 'agent.json');

function loadConfig(): Config {
	try {
		return JSON.parse(readFileSync(configFile, 'utf8'));
	} catch {
		return {};
	}
}

const { values: flags } = parseArgs({ options: { server: { type: 'string' }, code: { type: 'string' } } });
const config = { ...loadConfig(), ...Object.fromEntries(Object.entries(flags).filter(([, v]) => v !== undefined)) } as Config;
if (flags.server || flags.code) {
	mkdirSync(configDir, { recursive: true });
	writeFileSync(configFile, JSON.stringify(config, null, '\t') + '\n', { mode: 0o600 });
}
if (!config.server || !config.code) {
	console.error('Usage: main.js --server ws://<mac>.local:24801 --code <pairing code shown in the Mac app>');
	process.exit(2);
}
const { server, code } = config as Required<Config>;

const helper = findHelper();
if (!helper) {
	console.error('build/mnm-uinput is missing: run linux/build.sh (or set MNM_UINPUT)');
	process.exit(1);
}
let ui: Uinput;
try {
	ui = await Uinput.start(helper);
} catch (e) {
	console.error((e as Error).message);
	process.exit(1);
}
console.log('virtual devices:', ui.nodes);

let desktop: Desktop = (await queryDesktop()) ?? FALLBACK_DESKTOP;
console.log(`desktop ${desktop.width}×${desktop.height}`);

// Held on this machine because of the Mac: released when the pointer leaves or the link drops.
const keys = new Set<number>();
const buttons = new Set<Button>();

function releaseAll() {
	for (const b of buttons) ui.button(b, false);
	for (const k of keys) ui.key(k, 'up');
	buttons.clear();
	keys.clear();
}

function apply(ev: RemoteInput) {
	switch (ev[0]) {
		case 'a':
			ui.moveTo(ev[1], ev[2]);
			return;
		case 'b': {
			const b = ev[1] as Button;
			if (!(b >= 0 && b <= 4)) return;
			if (ev[2]) buttons.add(b);
			else buttons.delete(b);
			ui.button(b, ev[2] === 1);
			return;
		}
		case 'w':
			ui.wheel(ev[1], ev[2]);
			return;
		case 'k':
			if (ev[2]) keys.add(ev[1]);
			else keys.delete(ev[1]);
			ui.key(ev[1], ev[2] ? 'down' : 'up');
			return;
	}
}

let socket: WebSocket | null = null;

function send(message: AgentMessage) {
	if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function connect() {
	const ws = new WebSocket(server);
	socket = ws;
	let welcomed = false;
	ws.addEventListener('open', () => {
		send({ t: 'hello', v: PROTOCOL_VERSION, name: hostname(), code, desktop });
	});
	ws.addEventListener('message', (event) => {
		let msg: MacMessage;
		try {
			msg = JSON.parse(String(event.data));
		} catch {
			return;
		}
		switch (msg.t) {
			case 'welcome':
				welcomed = true;
				console.log(`connected to ${server}`);
				return;
			case 'input':
				for (const ev of msg.ev) apply(ev);
				return;
			case 'leave':
				releaseAll();
				return;
			case 'enter':
			case 'ping':
				return;
		}
	});
	ws.addEventListener('close', (event) => {
		releaseAll();
		if (welcomed) console.log(`disconnected (${event.code}${event.reason ? `: ${event.reason}` : ''})`);
		else if (event.code >= 4000) console.error(`refused by the Mac (${event.code}: ${event.reason})`);
		socket = null;
		// A wrong code won't get better by itself: try less often.
		setTimeout(connect, event.code === 4001 ? 30_000 : RECONNECT_MS);
	});
	ws.addEventListener('error', () => {
		// 'close' follows and reconnects; nothing to add here.
	});
}

setInterval(async () => {
	const d = await queryDesktop();
	if (d && (d.width !== desktop.width || d.height !== desktop.height)) {
		desktop = d;
		console.log(`desktop now ${d.width}×${d.height}`);
		send({ t: 'desktop', desktop });
	}
}, DESKTOP_POLL_MS);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.on(signal, async () => {
		releaseAll();
		await ui.close();
		process.exit(0);
	});
}

console.log(`connecting to ${server}`);
connect();
