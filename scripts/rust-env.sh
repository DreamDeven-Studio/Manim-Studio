#!/bin/bash
# Shared by source builds, cargo tests and npm start.
if ! command -v cargo >/dev/null || ! command -v rustc >/dev/null; then
  arch="$(uname -m)"
  if [[ "$arch" == arm64 ]]; then arch=aarch64; fi
  export PATH="$HOME/.cargo/bin:$HOME/.rustup/toolchains/stable-$arch-apple-darwin/bin:$PATH"
fi
if ! command -v cargo >/dev/null || ! command -v rustc >/dev/null; then
  echo "Install the stable Rust toolchain for macOS first." >&2
  exit 1
fi
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/src-tauri/target}"
if [[ -x "$PWD/.runtime/venv/bin/python3" && -z "${MANIM_STUDIO_RUNTIME_ROOT:-}" ]]; then
  export MANIM_STUDIO_RUNTIME_ROOT="$PWD/.runtime"
fi
if [[ -x "$PWD/.ce/bin/python3" && -z "${MANIM_STUDIO_CE_ROOT:-}" ]]; then
  export MANIM_STUDIO_CE_ROOT="$PWD/.ce"
fi
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  exec cargo "$@"
fi
