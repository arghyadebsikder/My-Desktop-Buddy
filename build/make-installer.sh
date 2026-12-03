#!/usr/bin/env bash
# Builds dist/My-Desktop-Buddy-Setup-<version>.exe on Linux (no Wine needed).
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./package.json').version")
npx electron-builder --win dir --x64
rm -f dist/win-unpacked/resources/app-update.yml
NSIS=$(find ~/.cache/electron-builder -maxdepth 2 -type d -name "nsis-3*-*" | head -1)
RES=$(find ~/.cache/electron-builder -maxdepth 2 -type d -name "nsis-resources-*-*" | head -1)
NSISDIR="$NSIS" "$NSIS/linux/makensis" -V2 \
  -X"!addplugindir /x86-unicode $RES/plugins/x86-unicode" \
  -DVERSION="$VERSION" -DSRCDIR="$PWD/dist/win-unpacked" -DICON="$PWD/src/core/assets/icon.ico" \
  -DOUTFILE="$PWD/dist/My-Desktop-Buddy-Setup-$VERSION.exe" build/installer.nsi
ls -la dist/*.exe
