// The map of both computers' screens, the Mac's to be dragged around this computer's. The placement
// rules are the agent's and the Mac's own (src/core/placement.ts, compiled next to the agent).
import Gdk from 'gi://Gdk?version=4.0';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';
import { arrange, bounds, seams, shift } from '../../agent/src/core/placement.js';

const HEIGHT = 220;
const MAGNET = 6; // how close, on screen, counts as lined up

export class ScreenMap {
	/** onPlace(place): the Mac was dropped somewhere else. `place`: this desktop, in the Mac's coordinates. */
	constructor(onPlace) {
		this.here = [];
		this.mac = [];
		this.names = ['', ''];
		/** Where the Mac's 0, 0 is, in this desktop's coordinates. */
		this.at = { x: 0, y: 0 };
		this.dragFrom = null;
		const area = new Gtk.DrawingArea({ content_height: HEIGHT, hexpand: true });
		area.set_draw_func((_, cr, w, h) => {
			this.draw(cr, w, h);
			cr.$dispose();
		});
		const drag = new Gtk.GestureDrag();
		drag.connect('drag-begin', (_, x, y) => {
			const v = this.view();
			const p = { x: (x - v.x) / v.scale, y: (y - v.y) / v.scale };
			const hit = shift(this.mac, this.at).some((s) => p.x >= s.x && p.x < s.x + s.width && p.y >= s.y && p.y < s.y + s.height);
			if (!hit) return drag.set_state(Gtk.EventSequenceState.DENIED);
			drag.set_state(Gtk.EventSequenceState.CLAIMED); // or the page would scroll
			this.dragFrom = this.at;
			area.queue_draw();
		});
		drag.connect('drag-update', (_, dx, dy) => {
			if (!this.dragFrom) return;
			this.moveTo(this.dragFrom, dx / this.view().scale, dy / this.view().scale);
		});
		drag.connect('drag-end', () => {
			if (!this.dragFrom) return;
			const moved = this.at.x !== this.dragFrom.x || this.at.y !== this.dragFrom.y;
			this.dragFrom = null;
			area.queue_draw();
			if (moved) onPlace({ x: -this.at.x, y: -this.at.y });
		});
		area.add_controller(drag);
		const motion = new Gtk.EventControllerMotion();
		motion.connect('motion', (_, x, y) => {
			const v = this.view();
			const over = shift(this.mac, this.at).some((s) => x >= s.x * v.scale + v.x && x < (s.x + s.width) * v.scale + v.x && y >= s.y * v.scale + v.y && y < (s.y + s.height) * v.scale + v.y);
			area.set_cursor(over || this.dragFrom ? Gdk.Cursor.new_from_name(this.dragFrom ? 'grabbing' : 'grab', null) : null);
		});
		area.add_controller(motion);
		this.area = area;
		this.widget = new Gtk.Frame({ child: area, css_classes: ['card'] });
	}

	show(here, hereName, mac, macName, place) {
		if (this.dragFrom) return; // the drop will say where it is
		this.here = here;
		this.mac = mac;
		this.names = [hereName, macName];
		this.at = { x: -place.x, y: -place.y };
		this.area.queue_draw();
	}

	moveTo(from, dx, dy) {
		this.at = arrange(this.here, this.mac, { x: from.x + dx, y: from.y + dy }, MAGNET / this.view().scale);
		this.area.queue_draw();
	}

	/** Room for the Mac on every side of this computer, so the scale holds during a drag. */
	view() {
		const h = bounds(this.here);
		const m = bounds(this.mac);
		const width = h.width + 2 * m.width || 1;
		const height = h.height + 2 * m.height || 1;
		const [w, t] = [this.area.get_width(), this.area.get_height()];
		const scale = Math.max(0.001, Math.min((w - 24) / width, (t - 24) / height));
		return { scale, x: w / 2 - (h.x + h.width / 2) * scale, y: t / 2 - (h.y + h.height / 2) * scale };
	}

	draw(cr) {
		const v = this.view();
		const ink = this.area.get_color();
		const mac = shift(this.mac, this.at);
		this.screens(cr, v, ink, this.here, this.names[0], [0.55, 0.55, 0.58, 0.45]);
		this.screens(cr, v, ink, mac, this.names[1], [0.21, 0.52, 0.89, this.dragFrom ? 0.75 : 0.5]);
		cr.setSourceRGBA(0.21, 0.6, 1, 1);
		cr.setLineWidth(4);
		cr.setLineCap(1); // round
		for (const { from, to } of seams(this.here, mac)) {
			cr.moveTo(from.x * v.scale + v.x, from.y * v.scale + v.y);
			cr.lineTo(to.x * v.scale + v.x, to.y * v.scale + v.y);
			cr.stroke();
		}
	}

	screens(cr, v, ink, list, name, fill) {
		if (!list.length) return;
		for (const s of list) {
			const [x, y, w, h, r] = [s.x * v.scale + v.x + 1, s.y * v.scale + v.y + 1, s.width * v.scale - 2, s.height * v.scale - 2, 4];
			cr.newSubPath();
			cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
			cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
			cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
			cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
			cr.closePath();
			cr.setSourceRGBA(...fill);
			cr.fillPreserve();
			cr.setSourceRGBA(ink.red, ink.green, ink.blue, 0.25);
			cr.setLineWidth(1);
			cr.stroke();
		}
		// The name once, on the largest screen.
		const s = list.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a));
		const layout = this.area.create_pango_layout(name);
		layout.set_font_description(Pango.FontDescription.from_string('Sans 9'));
		layout.set_width((s.width * v.scale - 8) * Pango.SCALE);
		layout.set_alignment(Pango.Alignment.CENTER);
		layout.set_ellipsize(Pango.EllipsizeMode.END);
		const [, height] = layout.get_pixel_size();
		cr.setSourceRGBA(ink.red, ink.green, ink.blue, 1);
		cr.moveTo(s.x * v.scale + v.x + 4, (s.y + s.height / 2) * v.scale + v.y - height / 2);
		PangoCairo.show_layout(cr, layout);
	}
}
