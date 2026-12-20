// keyvium-capture: reads the real keyboards and mice (/dev/input/event*), and grabs them (EVIOCGRAB) on
// command so GNOME stops seeing them. The agent (agent/src/capture.ts) drives it when this machine is
// the authoritative one. Our own virtual devices ("Keyvium …") are skipped.
//
// Commands on stdin, one per line:
//   gm <0|1>   grab the mice (the agent then drives GNOME's pointer itself, through keyvium-uinput)
//   gk <0|1>   grab the keyboards (while the pointer is on the Mac)
//   h          heartbeat: without a command for 2 s, every grab is released (a stuck agent can't
//              keep the machine's input). End of input (agent gone) exits, which releases them too.
//
// Output, one per line:
//   ready
//   dev + <mouse|keyboard|both> <node> <name>   /  dev - <node>
//   m <dx> <dy>          relative motion, summed per SYN_REPORT
//   w <dy> <dx>          wheel, 1/120 notches (hi-res when the device has it), positive = up / right
//   b <0..4> <0|1> <g>   button left, right, middle, back, forward; g = 1 if its device is grabbed
//   k <code> <0|1|2> <g> evdev key: up, down, repeat; g = 1 if its device is grabbed
//   released watchdog    the grabs were dropped by the watchdog
//
// Needs read access to the devices: linux/setup-capture.sh. Build: linux/build.sh
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/input.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <time.h>
#include <unistd.h>

#define MAX_DEVICES 32
#define WATCHDOG_MS 2000
#define RESCAN_MS 2000
#define BITS(n) (((n) + 8 * sizeof(unsigned long) - 1) / (8 * sizeof(unsigned long)))
#define TEST(bit, array) ((array[(bit) / (8 * sizeof(unsigned long))] >> ((bit) % (8 * sizeof(unsigned long)))) & 1)

struct device {
	int fd;
	char node[300];
	int mouse, keyboard, hires, grabbed;
	int waiting; // a mouse to grab once its buttons are up
	int refused; // another program (keyd) has it grabbed: said once
	int dx, dy, wheel, hwheel, hires_wheel, hires_hwheel;
};

static struct device devices[MAX_DEVICES];
static int count = 0;
static int want_mouse = 0, want_keyboard = 0;

