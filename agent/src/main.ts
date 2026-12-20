// The Ubuntu agent: connects to the Mac app's WebSocket server. Two roles, chosen in the Mac app:
//  - the Mac is authoritative: replays the Mac's input here through uinput;
//  - this machine is authoritative: reads and grabs the real mouse (and the keyboard while the pointer
//    is on the Mac) through keyvium-capture, drives GNOME's pointer itself, and sends input to the Mac
//    once the pointer goes over the edge facing it.
//
//   node agent/agent/src/main.js --server ws://MacBook.local:24801 --code <code from the Mac app>
//
// --server and --code are saved to ~/.config/keyvium/agent.json, so later runs (and the
// systemd user service) need no flags. Reconnects every 2 s while the Mac is away. The window
// (linux/ui/main.js) shows the state and changes the settings through a local socket (control.ts),
// and can set the Mac's address and the code too: without them the agent waits.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { pointIn, rectsIn } from '../../src/core/placement.ts';
import {
	AGENT_SILENCE_MS,
	PING_MS,
	PROTOCOL_VERSION,
	settingsIn,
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
import { ControlServer, controlPath, serverAddress, type AgentState } from './control.ts';
import { followGnomeMouse, mouseDpi } from './gnome-mouse.ts';
import { nodeCrypto } from './node-crypto.ts';
import { boundingDesktop, queryMonitors, type LogicalMonitor } from './display.ts';
import { Tray } from './tray.ts';
import { Uinput, findHelper, type Button } from './uinput.ts';

const RECONNECT_MS = 2000;
const DESKTOP_POLL_MS = 5000;
/** When GNOME can't be asked: a common size, so motion still works (speed may be off). */
const FALLBACK_MONITORS: LogicalMonitor[] = [{ connector: '?', x: 0, y: 0, width: 1920, height: 1080, scale: 1 }];

interface Config {
	server?: string;
	code?: string;
	/** The top-bar icon; on unless turned off. */
	tray?: boolean;
}

const configDir = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'keyvium');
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
function saveConfig() {
	mkdirSync(configDir, { recursive: true });
	writeFileSync(configFile, JSON.stringify(config, null, '\t') + '\n', { mode: 0o600 });
}
if (flags.server || flags.code) saveConfig();

// ---- The window's view of the agent ----

const state: AgentState = {
	server: config.server ?? '',
	paired: strongCode(config.code ?? ''),
	connected: false,
	problem: '',
	pointer: 'here',
	settings: null,
	desktop: null,
	tray: config.tray !== false,
	devices: [],
	log: []
};
const control = new ControlServer(controlPath(), () => state, {
	set: (patch) => send({ t: 'set', ...settingsIn(patch) }),
	tray: (on) => {
		config.tray = state.tray = on;
		saveConfig();
		tray.show(on);
		control.changed();
	},
	connect: (server, code) => {
		if (server) config.server = serverAddress(server);
		if (code) config.code = code;
		saveConfig();
		state.server = config.server ?? '';
		state.paired = strongCode(config.code ?? '');
		reconnect();
	}
});

/** To the journal and the window. */
function say(text: string, bad = false) {
	if (bad) console.error(text);
	else console.log(text);
	state.log = [{ at: Date.now(), text }, ...state.log].slice(0, 40);
	control.changed();
}

/** Why there is no connection; said once, not at every retry. */
function problem(text: string) {
	if (text && text !== state.problem) say(text, true);
	state.problem = text;
	control.changed();
}

const helper = findHelper();
if (!helper) {
	console.error('build/keyvium-uinput is missing: run linux/build.sh (or set KEYVIUM_UINPUT)');
	process.exit(1);
}
const tray = new Tray(join(dirname(helper), '../linux/ui/tray.js'));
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
state.desktop = desktop;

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
		case 'm':
			ui.move(ev[1], ev[2]);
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

let keyboardsGrabbed = false;

