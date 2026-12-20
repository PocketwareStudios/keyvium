# Mister Net Mouse

Share one mouse and keyboard between two computers on the home network:

- a MacBook (macOS, Apple Silicon)
- an iMac 2019 running Ubuntu Desktop

Push the pointer off the edge of one screen and it appears on the other one, with the keyboard
following. See [INTENTIONS.md](INTENTIONS.md) for the original brief.

## Run it (macOS)

Needs Node 22, pnpm, Xcode (Swift 6) and the svelte-appkit checkout at `~/Documents/github/svelte-appkit`.

```sh
./run.sh                        # build, sign with your Apple Development certificate, open the app
./run.sh --snapshot /tmp/m.png  # render with made-up events, write a PNG, quit (no permission needed)
pnpm test                       # core logic (src/core/*.test.ts)
pnpm check                      # type-check
```

It runs in the menu bar (mouse icon, no Dock icon): the menu shows where the pointer is, opens the
window, and quits. Closing the window keeps it running; opening the app again shows the window.
`--hidden` starts it with the menu bar item only.

```sh
macos/install-login.sh            # copy to ~/Applications, start at login (hidden), start now
macos/install-login.sh --remove   # stop starting at login
```

Once installed, `./run.sh` updates that copy and shows its window.

The first time, turn on **Mister Net Mouse** in System Settings › Privacy & Security ›
Accessibility. Capture then starts by itself. Signing with a stable certificate keeps that permission
across rebuilds. Logs go to `~/Library/Logs/MisterNetMouse.log`.

## Run it (Ubuntu agent)

The agent is built on the Mac and copied over SSH (Ubuntu's Node.js can't run TypeScript and comes
without npm); the uinput helper is compiled on the Ubuntu machine (needs `gcc`).

```sh
agent/deploy.sh <host>          # on the Mac: tsc → build/agent, rsync, compile build/mnm-uinput there
```

Then once, on the Ubuntu machine, in a terminal (asks for your password):

```sh
~/.local/share/mister-net-mouse/linux/setup-uinput.sh
```

It installs Ubuntu's `nodejs` if missing, loads `uinput` at boot and installs `linux/60-mister-net-mouse.rules`, which gives the user logged
in to the desktop access to `/dev/uinput` (udev `uaccess`, no `input` group, no logout). Then:

```sh
cd ~/.local/share/mister-net-mouse
linux/node.sh agent/agent/src/spike.js --verify          # square, jump to middle, tap Shift
linux/node.sh agent/agent/src/spike.js --type "hello"    # also types (focus a text field)
```

`linux/node.sh` uses `node` from PATH, else the newest nvm one (nvm only loads in interactive shells).

### The agent

With the Mac app open (it shows a pairing code and listens on port 24801):

```sh
cd ~/.local/share/mister-net-mouse
linux/node.sh agent/agent/src/main.js --server ws://<mac>.local:24801 --code <pairing code>
```

`--server` and `--code` are saved to `~/.config/mister-net-mouse/agent.json` (mode 600); later runs
need no flags. **Copy code** in the Mac app puts the code on the clipboard.

### The window on Ubuntu

**Mister Net Mouse** in the app grid (`linux/ui/main.js`, put there by `linux/install-ui.sh`, which
`agent/deploy.sh` runs): connection state, who shares the mouse and keyboard, where the Mac is,
clipboard, ⌘/Ctrl, the Mac's address and pairing code, recent activity. GTK 4 + libadwaita in GJS,
all part of Ubuntu Desktop. The agent does the work and runs without it; the window talks to it
through `$XDG_RUNTIME_DIR/mister-net-mouse.sock` (`agent/src/control.ts`). The Mac app keeps the
settings, so they can only be changed while it is connected.

### Placing the screens

