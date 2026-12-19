// Pointer acceleration for the real mouse while the agent drives GNOME's pointer.
//
// The agent grabs the mouse (EVIOCGRAB) and moves the pointer through an absolute tablet, so neither
// libinput nor GNOME's Mouse settings touch the motion. This module does what libinput would: its
// "adaptive" profile for mice (filter-linear.c) or "flat", with GNOME's speed slider (-1..1), so the
// settings in GNOME › Mouse & Touchpad keep working. The output is in logical pixels, as GNOME
// applies motion on a scaled desktop.
//
// Close to libinput, not identical: libinput smooths velocity over more history.

export type Profile = 'adaptive' | 'flat';

export interface AccelSettings {
	/** GNOME's pointer speed, -1 (slowest) .. 1 (fastest). */
	speed: number;
	profile: Profile;
	/** The mouse's resolution (udev MOUSE_DPI); libinput assumes 1000 without one. */
	dpi: number;
}

export const DEFAULT_SETTINGS: AccelSettings = { speed: 0, profile: 'adaptive', dpi: 1000 };

/** Motion events further apart than this start a new movement. */
const GAP_MS = 100;
/** A mouse that just started moving: assume one report at 125 Hz. */
const FIRST_DT_MS = 8;
/** Velocity is averaged over this many recent reports. */
const SMOOTHING = 3;

/** libinput's adaptive factor for a velocity in units/ms at 1000 dpi (pointer_accel_profile_linear). */
export function adaptiveFactor(v: number, speed: number): number {
	const s = Math.max(-1, Math.min(1, speed));
	const threshold = Math.max(0.2, 0.4 - 0.25 * s); // units/ms where acceleration starts
	const maxAccel = 2.0 + 1.5 * s;
	const incline = 1.1 + 0.75 * s;
	let f: number;
	if (v < 0.07) f = 10 * v + 0.3; // very slow: decelerate, for precision
	else if (v < threshold) f = 1;
	else f = incline * (v - threshold) + 1;
	return Math.min(maxAccel, f);
}

export class PointerAccel {
	settings: AccelSettings = { ...DEFAULT_SETTINGS };
	private lastT: number | undefined;
	private velocities: number[] = [];

	/** Accelerated motion in logical pixels for a report of dx, dy counts at time t (ms). */
	apply(dx: number, dy: number, t: number = performance.now()): [number, number] {
		const { speed, profile, dpi } = this.settings;
		if (profile === 'flat') {
			const f = Math.max(0, 1 + speed);
			this.lastT = t;
			return [dx * f, dy * f];
		}
		const norm = 1000 / (dpi > 0 ? dpi : 1000);
		const ndx = dx * norm;
		const ndy = dy * norm;
		let dt = this.lastT === undefined ? Infinity : t - this.lastT;
		this.lastT = t;
		if (!(dt > 0) || dt > GAP_MS) {
			this.velocities = [];
			dt = FIRST_DT_MS;
		}
		this.velocities.push(Math.hypot(ndx, ndy) / dt);
		if (this.velocities.length > SMOOTHING) this.velocities.shift();
		const v = this.velocities.reduce((a, b) => a + b, 0) / this.velocities.length;
		const f = adaptiveFactor(v, speed);
		return [ndx * f, ndy * f];
	}
}

/** "800@125" or "400@125 *800@125 1600@125" (the starred one is current) → 800. */
export function parseMouseDpi(value: string | undefined): number | undefined {
	if (!value) return undefined;
	const entries = value.trim().split(/\s+/);
	const pick = entries.find((e) => e.startsWith('*')) ?? entries[0];
	const dpi = parseInt(pick.replace('*', ''), 10);
	return dpi > 0 ? dpi : undefined;
}
