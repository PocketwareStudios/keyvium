<p align="center">
  <img src="icon/icon.svg" alt="" width="128" height="128">
</p>

<h1 align="center">Keyvium</h1>

One mouse, one keyboard and one clipboard for a Mac and an Ubuntu computer on the same network. Push
the pointer off the edge of one screen and it comes out on the other, with the keyboard following.

> [!WARNING]
> **Work in progress.** It is used daily on one pair of machines (a MacBook and an iMac running Ubuntu
> 26.04, GNOME on Wayland) and hasn't been tried on others. There is no installer: you build it yourself.
>
> **Vibe coded.** Almost all of the code was written with an AI coding agent
> ([Claude Code](https://claude.com/claude-code)), steered and tested by a human. It reads keyboards and
> has its own encrypted link, and no independent security review: read it with that in mind.

<p>
  <img src="docs/mac.png" alt="Keyvium's window on the Mac, with the map of the screens" height="560">
  &nbsp;
  <img src="docs/ubuntu.png" alt="Keyvium's window on Ubuntu, with the same map" height="560">
</p>

<sub>The same two computers, seen from the Mac and from Ubuntu. The names are made up.</sub>

- **Either computer can share its mouse and keyboard.** Pick which one in the window.
- **A map of your screens.** Drag the other computer to where it really is; every monitor counts.
- **The clipboard follows the pointer.** Copy text on one, paste on the other.
- **Encrypted**, with a pairing code entered once.
- **Native on both sides.** A menu bar app on the Mac, a top-bar icon and a GTK window on Ubuntu. No
  Electron, no web view.

The Mac app is written in Svelte 5 with
[svelte-appkit](https://github.com/PocketwareStudios/svelte-appkit), which renders it as native AppKit views.

## What you need

- **Mac:** macOS 14 or later, Xcode with Swift 6, Node.js 22 and pnpm.
- **Ubuntu:** GNOME, `gcc`, and SSH access from the Mac (the agent is built there and copied over).

## Set up the Mac

Clone the two repositories next to each other:

```sh
git clone https://github.com/PocketwareStudios/svelte-appkit.git
git clone https://github.com/PocketwareStudios/keyvium.git
(cd svelte-appkit && pnpm install)
cd keyvium
./run.sh                     # build, sign, open
macos/install-login.sh       # optional: copy to ~/Applications and start at login
```

Turn on **Keyvium** in System Settings › Privacy & Security › Accessibility (some macOS 27 versions call
it Device Control and Data Access); it starts by itself once that is on. The build is signed with your Apple Development certificate if you have one, which keeps the
permission across rebuilds. Without one, you grant it again after each build.

## Set up Ubuntu

From the Mac, with Keyvium open:

```sh
agent/deploy.sh <ssh-host>
```

Then on the Ubuntu computer. The setup scripts ask for your password:

```sh
cd ~/.local/share/keyvium
linux/setup-uinput.sh        # lets the agent create a virtual mouse and keyboard; installs Node.js and xclip if missing
linux/setup-capture.sh       # only to share Ubuntu's own mouse and keyboard with the Mac

mkdir -p ~/.config/systemd/user
cp linux/keyvium-agent.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now keyvium-agent
```

Open **Keyvium** from the app grid and enter the Mac's address (such as `macbook.local`) and the pairing
code from the Mac's window.

> [!NOTE]
> After `setup-capture.sh`, any program run by the desktop user can read the keyboard, as with membership
> of the `input` group. The script's first lines say how to undo it.

### Mac shortcuts on an Apple keyboard (optional)

With a wired Apple keyboard (A1243) plugged into the Ubuntu computer:

```sh
~/.local/share/keyvium/linux/setup-mac-keyboard.sh
```

It installs [keyd](https://github.com/rvaiya/keyd) with a map for that keyboard only:

| Keys | On Ubuntu |
| --- | --- |
| ⌘C, ⌘V | Copy and paste, in the terminal too |
| ⌘ and another key or a click | The same with Ctrl |
| ⌘← ⌘→, ⌘↑ ⌘↓ | Start and end of the line, of the document |
| ⌥← ⌥→ | By word |
| ⌘Tab, ⌘Q, ⌘H, ⌘M | Switch apps, close the window, hide it |
| ⌘Space | Activities |
| ⇧⌘3, ⇧⌘4 | Screenshot |
| ⌃⌘Q, ⌃⌘Space | Lock the screen, next keyboard layout |

The Ctrl key stays Ctrl. The map pauses while the pointer is on the Mac. Ubuntu's terminal then pastes with
Shift+Insert instead of Ctrl+Shift+V; VS Code's terminal needs `shift+insert` bound to
`workbench.action.terminal.paste` and `ctrl+insert` to `workbench.action.terminal.copySelection`.
If the keyboard ever gets stuck, Backspace+Escape+Enter stops keyd.

## Use it

- The **blue edge** in the map is where the pointer goes over. The rest of each edge stops it.
- **Get the mouse and keyboard back at any time:** ⌃⌥⌘Esc on the Mac's keyboard, Ctrl+Alt+Super+Esc on
  Ubuntu's. Losing the connection does it too.
- **Swap ⌘ and Ctrl** makes ⌘C and ⌘V work as Ctrl+C and Ctrl+V on Ubuntu, and the other way round.
- The clipboard shares text only, up to a million characters.
- Closing the window keeps Keyvium running.

## Limits

- Two computers, one Mac and one Ubuntu.
- GNOME only: the agent asks GNOME for the monitors and the mouse speed.
- No files or images on the clipboard, and no dragging from one computer to the other.

## If something doesn't work

- **The Mac:** `~/Library/Logs/Keyvium.log`
- **Ubuntu:** `journalctl --user -u keyvium-agent`, and `linux/node.sh agent/agent/src/spike.js --verify`
  tests the virtual mouse and keyboard.
- **Mac shortcuts on Ubuntu:** `journalctl -u keyd` should list the Apple keyboard and the "Keyvium key map
  switch" as `match`.
- **"needs protocol…":** the two sides are different versions. Run `./run.sh` and `agent/deploy.sh <ssh-host>`,
  then `systemctl --user restart keyvium-agent` on Ubuntu.

## Develop

```sh
pnpm install
pnpm test                          # core and agent logic
pnpm check                         # types
./run.sh --snapshot /tmp/k.png     # picture of the window, pairing code hidden
icon/build.sh                      # after changing icon/icon.svg
```

How it works, and why: [docs/design.md](docs/design.md).

## License

[MIT](LICENSE)
