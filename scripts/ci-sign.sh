#!/bin/bash
# Signs the packaged app for a release build (run by .github/workflows/release.yml on a macOS runner).
#   scripts/ci-sign.sh "<path to Live & On Cam.app>"
# With RELEASE_CERT_P12 (base64) and RELEASE_CERT_PASSWORD set, it signs with that certificate in a temporary keychain that
# only exists for this run. Without them it signs ad hoc (always the case for a hand run, and before a certificate exists).
# Not signed with the hardened runtime on purpose: without Apple notarization it adds nothing, and Electron needs extra
# entitlements under it. The certificate and its password are never printed.
set -euo pipefail
app="${1:?Usage: ci-sign.sh <app path>}"

# Electron's asar integrity digest, written into the framework before signing so the signature seals it. Refuses if
# app.asar no longer matches Info.plist. Node built-ins only (scripts/asar-digest.mjs); needs node on the PATH.
command -v node >/dev/null || { echo "node is needed to write the asar integrity digest before signing."; exit 1; }
node "$(dirname "$0")/asar-digest.mjs" write "$app"

# Remove Finder information and extended attributes left by copies; codesign refuses to sign with them present.
xattr -cr "$app" 2>/dev/null || true

if [ -z "${RELEASE_CERT_P12:-}" ]; then
  echo "No release certificate in this run: signing ad hoc."
  codesign --force --deep --sign - "$app"
  echo "signed=adhoc" >> "${GITHUB_OUTPUT:-/dev/null}"
  exit 0
fi

keychain="${RUNNER_TEMP:?}/release.keychain-db"
password="$(openssl rand -hex 16)"
trap 'security delete-keychain "$keychain" 2>/dev/null || true; rm -f "${RUNNER_TEMP}/release-cert.p12" "${RUNNER_TEMP}/release-cert.pem"' EXIT

security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 3600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
printf '%s' "$RELEASE_CERT_P12" | base64 --decode > "${RUNNER_TEMP}/release-cert.p12"
security import "${RUNNER_TEMP}/release-cert.p12" -k "$keychain" -P "${RELEASE_CERT_PASSWORD:?}" -T /usr/bin/codesign >/dev/null
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
# Put the temporary keychain first in the search list, then find the identity in it. A self-signed certificate is not
# "trusted", so the listing must not filter on valid identities.
security list-keychains -d user -s "$keychain" $(security list-keychains -d user | tr -d '"')
# Trust the certificate for code signing on this runner only (as dev/signing-mac.zsh does on the owner's Mac): codesign
# can refuse an untrusted self-signed identity. The runner is thrown away after the job.
/usr/bin/openssl pkcs12 -in "${RUNNER_TEMP}/release-cert.p12" -nokeys -clcerts -passin env:RELEASE_CERT_PASSWORD -out "${RUNNER_TEMP}/release-cert.pem"
sudo security add-trusted-cert -d -r trustRoot -p codeSign -k /Library/Keychains/System.keychain "${RUNNER_TEMP}/release-cert.pem"
hash="$(security find-identity -p codesigning "$keychain" | awk '/^ +[0-9]+\) /{print $2; exit}')"
[ -n "$hash" ] || { echo "No signing identity found in the certificate file."; exit 1; }

codesign --force --deep --keychain "$keychain" --sign "$hash" "$app"
echo "Signed with the release certificate."
echo "signed=certificate" >> "${GITHUB_OUTPUT:-/dev/null}"
