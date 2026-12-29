"""Play a Blender PNG sequence with transparency in Manim Studio / ManimGL."""
from math import ceil
from pathlib import Path
import re

from manimlib import Animation, ImageMobject, linear
from PIL import Image


def frame_order(path):
    return [int(part) if part.isdigit() else part.casefold()
            for part in re.split(r"(\d+)", path.name)]


class BlenderClip(ImageMobject):
    def __init__(self, folder, fps, height=5):
        folder = Path(folder)
        self.frames = sorted(
            (path for path in folder.glob("*.png") if path.is_file()),
            key=frame_order,
        )
        if not self.frames:
            raise ValueError(f"找不到 Blender 导出的 PNG 帧：{folder}")
        if fps <= 0:
            raise ValueError("fps 必须是 Blender 导出时的正帧率。")
        self.source_fps = fps
        self.frame_index = 0
        self.uploaded_frame = None
        super().__init__(str(self.frames[0].resolve()), height=height)

    def playback(self):
        return _ClipPlayback(
            self, rate_func=linear, run_time=len(self.frames) / self.source_fps
        )

    def upload_frame(self):
        wrapper = self.shader_wrapper
        if wrapper is None:
            return
        texture = wrapper.textures[wrapper.texture_names_to_ids["Texture"]]
        stamp = (id(texture), self.frame_index)
        if stamp == self.uploaded_frame:
            return
        path = self.frames[self.frame_index]
        with Image.open(path) as frame:
            if frame.size != texture.size:
                raise ValueError(f"PNG 帧尺寸必须一致：{path.name}")
            texture.write(frame.convert("RGBA").tobytes())
        self.uploaded_frame = stamp

    def get_shader_wrapper(self, ctx):
        wrapper = super().get_shader_wrapper(ctx)
        self.upload_frame()
        return wrapper


class _ClipPlayback(Animation):
    def interpolate_mobject(self, alpha):
        clip = self.mobject
        # Manim emits its first video frame at the end of the first interval.
        index = ceil(alpha * len(clip.frames) - 1e-7) - 1
        clip.frame_index = max(0, min(index, len(clip.frames) - 1))
        clip.upload_frame()