Both windows have a map: drag the other computer to where it really is. It snaps so that the two
desktops always touch, and lines up with edges and centres when close. The pointer goes over only where
they touch (the blue edge) and comes out at the same spot on the other side; the rest of each edge stops
it. Every screen of both computers counts, at its logical size. `src/core/placement.ts` has the rules,
for the Mac, the agent and the Ubuntu window. The Mac keeps the place; when screens are plugged in or
out, the nearest place that touches is used, and the dragged one again once it fits.

### Menu bar and top bar

"Show in the menu bar" (Mac) and "Show in the top bar" (Ubuntu) are separate settings, on by default.
On Ubuntu the agent runs the icon (`linux/ui/tray.js`, a StatusNotifierItem), so it stays when the
window is closed. With the Mac's hidden, opening the app again shows the window and ⌘Q there quits.

### Icon

`icon/icon.svg` is the drawing. Ubuntu uses it as is (`linux/install-ui.sh`); `icon/build.sh` makes
`macos/AppIcon.icns` from it, to run again after a change.

### Lost connections

The agent pings every second and the Mac answers. The agent drops a Mac silent for 5 s (giving the
real mouse and keyboard back to GNOME), the Mac an agent silent for 8 s. An agent with the code also
replaces its own earlier connection, so a connection that died unnoticed can't lock it out.

### Encryption

