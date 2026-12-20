// keyvium-uinput: creates three virtual input devices through /dev/uinput and replays commands read
// from stdin, one per line. The Keyvium agent (agent/src/uinput.ts) drives it.
//
// Devices (what GNOME/libinput sees, on Wayland and X11 alike):
//   "Keyvium keyboard"  every key up to KEY_MICMUTE
//   "Keyvium pointer"   relative motion, buttons, wheel (hi-res)
//   "Keyvium tablet"    absolute position 0..65535 over the desktop, to enter at a spot
// and with --key-map, when keyd runs mac-keyboard/keyvium.conf:
//   "Keyvium key map switch"  two keys keyd takes as "pause" and "resume"; GNOME never sees them
//
// Commands (integers):
//   m <dx> <dy>       move by dx, dy (relative)
//   a <x> <y>         move to x, y in 0..65535 (absolute)
//   b <button> <0|1>  button: 0 left, 1 right, 2 middle, 3 back, 4 forward
//   k <code> <0|1|2>  key by Linux evdev code (KEY_*): up, down, repeat
//   w <dy> <dx>       wheel in 1/120 notches (hi-res), positive = up / right
//   p <0|1>           keyd's key map: 1 pauses it, 0 resumes it (nothing without --key-map)
//   q                 quit (or end of input)
//
// Prints "ready keyboard=<node> pointer=<node> tablet=<node>" once the devices exist, then "ok"
// after each command line when started with --ack (for tests). Errors go to stderr.
//
// Build: gcc -O2 -Wall -o build/keyvium-uinput linux/uinput.c
#include <errno.h>
#include <fcntl.h>
#include <linux/uinput.h>
#include <dirent.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <unistd.h>

#define ABS_MAX_VALUE 65535

static void die(const char *what) {
	fprintf(stderr, "keyvium-uinput: %s: %s\n", what, strerror(errno));
	exit(1);
}

static void emit(int fd, int type, int code, int value) {
	struct input_event ev = {0};
	ev.type = type;
	ev.code = code;
	ev.value = value;
	if (write(fd, &ev, sizeof ev) != sizeof ev) die("write");
}

static void sync_(int fd) { emit(fd, EV_SYN, SYN_REPORT, 0); }

static int open_uinput(void) {
	int fd = open("/dev/uinput", O_WRONLY | O_NONBLOCK | O_CLOEXEC);
	if (fd < 0) die("open /dev/uinput (run linux/setup-uinput.sh once, see README)");
	return fd;
}

static void create(int fd, const char *name, unsigned short product) {
	struct uinput_setup setup = {0};
	setup.id.bustype = BUS_VIRTUAL;
	setup.id.vendor = 0x1d6b; // Linux Foundation, as other virtual devices use
	setup.id.product = product;
	setup.id.version = 1;
	snprintf(setup.name, UINPUT_MAX_NAME_SIZE, "%s", name);
	if (ioctl(fd, UI_DEV_SETUP, &setup) < 0) die("UI_DEV_SETUP");
	if (ioctl(fd, UI_DEV_CREATE) < 0) die("UI_DEV_CREATE");
}

static const int BUTTONS[] = {BTN_LEFT, BTN_RIGHT, BTN_MIDDLE, BTN_SIDE, BTN_EXTRA};
#define BUTTON_COUNT (int)(sizeof BUTTONS / sizeof BUTTONS[0])

static int make_keyboard(void) {
	int fd = open_uinput();
	if (ioctl(fd, UI_SET_EVBIT, EV_KEY) < 0) die("UI_SET_EVBIT");
	if (ioctl(fd, UI_SET_EVBIT, EV_REP) < 0) die("UI_SET_EVBIT");
	for (int k = KEY_ESC; k <= KEY_MICMUTE; k++) ioctl(fd, UI_SET_KEYBIT, k);
	create(fd, "Keyvium keyboard", 1);
	return fd;
}

static int make_pointer(void) {
	int fd = open_uinput();
	if (ioctl(fd, UI_SET_EVBIT, EV_KEY) < 0) die("UI_SET_EVBIT");
	for (int i = 0; i < BUTTON_COUNT; i++) ioctl(fd, UI_SET_KEYBIT, BUTTONS[i]);
	if (ioctl(fd, UI_SET_EVBIT, EV_REL) < 0) die("UI_SET_EVBIT");
	int rels[] = {REL_X, REL_Y, REL_WHEEL, REL_HWHEEL, REL_WHEEL_HI_RES, REL_HWHEEL_HI_RES};
	for (unsigned i = 0; i < sizeof rels / sizeof rels[0]; i++) ioctl(fd, UI_SET_RELBIT, rels[i]);
	ioctl(fd, UI_SET_PROPBIT, INPUT_PROP_POINTER);
	create(fd, "Keyvium pointer", 2);
	return fd;
}

static int make_tablet(void) {
	int fd = open_uinput();
	// Like QEMU's USB tablet: absolute X/Y plus buttons, which libinput treats as an absolute pointer.
	if (ioctl(fd, UI_SET_EVBIT, EV_KEY) < 0) die("UI_SET_EVBIT");
	for (int i = 0; i < BUTTON_COUNT; i++) ioctl(fd, UI_SET_KEYBIT, BUTTONS[i]);
	if (ioctl(fd, UI_SET_EVBIT, EV_ABS) < 0) die("UI_SET_EVBIT");
	for (int axis = ABS_X; axis <= ABS_Y; axis++) {
		struct uinput_abs_setup abs = {0};
		abs.code = axis;
		abs.absinfo.minimum = 0;
		abs.absinfo.maximum = ABS_MAX_VALUE;
		if (ioctl(fd, UI_ABS_SETUP, &abs) < 0) die("UI_ABS_SETUP");
	}
	ioctl(fd, UI_SET_PROPBIT, INPUT_PROP_POINTER);
	create(fd, "Keyvium tablet", 3);
	return fd;
}

