#!/bin/sh
# Builds a Linux release into dist/: a .deb, an AppImage, the archive that
# installs itself and updates from, and checksums. Without a key for updates in
# nsh.json, the update manifest too: with one, scripts/publish-update.sh signs
# it, where the key is. Takes a file of release notes, for the update window.
# Needs nsh, dpkg-deb and appimagetool.
set -eu
cd "$(dirname "$0")/.."

out=.nsh/out
rm -rf dist "$out"/tinyscribe_*.deb "$out"/TinyScribe-*.AppImage "$out"/TinyScribe-*.tar.gz
mkdir dist
scripts/build-cli.sh
nsh package --target linux --format deb
nsh package --target linux --format appimage

# nsh lists GTK alone. Recording also needs ALSA's library, and playing a
# note GTK's media module, which GTK only suggests.
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
deb=$(basename "$out"/tinyscribe_*.deb)
dpkg-deb -R "$out/$deb" "$root"
sed -i 's/^Depends: .*/&, libasound2t64 | libasound2\
Recommends: libgtk-4-media-gstreamer, gstreamer1.0-plugins-good/' "$root/DEBIAN/control"
# GitHub would rename a file with a ~, which SHA256SUMS then misses.
dpkg-deb --root-owner-group -b "$root" "dist/$(echo "$deb" | tr '~' .)"

cp "$out"/TinyScribe-*.AppImage "$out"/TinyScribe-*-linux-x86_64.tar.gz scripts/install.sh dist/
(cd dist && sha256sum -- * > SHA256SUMS)
if ! grep -q '"publicKey"' nsh.json; then
  scripts/update-manifest.sh dist ${1:+"$1"}
fi
