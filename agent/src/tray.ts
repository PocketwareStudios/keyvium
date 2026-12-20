// Keeps the top-bar icon (linux/ui/tray.js, run by GJS) up while it is wanted. The agent runs it rather
// than the window, so it stays when the window is closed and comes back at login.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';

const RETRY_MS = 5000;

export class Tray {
	private readonly script: string;
	private child: ChildProcess | null = null;
	private retry: ReturnType<typeof setTimeout> | undefined;

	constructor(script: string) {
		this.script = script;
	}

	show(on: boolean) {
		clearTimeout(this.retry);
		if (!on) {
			const child = this.child;
			this.child = null; // so its end doesn't start another
			child?.kill();
			return;
		}
		if (this.child || !existsSync(this.script)) return;
		const child = spawn('gjs', ['-m', this.script], { stdio: ['ignore', 'ignore', 'inherit'] });
		this.child = child;
		child.on('error', (e) => {
			console.error(`no top-bar icon: ${e.message}`);
			this.child = null; // no gjs: trying again won't help
		});
		child.on('exit', () => {
			if (this.child !== child) return;
			this.child = null;
			this.retry = setTimeout(() => this.show(true), RETRY_MS);
		});
	}
}
