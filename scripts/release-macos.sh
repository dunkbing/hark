#!/bin/sh
# Builds a signed and notarized dist/Hark-<version>-macos-arm64.dmg. Needs a
# Developer ID certificate in the keychain and `asc` signed in to its team.
# With --publish it goes on the release of the version's tag, which must be
# pushed, and the website is put up again to link to it.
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

if [ "${1:-}" = --publish ]; then
  # Not the latest until the Linux build adds its files: Linux apps look for
  # updates there.
  gh release view "v$version" >/dev/null 2>&1 ||
    gh release create "v$version" --verify-tag --latest=false --title "Hark $version" \
      --notes "$(git for-each-ref --format='%(contents:body)' "refs/tags/v$version")"
  gh release upload "v$version" "$dmg" --clobber
  python3 website/build.py
  (cd website && npx --yes cf@1.3.0 deploy ./public)
fi