function grabKeyboards(on: boolean) {
	keyboardsGrabbed = on;
	capture?.grabKeyboards(on);
	ui.pauseKeyMap(on);
}
// Again once keyd has found the new switch, in case an earlier agent died with the map paused.
setTimeout(() => ui.pauseKeyMap(keyboardsGrabbed), 2000);

/** Carries out what the authority logic decided. */
function run(r: AuthorityResult) {
	for (const l of r.local) {
		if (l.kind === 'moveTo') ui.moveTo(l.x, l.y);
		else if (l.kind === 'push') ui.move(l.dx, l.dy);
		else if (l.kind === 'button') ui.button(l.button as Button, l.down);
		else if (l.kind === 'wheel') ui.wheel(l.dy, l.dx);
		else ui.key(l.code, l.down ? 'down' : 'up');
	}
	if (r.cross !== undefined) {
		flush();
		send({ t: 'cross', ...r.cross });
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
	if (r.grabKeyboard !== undefined) grabKeyboards(r.grabKeyboard);
	if (r.released) {
		flush();
		send({ t: 'released' });
	}
	pointerAt(authority.where === 'mac' ? 'mac' : 'here');
}

function pointerAt(where: AgentState['pointer']) {
	if (state.pointer === where) return;
	state.pointer = where;
	control.changed();
}

function flush() {
	flushQueued = false;
	if (!toMac.length) return;
	send({ t: 'input', ev: toMac });
	toMac = [];
}

function setRole(settings: Settings) {
	const { authority: next, clip: share, cmdAsCtrl } = settings;
	const place = pointIn(settings.place) ?? authority.place;
	const screens = settings.screens ? rectsIn(settings.screens) : authority.macScreens;
	state.settings = { authority: next, place, screens, clip: share === true, cmdAsCtrl: cmdAsCtrl !== false };
	control.changed();
	shareClip = share === true;
	authority.place = place;
	authority.macScreens = screens;
	if (next === role) return;
	role = next;
	if (role === 'agent') {
		if (!capture) {
			const path = Capture.helperNextTo(helper!);
			if (!path) {
				say('build/keyvium-capture is missing: run linux/build.sh', true);
				role = 'mac';
				return;
			}
			let mice = 0;
			capture = new Capture(path, {
				input: onCaptured,
				device: (added, line) => {
					console.log(`${added ? '+' : '-'} ${line}`);
					// "+ mouse /dev/input/event5 Name", "- /dev/input/event5"
					const [kind, path, ...name] = line.split(' ');
					state.devices = state.devices.filter((d) => d.node !== (added ? path : kind));
					if (added) state.devices = [...state.devices, { node: path, kind, name: name.join(' ') }];
					control.changed();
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
					console.error('keyvium-capture released the grabs (no heartbeat): taking them again');
					const r = authority.forceLocal();
					run(r);
					send({ t: 'released' });
					if (role === 'agent') capture?.grabMice(true);
				}
			});
			setTimeout(() => {
				if (!mice) say('No mouse readable: run linux/setup-capture.sh once (sudo) to let the agent read and grab it.', true);
			}, 1500);
		}
		say('this machine is authoritative: driving the pointer');
		capture.grabMice(true);
		run({ local: authority.center(), toMac: [] });
	} else {
		say('the Mac is authoritative');
		stopAuthority();
		pointerAt('mac');
	}
}

function stopAuthority() {
	const r = authority.forceLocal();
	if (capture) {
		grabKeyboards(false);
		capture.grabMice(false);
	}
	for (const l of r.local) if (l.kind === 'moveTo') ui.moveTo(l.x, l.y);
	pointerAt('here');
}

// ---- Connection ----

let socket: WebSocket | null = null;
let channel: SecureChannel | null = null;
/** Ends the current attempt or connection. */
let hangUp: ((reason: string) => void) | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;

function reconnect() {
	state.problem = '';
	hangUp?.('settings changed');
	connect();
}

function send(message: AgentMessage) {
	if (socket?.readyState === WebSocket.OPEN && channel?.ready) socket.send(channel.seal(JSON.stringify(message)));
}

function connect() {
	clearTimeout(retry);
	const { server, code } = config;
	if (!server || !code) return problem('Not set up yet: enter the Mac\'s address and its pairing code (or run main.js --server ws://<mac>.local:24801 --code <code>).');
	if (!strongCode(code)) return problem('This is not a full pairing code: copy it from the Mac app (Copy code).');
	let ws: WebSocket;
	try {
		ws = new WebSocket(server);
	} catch {
		return problem(`${server} is not a valid address`);
	}
	const secure = new SecureChannel(nodeCrypto, 'agent', code);
	let welcomed = false;
	let over = false;
	let heardAt = performance.now();
	const pulse = setInterval(() => {
		// Longer before the welcome: the connection itself may take a while.
		if (performance.now() - heardAt > (welcomed ? AGENT_SILENCE_MS : 3 * AGENT_SILENCE_MS)) return end(0, 'the Mac stopped answering');
		if (welcomed) send({ t: 'ping' });
	}, PING_MS);

	/** Once per connection. Not left to the close event alone: a dead peer never answers a close. */
	function end(closeCode: number, reason: string) {
		if (over) return;
		over = true;
		clearInterval(pulse);
		ws.close();
		hangUp = null;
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
		state.connected = false;
		pointerAt('here');
		if (welcomed) say(`disconnected${reason ? `: ${reason}` : closeCode ? ` (${closeCode})` : ''}`);
		else if (closeCode === 4001) problem('The Mac refused the pairing code: copy it again from the Mac app.');
		else if (closeCode >= 4000) problem(`Refused by the Mac: ${reason}`);
		else problem(`Can't reach the Mac at ${server}: is it awake, with Keyvium open?`);
		control.changed();
		// A wrong code won't get better by itself: try less often.
		retry = setTimeout(connect, closeCode === 4001 ? 30_000 : RECONNECT_MS);
	}
	hangUp = (reason) => end(0, reason);
	ws.addEventListener('open', () => {
		ws.send(secure.keyFrame()); // then wait for the Mac's key
	});
	ws.addEventListener('message', (event) => {
		if (over) return;
		heardAt = performance.now();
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
				state.connected = true;
				state.problem = '';
				say(`connected to ${server}`);
				setRole(msg);
				if (msg.authority === 'mac') pointerAt('mac');
				return;
			case 'role':
				if (msg.authority !== role) pointerAt(msg.authority === 'mac' ? 'mac' : 'here');
				setRole(msg);
				return;
			case 'input':
				for (const ev of msg.ev) apply(ev);
				return;
			case 'leave':
				pointerAt('mac');
				releaseAll();
				void sendClip();
				return;
			case 'clip':
				receiveClip(msg.text);
				return;
			case 'return':
				if (role === 'agent' && authority.where === 'mac') run(authority.comeBack(pointIn(msg) ?? authority.place));
				return;
			case 'enter':
				pointerAt('here');
				return;
			case 'ping':
				return;
		}
	});
	ws.addEventListener('close', (event) => end(event.code, event.reason));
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
	if (JSON.stringify(d) !== JSON.stringify(desktop)) {
		desktop = d;
		state.desktop = d;
		control.changed();
		console.log(`desktop now ${d.width}×${d.height}`);
		send({ t: 'desktop', desktop });
	}
}, DESKTOP_POLL_MS);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.on(signal, () => {
		// Never hang on the way out: the helpers' grabs end with this process anyway.
		setTimeout(() => process.exit(0), 1000).unref();
		releaseAll();
		tray.show(false);
		control.close();
		capture?.close();
		void ui.close().then(() => process.exit(0));
	});
}

control.listen(() => tray.show(state.tray));
connect();
