"""Package the Rust Windows build with WebView2 loader, runtime and notices."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
target = sys.argv[1] if len(sys.argv) > 1 else 'x86_64-pc-windows-msvc'
if target not in ('x86_64-pc-windows-gnu', 'x86_64-pc-windows-msvc'):
    raise SystemExit('Expected Windows x64')
release = Path(os.getenv('CARGO_TARGET_DIR', root / 'src-tauri/target')) / target / 'release'
version = json.loads((root / 'package.json').read_text(encoding='utf-8'))['version']
out = root / 'build' / f'Manim-Studio-Rust-{version}-windows-x64.zip'
out.parent.mkdir(exist_ok=True)
with tempfile.TemporaryDirectory() as temp:
    notices = Path(temp) / 'Dependencies.txt'
    subprocess.run([sys.executable, str(root / 'scripts/notices.py'), str(notices), target], check=True)
    with ZipFile(out, 'w', compression=ZIP_DEFLATED) as archive:
        archive.write(release / 'manim-studio-rs.exe', 'Manim Studio Rust.exe')
        loader = release / 'WebView2Loader.dll'
        if loader.exists() or target.endswith('-gnu'):
            archive.write(loader, loader.name)
        for path in sorted((root / 'runtime').rglob('*')):
            if path.is_file() and not any(part.startswith(('.', '__')) for part in path.relative_to(root).parts):
                archive.write(path, path.relative_to(root))
        for path in [notices, root / 'LICENSE', root / 'THIRD_PARTY.md', root / 'public/fonts/OFL-SmileySans.txt']:
            archive.write(path, 'Licenses/' + path.name)
        archive.write(root / 'WINDOWS.md', 'WINDOWS.md')
with ZipFile(out) as archive:
    assert archive.testzip() is None
    assert archive.read('Manim Studio Rust.exe').startswith(b'MZ')
    assert 'runtime/studio_frame_channel.py' in archive.namelist()
print(out.name, hashlib.sha256(out.read_bytes()).hexdigest())
