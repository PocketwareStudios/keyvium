#!/bin/sh
# Installs the built app in ~/Applications and starts it at login, window hidden (menu bar only).
#   macos/install-login.sh             after ./run.sh: copy, (re)load the LaunchAgent, start it now
#   macos/install-login.sh --remove    stop starting at login (keeps the app in ~/Applications)
# launchd restarts the app if it crashes, not after Quit. Same signature and bundle id as the build,
# so the Accessibility permission carries over.
set -e
cd "$(dirname "$0")/.."
LABEL=com.pocketwarestudios.mister-net-mouse
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DEST="$HOME/Applications/Mister Net Mouse.app"
DOMAIN="gui/$(id -u)"

launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
if [ "$1" = "--remove" ]; then
	rm -f "$PLIST"
	echo "Removed the login item ($PLIST)."
	exit 0
fi

[ -d "build/Mister Net Mouse.app" ] || { echo "Build it first: ./run.sh"; exit 1; }
pkill -x MisterNetMouse 2>/dev/null || true
mkdir -p "$HOME/Applications" "$HOME/Library/LaunchAgents"
rm -rf "$DEST"
cp -R "build/Mister Net Mouse.app" "$DEST"

cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>$LABEL</string>
	<key>ProgramArguments</key>
	<array>
		<string>$DEST/Contents/MacOS/MisterNetMouse</string>
		<string>--hidden</string>
	</array>
	<key>RunAtLoad</key>
	<true/>
	<key>KeepAlive</key>
	<dict>
		<key>SuccessfulExit</key>
		<false/>
	</dict>
	<key>ProcessType</key>
	<string>Interactive</string>
</dict>
</plist>
PLIST

launchctl bootstrap "$DOMAIN" "$PLIST"
echo "Installed $DEST; starts at login with the window hidden (LaunchAgent $LABEL)."
