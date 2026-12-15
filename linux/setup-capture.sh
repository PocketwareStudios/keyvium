#!/bin/sh
# One-time setup to make this Ubuntu machine the authoritative one (asks for your password): installs
# the udev rule that lets the desktop user read and grab the real keyboard and mouse. Applies at once.
# Undo: sudo rm /etc/udev/rules.d/61-mister-net-mouse-capture.rules && sudo udevadm trigger
set -e
cd "$(dirname "$0")"
sudo install -m 644 61-mister-net-mouse-capture.rules /etc/udev/rules.d/61-mister-net-mouse-capture.rules
sudo udevadm control --reload-rules
sudo udevadm trigger --action=change --subsystem-match=input
sleep 1
for dev in /dev/input/event*; do
	name=$(cat "/sys/class/input/$(basename "$dev")/device/name" 2>/dev/null)
	if [ -r "$dev" ]; then echo "readable: $dev $name"; fi
done
