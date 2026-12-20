#!/bin/sh
# Puts Mister Net Mouse in Ubuntu's app grid (no sudo). agent/deploy.sh runs it.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
mkdir -p "$APPS"
cat > "$APPS/com.pocketwarestudios.MisterNetMouse.desktop" <<END
[Desktop Entry]
Type=Application
Name=Mister Net Mouse
Comment=Share the mouse, keyboard and clipboard with the Mac
Exec=gjs -m "$HERE/ui/main.js"
Icon=input-mouse
Categories=Utility;
Keywords=mouse;keyboard;clipboard;mac;share;
StartupWMClass=com.pocketwarestudios.MisterNetMouse
END
