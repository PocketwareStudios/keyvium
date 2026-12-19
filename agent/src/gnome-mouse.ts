// GNOME's mouse settings (Settings › Mouse & Touchpad), read and followed live, plus the real mouse's
// resolution from udev: what libinput would use if the agent didn't grab the mouse.
import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { parseMouseDpi, type AccelSettings, type Profile } from './accel.ts';

const SCHEMA = 'org.gnome.desktop.peripherals.mouse';

function run(cmd: string, args: string[]): Promise<string | null> {
	return new Promise((resolve) => execFile(cmd, args, { timeout: 3000 }, (err, out) => resolve(err ? null : String(out))));
}

function parseProfile(value: string): Profile {
	return value.includes('flat') ? 'flat' : 'adaptive'; // 'default' is adaptive for mice
}

/** Calls `change` with the current speed and profile, then again whenever they change in GNOME. */
export async function followGnomeMouse(change: (s: Partial<AccelSettings>) => void) {
	const speed = await run('gsettings', ['get', SCHEMA, 'speed']);
	const profile = await run('gsettings', ['get', SCHEMA, 'accel-profile']);
	if (speed === null) {
		console.error('Could not read GNOME mouse settings (gsettings): using speed 0, adaptive.');
		return;
	}
	change({ speed: Number(speed) || 0, profile: parseProfile(profile ?? '') });

	const watch = () => {
		const child = spawn('gsettings', ['monitor', SCHEMA], { stdio: ['ignore', 'pipe', 'ignore'] });
		createInterface({ input: child.stdout }).on('line', (line) => {
			const [key, value = ''] = line.split(/:\s*/, 2);
			if (key === 'speed') change({ speed: Number(value) || 0 });
			else if (key === 'accel-profile') change({ profile: parseProfile(value) });
		});
		child.on('exit', () => setTimeout(watch, 5000).unref());
		child.unref();
	};
	watch();
}

/** The mouse's DPI from the udev hwdb (MOUSE_DPI), if it has an entry. */
export async function mouseDpi(node: string): Promise<number | undefined> {
	const out = await run('udevadm', ['info', '--query=property', `--name=${node}`]);
	const line = out?.split('\n').find((l) => l.startsWith('MOUSE_DPI='));
	return parseMouseDpi(line?.slice('MOUSE_DPI='.length));
}
