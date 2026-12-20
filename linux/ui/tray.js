// The top-bar icon: a StatusNotifierItem with a D-Bus menu, which Ubuntu's own AppIndicators extension
// shows. The agent runs it (agent/src/tray.ts) while "Show in the top bar" is on.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { AgentLine, macName } from './agent-line.js';

const WATCHER = 'org.kde.StatusNotifierWatcher';
const ITEM_PATH = '/StatusNotifierItem';
const MENU_PATH = '/MenuBar';
const WINDOW = GLib.build_filenamev([GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]), 'main.js']);

const ITEM_XML = `<node><interface name="org.kde.StatusNotifierItem">
	<property name="Category" type="s" access="read"/><property name="Id" type="s" access="read"/>
	<property name="Title" type="s" access="read"/><property name="Status" type="s" access="read"/>
	<property name="IconName" type="s" access="read"/><property name="Menu" type="o" access="read"/>
	<property name="ItemIsMenu" type="b" access="read"/>
	<method name="Activate"><arg name="x" type="i" direction="in"/><arg name="y" type="i" direction="in"/></method>
	<method name="ProvideXdgActivationToken"><arg name="token" type="s" direction="in"/></method>
</interface></node>`;

const MENU_XML = `<node><interface name="com.canonical.dbusmenu">
	<property name="Version" type="u" access="read"/><property name="TextDirection" type="s" access="read"/>
	<property name="Status" type="s" access="read"/><property name="IconThemePath" type="as" access="read"/>
	<method name="GetLayout"><arg type="i" direction="in"/><arg type="i" direction="in"/><arg type="as" direction="in"/><arg type="u" direction="out"/><arg type="(ia{sv}av)" direction="out"/></method>
	<method name="GetGroupProperties"><arg type="ai" direction="in"/><arg type="as" direction="in"/><arg type="a(ia{sv})" direction="out"/></method>
	<method name="GetProperty"><arg type="i" direction="in"/><arg type="s" direction="in"/><arg type="v" direction="out"/></method>
	<method name="Event"><arg type="i" direction="in"/><arg type="s" direction="in"/><arg type="v" direction="in"/><arg type="u" direction="in"/></method>
	<method name="EventGroup"><arg type="a(isvu)" direction="in"/><arg type="ai" direction="out"/></method>
	<method name="AboutToShow"><arg type="i" direction="in"/><arg type="b" direction="out"/></method>
	<method name="AboutToShowGroup"><arg type="ai" direction="in"/><arg type="ai" direction="out"/><arg type="ai" direction="out"/></method>
	<signal name="LayoutUpdated"><arg type="u"/><arg type="i"/></signal>
</interface></node>`;

const STATUS = 1;
const OPEN = 3;
let status = 'Starting…';
let revision = 1;
let token = '';

/** The window, as its own unit: run from here it would end with the agent. */
function openWindow() {
	const env = token ? ['-E', `XDG_ACTIVATION_TOKEN=${token}`] : []; // lets it take the focus
	token = '';
	Gio.Subprocess.new(['systemd-run', '--user', '--collect', '--quiet', ...env, 'gjs', '-m', WINDOW], Gio.SubprocessFlags.NONE);
}

const str = (s) => new GLib.Variant('s', s);
const no = new GLib.Variant('b', false);
function properties(id) {
	switch (id) {
		case 0:
			return { 'children-display': str('submenu') };
		case STATUS:
			return { label: str(status.replace(/_/g, '__')), enabled: no }; // a single _ marks a shortcut key
		case OPEN:
			return { label: str('Open Mister Net Mouse') };
		default:
			return { type: str('separator') };
	}
}

const menu = Gio.DBusExportedObject.wrapJSObject(MENU_XML, {
	Version: 3,
	TextDirection: 'ltr',
	Status: 'normal',
	IconThemePath: [],
	GetLayout: (parent) => [
		revision,
		[parent, properties(parent), parent === 0 ? [STATUS, 2, OPEN].map((id) => new GLib.Variant('(ia{sv}av)', [id, properties(id), []])) : []]
	],
	GetGroupProperties: (ids) => (ids.length ? ids : [0, STATUS, 2, OPEN]).map((id) => [id, properties(id)]),
	GetProperty: (id, name) => properties(id)[name] ?? str(''),
	Event(id, kind) {
		if (id === OPEN && kind === 'clicked') openWindow();
	},
	EventGroup(events) {
		for (const [id, kind] of events) this.Event(id, kind);
		return [];
	},
	AboutToShow: () => false,
	AboutToShowGroup: () => [[], []]
});

const item = Gio.DBusExportedObject.wrapJSObject(ITEM_XML, {
	Category: 'Hardware',
	Id: 'mister-net-mouse',
	Title: 'Mister Net Mouse',
	Status: 'Active',
	IconName: 'input-mouse-symbolic',
	Menu: MENU_PATH,
	ItemIsMenu: false,
	Activate: () => openWindow(),
	ProvideXdgActivationToken: (t) => void (token = t)
});

const loop = new GLib.MainLoop(null, false);
const bus = Gio.DBus.session;
menu.export(bus, MENU_PATH);
item.export(bus, ITEM_PATH);
// Again each time the top bar (re)starts.
Gio.bus_watch_name(Gio.BusType.SESSION, WATCHER, Gio.BusNameWatcherFlags.NONE, () => {
	bus.call(WATCHER, '/StatusNotifierWatcher', WATCHER, 'RegisterStatusNotifierItem', new GLib.Variant('(s)', [ITEM_PATH]), null, Gio.DBusCallFlags.NONE, -1, null, (_, r) => {
		try {
			bus.call_finish(r);
		} catch (e) {
			printerr(`top-bar icon: ${e.message}`);
		}
	});
}, null);

new AgentLine((s) => {
	if (!s) return loop.quit(); // the agent is gone; it starts this again
	const name = macName(s);
	const text = !s.connected ? `Not connected to ${name}` : s.pointer === 'here' && s.settings?.authority === 'agent' ? 'Pointer on this computer' : s.pointer === 'here' ? `${name}’s pointer is here` : `Pointer on ${name}`;
	if (text === status) return;
	status = text;
	menu.emit_signal('LayoutUpdated', new GLib.Variant('(ui)', [++revision, 0]));
});
loop.run();
