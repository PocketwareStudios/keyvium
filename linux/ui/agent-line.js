// The local socket to the agent (agent/src/control.ts), for the window and the top-bar icon.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const SOCKET = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'mister-net-mouse.sock']);

Gio._promisify(Gio.SocketClient.prototype, 'connect_async', 'connect_finish');
Gio._promisify(Gio.DataInputStream.prototype, 'read_line_async', 'read_line_finish_utf8');

/** The agent's socket: calls onState(state), or onState(null) while the agent isn't running. */
export class AgentLine {
	constructor(onState) {
		this.onState = onState;
		this.out = null;
		this.run();
	}

	async run() {
		try {
			const connection = await new Gio.SocketClient().connect_async(Gio.UnixSocketAddress.new(SOCKET), null);
			this.connection = connection; // kept: collecting it would close the socket
			this.out = connection.get_output_stream();
			const input = new Gio.DataInputStream({ base_stream: connection.get_input_stream() });
			for (;;) {
				const [line] = await input.read_line_async(GLib.PRIORITY_DEFAULT, null);
				if (line === null) break;
				this.onState(JSON.parse(line));
			}
		} catch (e) {
			if (!(e instanceof GLib.Error)) logError(e);
		}
		this.out = null;
		this.onState(null);
		GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
			this.run();
			return GLib.SOURCE_REMOVE;
		});
	}

	send(message) {
		try {
			this.out?.write_all(new TextEncoder().encode(JSON.stringify(message) + '\n'), null);
		} catch (e) {
			logError(e);
		}
	}
}

/** The Mac's name, from its address: "ws://MacBook.local:24801" is "MacBook". */
export function macName(state) {
	const host = (state?.server ?? '').replace(/^ws:\/\//, '').replace(/:\d+$/, '');
	return /^[\d.]*$/.test(host) ? 'Mac' : host.replace(/\.local$/, '');
}
