"""Explicit installation of the optional standalone Manim Community venv."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import venv

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--development", action="store_true", help="Create .ce in this source tree")
args = parser.parse_args()
if sys.platform != "darwin" or sys.version_info[:2] != (3, 11):
    parser.error("Use Python 3.11 on macOS.")
os.environ["PATH"] = "/opt/homebrew/bin:/usr/local/bin:" + os.environ.get("PATH", "")
if any(not shutil.which(tool) for tool in ("ffmpeg", "ffprobe", "pkg-config")):
    parser.error("Install FFmpeg, pkg-config, Cairo and Pango first.")
directory = (Path(__file__).resolve().parents[1] / ".ce" if args.development else
             Path.home() / "Library/Application Support/Manim Studio Rust/ce")
if directory.exists() or directory.is_symlink():
    parser.error(f"Existing environment left unchanged: {directory}")
try:
    venv.EnvBuilder(with_pip=True, symlinks=True).create(directory)
    python = str(directory / "bin/python3")
    subprocess.run([python, "-m", "pip", "install", "manim==0.22.1"], check=True)
    subprocess.run([python, "-c", "import importlib.metadata as m; assert m.version('manim') == '0.22.1'"], check=True)
    lock = subprocess.check_output([python, "-m", "pip", "freeze"], text=True)
    (directory / "installed-requirements.txt").write_text(lock, encoding="utf-8")
except BaseException:
    if directory.is_dir():
        directory.rename(directory.with_name(directory.name + "-incomplete-" + str(os.getpid())))
    raise
print(f"Manim Community is ready in {directory}")
