"""Prepare a user-local Python environment without changing global packages."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import venv


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--runtime-root', type=Path)
    parser.add_argument('--ce', action='store_true')
    args = parser.parse_args()
    if sys.platform != 'win32' or sys.version_info[:2] != (3, 11) or sys.maxsize <= 2**32:
        parser.error('Use 64-bit Windows Python 3.11.')
    if not all(shutil.which(exe) for exe in ('ffmpeg', 'ffprobe')):
        parser.error('Install FFmpeg with ffprobe and restart the editor.')
    home = Path(os.environ['LOCALAPPDATA']) / 'Manim Studio Rust'
    env = home / 'ce' if args.ce else (args.runtime_root or home / 'runtime') / 'venv'
    if env.exists():
        parser.error(f'Environment already exists: {env}')
    venv.EnvBuilder(with_pip=True).create(env)
    python = str(env / 'Scripts/python.exe')
    packages = ['manim==0.22.1'] if args.ce else [
        'setuptools<81', 'manimgl==1.7.2', 'pyglet==2.1.16',
        'moderngl-window==3.1.1', 'manimpango==0.6.1']
    subprocess.run([python, '-m', 'pip', 'install', *packages], check=True)
    subprocess.run([python, '-c', 'import manim' if args.ce else 'import manimlib'], check=True)


if __name__ == '__main__':
    main()
