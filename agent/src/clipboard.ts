// Ubuntu's clipboard, from a background service.
//
// GNOME (Mutter) gives Wayland clipboard access only to the focused window, but it bridges the
// clipboard to Xwayland, where any X client may read and own it. So xclip is the first choice: no
// window, no focus change. wl-paste / wl-copy (wl-clipboard) is the fallback; on GNOME it briefly
// opens a surface to get focus. KEYVIUM_CLIPBOARD=xclip|wl forces one.
//
// The systemd user service may start before GNOME exports DISPLAY and XAUTHORITY to it, so they are
// found here when missing: Xwayland is :0, its cookie is /run/user/<uid>/.mutter-Xwaylandauth.*.
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_CLIP_CHARS } from '../../src/core/clipboard.ts';

type Tool = 'xclip' | 'wl';

const READ_TIMEOUT_MS = 2000;

function has(command: string): boolean {
	return spawnSync('sh', ['-c', `command -v ${command}`], { stdio: 'ignore' }).status === 0;
}

function environment(): NodeJS.ProcessEnv {
	const env = { ...process.env };
	const runtime = env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 1000}`;
	env.XDG_RUNTIME_DIR = runtime;
	env.DISPLAY ??= ':0';
	if (!env.XAUTHORITY) {
		try {
			const cookie = readdirSync(runtime).find((f) => f.startsWith('.mutter-Xwaylandauth.'));
			if (cookie) env.XAUTHORITY = join(runtime, cookie);
		} catch {
			// no runtime dir: xclip will say so
		}
	}
	env.WAYLAND_DISPLAY ??= 'wayland-0';
	return env;
}

export class Clipboard {
	private found: Tool | null = null;
	private warned = false;

	/** The tool in use; looked for again while there is none, so installing xclip needs no restart. */
	get tool(): Tool | null {
		if (this.found) return this.found;
		const forced = process.env.KEYVIUM_CLIPBOARD;
		if (forced === 'xclip' || forced === 'wl') this.found = forced;
		else if (has('xclip')) this.found = 'xclip';
		else if (has('wl-paste') && has('wl-copy')) this.found = 'wl';
		if (this.found) this.warned = false;
		return this.found;
	}

	/** The clipboard's text; null when empty, not text, or unreadable. */
	read(): Promise<string | null> {
		if (!this.tool) return this.missing();
		const [cmd, args] =
			this.tool === 'xclip'
				? ['xclip', ['-selection', 'clipboard', '-o', '-t', 'UTF8_STRING']]
				: ['wl-paste', ['--no-newline', '--type', 'text/plain;charset=utf-8']];
		return new Promise((resolve) => {
			const child = spawn(cmd, args, { env: environment(), stdio: ['ignore', 'pipe', 'pipe'] });
			const chunks: Buffer[] = [];
			let size = 0;
			let err = '';
			const timer = setTimeout(() => child.kill(), READ_TIMEOUT_MS);
			child.stdout.on('data', (c: Buffer) => {
				size += c.length;
				// Too large to send anyway: stop reading, the caller sees it as too long.
				if (size > MAX_CLIP_CHARS * 4) child.kill();
				else chunks.push(c);
			});
			child.stderr.on('data', (c: Buffer) => (err += c));
			child.on('error', (e) => {
				clearTimeout(timer);
				this.warn(`${cmd}: ${e.message}`);
				resolve(null);
			});
			child.on('close', (status) => {
				clearTimeout(timer);
				if (size > MAX_CLIP_CHARS * 4) return resolve('x'.repeat(MAX_CLIP_CHARS + 1));
				// Exit 1 with "target … not available" is an empty or non-text clipboard: not a fault.
				if (status !== 0) {
					if (err && !/not available|No selection|Nothing is copied|No suitable type/i.test(err)) this.warn(`${cmd}: ${err.trim()}`);
					return resolve(null);
				}
				resolve(Buffer.concat(chunks).toString('utf8'));
			});
		});
	}

	/** Makes `text` the clipboard. The tool stays in the background to serve it until replaced. */
	write(text: string) {
		if (!this.tool) return void this.missing();
		const [cmd, args] =
			this.tool === 'xclip'
				? ['xclip', ['-selection', 'clipboard', '-i']]
				: ['wl-copy', ['--type', 'text/plain;charset=utf-8']];
		const child = spawn(cmd, args, { env: environment(), stdio: ['pipe', 'ignore', 'pipe'], detached: true });
		let err = '';
		child.stderr.on('data', (c: Buffer) => (err += c));
		child.on('error', (e) => this.warn(`${cmd}: ${e.message}`));
		// 'exit', not 'close': the forked child that serves the text keeps stderr open.
		child.on('exit', (status) => {
			if (status) this.warn(`${cmd} exited ${status}${err ? `: ${err.trim()}` : ''}`);
		});
		child.stdin.end(text);
		child.unref();
	}

	private missing(): Promise<null> {
		this.warn('No clipboard tool: install xclip (sudo apt install xclip) to share the clipboard.');
		return Promise.resolve(null);
	}

	private warn(message: string) {
		if (this.warned) return;
		this.warned = true; // once: the next crossing would only repeat it
		console.error(message);
	}
}
