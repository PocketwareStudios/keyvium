// The Ubuntu agent: connects to the Mac app's WebSocket server. Two roles, chosen in the Mac app:
//  - the Mac is authoritative: replays the Mac's input here through uinput;
//  - this machine is authoritative: reads and grabs the real mouse (and the keyboard while the pointer
//    is on the Mac) through mnm-capture, drives GNOME's pointer itself, and sends input to the Mac
//    once the pointer goes over the edge facing it.
//
//   node agent/agent/src/main.js --server ws://MacBook.local:24801 --code <code from the Mac app>
//
// --server and --code are saved to ~/.config/mister-net-mouse/agent.json, so later runs (and the
// systemd user service) need no flags. Reconnects every 2 s while the Mac is away.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { OPPOSITE } from '../../src/core/pointer.ts';
import {
	PROTOCOL_VERSION,
	type AgentInput,
	type AgentMessage,
	type Authority as Role,
	type Desktop,
	type MacMessage,
	type RemoteInput,
	type Role as Settings
} from '../../src/core/protocol.ts';
import { SecureChannel, isKeyFrame, strongCode } from '../../src/core/secure.ts';
import { Authority, type AuthorityResult, type Captured } from './authority.ts';
import { ClipSync } from '../../src/core/clipboard.ts';
import { Capture } from './capture.ts';
import { Clipboard } from './clipboard.ts';
import { followGnomeMouse, mouseDpi } from './gnome-mouse.ts';
import { nodeCrypto } from './node-crypto.ts';
import { boundingDesktop, queryMonitors, type LogicalMonitor } from './display.ts';
import { Uinput, findHelper, type Button } from './uinput.ts';

const RECONNECT_MS = 2000;
const DESKTOP_POLL_MS = 5000;
/** When GNOME can't be asked: a common size, so motion still works (speed may be off). */
const FALLBACK_MONITORS: LogicalMonitor[] = [{ connector: '?', x: 0, y: 0, width: 1920, height: 1080, scale: 1 }];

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
if (!strongCode(code)) {
	console.error('This pairing code is from before encryption: copy the new one from the Mac app (Copy code) and run once with --code <code>.');
	process.exit(2);
}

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

let monitors: LogicalMonitor[] = (await queryMonitors()) ?? FALLBACK_MONITORS;
let desktop: Desktop = boundingDesktop(monitors)!;
console.log(`desktop ${desktop.width}×${desktop.height}`);

// ---- The Mac is authoritative: replay its input ----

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

// ---- Clipboard: follows the pointer (src/core/clipboard.ts) ----

const clipboard = new Clipboard();
const clip = new ClipSync();
let shareClip = false;
console.log(clipboard.tool ? `clipboard via ${clipboard.tool === 'wl' ? 'wl-clipboard' : 'xclip'}` : 'no clipboard tool (install xclip to share the clipboard)');

/** Control is leaving this machine: send the clipboard if it changed. */
async function sendClip() {
	if (!shareClip) return; // read() says once if there is no clipboard tool
	const text = clip.outgoing(await clipboard.read());
	if (text !== undefined) send({ t: 'clip', text });
	else if (clip.tooLarge) console.error('The copied text is too large to share (over a million characters).');
}

function receiveClip(text: string) {
	if (!shareClip) return;
	const t = clip.incoming(text);
	if (t !== undefined) clipboard.write(t);
}

// ---- This machine is authoritative ----

const authority = new Authority();
authority.monitors = monitors;
void followGnomeMouse((s) => {
	Object.assign(authority.accel.settings, s);
	const { speed, profile, dpi } = authority.accel.settings;
	console.log(`pointer: GNOME speed ${speed.toFixed(2)}, ${profile}, ${dpi} dpi`);
});
let capture: Capture | null = null;
let role: Role = 'mac';
let toMac: AgentInput[] = [];
let flushQueued = false;

function onCaptured(e: Captured) {
	if (role !== 'agent' || !socket) return;
	run(authority.handle([e]));
}

/** Carries out what the authority logic decided. */
function run(r: AuthorityResult) {
	for (const l of r.local) {
		if (l.kind === 'moveTo') ui.moveTo(l.x, l.y);
		else if (l.kind === 'button') ui.button(l.button as Button, l.down);
		else if (l.kind === 'wheel') ui.wheel(l.dy, l.dx);
		else ui.key(l.code, l.down ? 'down' : 'up');
	}
	if (r.cross !== undefined) {
		flush();
		send({ t: 'cross', at: r.cross });
		void sendClip();
	}
	if (r.toMac.length) {
		toMac.push(...r.toMac);
		// Lines read together go out as one message.
		if (!flushQueued) {
			flushQueued = true;
			setImmediate(flush);
		}
	}
	if (r.grabKeyboard !== undefined) capture?.grabKeyboards(r.grabKeyboard);
	if (r.released) {
		flush();
		send({ t: 'released' });
	}
}

function flush() {
	flushQueued = false;
	if (!toMac.length) return;
	send({ t: 'input', ev: toMac });
	toMac = [];
}

