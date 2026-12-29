#!/bin/sh
# Builds a signed and notarized dist/Hark-<version>-macos-arm64.dmg. Needs a
# Developer ID certificate in the keychain and `asc` signed in to its team.
# Add it to the version's release with: gh release upload v<version> dist/*.dmg
set -eu
cd "$(dirname "$0")/.."

version=$(sed -n 's/^ *"version": "\(.*\)",$/\1/p' nsh.json)
identity=$(security find-identity -v -p codesigning | sed -n 's/.*"\(Developer ID Application: .*\)"/\1/p' | head -1)
dmg=dist/Hark-$version-macos-arm64.dmg

lockf -k /tmp/xcodebuild.lock nsh package --target macos --sign "$identity"

root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
ditto .nsh/out/Hark.app "$root/Hark.app"

# The app gets a ticket of its own, so it opens offline once copied.
ditto -c -k --keepParent "$root/Hark.app" "$root.zip"
asc notarization submit --file "$root.zip" --wait --output table
rm "$root.zip"
xcrun stapler staple "$root/Hark.app"

ln -s /Applications "$root/Applications"
mkdir -p dist
rm -f "$dmg"
hdiutil create -quiet -volname Hark -srcfolder "$root" -format ULFO "$dmg"
codesign --sign "$identity" --timestamp "$dmg"
asc notarization submit --file "$dmg" --wait --output table
xcrun stapler staple "$dmg"
spctl --assess --type open --context context:primary-signature --verbose "$dmg"
