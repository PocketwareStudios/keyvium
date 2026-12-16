#!/bin/sh
# One-time setup on the Ubuntu machine (asks for your password): loads the uinput module at boot and
# installs the udev rule that gives the desktop user access to /dev/uinput. No logout needed.
# Also installs Ubuntu's Node.js if it is missing (the agent runs on it), and xclip (clipboard sharing).
set -e
cd "$(dirname "$0")"
if ! command -v node >/dev/null && ! ls "$HOME"/.nvm/versions/node/v*/bin/node >/dev/null 2>&1; then
	echo "Installing Node.js (apt)..."
	sudo apt-get install -y nodejs
fi
if ! command -v xclip >/dev/null; then
	echo "Installing xclip (apt), for clipboard sharing..."
	sudo apt-get install -y xclip
fi
sudo install -m 644 60-mister-net-mouse.rules /etc/udev/rules.d/60-mister-net-mouse.rules
echo uinput | sudo tee /etc/modules-load.d/mister-net-mouse.conf >/dev/null
sudo modprobe uinput
sudo udevadm control --reload-rules
sudo udevadm trigger --action=change --subsystem-match=misc --sysname-match=uinput
sleep 0.5
if [ -w /dev/uinput ]; then
	echo "OK: /dev/uinput is writable by $(id -un)."
else
	echo "Not yet: /dev/uinput is not writable by $(id -un). Is this user logged in to the desktop (the active seat)?"
	getfacl -p /dev/uinput 2>/dev/null || ls -l /dev/uinput
	exit 1
fi
