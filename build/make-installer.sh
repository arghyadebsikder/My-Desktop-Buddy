#!/usr/bin/env bash
# Builds dist/My-Desktop-Buddy-Setup-<version>.exe on Linux (no Wine needed).
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./package.json').version")
# koffi 3 keeps its native code in one npm package per platform. npm on Linux only installs the Linux one,
# so the Windows one is fetched here. Without it the packaged app cannot load koffi and every Windows call
# (hover rules, Show desktop, dragging, key state) silently does nothing.
KV=$(node -p "require('./node_modules/koffi/package.json').version")
KW=node_modules/@koromix/koffi-win32-x64
if [ ! -f "$KW/win32_x64/koffi.node" ]; then
  TMP=$(mktemp -d)
  (cd "$TMP" && npm pack "@koromix/koffi-win32-x64@$KV" >/dev/null && tar xzf ./*.tgz)
  mkdir -p node_modules/@koromix && rm -rf "$KW" && mv "$TMP/package" "$KW"
fi
test -f "$KW/win32_x64/koffi.node"
npx electron-builder --win dir --x64
# electron-builder leaves the per-platform package out of the app, so put the Windows binary where koffi
# also looks for it: <resources>/koffi/win32_x64/koffi.node
mkdir -p dist/win-unpacked/resources/koffi/win32_x64
cp "$KW/win32_x64/koffi.node" dist/win-unpacked/resources/koffi/win32_x64/koffi.node
test -s dist/win-unpacked/resources/koffi/win32_x64/koffi.node
rm -f dist/win-unpacked/resources/app-update.yml
NSIS=$(find ~/.cache/electron-builder -maxdepth 2 -type d -name "nsis-3*-*" | head -1)
RES=$(find ~/.cache/electron-builder -maxdepth 2 -type d -name "nsis-resources-*-*" | head -1)
NSISDIR="$NSIS" "$NSIS/linux/makensis" -V2 \
  -X"!addplugindir /x86-unicode $RES/plugins/x86-unicode" \
  -DVERSION="$VERSION" -DSRCDIR="$PWD/dist/win-unpacked" -DICON="$PWD/src/core/assets/icon.ico" \
  -DOUTFILE="$PWD/dist/My-Desktop-Buddy-Setup-$VERSION.exe" build/installer.nsi
ls -la dist/*.exe
