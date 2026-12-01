#!/usr/bin/env bash
# One-time setup: create the persistent TEST signing key for spike APKs and store it
# only in GitHub Actions secrets. The key never touches the repository and is deleted
# locally when this script exits.
#
# Needs: keytool (any JDK) and the GitHub CLI logged in with admin rights on the repo.
#   Windows: run in Git Bash.  Termux: pkg install openjdk-21 gh
# Usage:  bash scripts/create-signing-secrets.sh [owner/repo]
set -euo pipefail
REPO="${1:-mcroney531-ctrl/amshare}"
for cmd in keytool gh base64; do
  command -v "$cmd" >/dev/null || { echo "Missing $cmd" >&2; exit 1; }
done
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

pass="$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 32)"
keytool -genkeypair -keystore "$tmp/spike.jks" -storetype PKCS12 -alias spike \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -storepass "$pass" -keypass "$pass" \
  -dname "CN=Product Bridge spike test key" >/dev/null

base64 < "$tmp/spike.jks" | tr -d '\n' | gh secret set SPIKE_KEYSTORE_B64 -R "$REPO"
printf '%s' "$pass"  | gh secret set SPIKE_KEYSTORE_PASSWORD -R "$REPO"
printf '%s' "$pass"  | gh secret set SPIKE_KEY_PASSWORD -R "$REPO"
printf '%s' "spike"  | gh secret set SPIKE_KEY_ALIAS -R "$REPO"
echo "Secrets set on $REPO. Re-run the 'Spike APK' workflow, uninstall any earlier spike build once, then install the new one."
