"""旁白合成子进程：单句与多句两种模式，给 studio 的 CE 管线调用。

为什么要有批量模式：Qwen3-TTS 模型加载约 3.7GB，单句合成里加载占了大头
（实测单句 3.9 秒语音耗时 15 秒，其中十几秒是加载）。一条片子几十句时，
逐句起进程完全不可用。批量模式**一次加载、逐句合成再按间隔拼接**，
并把每句的真实时长交回给调用方，用来切字幕。

结果 JSON 由 stdout 的**最后一行**给出；引擎自身的告警（如 flash-attn 未装）
会混在 stdout 里，所以调用方必须按“最后一行”解析。

输出目录与文件名由调用方给定，本脚本不做覆盖（官方 engine.synthesize 对已存在
文件会抛 FileExistsError），也不改名重试。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

QWEN_ROOT = Path(r"D:\AI\Projects\Source Code [源码]\Speech [语音处理]\Qwen3-TTS")
sys.path.insert(0, str(QWEN_LOCAL := str(QWEN_ROOT / "local_setup")))

GENRE_DIR = Path(r"D:\System\UserFiles\Music\录音\Qwen3-TTS\生成音频")


def read_text_file(path: Path) -> str:
    """读 UTF-8 文本，容忍 Windows 常见的 BOM。

    实测：记事本 / PowerShell 写出的 UTF-8 常带 BOM，用纯 utf-8 读会在 JSON
    解析处报 “Unexpected UTF-8 BOM”，看起来像格式错误其实是编码问题。
    """
    return path.read_text(encoding="utf-8-sig")


def read_reference(reference: Path) -> str:
    if not reference.is_file():
        raise SystemExit(json.dumps({"ok": False, "error": f"参考录音不存在: {reference}"}, ensure_ascii=False))
    transcript_file = reference.with_suffix(".txt")
    if not transcript_file.is_file():
        raise SystemExit(json.dumps({"ok": False, "error": f"缺少参考文字稿: {transcript_file}"}, ensure_ascii=False))
    transcript = read_text_file(transcript_file).strip()
    if not transcript:
        raise SystemExit(json.dumps({"ok": False, "error": f"参考文字稿为空: {transcript_file}"}, ensure_ascii=False))
    return transcript


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def synthesize_single(reference: Path, text: str, out_name: str) -> dict:
    import engine  # 官方合成入口

    transcript = read_reference(reference)
    if not text.strip():
        raise SystemExit(json.dumps({"ok": False, "error": "旁白文字为空"}, ensure_ascii=False))
    path, message = engine.synthesize(str(reference), transcript, text, output_name=out_name)
    cache = Path(r"D:\AI\Clients\Runtime-Cache\Qwen3-TTS") / "generation-validation.json"
    meta = {}
    try:
        meta = json.loads(cache.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {
        "ok": True,
        "mode": "single",
        "path": path,
        "message": message,
        "text": text,
        "duration": meta.get("duration"),
        "sample_rate": meta.get("sample_rate"),
        "sha256": meta.get("sha256"),
        "reference": str(reference),
    }


def synthesize_batch(reference: Path, lines: list[str], out_name: str, gap: float, start_index: int) -> dict:
    """一次加载模型，逐句合成，按 gap 拼接为一条音轨，并记录每句真实时长。"""
    import numpy as np
    import soundfile as sf
    import engine

    transcript = read_reference(reference)
    clean = [str(item).strip() for item in lines if str(item).strip()]
    if not clean:
        raise SystemExit(json.dumps({"ok": False, "error": "批量旁白为空"}, ensure_ascii=False))

    model = engine.load_model()
    prompt = model.create_voice_clone_prompt(
        ref_audio=str(reference), ref_text=transcript, x_vector_only_mode=False,
    )

    import torch

    GENRE_DIR.mkdir(parents=True, exist_ok=True)
    segments: list[dict] = []
    pieces: list[np.ndarray] = []
    cursor = 0.0
    sample_rate = None

    for offset, line in enumerate(clean):
        index = start_index + offset
        torch.manual_seed(42)
        torch.cuda.manual_seed_all(42)
        with torch.inference_mode():
            wavs, sr = model.generate_voice_clone(
                text=line, language="Chinese", voice_clone_prompt=prompt, max_new_tokens=2048,
            )
        audio = np.asarray(wavs[0], dtype=np.float32)
        if not audio.size or not np.isfinite(audio).all():
            raise SystemExit(json.dumps({"ok": False, "error": f"第 {index} 句返回无效音频"}, ensure_ascii=False))
        sample_rate = sample_rate or sr
        start = cursor
        segments.append({"index": index, "text": line, "start": round(start, 3),
                         "end": round(start + len(audio) / sr, 3), "duration": round(len(audio) / sr, 3)})
        pieces.append(audio)
        pieces.append(np.zeros(int(round(gap * sr)), dtype=np.float32))
        cursor = start + len(audio) / sr + gap

    combined = np.concatenate(pieces)
    out_path = GENRE_DIR / out_name
    if out_path.exists():
        raise SystemExit(json.dumps({"ok": False, "error": f"拒绝覆盖已有音频: {out_path}"}, ensure_ascii=False))
    sf.write(out_path, combined, sample_rate, subtype="PCM_16")

    return {
        "ok": True,
        "mode": "batch",
        "path": str(out_path),
        "duration": round(len(combined) / sample_rate, 3),
        "sample_rate": sample_rate,
        "sha256": sha256_file(out_path),
        "reference": str(reference),
        "gap": gap,
        "segments": segments,
        "lines": len(clean),
        "message": f"批量合成完成：{len(clean)} 句，合计 {len(combined) / sample_rate:.2f} 秒。",
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--reference", required=True, help="参考录音绝对路径")
    parser.add_argument("--out", required=True, help="输出文件名（生成音频目录内）")
    parser.add_argument("--text-file", help="单句模式：旁白文本文件")
    parser.add_argument("--batch-file", help="批量模式：JSON 文件，内容为字符串数组")
    parser.add_argument("--gap", type=float, default=0.45, help="批量模式下句间停顿秒数")
    parser.add_argument("--start-index", type=int, default=1)
    args = parser.parse_args()

    reference = Path(args.reference)
    if not args.out.lower().endswith(".wav"):
        args.out += ".wav"  # soundfile 靠扩展名判断格式，缺了会报 No format specified

    if args.batch_file:
        payload = json.loads(read_text_file(Path(args.batch_file)))
        if not isinstance(payload, list):
            print(json.dumps({"ok": False, "error": "批量文件必须是 JSON 字符串数组"}, ensure_ascii=False))
            return 2
        result = synthesize_batch(reference, payload, args.out, max(0.0, args.gap), args.start_index)
    else:
        if not args.text_file:
            print(json.dumps({"ok": False, "error": "需要 --text-file 或 --batch-file"}, ensure_ascii=False))
            return 2
        text = sys.stdin.read().strip() if args.text_file == "-" else read_text_file(Path(args.text_file)).strip()
        result = synthesize_single(reference, text, args.out)

    print(json.dumps(result, ensure_ascii=False), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
