#!/bin/bash
# Turns a signed app into the release files (run by .github/workflows/release.yml on a macOS runner, after signing):
#   scripts/ci-release-files.sh "<path to Live & On Cam.app>" hand|tag
# Checks the signature, makes the disk image, checks the app inside it, then writes release/SHA256SUMS.
# A hand run keeps one disk image (smaller download); a tag run keeps both names (the fixed one is the permanent latest link).
# Uses only macOS tools, Node's built-in modules and the hash-pinned disk image packages, never anything from npm,
# because a tag run calls it in the signing job (docs/audit-2026-12-12-release.md, finding 1).
# Reads SIGNED and RUNNER_IMAGE from the environment for the run summary.
set -euo pipefail
app="${1:?Usage: ci-release-files.sh <app path> hand|tag}"
kind="${2:?Usage: ci-release-files.sh <app path> hand|tag}"
case "$kind" in hand|tag) ;; *) echo "The second argument must be hand or tag, not: $kind"; exit 1 ;; esac

codesign --verify --deep --strict --verbose=2 "$app"
codesign -dvv "$app" 2>&1 | grep -E "Identifier|Authority|Signature|TeamIdentifier" || true

mkdir -p release
version="$(node -p "require('./package.json').version")"
names="$(node scripts/release-tools.mjs names "$version")"
versioned="${names%% *}"
fixed="${names##* }"
node scripts/make-dmg.mjs "$app" "release/$versioned"
cp "release/$versioned" "release/$fixed"

# The app inside the disk image is intact and signed, the Applications shortcut is there, and so is the styled window
# (the saved view settings and the background picture).
hdiutil verify "release/$fixed"
mount="$(mktemp -d)"
hdiutil attach "release/$fixed" -mountpoint "$mount" -nobrowse -readonly
trap 'hdiutil detach "$mount" >/dev/null 2>&1 || true' EXIT
codesign --verify --deep --strict "$mount/Live & On Cam.app"
node scripts/asar-digest.mjs check "$mount/Live & On Cam.app"
test -L "$mount/Applications"
test -f "$mount/.DS_Store"
ls "$mount"/.background.*
hdiutil detach "$mount"
trap - EXIT

# The two files are identical; a hand run keeps only the versioned one.
if [ "$kind" = hand ]; then rm "release/$fixed"; fi

cd release
shasum -a 256 *.dmg > SHA256SUMS
cat SHA256SUMS
{
  echo "### Release files"
  echo '```'
  cat SHA256SUMS
  ls -l *.dmg | awk '{print $5 " bytes  " $9}'
  echo '```'
  echo "Signed with: ${SIGNED:-unknown}"
  echo "Runner image: ${RUNNER_IMAGE:-unknown}"
} >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
