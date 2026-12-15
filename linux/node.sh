#!/bin/sh
# Runs Node.js for the agent: the one on PATH, else the newest one installed by nvm (which only
# loads in interactive shells, so SSH commands and services don't see it).
#   ~/.local/share/mister-net-mouse/linux/node.sh agent/agent/src/spike.js --verify
NODE="$(command -v node)"
if [ -z "$NODE" ]; then
	NODE="$(ls -d "$HOME"/.nvm/versions/node/v*/bin/node 2>/dev/null | sort -V | tail -1)"
fi
if [ -z "$NODE" ]; then
	echo "Node.js not found: run linux/setup-uinput.sh (installs it) or install it with nvm." >&2
	exit 1
fi
cd "$(dirname "$0")/.." && exec "$NODE" "$@"
