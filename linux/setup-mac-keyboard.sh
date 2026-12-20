#!/bin/sh
# Optional, on the Ubuntu machine (asks for your password): Mac shortcuts for an Apple A1243 keyboard
# plugged into it. Installs keyd (apt) and mac-keyboard/keyvium.conf. Run it as your own user.
# If the keyboard ever gets stuck: Backspace+Escape+Enter together stops keyd.
# Undo: sudo rm /etc/keyd/keyvium.conf && sudo systemctl restart keyd
#       gsettings reset org.gnome.Ptyxis.Shortcuts paste-clipboard
#       systemctl --user restart keyvium-agent
set -e
cd "$(dirname "$0")"
if [ "$(id -u)" = 0 ]; then
	echo "Run this as your own user, without sudo: it asks for your password itself." >&2
	exit 1
fi
if ! systemctl cat keyd.service >/dev/null 2>&1; then
	echo "Installing keyd (apt)..."
	sudo apt-get install -y keyd
fi
sudo install -D -m 644 mac-keyboard/keyvium.conf /etc/keyd/keyvium.conf
sudo systemctl enable keyd
sudo systemctl restart keyd

# Command+V sends Shift+Insert, which Ubuntu's terminal takes as "paste the last selection".
# This replaces its Ctrl+Shift+V.
if gsettings writable org.gnome.Ptyxis.Shortcuts paste-clipboard >/dev/null 2>&1; then
	gsettings set org.gnome.Ptyxis.Shortcuts paste-clipboard '<shift>Insert'
fi

# The agent makes its key map switch only when keyvium.conf is installed.
systemctl --user try-restart keyvium-agent

sleep 1
if systemctl is-active --quiet keyd; then
	echo "OK: keyd is running. Try Command+C and Command+V."
else
	echo "keyd is not running: sudo journalctl -u keyd -n 30" >&2
	exit 1
fi
