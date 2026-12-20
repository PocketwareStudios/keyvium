#!/bin/sh
# Puts Keyvium in Ubuntu's app grid (no sudo). agent/deploy.sh runs it.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
APPS="$DATA/applications"
ICONS="$DATA/icons/hicolor/scalable/apps"
mkdir -p "$APPS" "$ICONS"
# Next to linux/ once deployed, in icon/ in the repository.
SVG="$HERE/../icon.svg"
[ -f "$SVG" ] || SVG="$HERE/../icon/icon.svg"
cp "$SVG" "$ICONS/com.pocketwarestudios.Keyvium.svg"
touch "$DATA/icons/hicolor" # tells running apps to look again
cat > "$APPS/com.pocketwarestudios.Keyvium.desktop" <<END
[Desktop Entry]
Type=Application
Name=Keyvium
Comment=Share the mouse, keyboard and clipboard with the Mac
Exec=gjs -m "$HERE/ui/main.js"
Icon=com.pocketwarestudios.Keyvium
Categories=Utility;
Keywords=mouse;keyboard;clipboard;mac;share;
StartupWMClass=com.pocketwarestudios.Keyvium
END
