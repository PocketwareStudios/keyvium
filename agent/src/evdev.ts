// Reads struct input_event records from /dev/input/eventN (64-bit Linux: 24 bytes each), to check
// what the kernel delivered from our own virtual devices. Needs read access to the node (the udev rule
// in linux/60-mister-net-mouse.rules grants it for "Mister Net Mouse *" devices).
import { open, type FileHandle } from 'node:fs/promises';

export const EV_SYN = 0;
export const EV_KEY = 1;
export const EV_REL = 2;
export const EV_ABS = 3;

export interface InputEvent {
	type: number;
	code: number;
	value: number;
}

const SIZE = 24;

export class EventReader {
	readonly events: InputEvent[] = [];
	private closed = false;
	private readonly file: FileHandle;

	private constructor(file: FileHandle) {
		this.file = file;
	}

	/** Retries for up to `waitMs` while access is refused: udev sets the node's ACL a moment after it appears. */
	static async open(node: string, waitMs = 3000): Promise<EventReader> {
		const deadline = Date.now() + waitMs;
		let file: FileHandle;
		for (;;) {
			try {
				file = await open(node, 'r');
				break;
			} catch (e) {
				const code = (e as NodeJS.ErrnoException).code;
				if ((code !== 'EACCES' && code !== 'ENOENT') || Date.now() > deadline) throw e;
				await new Promise((r) => setTimeout(r, 50));
			}
		}
		const reader = new EventReader(file);
		void reader.loop();
		return reader;
	}

	private async loop() {
		const buf = Buffer.alloc(SIZE * 64);
		while (!this.closed) {
			let n: number;
			try {
				({ bytesRead: n } = await this.file.read(buf, 0, buf.length, null));
			} catch {
				return; // closed under us
			}
			if (n === 0) return;
			for (let off = 0; off + SIZE <= n; off += SIZE) {
				const type = buf.readUInt16LE(off + 16);
				if (type === EV_SYN) continue;
				this.events.push({ type, code: buf.readUInt16LE(off + 18), value: buf.readInt32LE(off + 20) });
			}
		}
	}

	async close() {
		this.closed = true;
		await this.file.close();
	}
}
