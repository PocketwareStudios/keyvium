// What the Mac (WebSocket server, in the app) and the Ubuntu agent (client) say to each other.
// JSON messages, each encrypted after a short clear handshake (src/core/secure.ts); svelte-appkit's
// server carries text only, so frames are base64.
//
// `side` is where the agent's screen is, seen from the Mac. When the agent is authoritative it
// owns the pointer while it is on its own screen, and the Mac drives its own cursor from the agent's
// relative motion until the pointer comes back over that same edge.
import type { Edge } from './screens.ts';

export const PROTOCOL_VERSION = 3;
export const DEFAULT_PORT = 24801;
export const BONJOUR_TYPE = '_mnm._tcp';

/** Input for the agent, applied in order: the same commands as linux/uinput.c, positions as 0..1. */
export type RemoteInput =
	| ['a', number, number] // pointer to x, y as fractions of the remote desktop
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
}

export type AgentMessage =
	| { t: 'hello'; v: number; name: string; desktop: Desktop } // first encrypted frame: proves the code
	| { t: 'desktop'; desktop: Desktop } // the layout changed
	// Agent authoritative:
	| { t: 'cross'; at: number } // the pointer goes over to the Mac, entering at `at` (0..1) along the edge
	| { t: 'input'; ev: AgentInput[] }
	| { t: 'released' } // the agent took the pointer back by itself (hotkey, watchdog)
	| { t: 'clip'; text: string }; // this machine's clipboard, sent as control leaves it

export type MacMessage =
	| ({ t: 'welcome'; name: string } & Role)
	| ({ t: 'role' } & Role) // settings changed in the app
	| { t: 'return'; at: number } // agent authoritative: the pointer comes back, at `at` along the edge
	| { t: 'input'; ev: RemoteInput[] }
	| { t: 'enter' }
	| { t: 'leave' } // pointer back on the Mac: release every key and button still down
	| { t: 'clip'; text: string } // the Mac's clipboard, sent as control leaves it
	| { t: 'ping' };

/** What the Mac app's settings decide for both machines. */
export interface Role {
	authority: Authority;
	side: Edge;
	/** Share the clipboard; when false neither side sends it. Absent from older apps: false. */
	clip?: boolean;
}

/** WebSocket close codes the Mac uses. */
export const CLOSE_BAD_CODE = 4001;
export const CLOSE_BUSY = 4009;
export const CLOSE_BAD_HELLO = 4002;
