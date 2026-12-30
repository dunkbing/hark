#!/bin/sh
# Writes <directory>/latest.json, which installed apps update from, for the
# archive there and the other systems', fetched if the version's release has them.
# Takes the directory and a file of release notes. Needs nsh and gh. With an
# `updater.publicKey` in nsh.json it is signed, into latest.json.sig, with the
# key in TINYSCRIBE_UPDATE_KEY or update.secret here, which git ignores.
set -eu
cd "$(dirname "$0")/.."

set -- "$1" "${2:-}"
key=
if grep -q '"publicKey"' nsh.json; then
  key=${TINYSCRIBE_UPDATE_KEY:-update.secret}
  [ -f "$key" ] || { echo "The key that signs updates is not at $key." >&2; exit 1; }
fi

version=$(sed -n 's/^ *"version": "\(.*\)",$/\1/p' nsh.json)
# There is no release yet when this build is the first.
for name in $(gh release view "v$version" --json assets --jq '.assets[].name' | grep -E '^TinyScribe-.*\.(tar\.gz|zip)$' || true); do
  [ -e "$1/$name" ] || gh release download "v$version" --pattern "$name" --dir "$1"
done
nsh update-manifest $(find "$1" -name "TinyScribe-*.tar.gz" -o -name "TinyScribe-*.zip") ${2:+--notes "$2"} ${key:+--key "$key"} -o "$1" \
  --base-url "https://github.com/dunkbing/tinyscribe/releases/download/v$version"