The pairing code (25 characters, about 125 bits, from the system's secure random generator) is the
shared secret of the link, protocol v3 (`src/core/secure.ts`). Each connection starts with a fresh
X25519 key exchange; HKDF-SHA256 over the shared secret, salted with the code and bound to both
public keys, gives one key per direction; every message is then ChaCha20-Poly1305 with a counter
nonce, so a tampered, replayed or reordered frame closes the connection. Only someone with the code
can derive the keys: the agent's encrypted hello proves it to the Mac, the Mac's welcome proves it
to the agent. CryptoKit on the Mac (`Sources/InputCapture/Crypto.swift`), node:crypto in the agent.
**New code** disconnects the agent until it gets the new one; codes from before encryption (6
digits) are replaced automatically and refused by the agent. To start it with the desktop session, install the systemd user service (instructions at the
top of `linux/mister-net-mouse-agent.service`).

### Ubuntu as the authoritative machine

Choose it in the Mac app (**Who owns the mouse and keyboard**). The agent then needs to read and
grab the real keyboard and mouse: run once, on the Ubuntu machine (asks for your password):

```sh
~/.local/share/mister-net-mouse/linux/setup-capture.sh
```

It installs `linux/61-mister-net-mouse-capture.rules` (udev `uaccess` on keyboards and mice). Any
program of the desktop user can then read keystrokes, as with the `input` group; the script says how
to undo it.

GNOME on Wayland doesn't let a program know where its pointer is, so the agent grabs the real mouse
for as long as it is authoritative and moves GNOME's pointer itself (through the virtual tablet,
applying libinput's acceleration itself, `agent/src/accel.ts`, with GNOME's Mouse speed and
acceleration profile, followed live, and the mouse's DPI from udev). When the pointer is pushed off the
edge shared with the Mac, the keyboard is grabbed too and everything goes to the Mac, where
`Injector.swift` posts it; pushing back over the same edge on the Mac returns. Safety: closing the
connection, the agent stopping (its helpers' grabs end with it), `mnm-capture`'s 2 s watchdog, and
**Ctrl+Alt+Super+Esc** on the Ubuntu keyboard all give the mouse and keyboard back to Ubuntu.

## Using it

Push the pointer over the edge the two computers share (blue in the map, see Placing the screens).
While the pointer is there, the Mac's own input is swallowed and its cursor stays frozen at the
edge. Move back over the same edge to return. **⌃⌥⌘Esc** always brings input back to the Mac,
and so does losing the connection, or the app not answering for 2 s (watchdog in the event tap).
⌘ types Ctrl on Ubuntu by default (so ⌘C/⌘V work), and ⌃ types Super.

**Clipboard.** Copied text follows the pointer: when control leaves a machine, that machine sends
its clipboard if it changed, so it is already there when you paste on the other one. Text only, up
to a million characters; "Share the clipboard" in the app turns it off for both machines. On Ubuntu
the agent uses `xclip` through Xwayland (no focus needed from a background service), installed by
`linux/setup-uinput.sh` (or `sudo apt install xclip`); `wl-clipboard` is the fallback.

## Layout

| Path | What |
| --- | --- |
| `src/core/` | Platform-free TypeScript: screens and edges, `pointer.ts`, the edge-crossing `switcher.ts` (Mac authoritative) and `receiver.ts` (Mac receiving), `protocol.ts`, macOS ↔ evdev `keys.ts`. Unit-tested. |
| `src/ui/` | The Svelte window (`App.svelte`), the WebSocket server and pairing (`link.ts`), the bridge to the host (`host.ts`). |
| `Sources/InputCapture/` | Swift: the event tap (`InputTap.swift`), event posting (`Injector.swift`), the display list (`Screens.swift`). |
| `Sources/MisterNetMouse/` | The macOS app: hosts the bundle, installs `__mnm`, `--snapshot`. |
| `macos/Info.plist`, `run.sh` | App bundle and build script (`build/Mister Net Mouse.app`). |
| `linux/` | `uinput.c` (virtual keyboard, pointer and tablet), `capture.c` (reads and grabs the real keyboard and mouse), udev rules, setup and build scripts, the systemd user service. |
| `agent/` | The Ubuntu agent (TypeScript, compiled to JS by `deploy.sh`): `main.ts` (connects; replays input, or sends it when authoritative), `authority.ts` (pointer, crossing, grabs), `capture.ts`, `display.ts` (desktop size from Mutter over D-Bus), `uinput.ts`, `evdev.ts`, `spike.ts`. |

## Features (v1)

1. **Authoritative computer.** One machine owns the real mouse and keyboard (the "server"); the
   other one receives events (the "client"). Either machine can take the role, from the UI.
2. **Screen placement.** A small drag-and-drop map of the two screens (left / right / above /
   below, plus an offset) that says which edge switches to the other computer.
3. Pairing on the local network with a one-time code; events go over an encrypted connection.
4. Clipboard text sync (nice to have, after 1–3).

## Architecture

```
┌──────────── authoritative ────────────┐          ┌─────────────── client ───────────────┐
│ UI (Svelte, svelte-appkit)            │          │ UI (Svelte)                          │
│   screen map, role, pairing           │          │   status, pairing                    │
│ core (TypeScript)                     │  events  │ core (TypeScript)                    │
│   edge detection, protocol ───────────┼─────────►│   protocol                           │
│ native input layer                    │  (WS/TLS)│ native input layer                   │
│   capture + suppress local events     │          │   inject events                      │
└───────────────────────────────────────┘          └──────────────────────────────────────┘
```

- **core/**: platform-free TypeScript: the protocol (JSON for control, compact frames for
  motion), the screen layout model, edge crossing, key mapping (macOS key codes ↔ Linux evdev).
- **ui/**: Svelte 5 components for the svelte-appkit renderer.
- **native/macos/**: Swift. Capture with a `CGEventTap` (needs the Accessibility permission),
  inject with `CGEvent.post`. Hosts the Svelte UI through `SvelteHost`.
- **native/linux/**: capture and injection on Ubuntu (see the open questions).
- Transport: svelte-appkit's WebSocket server (`svelte-appkit/server`) and Bonjour discovery
  (`svelte-appkit/discovery`; Avahi on Ubuntu).

## Decisions

- 2026-12-20: **The Ubuntu window is GTK in GJS**, apart from the Svelte UI: svelte-appkit has no Linux
  backend, and this one needs nothing installed or compiled on Ubuntu.

- 2026-12-19: **Encryption with a long pre-shared pairing code** (Noise NNpsk0-like, no library)
  rather than TLS: no certificates to make or pin, and the same TypeScript protocol code on both
  sides. A 6-digit code could be brute-forced offline from one recorded handshake, so the code is
  now 25 characters and entered once.

- 2026-12-15: **Clipboard syncs when control changes machine**, like Barrier: no polling, and the
  text sent is the one copied last on the machine you just left. Ubuntu side through `xclip`
  (Mutter bridges the Wayland clipboard to Xwayland, which any client may read and own).

- 2026-12-15: **The iMac is the authoritative machine.** On Wayland the agent grabs the real mouse
  through evdev and drives the pointer itself (no pointer position from GNOME). The
  InputCapture portal + libei would be the proper Wayland way; a possible later step.
- 2026-12-15: **uinput** on Ubuntu (works on Wayland and X11), access through udev `uaccess`.
- 2026-12-15: **Ubuntu runs a headless agent** (option 1b below) for v1. The Mac's UI configures both
  machines. A GTK backend for svelte-appkit can come later.

## Open questions

1. **svelte-appkit has no Linux backend.** It covers AppKit, UIKit and Android only. Options:
   - a. Add a GTK 4 backend to svelte-appkit (QuickJS or a JS engine + GTK, like the Android one).
     Most work, but it is the "keep going with svelte-appkit" path and benefits that project.
   - b. Ubuntu runs a headless agent (no native UI) and is configured from the Mac's UI. Fastest
     to a working v1, but the iMac can't easily be the authoritative machine on its own.
   - c. Ubuntu shows the same Svelte UI in a small web view / browser page served by the agent.
2. **Wayland.** Ubuntu Desktop defaults to Wayland, which blocks global capture and injection
   from normal apps. Options: `uinput` + `evdev` (needs the `input` group or a udev rule; works on
   Wayland and X11), the libei / RemoteDesktop portal (proper Wayland way, asks permission), or log
   in with "Ubuntu on Xorg" and use XTest/XInput2. First pick: `uinput` + `evdev`.
3. **"SvelteKit".** svelte-appkit runs plain Svelte 5 through a custom renderer; SvelteKit's
   router and server don't apply inside a native app. A SvelteKit page could serve option 1c.
4. svelte-appkit's WebSocket carries text only; fine for JSON events at first, binary later if
   latency needs it.

## Milestones

1. Mac-only spike: `CGEventTap` logs mouse/keys; a Svelte window shows them. **Built 2026-12-15**:
   pass-through tap on its own thread, events batched at 60 Hz, pointer position, screen and outer
   edge shown live.
2. Ubuntu spike: inject a mouse move and a key press through `uinput`. **Built 2026-12-15**, compiled
   and deployed on ubuntu-pc and ubuntu-imac (both Ubuntu 26.04, GNOME Wayland). On ubuntu-imac the kernel
   delivers every event (`--verify`: keyboard 2/2, pointer 80/80, tablet 2/2). ubuntu-pc still needs the
   one-time `sudo` setup.
3. Mac → Ubuntu over the LAN: edge crossing, mouse + keyboard, return on the opposite edge. **Built
   2026-12-15**: the agent connects from ubuntu-imac with the pairing code and reads its desktop
   (1920×1080 logical); crossing over by hand still to be tried. Positions are absolute (the
   tablet device), so edges are exact and GNOME's acceleration doesn't apply.
4. Screen placement UI and saved layout. **Done 2026-12-20** (protocol v4, see Placing the screens).
5. Pairing + encryption, then role switch (Ubuntu as authoritative). **Role switch built
   2026-12-15** (protocol v2); the agent runs as a systemd user service on ubuntu-imac.
   **Encryption done 2026-12-19** (protocol v3, see Encryption above): CryptoKit and node:crypto
   cross-checked byte for byte; the Mac refuses v2 agents and wrong codes; ubuntu-imac connects with the
   new code.
6. Clipboard text. **Done 2026-12-15**: copy and paste work both ways between the Mac and
   ubuntu-imac (xclip installed there).
