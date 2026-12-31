#!/bin/sh
# Builds a signed and notarized dist/TinyScribe-<version>-macos-arm64.dmg, and the
# archive that installed apps update from. Needs a Developer ID certificate in the keychain and `asc` signed in to its team.
# With --publish it goes on the release of the version's tag, which must be
# pushed, the update is signed, and the website is put up again to link to it.
set -eu
cd "$(dirname "$0")/.."

version=$(sed -n 's/^ *"version": "\(.*\)",$/\1/p' nsh.json)
identity=$(security find-identity -v -p codesigning | sed -n 's/.*"\(Developer ID Application: .*\)"/\1/p' | head -1)
dmg=dist/TinyScribe-$version-macos-arm64.dmg
archive=dist/TinyScribe-$version-macos-aarch64.tar.gz

lockf -k /tmp/xcodebuild.lock scripts/build-cli.sh
lockf -k /tmp/xcodebuild.lock nsh package --target macos --sign "$identity"

root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
ditto .nsh/out/TinyScribe.app "$root/TinyScribe.app"

# The app gets a ticket of its own, so it opens offline once copied.
ditto -c -k --keepParent "$root/TinyScribe.app" "$root.zip"
asc notarization submit --file "$root.zip" --wait --output table
rm "$root.zip"
xcrun stapler staple "$root/TinyScribe.app"

ln -s /Applications "$root/Applications"
mkdir -p dist
rm -f "$dmg"
# nsh packs its own before the app has the ticket.
COPYFILE_DISABLE=1 tar -czf "$archive" -C "$root" TinyScribe.app
hdiutil create -quiet -volname TinyScribe -srcfolder "$root" -format ULFO "$dmg"
codesign --sign "$identity" --timestamp "$dmg"
asc notarization submit --file "$dmg" --wait --output table
xcrun stapler staple "$dmg"
spctl --assess --type open --context context:primary-signature --verbose "$dmg"

if [ "${1:-}" = --publish ]; then
  # Not the latest until the Linux build adds its files: Linux apps look for
  # updates there.
  gh release view "v$version" >/dev/null 2>&1 ||
    gh release create "v$version" --verify-tag --latest=false --title "TinyScribe $version" \
      --notes "$(git for-each-ref --format='%(contents:body)' "refs/tags/v$version")"
  gh release upload "v$version" "$dmg" "$archive" --clobber
  signed=$(grep -c '"publicKey"' nsh.json || true)
  # The Linux build lists this archive too, unless it was here first.
  if [ "$signed" = 0 ] && gh release view "v$version" --json assets --jq '.assets[].name' | grep -qx latest.json; then
    mkdir "$root/update"
    cp "$archive" "$root/update/"
    gh release view "v$version" --json body --jq .body > "$root/notes.md"
    scripts/update-manifest.sh "$root/update" "$root/notes.md"
    gh release upload "v$version" "$root/update/latest.json" --clobber
  fi
  if [ "$signed" != 0 ]; then scripts/publish-update.sh; fi
  # Last: it links to the Windows build as well.
  bun website/build.ts
  (cd website && npx --yes cf@1.3.0 deploy ./public)
fi
