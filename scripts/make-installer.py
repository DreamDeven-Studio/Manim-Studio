"""Build the per-user installer from the packaged application."""
from pathlib import Path
from zipfile import ZipFile
import subprocess
import shutil
import tempfile

base = Path(__file__).resolve().parents[1]
archive = base / 'build/Manim-Studio-2.0.0-alpha.4-windows-x64.zip'
with tempfile.TemporaryDirectory() as temp:
    work = Path(temp)
    root = work / 'windows'
    with ZipFile(archive) as z:
        z.extractall(root)
    with (work / 'remove.nsh').open('w', encoding='utf-8') as f:
        for p in sorted(root.rglob('*'), reverse=True):
            path = str(p.relative_to(root)).replace('/', chr(92))
            print(('RMDir' if p.is_dir() else 'Delete') + ' "$INSTDIR\\' + path + '"', file=f)
    (work / 'assets').mkdir()
    shutil.copy(base / 'scripts/windows.nsi', work)
    subprocess.run(['makensis', 'windows.nsi'], cwd=work, check=True)
    for exe in (work / 'assets').glob('*.exe'):
        shutil.copy(exe, archive.parent)