static int make_switch(void) {
	int fd = open_uinput();
	if (ioctl(fd, UI_SET_EVBIT, EV_KEY) < 0) die("UI_SET_EVBIT");
	ioctl(fd, UI_SET_KEYBIT, KEY_PROG3);
	ioctl(fd, UI_SET_KEYBIT, KEY_PROG4);
	ioctl(fd, UI_SET_KEYBIT, KEY_BRIGHTNESSUP); // never sent: keyd only takes keyboards, and this makes it one
	create(fd, "Keyvium key map switch", 4);
	return fd;
}

static void pause_key_map(int fd, int paused) {
	int key = paused ? KEY_PROG4 : KEY_PROG3;
	emit(fd, EV_KEY, key, 1);
	sync_(fd);
	emit(fd, EV_KEY, key, 0);
	sync_(fd);
}

/// /dev/input/eventN of a created device, from /sys/devices/virtual/input/<sysname>/.
static void event_node(int fd, char *out, size_t size) {
	char sysname[64] = {0};
	snprintf(out, size, "?");
	if (ioctl(fd, UI_GET_SYSNAME(sizeof sysname), sysname) < 0) return;
	char dir[128];
	snprintf(dir, sizeof dir, "/sys/devices/virtual/input/%s", sysname);
	// The event node appears a moment after UI_DEV_CREATE.
	for (int tries = 0; tries < 50; tries++) {
		DIR *d = opendir(dir);
		if (d) {
			struct dirent *e;
			while ((e = readdir(d))) {
				if (strncmp(e->d_name, "event", 5) == 0) {
					snprintf(out, size, "/dev/input/%s", e->d_name);
					closedir(d);
					return;
				}
			}
			closedir(d);
		}
		usleep(10000);
	}
}

int main(int argc, char **argv) {
	int ack = 0, key_map = 0;
	for (int i = 1; i < argc; i++) {
		if (strcmp(argv[i], "--ack") == 0) ack = 1;
		else if (strcmp(argv[i], "--key-map") == 0) key_map = 1;
	}
	int keyboard = make_keyboard();
	int pointer = make_pointer();
	int tablet = make_tablet();
	int key_switch = key_map ? make_switch() : -1;

	char kn[300], pn[300], tn[300];
	event_node(keyboard, kn, sizeof kn);
	event_node(pointer, pn, sizeof pn);
	event_node(tablet, tn, sizeof tn);
	printf("ready keyboard=%s pointer=%s tablet=%s\n", kn, pn, tn);
	fflush(stdout);

	// Remainders of hi-res wheel steps not yet worth a whole notch, for the legacy wheel axes.
	int wheel_rest = 0, hwheel_rest = 0;
	char line[128];
	while (fgets(line, sizeof line, stdin)) {
		char cmd = 0;
		int a = 0, b = 0;
		int n = sscanf(line, " %c %d %d", &cmd, &a, &b);
		if (n < 1) continue;
		switch (cmd) {
		case 'm':
			if (a) emit(pointer, EV_REL, REL_X, a);
			if (b) emit(pointer, EV_REL, REL_Y, b);
			sync_(pointer);
			break;
		case 'a':
			emit(tablet, EV_ABS, ABS_X, a < 0 ? 0 : a > ABS_MAX_VALUE ? ABS_MAX_VALUE : a);
			emit(tablet, EV_ABS, ABS_Y, b < 0 ? 0 : b > ABS_MAX_VALUE ? ABS_MAX_VALUE : b);
			sync_(tablet);
			break;
		case 'b':
			if (a < 0 || a >= BUTTON_COUNT) { fprintf(stderr, "keyvium-uinput: no button %d\n", a); break; }
			emit(pointer, EV_KEY, BUTTONS[a], b ? 1 : 0);
			sync_(pointer);
			break;
		case 'k':
			if (a < KEY_ESC || a > KEY_MICMUTE) { fprintf(stderr, "keyvium-uinput: no key %d\n", a); break; }
			emit(keyboard, EV_KEY, a, b);
			sync_(keyboard);
			break;
		case 'w':
			if (a) {
				emit(pointer, EV_REL, REL_WHEEL_HI_RES, a);
				wheel_rest += a;
				if (wheel_rest / 120) { emit(pointer, EV_REL, REL_WHEEL, wheel_rest / 120); wheel_rest %= 120; }
			}
			if (b) {
				emit(pointer, EV_REL, REL_HWHEEL_HI_RES, b);
				hwheel_rest += b;
				if (hwheel_rest / 120) { emit(pointer, EV_REL, REL_HWHEEL, hwheel_rest / 120); hwheel_rest %= 120; }
			}
			sync_(pointer);
			break;
		case 'p':
			if (key_switch >= 0) pause_key_map(key_switch, a);
			break;
		case 'q':
			goto done;
		default:
			fprintf(stderr, "keyvium-uinput: unknown command %c\n", cmd);
		}
		if (ack) { printf("ok\n"); fflush(stdout); }
	}
done:
	if (key_switch >= 0) {
		pause_key_map(key_switch, 0); // never leave the map paused
		usleep(50000); // keyd can't read a device that is gone
		ioctl(key_switch, UI_DEV_DESTROY);
	}
	ioctl(keyboard, UI_DEV_DESTROY);
	ioctl(pointer, UI_DEV_DESTROY);
	ioctl(tablet, UI_DEV_DESTROY);
	return 0;
}
