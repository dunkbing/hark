#!/bin/sh
# Writes <directory>/latest.json, which installed apps update from, for the
# archive there and the other system's, fetched if the version's release has it.
# Takes the directory and a file of release notes. Needs nsh and gh.
set -eu
cd "$(dirname "$0")/.."

version=$(sed -n 's/^ *"version": "\(.*\)",$/\1/p' nsh.json)
# There is no release yet when this build is the first.
for name in $(gh release view "v$version" --json assets --jq '.assets[].name' | grep '^Hark-.*\.tar\.gz$' || true); do
  [ -e "$1/$name" ] || gh release download "v$version" --pattern "$name" --dir "$1"
done
nsh update-manifest "$1"/Hark-*.tar.gz ${2:+--notes "$2"} -o "$1" \
  --base-url "https://github.com/dunkbing/hark/releases/download/v$version"
