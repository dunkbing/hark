#!/bin/sh
# Builds the `tinyscribe` command into cli/, which the app ships (nsh.json
# `assets`). Run it before `nsh package`; on Windows, in Git's shell.
set -eu
cd "$(dirname "$0")/.."

target=${CARGO_TARGET_DIR:-ext/dictation/target}
cargo build --release --locked --manifest-path ext/dictation/Cargo.toml --bin tinyscribe
rm -rf cli
mkdir cli
for program in tinyscribe tinyscribe.exe; do
  if [ -f "$target/release/$program" ]; then cp "$target/release/$program" cli/; fi
done
