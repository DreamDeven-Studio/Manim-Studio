"""Command-line entry point for the runtime installer included in the app."""
from pathlib import Path
import runpy

if __name__ == "__main__":
    runpy.run_path(str(Path(__file__).resolve().parents[1] / "runtime" / "setup-mac-runtime.py"), run_name="__main__")
