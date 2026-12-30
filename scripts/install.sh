#!/bin/sh
# Installs TinyScribe for this user, or puts the latest release in its place:
#   curl -fsSL https://github.com/dunkbing/tinyscribe/releases/latest/download/install.sh | sh
# Everything goes under ~/.local, so TinyScribe can update itself later.
set -eu

main() {
  from=${TINYSCRIBE_RELEASE:-https://github.com/dunkbing/tinyscribe/releases/latest/download}
  data=${XDG_DATA_HOME:-$HOME/.local/share}
  id=io.github.dunkbing.TinyScribe
  app=$HOME/.local/lib/TinyScribe

  [ "$(uname -s) $(uname -m)" = "Linux x86_64" ] || fail "TinyScribe is built for Linux on x86_64 only."

  mkdir -p "$data/applications" "$HOME/.local/bin" "$HOME/.local/lib"
  # Next to the app, so that it is put in place by a rename.
  tmp=$(mktemp -d "$HOME/.local/lib/.tinyscribe-install.XXXXXX")
  trap 'rm -rf "$tmp"' EXIT

  echo "Downloading TinyScribe…"
  curl -fsSL "$from/SHA256SUMS" -o "$tmp/sums"
  sum=$(grep -E ' TinyScribe-[^ ]*-linux-x86_64\.tar\.gz$' "$tmp/sums") || fail "The release has no archive for Linux."
  archive=${sum##* }
  curl -fL --progress-bar "$from/$archive" -o "$tmp/$archive"
  (cd "$tmp" && echo "$sum" | sha256sum -c - >/dev/null) || fail "The download is damaged. Try again."
  tar -xzf "$tmp/$archive" -C "$tmp"

  if [ -e "$app" ]; then mv "$app" "$tmp/old"; fi
  mv "$tmp/TinyScribe" "$app"

  ln -sf "$app/TinyScribe" "$HOME/.local/bin/TinyScribe"
  sed -e "s|^Exec=.*|Exec=\"$app/TinyScribe\"|" -e "s|^Icon=.*|Icon=$app/$id.png|" \
    "$app/$id.desktop" > "$data/applications/$id.desktop"

  missing=$(ldd "$app/TinyScribe" | awk '/not found/ { print $1 }' | sort -u)
  if [ -n "$missing" ]; then
    echo "TinyScribe is installed, but these libraries are missing or too old:" >&2
    echo "$missing" >&2
    echo "It needs GTK 4.14 or later and ALSA (on Ubuntu 24.04: sudo apt install libgtk-4-1 libasound2t64)." >&2
    exit 1
  fi
  echo "TinyScribe is installed. Open it from your apps, or run $HOME/.local/bin/TinyScribe"
}

fail() {
  echo "$1" >&2
  exit 1
}

main
