"""Collect license texts from the actual local dependencies used in this build."""
import json
import pathlib
import subprocess
import sys

root = pathlib.Path(__file__).resolve().parents[1]
arch = sys.argv[2] if len(sys.argv)>2 else subprocess.check_output(["rustc", "-vV"], text=True).split("host: ")[1].splitlines()[0]
meta = json.loads(subprocess.check_output([
    "cargo", "metadata", "--format-version", "1", "--locked", "--offline",
    "--filter-platform", arch, "--manifest-path", str(root / "src-tauri/Cargo.toml")
]))
components = []
for pkg in meta["packages"]:
    if pkg["source"]:
        components.append((pkg["name"], pkg["version"], pkg["license"] or "", pathlib.Path(pkg["manifest_path"]).parent))
for name in ("react", "react-dom", "scheduler", "lucide-react", "@monaco-editor/loader", "@monaco-editor/react", "monaco-editor", "state-local"):
    directory = root / "node_modules" / name
    if (directory / "package.json").is_file():
        package = json.loads((directory / "package.json").read_text())
        components.append((name, package["version"], package.get("license", ""), directory))
with open(sys.argv[1], "w", encoding="utf-8") as output:
    for name, version, license_id, directory in sorted(components):
        output.write(f"\n\n{'=' * 68}\n{name} {version}   {license_id}\n")
        for item in sorted(directory.iterdir()):
            if item.is_file() and item.name.upper().startswith(("COPYING", "LICENSE", "LICENCE", "NOTICE", "THIRDPARTYNOTICES")):
                output.write(f"\n{item.name}\n")
                output.write(item.read_text(errors="replace"))
