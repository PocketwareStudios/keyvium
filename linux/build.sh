#!/bin/sh
# Builds the uinput helper on the Linux machine: build/mnm-uinput.
set -e
cd "$(dirname "$0")/.."
mkdir -p build
gcc -O2 -Wall -Wextra -o build/mnm-uinput linux/uinput.c
echo "built build/mnm-uinput"
