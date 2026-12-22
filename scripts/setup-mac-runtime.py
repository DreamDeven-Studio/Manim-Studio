"""Explicit developer/candidate setup. Never runs automatically at app startup."""
import argparse
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import venv


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--development', action='store_true')
    parser.add_argument('--runtime-root', type=Path)
    args = parser.parse_args()
    if sys.platform != 'darwin' or platform.machine() not in ('arm64', 'x86_64'):
        parser.error('Use Apple Silicon or Intel macOS with a matching Python interpreter.')
    if sys.version_info[:2] != (3, 11):
        parser.error('Run with Python 3.11 (python3.11).')
    os.environ['PATH'] = '/opt/homebrew/bin:/usr/local/bin:/Library/TeX/texbin:' + os.environ.get('PATH', '')
    missing = [name for name in ['ffmpeg', 'pkg-config'] if not shutil.which(name)]
    if missing:
        parser.error('Install prerequisites first: brew install python@3.11 ffmpeg pkg-config pango. Missing: ' + ', '.join(missing))
    default = Path(__file__).resolve().parent.parent / '.runtime' if args.development else Path.home() / 'Library/Application Support/manim-studio/runtime'
    root = (args.runtime_root or default).expanduser().resolve()
    environment = root / 'venv'
    # Refuse to silently modify an existing or half-installed runtime.
    if environment.exists():
        parser.error(f'Runtime already exists: {environment}. No files changed. Use another --runtime-root for diagnosis.')
    root.mkdir(parents=True, exist_ok=True)
    venv.EnvBuilder(with_pip=True).create(environment)
    python = environment / 'bin/python3'
    subprocess.run([str(python), '-m', 'pip', 'install', 'setuptools<81', 'manimgl==1.7.2', 'pyglet==2.1.16', 'moderngl-window==3.1.1', 'manimpango==0.6.1', 'keyring==25.6.0', 'cryptography>=43,<47'], check=True)
    subprocess.run([str(python), '-c', "import manimlib, keyring, cryptography; assert type(keyring.get_keyring()).__module__.startswith('keyring.backends.macOS')"], check=True)
    lock = subprocess.check_output([str(python), '-m', 'pip', 'freeze'], text=True)
    (root / 'installed-requirements.txt').write_text(lock, encoding='utf-8')
    (root / 'mac-runtime.json').write_text(json.dumps({'architecture': 'arm64' if platform.machine() == 'arm64' else 'x64', 'python': platform.python_version(), 'manimgl': '1.7.2'}), encoding='utf-8')
    print(f'Runtime prepared: {root}. OpenGL rendering and Keychain prompts still require interactive testing.')


if __name__ == '__main__':
    main()
