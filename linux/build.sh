#!/bin/sh
# Builds the helpers on the Linux machine: build/mnm-uinput (virtual devices) and build/mnm-capture
# (reads and grabs the real keyboard and mouse).
set -e
cd "$(dirname "$0")/.."
mkdir -p build
gcc -O2 -Wall -Wextra -o build/mnm-uinput linux/uinput.c
gcc -O2 -Wall -Wextra -o build/mnm-capture linux/capture.c
echo "built build/mnm-uinput build/mnm-capture"
