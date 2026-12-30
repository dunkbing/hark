#!/bin/sh
# Signs the update of the version in nsh.json and makes its release the latest,
# which is where installed apps and install.sh look. Waits for the Linux build,
# from GitHub, and the Windows one, built by hand (`nsh package --target windows`)
# and uploaded to the release.
# Runs where the signing key is, never on GitHub: whoever takes over the GitHub
# account still cannot update anyone's TinyScribe. Needs nsh and gh.
set -eu
cd "$(dirname "$0")/.."

grep -q '"publicKey"' nsh.json || { echo "nsh.json has no updater.publicKey to sign for." >&2; exit 1; }
version=$(sed -n 's/^ *"version": "\(.*\)",$/\1/p' nsh.json)
assets=$(mktemp)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp" "$assets"' EXIT

# Uploaded together, in no certain order.
complete() {
  gh release view "v$version" --json assets --jq '.assets[].name' > "$assets" 2>/dev/null || return 1
  for name in SHA256SUMS install.sh '.*\.deb' '.*\.AppImage' 'TinyScribe-.*-linux-x86_64\.tar\.gz' \
    TinyScribe-setup.exe 'TinyScribe-.*-windows-x86_64\.zip'; do
    grep -qx "$name" "$assets" || return 1
  done
}
until complete; do
  echo "Waiting for the Linux and Windows builds of v$version on GitHub…"
  sleep 60
done

gh release view "v$version" --json body --jq .body > "$tmp/notes.md"
mkdir "$tmp/update"
scripts/update-manifest.sh "$tmp/update" "$tmp/notes.md"
gh release upload "v$version" "$tmp/update/latest.json" "$tmp/update/latest.json.sig" --clobber
gh release edit "v$version" --latest
echo "TinyScribe $version is live."
