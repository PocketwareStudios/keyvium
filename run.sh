#!/bin/sh
# Builds the Svelte bundle and the Swift app into build/Mister Net Mouse.app, signs it and opens it.
#   ./run.sh                    open the app (logs: ~/Library/Logs/MisterNetMouse.log)
#   ./run.sh --snapshot <png>   render with made-up events, write <png>, quit
# Once macos/install-login.sh has run, ./run.sh updates the installed copy in ~/Applications.
#
# Signing with a stable identity (your Apple Development certificate) keeps the Accessibility
# permission across rebuilds; an ad-hoc signature would need it granted again after each build.
# Override with SIGN_IDENTITY=... ("-" for ad-hoc).
set -e
cd "$(dirname "$0")"
pnpm install --silent
pnpm build >/dev/null
swift build -q
BIN="$(swift build --show-bin-path)/MisterNetMouse"

APP="build/Mister Net Mouse.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp macos/Info.plist "$APP/Contents/Info.plist"
cp macos/AppIcon.icns "$APP/Contents/Resources/AppIcon.icns"
cp "$BIN" "$APP/Contents/MacOS/MisterNetMouse"
cp dist/app.js "$APP/Contents/Resources/app.js"
IDENTITY="${SIGN_IDENTITY:-$(security find-identity -p codesigning -v | sed -n 's/.*"\(Apple Development:[^"]*\)".*/\1/p' | head -1)}"
codesign --force --sign "${IDENTITY:--}" "$APP" 2>/dev/null

if [ "$1" = "--snapshot" ]; then
	exec "$APP/Contents/MacOS/MisterNetMouse" "$@"
fi
# Started at login (macos/install-login.sh): update that copy instead, launchd restarts it.
if [ -f "$HOME/Library/LaunchAgents/com.pocketwarestudios.mister-net-mouse.plist" ]; then
	macos/install-login.sh
	sleep 1
	open "$HOME/Applications/Mister Net Mouse.app" # already running: shows the window
	exit 0
fi
# Through `open`, so macOS treats the app (not the terminal) as the one asking for Accessibility.
pkill -x MisterNetMouse 2>/dev/null || true
open "$APP"
echo "Opened $APP (logs: ~/Library/Logs/MisterNetMouse.log)"
