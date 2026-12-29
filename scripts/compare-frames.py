#!/usr/bin/env python3
"""Compare a local 1.0.30 frame worker against the Rust host without opening a window.

Run with the ManimGL venv's python. Requires npm run build first. Input is a
trusted local checkout of DreamDeven-Studio/Manim-Studio @ 6b220a6.
"""
import argparse
import base64
import json
import os
from pathlib import Path
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
import time

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / "runtime"


def binary():
    cmd = ["cargo", "test", "--manifest-path", "src-tauri/Cargo.toml", "--release",
           "--locked", "--lib", "--no-run", "--message-format=json"]
    artifacts = subprocess.check_output(cmd, cwd=ROOT, text=True).splitlines()
    return next(Path(obj["executable"]) for obj in map(json.loads, artifacts)
                if obj.get("executable") and obj.get("target", {}).get("name") == "manim_studio_rs")


def legacy(folder: Path, worker: Path):
    folder.mkdir(exist_ok=True)
    shutil.copy(RUNTIME / "starters/camera.py", folder / "scene.py")
    env = dict(os.environ, PYTHONPATH=os.pathsep.join([str(RUNTIME), str(worker.parent)]),
               STUDIO_EMBEDDED="1", MPLCONFIGDIR=str(folder / "mpl"), PYTHONDONTWRITEBYTECODE="1",
               MANIM_STUDIO_CACHE_DIR=str(folder / "cache"))
    script = "import embedded_macos,runpy;runpy.run_path(" + repr(str(worker)) + ",run_name='__main__')"
    started = time.perf_counter()
    process = subprocess.Popen([sys.executable, "-u", "-c", script], stdin=subprocess.PIPE,
                               stdout=subprocess.PIPE, env=env, cwd=folder, text=True)

    def read():
        for line in process.stdout:
            if line.startswith("{"):
                return json.loads(line)
        raise RuntimeError("1.x worker stopped")

    try:
        assert read()["ready"]
        times = []
        for i in range(12):
            start = time.perf_counter() if i else started
            dst = folder / f"frame-{i}.png"
            msg = dict(id=i, project=str(folder), scene="MainScene", time=i/10, mode="exact",
                       cacheSignature="sample", width=1280, height=720, output=str(dst))
            process.stdin.write(json.dumps(msg) + "\n")
            process.stdin.flush()
            result = read()
            if not result.get("ok"):
                raise RuntimeError(result)
            base64.b64encode(dst.read_bytes())
            times.append((time.perf_counter()-start)*1000)
        return times
    finally:
        process.kill()
        process.wait()


def native(folder: Path, test: Path):
    folder.mkdir(exist_ok=True)
    env = dict(os.environ, STUDIO_TEST_FRAMES=str(folder),
               MANIM_STUDIO_RUNTIME_ROOT=str(Path(sys.prefix).parent))
    log = subprocess.run([test, "--exact", "tests::exact_camera", "--ignored", "--nocapture"],
                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env, timeout=300)
    if log.returncode != 0:
        raise RuntimeError(log.stdout)
    return json.loads(re.search(r"camera ms: (\[.*?\])", log.stdout)[1])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("upstream", type=Path, help="Local 1.0.30 source directory")
    parser.add_argument("--test-binary", type=Path)
    parser.add_argument("--rounds", type=int, default=3)
    args = parser.parse_args()
    worker = args.upstream.resolve() / "electron/manimgl_frame_server.py"
    if not worker.is_file() or Path(sys.prefix).name != "venv" or args.rounds < 1:
        parser.error("Use the runtime venv and a trusted 1.0.30 checkout, with at least 1 round.")
    test = args.test_binary.resolve() if args.test_binary else binary()
    totals = {"1.x": [], "2.x": []}
    with tempfile.TemporaryDirectory() as td:
        base = Path(td)
        for i in range(args.rounds):
            order = ["1.x", "2.x"] if i % 2 == 0 else ["2.x", "1.x"]
            for key in order:
                values = legacy(base/key, worker) if key == "1.x" else native(base/key, test)
                assert len(values) == 12
                totals[key].extend(values[1:])
                print(json.dumps(dict(round=i+1, host=key, warm_ms=round(statistics.median(values[1:]),2),
                                       ms=[round(t, 2) for t in values])), flush=True)
            for n in range(12):
                with Image.open(base / "1.x" / f"frame-{n}.png") as a, Image.open(base / "2.x" / f"frame-{n}.png") as b:
                    assert a.size == b.size == (1280, 720)
                    if a.convert("RGBA").tobytes() != b.convert("RGBA").tobytes():
                        raise RuntimeError(f"Different pixels: frame {n}")
            print(json.dumps(dict(round=i+1, pixel_identical=12)), flush=True)
    print(json.dumps(dict(warm_median_ms={k: round(statistics.median(v), 2) for k,v in totals.items()})))


if __name__ == "__main__":
    main()
