#!/bin/bash
set -eu
base=$(mktemp -d)
trap 'rm -rf "$base"' EXIT
dest="$base/Manim.iconset"
mkdir -p "$dest"
for size in 16 32 128 256 512
do
  sips -s format png -z "$size" "$size" public/manim-v2.png --out "$dest/icon_${size}x${size}.png" >/dev/null
  sips -s format png -z "$((size*2))" "$((size*2))" public/manim-v2.png --out "$dest/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$dest" -o src-tauri/icons/icon.icns
