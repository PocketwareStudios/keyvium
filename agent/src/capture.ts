// Drives linux/capture.c (build/keyvium-capture): the real keyboards and mice, read and grabbed on demand.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Captured } from './authority.ts';

export interface CaptureEvents {
	input(e: Captured): void;
	device(added: boolean, line: string): void;
	watchdog(): void;
}

export class Capture {
	private child: ChildProcessWithoutNullStreams;
	private heartbeat: ReturnType<typeof setInterval> | undefined;
	private grabs = { mouse: false, keyboard: false };

	constructor(helper: string, on: CaptureEvents) {
		this.child = spawn(helper, [], { stdio: ['pipe', 'pipe', 'pipe'] });
		this.child.stderr.on('data', (d) => process.stderr.write(d));
		this.child.on('exit', (code) => console.error(`keyvium-capture exited (${code})`));
		createInterface({ input: this.child.stdout }).on('line', (line) => {
			const [kind, ...rest] = line.split(' ');
			const n = rest.map(Number);
			switch (kind) {
				case 'm':
					return on.input({ kind: 'move', dx: n[0], dy: n[1], t: Number.isFinite(n[2]) ? n[2] : undefined });
				case 'w':
					return on.input({ kind: 'wheel', dy: n[0], dx: n[1] });
				case 'b':
					return on.input({ kind: 'button', button: n[0], down: n[1] === 1, grabbed: n[2] === 1 });
				case 'k':
					return on.input({ kind: 'key', code: n[0], value: n[1] as 0 | 1 | 2, grabbed: n[2] === 1 });
				case 'dev':
					return on.device(rest[0] === '+', rest.slice(1).join(' '));
				case 'released':
					this.grabs = { mouse: false, keyboard: false };
					return on.watchdog();
			}
		});
	}

	/** keyvium-capture next to keyvium-uinput. */
	static helperNextTo(uinputHelper: string): string | undefined {
		const p = join(dirname(uinputHelper), 'keyvium-capture');
		return existsSync(p) ? p : undefined;
	}

	grabMice(on: boolean) {
		this.grabs.mouse = on;
		this.child.stdin.write(`gm ${on ? 1 : 0}\n`);
		this.keepAlive();
	}

	grabKeyboards(on: boolean) {
		this.grabs.keyboard = on;
		this.child.stdin.write(`gk ${on ? 1 : 0}\n`);
		this.keepAlive();
	}

	/** While anything is grabbed, tell the helper we're alive (its watchdog releases after 2 s). */
	private keepAlive() {
		const needed = this.grabs.mouse || this.grabs.keyboard;
		if (needed && !this.heartbeat) this.heartbeat = setInterval(() => this.child.stdin.write('h\n'), 500);
		if (!needed && this.heartbeat) {
			clearInterval(this.heartbeat);
			this.heartbeat = undefined;
		}
	}

	close() {
		if (this.heartbeat) clearInterval(this.heartbeat);
		this.child.stdin.end();
	}
}