static long long now_ms(void) {
	struct timespec ts;
	clock_gettime(CLOCK_MONOTONIC, &ts);
	return (long long)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

static int button_held(int fd) {
	unsigned long key[BITS(KEY_MAX + 1)] = {0};
	if (ioctl(fd, EVIOCGKEY(sizeof key), key) < 0) return 0;
	for (int b = BTN_LEFT; b <= BTN_TASK; b++)
		if (TEST(b, key)) return 1;
	return 0;
}

static void set_grab(struct device *d) {
	int want = (d->mouse && want_mouse) || (d->keyboard && want_keyboard);
	d->waiting = 0;
	if (want == d->grabbed) return;
	// GNOME saw the press. Grabbed now, it would never see the release, and would ignore that button
	// on every mouse from then on.
	if (want && d->mouse && button_held(d->fd)) {
		d->waiting = 1;
		return;
	}
	if (ioctl(d->fd, EVIOCGRAB, want ? (void *)1 : (void *)0) == 0) {
		d->grabbed = want;
		d->refused = 0;
	} else if (!d->refused) {
		d->refused = 1;
		fprintf(stderr, "keyvium-capture: grab %s: %s\n", d->node, strerror(errno));
	}
}

static void grab_all(void) {
	for (int i = 0; i < count; i++) set_grab(&devices[i]);
}

static int known(const char *node) {
	for (int i = 0; i < count; i++)
		if (strcmp(devices[i].node, node) == 0) return 1;
	return 0;
}

static void add(const char *node) {
	if (count >= MAX_DEVICES || known(node)) return;
	int fd = open(node, O_RDONLY | O_NONBLOCK | O_CLOEXEC);
	if (fd < 0) return; // no access (setup not run) or gone
	char name[256] = "?";
	ioctl(fd, EVIOCGNAME(sizeof name), name);
	unsigned long ev[BITS(EV_MAX + 1)] = {0}, key[BITS(KEY_MAX + 1)] = {0}, rel[BITS(REL_MAX + 1)] = {0};
	ioctl(fd, EVIOCGBIT(0, sizeof ev), ev);
	ioctl(fd, EVIOCGBIT(EV_KEY, sizeof key), key);
	ioctl(fd, EVIOCGBIT(EV_REL, sizeof rel), rel);
	int mouse = TEST(EV_REL, ev) && TEST(REL_X, rel) && TEST(REL_Y, rel) && TEST(BTN_LEFT, key);
	int keyboard = TEST(EV_KEY, ev) && TEST(KEY_A, key) && TEST(KEY_Z, key) && TEST(KEY_SPACE, key);
	if (strncmp(name, "Keyvium", 7) == 0 || (!mouse && !keyboard)) {
		close(fd);
		return;
	}
	struct device *d = &devices[count++];
	memset(d, 0, sizeof *d);
	d->fd = fd;
	snprintf(d->node, sizeof d->node, "%s", node);
	d->mouse = mouse;
	d->keyboard = keyboard;
	d->hires = TEST(REL_WHEEL_HI_RES, rel);
	printf("dev + %s %s %s\n", mouse && keyboard ? "both" : mouse ? "mouse" : "keyboard", node, name);
	set_grab(d);
}

static void rescan(void) {
	DIR *dir = opendir("/dev/input");
	if (!dir) return;
	struct dirent *e;
	while ((e = readdir(dir))) {
		if (strncmp(e->d_name, "event", 5) != 0) continue;
		char node[300];
		snprintf(node, sizeof node, "/dev/input/%s", e->d_name);
		add(node);
	}
	closedir(dir);
	fflush(stdout);
}

static void remove_at(int i) {
	printf("dev - %s\n", devices[i].node);
	close(devices[i].fd);
	devices[i] = devices[--count];
}

static void read_device(int i) {
	struct device *d = &devices[i];
	struct input_event evs[64];
	for (;;) {
		ssize_t n = read(d->fd, evs, sizeof evs);
		if (n < 0) {
			if (errno == EAGAIN) return;
			remove_at(i); // ENODEV: unplugged
			return;
		}
		for (size_t j = 0; j < (size_t)n / sizeof evs[0]; j++) {
			struct input_event *e = &evs[j];
			if (e->type == EV_REL) {
				if (e->code == REL_X) d->dx += e->value;
				else if (e->code == REL_Y) d->dy += e->value;
				else if (e->code == REL_WHEEL) d->wheel += e->value;
				else if (e->code == REL_HWHEEL) d->hwheel += e->value;
				else if (e->code == REL_WHEEL_HI_RES) d->hires_wheel += e->value;
				else if (e->code == REL_HWHEEL_HI_RES) d->hires_hwheel += e->value;
			} else if (e->type == EV_KEY) {
				if (e->code >= BTN_LEFT && e->code <= BTN_EXTRA) {
					if (e->value != 2) printf("b %d %d %d\n", e->code - BTN_LEFT, e->value, d->grabbed);
				} else if (e->code < BTN_MISC) {
					printf("k %d %d %d\n", e->code, e->value, d->grabbed);
				}
			} else if (e->type == EV_SYN && e->code == SYN_REPORT) {
				// Event time in ms, for the agent's pointer acceleration (velocity).
				if (d->dx || d->dy)
					printf("m %d %d %.3f\n", d->dx, d->dy, e->input_event_sec * 1000.0 + e->input_event_usec / 1000.0);
				int wy = d->hires ? d->hires_wheel : d->wheel * 120;
				int wx = d->hires ? d->hires_hwheel : d->hwheel * 120;
				if (wy || wx) printf("w %d %d\n", wy, wx);
				d->dx = d->dy = d->wheel = d->hwheel = d->hires_wheel = d->hires_hwheel = 0;
			}
		}
	}
}

int main(void) {
	setvbuf(stdout, NULL, _IOLBF, 0);
	rescan();
	printf("ready\n");
	fflush(stdout);
	long long last_command = now_ms(), last_scan = now_ms();
	char line[64];
	size_t used = 0;

	for (;;) {
		struct pollfd fds[MAX_DEVICES + 1];
		fds[0].fd = STDIN_FILENO;
		fds[0].events = POLLIN;
		for (int i = 0; i < count; i++) {
			fds[i + 1].fd = devices[i].fd;
			fds[i + 1].events = POLLIN;
		}
		int n = count;
		poll(fds, n + 1, 250);

		if (fds[0].revents & (POLLIN | POLLHUP)) {
			ssize_t r = read(STDIN_FILENO, line + used, sizeof line - 1 - used);
			if (r <= 0) break; // the agent is gone: exiting releases every grab
			used += r;
			line[used] = 0;
			char *nl;
			while ((nl = strchr(line, '\n'))) {
				*nl = 0;
				int v = 0;
				if (sscanf(line, "gm %d", &v) == 1) want_mouse = v != 0;
				else if (sscanf(line, "gk %d", &v) == 1) want_keyboard = v != 0;
				grab_all();
				last_command = now_ms();
				size_t rest = used - (nl + 1 - line);
				memmove(line, nl + 1, rest);
				used = rest;
				line[used] = 0;
			}
			if (used >= sizeof line - 1) used = 0; // garbage: drop it
		}
		// Devices: walk backwards, read_device may remove the current one.
		for (int i = n - 1; i >= 0; i--) {
			if (i < count && (fds[i + 1].revents & (POLLIN | POLLERR | POLLHUP))) read_device(i);
		}
		for (int i = 0; i < count; i++)
			if (devices[i].waiting) set_grab(&devices[i]);
		fflush(stdout);

		long long t = now_ms();
		if ((want_mouse || want_keyboard) && t - last_command > WATCHDOG_MS) {
			want_mouse = want_keyboard = 0;
			grab_all();
			printf("released watchdog\n");
			fflush(stdout);
		}
		if (t - last_scan > RESCAN_MS) {
			rescan();
			last_scan = t;
		}
	}
	want_mouse = want_keyboard = 0;
	grab_all();
	return 0;
}
