"""Validate copied PNG frames and insert a clip into the selected Manim scene."""
import ast
import json
from pathlib import Path
import re
import sys

from PIL import Image


def insert_clip(source, scene_name, asset_id, fps, count):
    tree = ast.parse(source)
    scenes = [node for node in tree.body if isinstance(node, ast.ClassDef) and node.name == scene_name]
    scene = scenes[-1] if scenes else None
    methods = [node for node in scene.body if isinstance(node, ast.FunctionDef) and node.name == "construct"] if scene else []
    if not methods:
        raise ValueError("当前场景需要定义 construct()，才能插入 Blender 动画。")
    method = methods[-1]
    body = method.body
    if body[0].lineno == method.lineno:
        raise ValueError("请将 construct() 的方法体另起一行后再导入。")

    # A nested function or class has its own return scope.
    def returns(node):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
            return []
        if isinstance(node, ast.Return):
            return [node]
        return [item for child in ast.iter_child_nodes(node) for item in returns(child)]

    terminal = body[-1] if isinstance(body[-1], ast.Return) else None
    if any(item is not terminal for node in body for item in returns(node)):
        raise ValueError("construct() 有提前返回的分支，无法确定统一的插入位置。")

    if terminal and len(body) > 1 and body[-2].end_lineno >= terminal.lineno:
        raise ValueError("请将 construct() 末尾的 return 单独放在一行。")

    lines = source.splitlines(keepends=True)
    newline = "\r\n" if "\r\n" in source else "\n"
    first_line = lines[body[0].lineno - 1]
    indent = re.match(r"[ \t]*", first_line).group()
    receiver = (method.args.posonlyargs + method.args.args)[0].arg
    clip = f"blender_{asset_id}"
    player = f"BlenderClip_{asset_id}"
    loader = f"{clip}_load"
    folder = f".studio/assets/blender/{asset_id}"
    block = [
        f"from runpy import run_path as {loader}",
        f"{player} = {loader}({folder + '/player.py'!r})['BlenderClip']",
        f"# studio-name:{clip} Blender动画 | 播放导入的 PNG 序列",
        f"# studio-no-exit:{clip}",
        f"{clip} = {player}({folder + '/frames'!r}, fps={fps!r}, height=5)",
        f"{clip}.set_width(min({clip}.get_width(), 12))",
        f"{receiver}.add({clip})",
        f"{receiver}.play({clip}.playback(), run_time={count / fps!r})",
    ]
    index = terminal.lineno - 1 if terminal else body[-1].end_lineno
    if terminal is None:
        # Preserve Studio's closing timeline marker when it follows the last call.
        after = index
        while after < len(lines) and not lines[after].strip():
            after += 1
        if after < len(lines) and lines[after].rstrip() == indent + "# studio-default-exits:end":
            index = after + 1
    if index and not lines[index - 1].endswith(("\r", "\n")):
        lines[index - 1] += newline
    lines[index:index] = [indent + line + newline for line in block]
    result = "".join(lines)
    compile(result, "scene.py", "exec")
    return result


def inspect_frames(folder):
    frames = sorted(folder.glob("*.png"))
    if not frames:
        raise ValueError("所选文件夹没有 PNG 帧。")
    size = None
    for frame in frames:
        try:
            with Image.open(frame) as image:
                if image.format != "PNG" or getattr(image, "n_frames", 1) != 1:
                    raise ValueError()
                if size is not None and size != image.size:
                    raise ValueError("PNG 帧尺寸不一致")
                size = image.size
                image.verify()
        except Exception as error:
            reason = str(error) or "需要有效的单帧 PNG"
            raise ValueError(f"{frame.name}：{reason}") from error
    return len(frames)


if __name__ == "__main__":
    try:
        stage = Path(sys.argv[1])
        request = json.loads((stage / "request.json").read_text(encoding="utf-8"))
        count = inspect_frames(stage / "asset" / "frames")
        source = (stage / "source.py").read_bytes().decode("utf-8")
        content = insert_clip(source, request["scene"], request["id"], request["fps"], count)
        print(json.dumps({"ok": True, "content": content, "frameCount": count}, ensure_ascii=True))
    except (ValueError, SyntaxError, OSError, IndexError) as error:
        print(json.dumps({"ok": False, "message": str(error)}, ensure_ascii=True))
