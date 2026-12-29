#!/bin/bash
# Usage: npm run mac:build [-- /path/to/destination]
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
. scripts/rust-env.sh
destination="${1:-$root/build}"
product="Manim Studio Rust"
mkdir -p "$destination"
app="$destination/$product.app"
if [[ -e "$app" ]]; then
  id=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$app/Contents/Info.plist" || true)
  if [[ "$id" != 'studio.manim.rust' ]]; then
    echo "An unrelated app already exists here. Choose a different destination." >&2
    exit 1
  fi
fi
if [[ ! -f node_modules/monaco-editor/package.json ]]; then npm ci --no-audit --no-fund; fi
npm run build
cargo build --release --locked --manifest-path src-tauri/Cargo.toml
stage=$(mktemp -d "$destination/.manim-build.XXXXXX")
trap 'rm -rf "$stage"' EXIT
out="$stage/$product.app"
mac="$out/Contents/MacOS"
resources="$out/Contents/Resources"
mkdir -p "$mac" "$resources/Licenses"
install -m755 "$CARGO_TARGET_DIR/release/manim-studio-rs" "$mac/manim-studio-rs"
strip -x "$mac/manim-studio-rs"
ditto --norsrc --noextattr runtime "$resources/runtime"
cp tests/webview.js "$resources/BackgroundCheck.js"
cp src-tauri/icons/icon.icns "$resources/ManimStudio.icns"
cp LICENSE THIRD_PARTY.md public/fonts/OFL-SmileySans.txt "$resources/Licenses/"
python3 scripts/notices.py "$resources/Licenses/Dependencies.txt"
python3 - "$out/Contents/Info.plist" <<'PY'
import json,sys,plistlib
config=json.load(open("src-tauri/tauri.conf.json"))
version=config["version"]
assert json.load(open('package.json'))['version']==version
with open(sys.argv[1],"wb") as f:
    plistlib.dump(dict(
        CFBundleName=config["productName"], CFBundleDisplayName=config["productName"],
        CFBundleExecutable="manim-studio-rs", CFBundleIdentifier=config["identifier"],
        CFBundleInfoDictionaryVersion="6.0", CFBundlePackageType="APPL",
        CFBundleShortVersionString=version.split("-")[0], CFBundleVersion="20001",
        CFBundleIconFile="ManimStudio.icns", LSMinimumSystemVersion=config["bundle"]["macOS"]["minimumSystemVersion"],
        NSHighResolutionCapable=True, NSPrincipalClass="NSApplication",
        NSHumanReadableCopyright="© 2026 DreamDeven-Studio", CFBundleDevelopmentRegion="zh-Hans",
        CFBundleLocalizations=["zh-Hans","zh-Hant","en","ja","ko"],
        LSApplicationCategoryType="public.app-category.education",
        NSDocumentsFolderUsageDescription="导入你选择的 Manim 工程副本、源代码和本地素材。",
        NSDownloadsFolderUsageDescription="读取你选择的源代码或素材。"
    ),f)
PY
plutil -lint "$out/Contents/Info.plist"
codesign --force --sign - --timestamp=none "$out"
codesign --verify --deep --strict --verbose=2 "$out"
if [[ -e "$app" ]]; then mv "$app" "$stage/previous.app"; fi
if ! mv "$out" "$app"; then
  if [[ -e "$stage/previous.app" ]]; then mv "$stage/previous.app" "$app"; fi
  exit 1
fi
printf '%s\n' "$app"
