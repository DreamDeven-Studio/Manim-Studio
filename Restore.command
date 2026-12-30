#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
zip="Manim-Studio-Rust-2.0.0-alpha.3-mac-arm64.zip"
sha="a5825ed474f40f36cb45c6f7f2e2852cf7345b0adee73dc9ed136c8f48667916"
tmp=$(mktemp "./.manim-zip.XXXXXXXX")
trap 'rm -f "$tmp"' EXIT
cat parts/"$zip".??? > "$tmp"
printf '%s  %s\n' "$sha" "$tmp" | shasum -a 256 -c -
if [[ -e "$zip" ]]; then
  cmp "$tmp" "$zip"
else
  mv "$tmp" "$zip"
fi
echo "已还原并验证 ${zip}，双击压缩包即可解压。"
