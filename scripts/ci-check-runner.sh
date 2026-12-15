#!/usr/bin/env bash
# Fails unless the Mac runner image is one we allow (Apple silicon, no self-hosted or Intel labels).
# Used by the build and sign jobs, where the image can come from the MAC_RUNNER repository variable.
set -euo pipefail
case "${1:-}" in
  macos-latest|macos-26|xcode-27|macos-15) echo "Runner image: $1" ;;
  *) echo "Runner image '${1:-}' is not allowed. Use macos-latest, macos-26, xcode-27 or macos-15 (Apple silicon)." >&2; exit 1 ;;
esac
