#!/bin/bash
# Unpacks the unsigned app that the build job (on Ubuntu) packed with tar (run by .github/workflows/release.yml on a macOS runner).
#   scripts/ci-unpack-app.sh <unsigned-app.tar> <folder>
# macOS tar keeps the links and permissions, and refuses entries that are absolute or climb out with "..".
# Then checks the parts that a lost link or permission would break, before the app is signed.
set -euo pipefail
archive="${1:?Usage: ci-unpack-app.sh <archive.tar> <folder>}"
dest="${2:?Usage: ci-unpack-app.sh <archive.tar> <folder>}"
mkdir -p "$dest"
tar -xpf "$archive" -C "$dest"
app="$dest/Live & On Cam.app"
test -d "$app" || { echo "The archive holds no Live & On Cam.app"; exit 1; }
test -x "$app/Contents/MacOS/LiveOnCam" || { echo "The app's program is missing or not executable"; exit 1; }
test -L "$app/Contents/Frameworks/Electron Framework.framework/Versions/Current" || { echo "The links inside the app were lost"; exit 1; }
# Only the one app: nothing else rides along into the signing step.
extra="$(find "$dest" -mindepth 1 -maxdepth 1 ! -name 'Live & On Cam.app' | head -n 1)"
test -z "$extra" || { echo "The archive holds more than the app: $extra"; exit 1; }
echo "Unpacked $app"
