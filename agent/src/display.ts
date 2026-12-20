// The desktop's size in logical pixels on GNOME (Wayland or X11), from Mutter's DisplayConfig D-Bus API:
// the bounding box of the logical monitors, each one its current mode divided by its scale.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { normalized } from '../../src/core/placement.ts';
import type { Desktop } from '../../src/core/protocol.ts';

const run = promisify(execFile);

export interface LogicalMonitor {
	connector: string;
	x: number;
	y: number;
	width: number;
	height: number;
	scale: number;
}

/** Parses `gdbus call … GetCurrentState` output (GVariant text). Exported for tests. */
export function parseCurrentState(text: string): LogicalMonitor[] {
	// Physical monitors: (('eDP-1', vendor, product, serial), [modes…], props). The current mode is the
	// one whose properties include 'is-current': <true>.
	const modes = new Map<string, { width: number; height: number }>();
	for (const chunk of text.split("(('").slice(1)) {
		const connector = /^([^']+)'/.exec(chunk)?.[1];
		const current = /\('[^']*', (\d+), (\d+), [\d.]+, [\d.]+, \[[^\]]*\], \{'is-current': <true>/.exec(chunk);
		if (connector && current) modes.set(connector, { width: Number(current[1]), height: Number(current[2]) });
	}
	// Logical monitors: (x, y, scale, uint32 transform, primary, [('eDP-1', …)], props).
	// GVariant text names a type only in an array's first element: the next ones have no 'uint32'.
	const logicalRe = /\((-?\d+), (-?\d+), ([\d.]+), (?:uint32 )?(\d+), (?:true|false), \[\('([^']+)'/g;
	const result: LogicalMonitor[] = [];
	for (const m of text.matchAll(logicalRe)) {
		const mode = modes.get(m[5]);
		if (!mode) continue;
		const scale = Number(m[3]);
		const rotated = Number(m[4]) % 2 === 1; // 90° and 270° transforms swap width and height
		const w = rotated ? mode.height : mode.width;
		const h = rotated ? mode.width : mode.height;
		result.push({ connector: m[5], x: Number(m[1]), y: Number(m[2]), width: Math.round(w / scale), height: Math.round(h / scale), scale });
	}
	return result;
}

export function boundingDesktop(monitors: LogicalMonitor[]): Desktop | null {
	if (!monitors.length) return null;
	const left = Math.min(...monitors.map((m) => m.x));
	const top = Math.min(...monitors.map((m) => m.y));
	const right = Math.max(...monitors.map((m) => m.x + m.width));
	const bottom = Math.max(...monitors.map((m) => m.y + m.height));
	return { width: right - left, height: bottom - top, monitors: normalized(monitors) };
}

/** The desktop size, or null when Mutter can't be asked (not GNOME, no session bus). */
export async function queryDesktop(): Promise<Desktop | null> {
	return boundingDesktop((await queryMonitors()) ?? []);
}

/** GNOME's logical monitors, or null when Mutter can't be asked. */
export async function queryMonitors(): Promise<LogicalMonitor[] | null> {
	const uid = process.getuid?.() ?? 1000;
	const env = {
		...process.env,
		DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS ?? `unix:path=/run/user/${uid}/bus`
	};
	try {
		const { stdout } = await run(
			'gdbus',
			['call', '--session', '-d', 'org.gnome.Mutter.DisplayConfig', '-o', '/org/gnome/Mutter/DisplayConfig', '-m', 'org.gnome.Mutter.DisplayConfig.GetCurrentState'],
			{ env, timeout: 5000 }
		);
		const monitors = parseCurrentState(stdout);
		return monitors.length ? monitors : null;
	} catch {
		return null;
	}
}
