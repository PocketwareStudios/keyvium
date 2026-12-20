// The Ubuntu window (GTK 4 + libadwaita, run by GJS: all part of Ubuntu Desktop, nothing to install
// or build). It shows the agent's state and changes settings through the agent's local socket
// (agent/src/control.ts). The Mac keeps the settings, so a change goes there and comes back.
//   gjs -m linux/ui/main.js                  the window
//   gjs -m linux/ui/main.js --snapshot <png> writes a picture of it, then quits
import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';
import { AgentLine, macName } from './agent-line.js';

const APP_ID = 'com.pocketwarestudios.MisterNetMouse';
const SERVICE = 'mister-net-mouse-agent.service';

const OPPOSITE = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
const PLACES = [['left', 'Left'], ['right', 'Right'], ['top', 'Above'], ['bottom', 'Below']];

/** A row with a choice of buttons; onPick(name) only when the user picks. */
function choiceRow(title, subtitle, choices, onPick) {
	const row = new Adw.ActionRow({ title, subtitle });
	const group = new Adw.ToggleGroup({ valign: Gtk.Align.CENTER });
	for (const [name, label] of choices) group.add(new Adw.Toggle({ name, label }));
	let shown = null;
	group.connect('notify::active-name', () => {
		if (group.active_name && group.active_name !== shown) onPick((shown = group.active_name));
	});
	row.add_suffix(group);
	return { row, show: (name) => group.set_active_name((shown = name)) };
}

/** A dropdown row; show(ids, names, id) sets the list and the choice. */
function dropdownRow(title, subtitle, onPick) {
	const row = new Adw.ComboRow({ title, subtitle });
	let ids = [];
	let listed = '';
	let shown = null;
	row.connect('notify::selected', () => {
		const id = ids[row.selected];
		if (listed && id && id !== shown) onPick((shown = id));
	});
	return {
		row,
		show(computers, id) {
			const key = JSON.stringify(computers);
			if (key !== listed) {
				listed = ''; // a new list moves the selection by itself: not a pick
				ids = computers.map((c) => c.id);
				row.model = Gtk.StringList.new(computers.map((c) => c.name));
				row.selected = ids.indexOf(id);
				listed = key;
			}
			shown = id;
			row.selected = ids.indexOf(id);
		}
	};
}

function switchRow(title, subtitle, onPick) {
	const row = new Adw.SwitchRow({ title, subtitle });
	let shown = false;
	row.connect('notify::active', () => {
		if (row.active !== shown) onPick((shown = row.active));
	});
	return { row, show: (on) => row.set_active((shown = on)) };
}

