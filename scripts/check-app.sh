#!/bin/bash
# Never activate the app or an existing document for this smoke test.
set -euo pipefail
cd "$(dirname "$0")/.."
app="${1:-$PWD/build/Manim Studio Rust.app}"
plist="$app/Contents/Info.plist"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist")" = studio.manim.rust
test -f "$app/Contents/Resources/BackgroundCheck.js"
test -f "$app/Contents/Resources/runtime/starters/camera.py"
test ! -d "$app/Contents/Frameworks/Electron Framework.framework"
codesign --verify --deep --strict --verbose=2 "$app"
log=$(mktemp -t manim-studio-qa)
trap 'rm -f "$log"' EXIT
"$app/Contents/MacOS/manim-studio-rs" --background-check | tee "$log"
python3 - "$log" <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as stream:
    results = [json.loads(s.split(" ",1)[-1]) for s in stream if s.startswith("STUDIO_QA ")]
assert results[-1]["done"] and results[-1]["ok"] and not results[-1]["errors"]
assert {r['tile'] for r in results if 'tile' in r} == {123,124,125,126}
assert {r['scale'] for r in results if r.get('titleCheck')=='editor'} == {0.8,1,1.6}
assert any(len(r.get("views", [])) == 6 for r in results)
assert any(r.get("pixels")==[1280,720] for r in results)
assert any(r.get("poster") for r in results)
assert any(r.get("editorSaved") and r.get("staleMovieCleared") and r.get("ceTimingUndo") for r in results)
assert any(r.get("cameraSaved") and r.get("cameraUndo") and len(set(r.get("rotation",[])))==2 for r in results)
assert all(sum(r.get("zoom")==z and r.get("wide")==w for r in results)>=2 for z in [0.8,1,1.6] for w in [True,False])
if any(r.get("community") is not False and "community" in r for r in results):
    assert any(r.get("community")==[1280,720,5] and r.get("muted") for r in results)
    assert any(r.get("exported")==[320,180,24,"mp4"] and r.get("exportHistory") for r in results)
assert all(any(r.get("w")==w and r.get("lang")==s for r in results)
           for w in [740,1320] for s in ["en","zh-Hans","zh-Hant","ja","ko"])
PY
