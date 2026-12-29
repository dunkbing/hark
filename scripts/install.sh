#!/bin/sh
# Installs Hark for this user, or puts the latest release in its place:
#   curl -fsSL https://github.com/dunkbing/hark/releases/latest/download/install.sh | sh
# Everything goes under ~/.local, so Hark can update itself later.
set -eu

main() {
  from=${HARK_RELEASE:-https://github.com/dunkbing/hark/releases/latest/download}
  data=${XDG_DATA_HOME:-$HOME/.local/share}
  id=io.github.dunkbing.Hark
  app=$HOME/.local/lib/Hark

  [ "$(uname -s) $(uname -m)" = "Linux x86_64" ] || fail "Hark is built for Linux on x86_64 only."

  mkdir -p "$data/applications" "$HOME/.local/bin" "$HOME/.local/lib"
  # Next to the app, so that it is put in place by a rename.
  tmp=$(mktemp -d "$HOME/.local/lib/.hark-install.XXXXXX")
  trap 'rm -rf "$tmp"' EXIT

  echo "Downloading Hark…"
  curl -fsSL "$from/SHA256SUMS" -o "$tmp/sums"
  sum=$(grep -E ' Hark-[^ ]*-linux-x86_64\.tar\.gz$' "$tmp/sums") || fail "The release has no archive for Linux."
  archive=${sum##* }
  curl -fL --progress-bar "$from/$archive" -o "$tmp/$archive"
  (cd "$tmp" && echo "$sum" | sha256sum -c - >/dev/null) || fail "The download is damaged. Try again."
  tar -xzf "$tmp/$archive" -C "$tmp"

  if [ -e "$app" ]; then mv "$app" "$tmp/old"; fi
  mv "$tmp/Hark" "$app"

  ln -sf "$app/Hark" "$HOME/.local/bin/Hark"
  sed -e "s|^Exec=.*|Exec=\"$app/Hark\"|" -e "s|^Icon=.*|Icon=$app/$id.png|" \
    "$app/$id.desktop" > "$data/applications/$id.desktop"

  missing=$(ldd "$app/Hark" | awk '/not found/ { print $1 }' | sort -u)
  if [ -n "$missing" ]; then
    echo "Hark is installed, but these libraries are missing or too old:" >&2
    echo "$missing" >&2
    echo "It needs GTK 4.14 or later and ALSA (on Ubuntu 24.04: sudo apt install libgtk-4-1 libasound2t64)." >&2
    exit 1
  fi
  echo "Hark is installed. Open it from your apps, or run $HOME/.local/bin/Hark"
}

fail() {
  echo "$1" >&2
  exit 1
}

main
