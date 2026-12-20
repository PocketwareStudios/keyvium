#!/bin/sh
# Builds the agent and copies it to an Ubuntu machine, then compiles the uinput helper there.
#   agent/deploy.sh <ssh-host>     e.g. agent/deploy.sh ubuntu-pc
# On the host: ~/.local/share/keyvium/{agent,linux,build/keyvium-uinput}
set -e
HOST="${1:?usage: agent/deploy.sh <ssh-host>}"
cd "$(dirname "$0")/.."
rm -rf build/agent
pnpm exec tsc -p agent/tsconfig.build.json
printf '{ "type": "module" }\n' > build/agent/package.json
DEST=.local/share/keyvium
ssh "$HOST" "mkdir -p $DEST"
rsync -a --delete build/agent/ "$HOST:$DEST/agent/"
rsync -a --delete linux/ "$HOST:$DEST/linux/"
rsync -a icon/icon.svg "$HOST:$DEST/icon.svg"
ssh "$HOST" "cd $DEST && linux/build.sh && linux/install-ui.sh"
echo "Deployed to $HOST:~/$DEST"
echo "  spike:  ssh $HOST '~/$DEST/linux/node.sh agent/agent/src/spike.js --verify'"
