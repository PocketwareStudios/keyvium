#!/bin/sh
# Makes macos/AppIcon.icns from icon.svg. Run on the Mac after changing the drawing.
set -e
cd "$(dirname "$0")"
SET="$(mktemp -d)/AppIcon.iconset"
mkdir "$SET"
# The Mac's icon shape is 824/1024 of the canvas; the drawing's is 464/512.
sed 's/viewBox="0 0 512 512"/viewBox="-32.3 -32.3 576.6 576.6"/' icon.svg > "$SET/../mac.svg"
swiftc -o "$SET/../render" render.swift
for s in 16 32 128 256 512; do
	"$SET/../render" "$SET/../mac.svg" $s "$SET/icon_${s}x${s}.png"
	"$SET/../render" "$SET/../mac.svg" $((s * 2)) "$SET/icon_${s}x${s}@2x.png"
done
iconutil -c icns -o ../macos/AppIcon.icns "$SET"
rm -r "$(dirname "$SET")"
