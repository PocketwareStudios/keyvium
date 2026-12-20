// What the Mac (WebSocket server, in the app) and the Ubuntu agent (client) say to each other.
// JSON messages, each encrypted after a short clear handshake (src/core/secure.ts); svelte-appkit's
// server carries text only, so frames are base64.
//
// `place` is where the agent's desktop is next to the Mac's (placement.ts). When the agent is
// authoritative it owns the pointer while it is on its own screens, and the Mac drives its own cursor
// from the agent's relative motion until the pointer goes back over a shared edge. Points in messages
// are in the shared space, the Mac's display coordinates.
import { pointIn } from './placement.ts';
import type { Point, Rect } from './screens.ts';

export const PROTOCOL_VERSION = 4;
export const DEFAULT_PORT = 24801;
export const BONJOUR_TYPE = '_keyvium._tcp';

/** Input for the agent, applied in order: the same commands as linux/uinput.c, positions as 0..1. */
export type RemoteInput =
	| ['a', number, number] // pointer to x, y as fractions of the remote desktop
	| ['m', number, number] // push by dx, dy against an edge it is held at (opens hidden docks); older agents ignore it
	| ['b', number, 0 | 1] // button 0 left, 1 right, 2 middle, 3 back, 4 forward; up / down
	| ['w', number, number] // wheel dy, dx in 1/120 notches; positive = up / right
	| ['k', number, 0 | 1]; // evdev key code; up / down

/** Input from the agent when it is authoritative: relative motion, buttons 0..4, wheel, evdev keys. */
export type AgentInput =
	| ['r', number, number] // move by dx, dy (agent pixels, acceleration applied)
	| ['b', number, 0 | 1]
	| ['w', number, number] // wheel dy, dx in 1/120 notches; positive = up / right
	// evdev key; up / down / still held (Linux's repeat: the Mac repeats at its own rate while these
	// keep coming, and stops if they don't)
	| ['k', number, 0 | 1 | 2];

/** Which machine owns the real mouse and keyboard. */
export type Authority = 'mac' | 'agent';

export interface Desktop {
	width: number;
	height: number;
	/** Its screens, from the desktop's top-left corner. */
	monitors: Rect[];
}

export type AgentMessage =
	| { t: 'hello'; v: number; name: string; desktop: Desktop } // first encrypted frame: proves the code
	| { t: 'desktop'; desktop: Desktop } // the layout changed
	// Agent authoritative:
	| ({ t: 'cross' } & Point) // the pointer goes over to the Mac, to this point
	| { t: 'input'; ev: AgentInput[] }
	| { t: 'released' } // the agent took the pointer back by itself (hotkey, watchdog)
	| { t: 'clip'; text: string } // this machine's clipboard, sent as control leaves it
	| ({ t: 'set' } & Partial<Role>) // changed in the Ubuntu window; the Mac keeps the settings and answers with `role`
	| { t: 'ping' }; // every PING_MS; the Mac answers with a ping

export type MacMessage =
	| ({ t: 'welcome'; name: string } & Role)
	| ({ t: 'role' } & Role) // settings changed in the app
	| ({ t: 'return' } & Point) // agent authoritative: the pointer goes back, to this point
	| { t: 'input'; ev: RemoteInput[] }
	| { t: 'enter' }
	| { t: 'leave' } // pointer back on the Mac: release every key and button still down
	| { t: 'clip'; text: string } // the Mac's clipboard, sent as control leaves it
	| { t: 'ping' };

/** What the Mac app's settings decide for both machines. */
export interface Role {
	authority: Authority;
	/** Where the agent's desktop is, in the Mac's display coordinates. */
	place: Point;
	/** The Mac's screens (from the Mac only). */
	screens?: Rect[];
	/** Share the clipboard; when false neither side sends it. Absent from older apps: false. */
	clip?: boolean;
	/** ⌘ types Ctrl on Ubuntu, and its Ctrl types ⌘ on the Mac. */
	cmdAsCtrl?: boolean;
}

/** The valid settings in a `set` message; anything else is left out. */
export function settingsIn(x: Record<string, unknown>): Partial<Role> {
	const r: Partial<Role> = {};
	if (x.authority === 'mac' || x.authority === 'agent') r.authority = x.authority;
	const place = pointIn(x.place);
	if (place) r.place = place;
	if (typeof x.clip === 'boolean') r.clip = x.clip;
	if (typeof x.cmdAsCtrl === 'boolean') r.cmdAsCtrl = x.cmdAsCtrl;
	return r;
}

// A network drop or a sleeping machine can end a connection without either side hearing about it.
// So the agent pings, the Mac answers, and each side drops a peer it hasn't heard from.
export const PING_MS = 1000;
/** The agent gives up sooner: it may be holding the real mouse and keyboard for the Mac. */
export const AGENT_SILENCE_MS = 5000;
export const MAC_SILENCE_MS = 8000;

/** WebSocket close codes the Mac uses. */
export const CLOSE_BAD_CODE = 4001;
export const CLOSE_BUSY = 4009;
export const CLOSE_BAD_HELLO = 4002;
