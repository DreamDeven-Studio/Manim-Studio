"""Manim CE 统一启动器（本机唯一入口）。

为什么需要它：Manim CE 0.21 在 Windows 上必须能找到 ffmpeg/ffprobe，
而 MathTex 必须能找到 latex/dvisvgm。本机这两组都不在系统 PATH 上，
所以任何调用都必须先经过这里，不能直接 `python -m manim`。

用法：
    from manim_ce_runner import run_manim, CE_PYTHON, media_dir_for
    run_manim(scene_file, "MyScene", quality="ql")

命令行：
    python manim_ce_runner.py <scene.py> <SceneName> [ql|qm|qh]
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

# --- 本机实测确认的路径（2026-10-04 验证） ---
CE_ROOT = Path(r"D:\AI\Clients\Manim-CE")
CE_PYTHON = CE_ROOT / "venv" / "Scripts" / "python.exe"

FFMPEG_DIR = Path(
    r"D:\AI\Projects\Source Code [源码]\Media [影音创作]\JingXun [镜寻]\runtime\tools"
)

# studio 自带的 MiKTeX（含 latex.exe 与 dvisvgm.exe），CE 直接复用，不新装 TeX
MIKTEX_BIN = Path(
    r"D:\System\Software\Creator\Design\Manim-Studio\resources\runtime"
    r"\tex\texmfs\install\miktex\bin\x64"
)

QUALITY_FLAG = {"ql": "-ql", "qm": "-qm", "qh": "-qh", "qk": "-qk"}


def build_env(min_duration: float | None = None) -> dict[str, str]:
    """返回带 ffmpeg 与 MiKTeX 的 PATH 的环境变量副本。

    min_duration 非空时写入 MANIM_CE_TAIL_HOLD，场景用 self.wait(...) 读它，
    让收尾保持跟随真实旁白时长（详见 run_manim 的说明）。
    """
    env = os.environ.copy()
    prefix = [str(FFMPEG_DIR), str(MIKTEX_BIN)]
    env["PATH"] = os.pathsep.join(prefix + [env.get("PATH", "")])
    if min_duration and min_duration > 0:
        env["MANIM_CE_TAIL_HOLD"] = f"{float(min_duration):.3f}"
    return env


def check_environment() -> dict[str, object]:
    """体检：报告每个必需可执行文件是否存在，不做隐式安装。"""
    report: dict[str, object] = {
        "ce_python": CE_PYTHON.is_file(),
        "ffmpeg": (FFMPEG_DIR / "ffmpeg.exe").is_file(),
        "ffprobe": (FFMPEG_DIR / "ffprobe.exe").is_file(),
        "latex": (MIKTEX_BIN / "latex.exe").is_file(),
        "dvisvgm": (MIKTEX_BIN / "dvisvgm.exe").is_file(),
    }
    missing = [k for k, ok in report.items() if not ok]
    report["ok"] = not missing
    report["missing"] = missing
    return report


def run_manim(
    scene_file: str | Path,
    scene_name: str,
    quality: str = "ql",
    media_dir: str | Path | None = None,
    extra_args: list[str] | None = None,
    cwd: str | Path | None = None,
    timeout: int = 1800,
    min_duration: float | None = None,
) -> subprocess.CompletedProcess:
    """渲染一个场景。

    quality 用 ql 做草稿、qh 出 1080p 成片；--disable_caching 默认开启，
    保证每次渲染都是真实重算（避免拿到过期缓存冒充成功）。

    min_duration（秒）：用于让画面长度跟随真实旁白。实现方式是**环境变量**
    `MANIM_CE_TAIL_HOLD`：调用方在渲染前算出收尾保持秒数写进环境，场景用
    `self.wait(float(os.environ.get("MANIM_CE_TAIL_HOLD", "3.0")))` 读它。

    为什么不用 CLI 选项：CE 0.21 **没有** `--min_duration` 这类开关（已实测
    `manim --help` 与 `manim render --help` 均无此选项），传了会直接报
    "No such option"。环境变量不依赖 CLI，也不改写磁盘上的场景源码。
    """
    scene_file = Path(scene_file).resolve()
    if not scene_file.is_file():
        raise FileNotFoundError(scene_file)
    if not CE_PYTHON.is_file():
        raise FileNotFoundError(f"CE 解释器不存在: {CE_PYTHON}")

    cmd = [
        str(CE_PYTHON), "-m", "manim",
        QUALITY_FLAG.get(quality, "-ql"),
        "--disable_caching",
    ]
    if media_dir:
        cmd += ["--media_dir", str(Path(media_dir).resolve())]
    cmd += [str(scene_file), scene_name]
    if extra_args:
        cmd += list(extra_args)

    return subprocess.run(
        cmd,
        env=build_env(min_duration=min_duration),
        cwd=str(cwd) if cwd else str(scene_file.parent),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )


def media_dir_for(scene_file: str | Path, media_root: str | Path) -> Path:
    """返回 manim 实际输出目录（<media_root>/videos/<脚本名>/<画质>/）。"""
    return Path(media_root).resolve() / "videos" / Path(scene_file).stem


def duration_of_media(path: str | Path) -> float:
    """用 ffprobe 读媒体时长；失败返回 0.0（调用方需自行处理）。"""
    probe = FFMPEG_DIR / "ffprobe.exe"
    try:
        out = subprocess.run(
            [str(probe), "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60,
        )
        return float((out.stdout or "").strip())
    except Exception:
        return 0.0


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print(__doc__)
        print("环境体检:", check_environment())
        raise SystemExit(2)

    scene_py, scene = sys.argv[1], sys.argv[2]
    quality = sys.argv[3] if len(sys.argv) > 3 else "ql"
    media = Path(scene_py).resolve().parent / "media"

    info = check_environment()
    if not info["ok"]:
        print("环境不完整，缺少:", info["missing"], file=sys.stderr)
        raise SystemExit(1)

    proc = run_manim(scene_py, scene, quality=quality, media_dir=media)
    tail = (proc.stdout or "").strip().splitlines()[-12:]
    print("\n".join(tail))
    if proc.returncode != 0:
        print("STDERR 尾部:\n" + (proc.stderr or "")[-3000:], file=sys.stderr)
    raise SystemExit(proc.returncode)
