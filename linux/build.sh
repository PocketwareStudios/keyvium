#!/bin/sh
# Builds the helpers on the Linux machine: build/keyvium-uinput (virtual devices) and build/keyvium-capture
# (reads and grabs the real keyboard and mouse).
set -e
cd "$(dirname "$0")/.."
mkdir -p build
gcc -O2 -Wall -Wextra -o build/keyvium-uinput linux/uinput.c
gcc -O2 -Wall -Wextra -o build/keyvium-capture linux/capture.c
echo "built build/keyvium-uinput build/keyvium-capture"
