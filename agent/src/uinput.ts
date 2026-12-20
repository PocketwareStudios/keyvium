// Drives linux/uinput.c (build/keyvium-uinput): three virtual devices, one command per line on its stdin.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

/** build/keyvium-uinput, found by going up from this file: agent/src/ in the repo, agent/agent/src/ once deployed. */
export function findHelper(): string | undefined {
	if (process.env.KEYVIUM_UINPUT) return process.env.KEYVIUM_UINPUT;
	let dir = dirname(fileURLToPath(import.meta.url));
	for (let i = 0; i < 4; i++) {
		dir = dirname(dir);
		const candidate = join(dir, 'build', 'keyvium-uinput');
		if (existsSync(candidate)) return candidate;
	}
}

/** linux/setup-mac-keyboard.sh puts it there: keyd then gives an Apple keyboard the Mac's shortcuts. */
const KEY_MAP = '/etc/keyd/keyvium.conf';

export const ABS_MAX = 65535;

export type Button = 0 | 1 | 2 | 3 | 4; // left, right, middle, back, forward

export interface DeviceNodes {
	keyboard: string;
	pointer: string;
	tablet: string;
}

export class Uinput {
	private readonly child: ChildProcessWithoutNullStreams;
	readonly nodes: DeviceNodes;

	private constructor(child: ChildProcessWithoutNullStreams, nodes: DeviceNodes) {
		this.child = child;
		this.nodes = nodes;
	}

	/** Starts the helper and waits for its devices. */
	static start(helper: string): Promise<Uinput> {
		const child = spawn(helper, existsSync(KEY_MAP) ? ['--key-map'] : [], { stdio: ['pipe', 'pipe', 'pipe'] });
		let stderr = '';
		child.stderr.on('data', (d) => (stderr += d));
		return new Promise((resolve, reject) => {
			const lines = createInterface({ input: child.stdout });
			child.on('error', reject);
			child.on('close', (code) => reject(new Error(stderr.trim() || `keyvium-uinput exited (${code})`)));
			lines.once('line', (line) => {
				const m = /^ready keyboard=(\S+) pointer=(\S+) tablet=(\S+)$/.exec(line);
				if (!m) return reject(new Error(`keyvium-uinput: unexpected "${line}"`));
				child.removeAllListeners('close');
				child.on('close', (code) => {
					if (code) console.error(`keyvium-uinput exited (${code}): ${stderr.trim()}`);
				});
				resolve(new Uinput(child, { keyboard: m[1], pointer: m[2], tablet: m[3] }));
			});
		});
	}

	private send(line: string) {
		this.child.stdin.write(line + '\n');
	}

	move(dx: number, dy: number) {
		this.send(`m ${Math.round(dx)} ${Math.round(dy)}`);
	}

	/** x, y as fractions of the desktop, 0..1. */
	moveTo(x: number, y: number) {
		this.send(`a ${Math.round(x * ABS_MAX)} ${Math.round(y * ABS_MAX)}`);
	}

	button(button: Button, down: boolean) {
		this.send(`b ${button} ${down ? 1 : 0}`);
	}

	/** Linux evdev key code (KEY_*). */
	key(code: number, state: 'up' | 'down' | 'repeat') {
		this.send(`k ${code} ${state === 'up' ? 0 : state === 'down' ? 1 : 2}`);
	}

	/** In 1/120 notches; positive scrolls up / right. */
	wheel(dy: number, dx = 0) {
		this.send(`w ${Math.round(dy)} ${Math.round(dx)}`);
	}

	/** Pauses keyd's key map, so the Mac gets the keys as they are on the keyboard. */
	pauseKeyMap(on: boolean) {
		this.send(`p ${on ? 1 : 0}`);
	}

	close(): Promise<void> {
		return new Promise((resolve) => {
			if (this.child.exitCode !== null) return resolve();
			this.child.once('exit', () => resolve());
			this.send('q');
			this.child.stdin.end();
		});
	}
}
