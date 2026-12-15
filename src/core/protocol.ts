// What the Mac (WebSocket server, in the app) and the Ubuntu agent (client) say to each other.
// JSON text messages; svelte-appkit's server carries text only.

export const PROTOCOL_VERSION = 1;
export const DEFAULT_PORT = 24801;
export const BONJOUR_TYPE = '_mnm._tcp';

/** Input for the agent, applied in order: the same commands as linux/uinput.c, positions as 0..1. */
export type RemoteInput =
	| ['a', number, number] // pointer to x, y as fractions of the remote desktop
	| ['b', number, 0 | 1] // button 0 left, 1 right, 2 middle, 3 back, 4 forward; up / down
	| ['w', number, number] // wheel dy, dx in 1/120 notches; positive = up / right
	| ['k', number, 0 | 1]; // evdev key code; up / down

export interface Desktop {
	width: number;
	height: number;
}

export type AgentMessage =
	| { t: 'hello'; v: number; name: string; code: string; desktop: Desktop }
	| { t: 'desktop'; desktop: Desktop }; // the layout changed

export type MacMessage =
	| { t: 'welcome'; name: string }
	| { t: 'input'; ev: RemoteInput[] }
	| { t: 'enter' }
	| { t: 'leave' } // pointer back on the Mac: release every key and button still down
	| { t: 'ping' };

/** WebSocket close codes the Mac uses. */
export const CLOSE_BAD_CODE = 4001;
export const CLOSE_BUSY = 4009;
export const CLOSE_BAD_HELLO = 4002;
