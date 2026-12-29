#!/bin/sh
# Builds the Linux downloads into dist/: a .deb, an AppImage and checksums.
# Needs nsh, dpkg-deb and appimagetool.
set -eu
cd "$(dirname "$0")/.."

out=.nsh/out
rm -rf dist "$out"/hark_*.deb "$out"/Hark-*.AppImage
mkdir dist
nsh package --target linux --format deb
nsh package --target linux --format appimage

# nsh lists GTK alone. Recording also needs ALSA's library, and playing a
# note GTK's media module, which GTK only suggests.
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
deb=$(basename "$out"/hark_*.deb)
dpkg-deb -R "$out/$deb" "$root"
sed -i 's/^Depends: .*/&, libasound2t64 | libasound2\
Recommends: libgtk-4-media-gstreamer, gstreamer1.0-plugins-good/' "$root/DEBIAN/control"
dpkg-deb --root-owner-group -b "$root" "dist/$deb"

cp "$out"/Hark-*.AppImage dist/
cd dist && sha256sum -- * > SHA256SUMS