function setRole({ authority: next, side, clip: share }: Settings) {
	shareClip = share === true;
	authority.macSide = OPPOSITE[side];
	if (next === role) return;
	role = next;
	if (role === 'agent') {
		if (!capture) {
			const path = Capture.helperNextTo(helper!);
			if (!path) {
				console.error('build/mnm-capture is missing: run linux/build.sh');
				role = 'mac';
				return;
			}
			let mice = 0;
			capture = new Capture(path, {
				input: onCaptured,
				device: (added, line) => {
					console.log(`${added ? '+' : '-'} ${line}`);
					if (added && /^(mouse|both) /.test(line)) {
						mice++;
						const node = line.split(' ')[1];
						void mouseDpi(node).then((dpi) => {
							if (dpi && dpi !== authority.accel.settings.dpi) {
								authority.accel.settings.dpi = dpi;
								console.log(`pointer: ${node} is ${dpi} dpi`);
							}
						});
					}
				},
				watchdog: () => {
					console.error('mnm-capture released the grabs (no heartbeat): taking them again');
					const r = authority.forceLocal();
					run(r);
					send({ t: 'released' });
					if (role === 'agent') capture?.grabMice(true);
				}
			});
			setTimeout(() => {
				if (!mice) console.error('No mouse readable: run linux/setup-capture.sh once (sudo) to let the agent read and grab it.');
			}, 1500);
		}
		console.log('this machine is authoritative: driving the pointer');
		capture.grabMice(true);
		run({ local: authority.center(), toMac: [] });
	} else {
		console.log('the Mac is authoritative');
		stopAuthority();
	}
}

function stopAuthority() {
	const r = authority.forceLocal();
	if (capture) {
		capture.grabKeyboards(false);
		capture.grabMice(false);
	}
	for (const l of r.local) if (l.kind === 'moveTo') ui.moveTo(l.x, l.y);
}

// ---- Connection ----

let socket: WebSocket | null = null;
let channel: SecureChannel | null = null;

function send(message: AgentMessage) {
	if (socket?.readyState === WebSocket.OPEN && channel?.ready) socket.send(channel.seal(JSON.stringify(message)));
}

function connect() {
	const ws = new WebSocket(server);
	const secure = new SecureChannel(nodeCrypto, 'agent', code);
	let welcomed = false;
	ws.addEventListener('open', () => {
		ws.send(secure.keyFrame()); // then wait for the Mac's key
	});
	ws.addEventListener('message', (event) => {
		const frame = String(event.data);
		if (!secure.ready) {
			let key: unknown;
			try {
				key = JSON.parse(frame);
			} catch {
				return ws.close();
			}
			if (!isKeyFrame(key)) return ws.close();
			secure.start(key.key);
			socket = ws;
			channel = secure;
			send({ t: 'hello', v: PROTOCOL_VERSION, name: hostname(), desktop });
			return;
		}
		const text = secure.open(frame);
		if (text === null) {
			// Not from someone with the code (or tampered with): drop the connection.
			console.error(welcomed ? 'a frame from the Mac did not authenticate: reconnecting' : 'the Mac did not prove it has the pairing code');
			return ws.close();
		}
		let msg: MacMessage;
		try {
			msg = JSON.parse(text);
		} catch {
			return;
		}
		switch (msg.t) {
			case 'welcome':
				welcomed = true;
				clip.last = null; // the Mac may have restarted
				console.log(`connected to ${server}`);
				setRole(msg);
				return;
			case 'role':
				setRole(msg);
				return;
			case 'input':
				for (const ev of msg.ev) apply(ev);
				return;
			case 'leave':
				releaseAll();
				void sendClip();
				return;
			case 'clip':
				receiveClip(msg.text);
				return;
			case 'return':
				if (role === 'agent' && authority.where === 'mac') run(authority.comeBack(msg.at));
				return;
			case 'enter':
			case 'ping':
				return;
		}
	});
	ws.addEventListener('close', (event) => {
		releaseAll();
		if (socket === ws) {
			socket = null;
			channel = null;
		}
		// Without the Mac, GNOME gets the real mouse and keyboard back.
		if (role === 'agent') {
			role = 'mac';
			stopAuthority();
		}
		if (welcomed) console.log(`disconnected (${event.code}${event.reason ? `: ${event.reason}` : ''})`);
		else if (event.code >= 4000) console.error(`refused by the Mac (${event.code}: ${event.reason})`);
		// A wrong code won't get better by itself: try less often.
		setTimeout(connect, event.code === 4001 ? 30_000 : RECONNECT_MS);
	});
	ws.addEventListener('error', () => {
		// 'close' follows and reconnects; nothing to add here.
	});
}

setInterval(async () => {
	const m = await queryMonitors();
	if (!m) return;
	const d = boundingDesktop(m)!;
	monitors = m;
	authority.monitors = m;
	if (d.width !== desktop.width || d.height !== desktop.height) {
		desktop = d;
		console.log(`desktop now ${d.width}×${d.height}`);
		send({ t: 'desktop', desktop });
	}
}, DESKTOP_POLL_MS);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.on(signal, () => {
		// Never hang on the way out: the helpers' grabs end with this process anyway.
		setTimeout(() => process.exit(0), 1000).unref();
		releaseAll();
		capture?.close();
		void ui.close().then(() => process.exit(0));
	});
}

console.log(`connecting to ${server}`);
connect();
