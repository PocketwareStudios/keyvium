# How Keyvium works

The computer whose mouse and keyboard are shared is the **authoritative** one. It captures input, decides
when the pointer crosses, and sends events. The other replays them. The Mac app listens on port 24801 and
keeps the settings; the Ubuntu agent connects to it.

## Layout

| Path | What |
| --- | --- |
| `src/core/` | Platform-free TypeScript, unit-tested: `placement.ts` (the two desktops, crossing), `switcher.ts` (Mac authoritative), `receiver.ts` (Mac receiving), `protocol.ts`, `secure.ts`, `clipboard.ts`, `keys.ts` (macOS ↔ evdev). |
| `src/ui/` | The Mac window (`App.svelte`), the WebSocket server and pairing (`link.ts`), the bridge to Swift (`host.ts`). |
| `Sources/InputCapture/` | Swift: event tap, event posting, displays, CryptoKit primitives. |
| `Sources/Keyvium/` | The Mac app: hosts the Svelte bundle, menu bar item, the map view. |
| `agent/` | The Ubuntu agent, TypeScript compiled to JavaScript by `deploy.sh`. |
| `linux/` | C helpers (`uinput.c` makes virtual devices, `capture.c` reads and grabs real ones), udev rules, setup scripts, the keyd map for an Apple keyboard (`mac-keyboard/`), systemd user service, and the GTK window and top-bar icon in GJS (`ui/`). |

## Placing the screens

Both desktops live in one space, the Mac's display coordinates. The placement is the position of the
Ubuntu desktop's top-left corner in it. It is always adjusted so that the desktops touch, and lines up
with edges and centres when dragged close. The pointer crosses only where two screens touch and comes out
at the same spot. If screens are plugged in or out, the nearest placement that touches is used, and the
dragged one again once it fits.

## Encryption

The pairing code (25 characters, about 125 random bits) is a pre-shared secret. Each connection does a
fresh X25519 exchange; HKDF-SHA256 over the shared secret, salted with the code and bound to both public
keys, gives one key per direction. Every message is then ChaCha20-Poly1305 with a counter nonce, so a
tampered, replayed or reordered frame closes the connection. Only someone with the code can derive the
keys. It resembles Noise NNpsk0, written without a library, on CryptoKit and `node:crypto`.

A long code rather than TLS: no certificates to make or pin. A short code could be guessed offline from
one recorded handshake.

## Ubuntu as the authoritative computer

GNOME on Wayland doesn't tell a program where the pointer is. So the agent grabs the real mouse through
evdev and moves GNOME's pointer itself with a virtual tablet, whose range covers the whole desktop. It
applies libinput-like acceleration (`accel.ts`) with GNOME's own mouse speed and profile, followed live.
When the pointer crosses, the keyboard is grabbed too.

The grabs end when the connection closes, when the agent stops, when the helper hears nothing for 2
seconds, and on Ctrl+Alt+Super+Esc.

A mouse is grabbed only once its buttons are up. GNOME has seen the press by then, and grabbed it would
never see the release: it would ignore that button on every mouse from then on.

The InputCapture portal with libei would be the Wayland way to do this; it is a possible later step.

### An Apple keyboard with Mac shortcuts

`setup-mac-keyboard.sh` has keyd turn ⌘C into Ctrl+Insert and so on, for one keyboard. keyd takes the real
keyboard, so the agent reads keyd's virtual one, after translation. That would be wrong for the Mac. So
whenever the agent grabs the keyboard it also pauses the map, with a key on a virtual device that only
keyd reads ("Keyvium key map switch", in the same keyd file so that they share their state). keyd's own
command would need the `keyd` group, whose members can run commands as root.

## The Mac

A `CGEventTap` captures and swallows input while the pointer is on Ubuntu; if the app stops answering for
2 seconds, input returns to the Mac. Events from Ubuntu are posted with `CGEvent`. Held keys are repeated
as new key presses, which avoids the accent menu.

## Lost connections

The agent pings every second and the Mac answers. The agent gives up on a Mac silent for 5 seconds, the
Mac on an agent silent for 8. An agent with the code can replace its own earlier connection, so one that
died unnoticed doesn't lock it out.

## Clipboard

When control leaves a computer, it sends its clipboard if it changed. There is no polling. On Ubuntu the
agent uses `xclip` through Xwayland, because a Wayland client needs the focus to read the clipboard;
`wl-clipboard` is the fallback.

## Why the Ubuntu window isn't Svelte

svelte-appkit has no Linux backend. GTK 4 and libadwaita in GJS come with Ubuntu Desktop, so nothing has
to be installed or compiled for the window.