function build(app) {
	const set = (patch) => line.send({ t: 'set', ...patch });

	// Status
	const status = new Adw.ActionRow({ title_lines: 0, subtitle_lines: 0, use_markup: false });
	const icon = new Gtk.Image({ pixel_size: 32 });
	status.add_prefix(icon);
	const start = new Gtk.Button({ label: 'Start', valign: Gtk.Align.CENTER, css_classes: ['suggested-action'] });
	start.connect('clicked', () => Gio.Subprocess.new(['systemctl', '--user', 'restart', SERVICE], Gio.SubprocessFlags.NONE));
	status.add_suffix(start);
	const devices = new Adw.ActionRow({ title: 'Mouse and keyboard', subtitle_lines: 0, use_markup: false });
	const statusGroup = new Adw.PreferencesGroup();
	statusGroup.add(status);
	statusGroup.add(devices);

	// Settings
	const host = GLib.get_host_name();
	const owner = dropdownRow('Mouse and keyboard to share', 'The other computer receives them', (authority) => set({ authority }));
	const place = choiceRow('Where the Mac is', 'Seen from this screen', PLACES, (side) => set({ side: OPPOSITE[side] }));
	const clip = switchRow('Share the clipboard', 'Copied text follows the pointer', (on) => set({ clip: on }));
	const swap = switchRow('Swap ⌘ and Ctrl', 'Ctrl+C here works as ⌘C on the Mac, and the other way', (on) => set({ cmdAsCtrl: on }));
	const settings = new Adw.PreferencesGroup({ title: 'Sharing' });
	for (const s of [owner, place, clip, swap]) settings.add(s.row);

	// This computer only
	const tray = switchRow('Show in the top bar', 'Where the pointer is, and a way back to this window', (on) => line.send({ t: 'tray', on }));
	const local = new Adw.PreferencesGroup({ title: 'This computer' });
	local.add(tray.row);

	// Connection
	const server = new Adw.EntryRow({ title: 'Mac address', show_apply_button: true });
	server.connect('apply', () => line.send({ t: 'connect', server: server.text }));
	const code = new Adw.PasswordEntryRow({ title: 'Pairing code', show_apply_button: true });
	code.connect('apply', () => {
		line.send({ t: 'connect', code: code.text });
		code.text = '';
	});
	const connection = new Adw.PreferencesGroup({ title: 'Connection', description: 'In the Mac app, Copy code gives the pairing code.' });
	connection.add(server);
	connection.add(code);

	// Log
	const logText = new Gtk.Label({ xalign: 0, wrap: true, selectable: true, css_classes: ['caption', 'dim-label'], margin_top: 6, margin_bottom: 12, margin_start: 12, margin_end: 12 });
	const logRow = new Adw.ExpanderRow({ title: 'Recent activity' });
	logRow.add_row(logText);
	const logGroup = new Adw.PreferencesGroup();
	logGroup.add(logRow);

	const page = new Adw.PreferencesPage();
	for (const g of [statusGroup, settings, local, connection, logGroup]) page.add(g);
	const view = new Adw.ToolbarView({ content: page });
	view.add_top_bar(new Adw.HeaderBar());
	const window = new Adw.ApplicationWindow({ application: app, title: 'Mister Net Mouse', default_width: 600, default_height: 740, content: view });

	let savedServer = null;
	function show(s) {
		const [title, detail, name, style] = describe(s);
		status.title = title;
		status.subtitle = detail;
		icon.icon_name = name;
		icon.css_classes = [style];
		start.visible = !s;
		settings.sensitive = !!s?.connected && !!s.settings;
		connection.sensitive = local.sensitive = !!s;
		if (!s) {
			devices.visible = false;
			return;
		}
		if (s.settings) {
			owner.show([{ id: 'agent', name: host }, { id: 'mac', name: macName(s) }], s.settings.authority);
			place.show(OPPOSITE[s.settings.side]);
			clip.show(s.settings.clip);
			swap.show(s.settings.cmdAsCtrl);
		}
		tray.show(s.tray);
		devices.visible = s.connected && s.settings?.authority === 'agent';
		devices.subtitle = s.devices.map((d) => d.name).join('\n') || 'None readable: run linux/setup-capture.sh once';
		// Not while it is being typed in.
		if (s.server !== savedServer) {
			savedServer = s.server;
			server.text = s.server.replace(/^ws:\/\//, '');
		}
		code.title = s.paired ? 'Pairing code (saved; enter a new one to replace it)' : 'Pairing code';
		logText.label = s.log.map((l) => `${GLib.DateTime.new_from_unix_local(Math.floor(l.at / 1000)).format('%a %H:%M:%S')}  ${l.text}`).join('\n') || 'Nothing yet';
	}

	const line = new AgentLine(show);
	window.line = line;
	show(null);
	return window;
}

/** Title, detail, icon, style for the status row. */
function describe(s) {
	if (!s) return ['The agent isn’t running', 'It shares this computer’s mouse and keyboard in the background.', 'media-playback-stop-symbolic', 'error'];
	if (!s.connected) return [s.paired && s.server ? 'Not connected to the Mac' : 'Not set up yet', s.problem || 'Connecting…', 'network-offline-symbolic', 'warning'];
	const here = s.pointer === 'here';
	if (s.settings?.authority === 'agent') {
		return here
			? ['Connected: the pointer is here', 'Push it off the edge facing the Mac to go there.', 'input-mouse-symbolic', 'success']
			: ['Connected: the pointer is on the Mac', 'Ctrl+Alt+Super+Esc always brings it back.', 'input-mouse-symbolic', 'accent'];
	}
	return here
		? ['Connected: the Mac’s pointer is here', '⌃⌥⌘Esc on the Mac’s keyboard always takes it back.', 'input-mouse-symbolic', 'accent']
		: ['Connected: the pointer is on the Mac', 'The Mac shares its mouse and keyboard with this computer.', 'input-mouse-symbolic', 'success'];
}

function snapshot(window, path) {
	const paintable = new Gtk.WidgetPaintable({ widget: window });
	const shot = new Gtk.Snapshot();
	paintable.snapshot(shot, window.get_width(), window.get_height());
	window.get_native().get_renderer().render_texture(shot.to_node(), null).save_to_png(path);
}

const args = System.programArgs;
const picture = args[0] === '--snapshot' ? args[1] : null;
const app = new Adw.Application({ application_id: APP_ID, flags: picture ? Gio.ApplicationFlags.NON_UNIQUE : Gio.ApplicationFlags.DEFAULT_FLAGS });
let window = null;
app.connect('activate', () => {
	window ??= build(app);
	window.present();
	if (picture) {
		GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
			snapshot(window, picture);
			app.quit();
			return GLib.SOURCE_REMOVE;
		});
	}
});
app.connect('window-removed', () => (window = null));
await app.runAsync([System.programInvocationName]);
