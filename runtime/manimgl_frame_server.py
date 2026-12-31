"""Persistent exact-frame renderer used by Manim Studio's timeline prototype."""

from __future__ import annotations

import studio_frame_channel as _channel
_channel.connect("STUDIO_BINARY_FD")

import gc
import inspect
import json
import os
import runpy
import sys
import time
import traceback
from pathlib import Path

import embedded_macos
import numpy as np
runpy.run_path(os.path.join(os.path.dirname(__file__), "math_acceleration.py"))["install"]()
runpy.run_path(os.path.join(os.path.dirname(__file__), "spline_acceleration.py"))["install"]()
runpy.run_path(os.path.join(os.path.dirname(__file__), "surface_buffers.py"))["install"]()

from manimlib.animation.animation import prepare_animation
from manimlib.mobject.mobject import Mobject
from manimlib.scene.scene import Scene
from manimlib.mobject.geometry import Dot
from manimlib.mobject.types.vectorized_mobject import VMobject
runpy.run_path(os.path.join(os.path.dirname(__file__), "runtime_log_dedup.py"))["install"]()
runpy.run_path(os.path.join(os.path.dirname(__file__), "render_group_batching.py"))["install"]()
runpy.run_path(os.path.join(os.path.dirname(__file__), "curve_batch.py"))["install"]()
runpy.run_path(os.path.join(os.path.dirname(__file__), "alignment_cache.py"))["install"]()
runpy.run_path(os.path.join(os.path.dirname(__file__), "line_geometry.py"))["install"]()
runpy.run_path(os.path.join(os.path.dirname(__file__), "svg_point_cache.py"))["install"]()
runpy.run_path(os.path.join(os.path.dirname(__file__), "multisample_preview.py"))["install"]()

_STUDIO_BACKGROUND = "#222222"
_STUDIO_POINT = "#FFFF00"
_STUDIO_GEOMETRY = "#F2F2F2"


def _studio_apply_visual_style(name, mobject):
    """Keep cached frames consistent with the live managed-object palette."""
    binding = getattr(mobject, "studio_edge_binding", None)
    connection = getattr(mobject, "studio_connection", None)
    if not (str(name).startswith("annotation_") or isinstance(binding, dict) or isinstance(connection, dict)):
        return
    def apply_style(value):
        if getattr(value, "studio_internal_vertex", False):
            value.set_opacity(0.0)
            value.ggb_visible = False
            return
        current_connection = getattr(value, "studio_connection", None)
        if isinstance(getattr(value, "studio_edge_binding", None), dict) or isinstance(value, Dot):
            value.set_fill(_STUDIO_POINT, opacity=1.0).set_stroke(_STUDIO_BACKGROUND, width=1.0).set_z_index(3)
            return
        if isinstance(current_connection, dict):
            value.set_z_index(1).set_stroke(_STUDIO_GEOMETRY, width=2.5)
            if current_connection.get("style") == "polygon":
                value.set_fill(_STUDIO_GEOMETRY, opacity=0.04)
            return
        if isinstance(value, VMobject) and any(token in str(name).lower() for token in ("line", "segment", "polyline", "circle", "polygon", "square", "rectangle", "arrow", "dashed")):
            value.set_stroke(_STUDIO_GEOMETRY, width=2.5)
    apply_style(mobject)
    if isinstance(connection, dict) and not getattr(mobject, "_studio_visual_style_updater", False):
        mobject.add_updater(apply_style)
        mobject._studio_visual_style_updater = True
# Register app-private fonts before constructing any Text objects.
import os as _font_os, runpy as _font_runpy
if _font_os.environ.get("MANIM_STUDIO_FONT_HELPER"):
    _font_runpy.run_path(_font_os.environ["MANIM_STUDIO_FONT_HELPER"])["apply_fonts"]()



def _studio_prepare_character_fades(animations):
    from manimlib.animation.animation import Animation
    from manimlib.animation.fading import FadeIn, FadeOut

    class CharacterFade(Animation):
        def __init__(self, original):
            self.fade_out = isinstance(original, FadeOut)
            self.fade_scale = float(original.scale_factor)
            self.fade_shift = np.asarray(original.shift_vect, dtype=float)
            self.applied_scale = 1.0
            self.applied_shift = np.zeros(3)
            super().__init__(original.mobject, run_time=original.run_time,
                time_span=original.time_span, rate_func=original.rate_func,
                lag_ratio=original.lag_ratio, remover=original.remover)

        def create_starting_mobject(self):
            return Mobject()

        def get_all_mobjects(self):
            return [self.mobject]

        def interpolate_mobject(self, alpha):
            alpha = self.get_sub_alpha(self.time_spanned_alpha(alpha), 0, 1)
            mob = self.mobject
            mob.studio_character_visibility = 1.0 - alpha if self.fade_out else alpha
            scale = (1 + alpha * (self.fade_scale - 1)) if self.fade_out else ((1 - alpha) / max(1e-6, self.fade_scale) + alpha)
            shift = alpha * self.fade_shift if self.fade_out else -(1 - alpha) * self.fade_shift
            if abs(scale - self.applied_scale) > 1e-8:
                mob.scale(scale / max(1e-6, self.applied_scale), about_point=mob[1].get_center())
            if np.linalg.norm(shift - self.applied_shift) > 1e-8:
                mob.shift(shift - self.applied_shift)
            self.applied_scale, self.applied_shift = scale, shift

    for index, animation in enumerate(animations):
        if isinstance(animation, (FadeIn, FadeOut)) and getattr(animation.mobject, 'studio_character', False):
            animations[index] = CharacterFade(animation)
        elif hasattr(animation, 'animations'):
            _studio_prepare_character_fades(animation.animations)


_studio_original_character_begin_animations = Scene.begin_animations

def _studio_character_begin_animations(self, animations):
    _studio_prepare_character_fades(animations)
    return _studio_original_character_begin_animations(self, animations)

Scene.begin_animations = _studio_character_begin_animations


class FrameReached(Exception):
    pass


def matrix_to_trs(matrix):
    matrix = np.asarray(matrix, dtype=float).reshape(4, 4)
    linear = matrix[:3, :3]
    scale = np.linalg.norm(linear, axis=0)
    scale[scale < 1e-8] = 1.0
    rotation = linear / scale
    u, _, vh = np.linalg.svd(rotation)
    rotation = u @ vh
    if np.linalg.det(rotation) < 0:
        rotation[:, -1] *= -1
        scale[-1] *= -1
    trace = float(np.trace(rotation))
    if trace > 0:
        s = np.sqrt(trace + 1.0) * 2
        quaternion = np.array([0.25 * s, (rotation[2, 1] - rotation[1, 2]) / s, (rotation[0, 2] - rotation[2, 0]) / s, (rotation[1, 0] - rotation[0, 1]) / s])
    else:
        index = int(np.argmax(np.diag(rotation)))
        if index == 0:
            s = np.sqrt(1.0 + rotation[0, 0] - rotation[1, 1] - rotation[2, 2]) * 2
            quaternion = np.array([(rotation[2, 1] - rotation[1, 2]) / s, 0.25 * s, (rotation[0, 1] + rotation[1, 0]) / s, (rotation[0, 2] + rotation[2, 0]) / s])
        elif index == 1:
            s = np.sqrt(1.0 + rotation[1, 1] - rotation[0, 0] - rotation[2, 2]) * 2
            quaternion = np.array([(rotation[0, 2] - rotation[2, 0]) / s, (rotation[0, 1] + rotation[1, 0]) / s, 0.25 * s, (rotation[1, 2] + rotation[2, 1]) / s])
        else:
            s = np.sqrt(1.0 + rotation[2, 2] - rotation[0, 0] - rotation[1, 1]) * 2
            quaternion = np.array([(rotation[1, 0] - rotation[0, 1]) / s, (rotation[0, 2] + rotation[2, 0]) / s, (rotation[1, 2] + rotation[2, 1]) / s, 0.25 * s])
    quaternion /= max(1e-8, float(np.linalg.norm(quaternion)))
    return matrix[:3, 3].copy(), quaternion, scale


def quaternion_matrix(quaternion):
    w, x, y, z = np.asarray(quaternion, dtype=float)
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])


def interpolate_affine(left, right, alpha):
    left_position, left_rotation, left_scale = matrix_to_trs(left)
    right_position, right_rotation, right_scale = matrix_to_trs(right)
    dot = float(np.dot(left_rotation, right_rotation))
    if dot < 0:
        right_rotation = -right_rotation
        dot = -dot
    if dot > 0.9995:
        rotation = left_rotation + alpha * (right_rotation - left_rotation)
        rotation /= max(1e-8, float(np.linalg.norm(rotation)))
    else:
        theta = np.arccos(np.clip(dot, -1, 1))
        rotation = (np.sin((1 - alpha) * theta) * left_rotation + np.sin(alpha * theta) * right_rotation) / np.sin(theta)
    result = np.identity(4)
    result[:3, 3] = (1 - alpha) * left_position + alpha * right_position
    result[:3, :3] = quaternion_matrix(rotation) @ np.diag((1 - alpha) * left_scale + alpha * right_scale)
    return result


def keyframe_matrix(keys, scene_time):
    ordered = sorted(keys, key=lambda item: float(item.get("time", 0)))
    if not ordered:
        return np.identity(4)
    if scene_time <= float(ordered[0].get("time", 0)):
        return np.asarray(ordered[0].get("matrix", np.identity(4)), dtype=float).reshape(4, 4)
    if scene_time >= float(ordered[-1].get("time", 0)):
        return np.asarray(ordered[-1].get("matrix", np.identity(4)), dtype=float).reshape(4, 4)
    for previous, current in zip(ordered, ordered[1:]):
        start = float(previous.get("time", 0))
        end = float(current.get("time", start))
        if scene_time <= end:
            alpha = np.clip((scene_time - start) / max(1e-6, end - start), 0, 1)
            if str(current.get("transition", "smooth")) == "instant":
                alpha = 0.0 if scene_time < end - 1e-8 else 1.0
            if str(current.get("rateFunc", "smooth")) == "smooth":
                alpha = alpha * alpha * (3 - 2 * alpha)
            return interpolate_affine(previous.get("matrix", np.identity(4)), current.get("matrix", np.identity(4)), alpha)
    return np.identity(4)


def edge_member_data(root):
    result = []
    for member in root.get_family():
        if hasattr(member, "studio_edge_binding"):
            continue
        try:
            anchors = np.asarray(member.get_anchors() if callable(getattr(member, "get_anchors", None)) else member.get_points(), dtype=float)
        except Exception:
            continue
        if len(anchors) < 2:
            continue
        if type(member).__name__ == "Square3D" and len(anchors) == 4:
            pairs = [(anchors[0], anchors[1]), (anchors[1], anchors[3]), (anchors[3], anchors[2]), (anchors[2], anchors[0])]
        else:
            pairs = list(zip(anchors[:-1], anchors[1:]))
            closed_value = getattr(member, "is_closed", False)
            is_closed = bool(closed_value() if callable(closed_value) else closed_value)
            if float(np.linalg.norm(anchors[0] - anchors[-1])) > 1e-6 and is_closed:
                pairs.append((anchors[-1], anchors[0]))
        if pairs:
            result.append((member, anchors, pairs))
    return result


def follow_edge_binding(mobject):
    """Keep source-managed points attached during exact-frame rendering.

    Interactive previews install the same helper in manimgl_bootstrap.py.  The
    frame server executes scene.py directly, so it must expose the method before
    run_path constructs any point whose updater calls it.
    """
    binding = getattr(mobject, "studio_edge_binding", None)
    parent = binding.get("parent") if isinstance(binding, dict) else None
    if parent is None:
        return
    members = edge_member_data(parent)
    if not members:
        return
    member_index = min(max(0, int(binding.get("member_index", 0))), len(members) - 1)
    pairs = members[member_index][2]
    if not pairs:
        return
    edge_index = min(max(0, int(binding.get("edge_index", 0))), len(pairs) - 1)
    start, end = pairs[edge_index]
    alpha = float(np.clip(float(binding.get("alpha", 0.0)), 0.0, 1.0))
    mobject.move_to((1.0 - alpha) * np.asarray(start, dtype=float) + alpha * np.asarray(end, dtype=float))


# Managed scene.py files call this method from their point updaters.  Register
# it before find_scene() uses runpy.run_path(), including for older projects.
Mobject.studio_follow_edge_binding = follow_edge_binding


def edge_key_location(registry, binding):
    if not isinstance(binding, dict):
        return None
    parent_name = str(binding.get("parentName", binding.get("parent_name", "")) or "")
    parent = registry.get(parent_name)
    if parent is None:
        return None
    members = edge_member_data(parent)
    member_index = int(binding.get("memberIndex", binding.get("member_index", 0)) or 0)
    if member_index < 0 or member_index >= len(members):
        return None
    pairs = members[member_index][2]
    lengths = [float(np.linalg.norm(np.asarray(end) - np.asarray(start))) for start, end in pairs]
    total = float(sum(lengths))
    if total <= 1e-8:
        return None
    edge_index = min(max(0, int(binding.get("edgeIndex", binding.get("edge_index", 0)) or 0)), len(pairs) - 1)
    edge_alpha = float(np.clip(float(binding.get("alpha", 0.0)), 0.0, 1.0))
    distance = float(sum(lengths[:edge_index]) + edge_alpha * lengths[edge_index])
    closed = float(np.linalg.norm(np.asarray(pairs[0][0]) - np.asarray(pairs[-1][1]))) <= 1e-6
    return {"parent": parent_name, "member": member_index, "pairs": pairs, "lengths": lengths, "total": total, "distance": distance, "closed": closed}


def edge_position_at(location, distance):
    total = float(location["total"])
    distance = float(distance % total) if location["closed"] else float(np.clip(distance, 0.0, total))
    traversed = 0.0
    for (start, end), length in zip(location["pairs"], location["lengths"]):
        if distance <= traversed + length + 1e-8:
            alpha = 0.0 if length <= 1e-8 else np.clip((distance - traversed) / length, 0.0, 1.0)
            return (1.0 - alpha) * np.asarray(start, dtype=float) + alpha * np.asarray(end, dtype=float)
        traversed += length
    return np.asarray(location["pairs"][-1][1], dtype=float)


def edge_keyframe_position(registry, keys, scene_time):
    ordered = sorted(keys, key=lambda item: float(item.get("time", 0)))
    if not ordered:
        return None
    if scene_time <= float(ordered[0].get("time", 0)):
        location = edge_key_location(registry, ordered[0].get("edgeBinding"))
        return edge_position_at(location, location["distance"]) if location is not None else None
    if scene_time >= float(ordered[-1].get("time", 0)):
        location = edge_key_location(registry, ordered[-1].get("edgeBinding"))
        return edge_position_at(location, location["distance"]) if location is not None else None
    for previous, current in zip(ordered, ordered[1:]):
        start_time = float(previous.get("time", 0))
        end_time = float(current.get("time", start_time))
        if scene_time > end_time:
            continue
        if str(current.get("motionPath", "linear")) != "edge":
            return None
        left = edge_key_location(registry, previous.get("edgeBinding"))
        right = edge_key_location(registry, current.get("edgeBinding"))
        if left is None or right is None or left["parent"] != right["parent"] or left["member"] != right["member"]:
            return None
        alpha = float(np.clip((scene_time - start_time) / max(1e-6, end_time - start_time), 0.0, 1.0))
        alpha = 0.0 if str(current.get("transition", "smooth")) == "instant" and scene_time < end_time - 1e-8 else 1.0 if str(current.get("transition", "smooth")) == "instant" else alpha * alpha * (3.0 - 2.0 * alpha)
        forward = (right["distance"] - left["distance"]) % left["total"]
        backward = -((left["distance"] - right["distance"]) % left["total"])
        direction = str(current.get("edgeDirection", "shortest"))
        delta = right["distance"] - left["distance"] if not left["closed"] else backward if direction == "clockwise" else forward if direction == "counterclockwise" else forward if abs(forward) <= abs(backward) else backward
        return edge_position_at(left, left["distance"] + alpha * delta)
    return None


def apply_affine(mobject, matrix):
    matrix = np.asarray(matrix, dtype=float).reshape(4, 4)
    mobject.apply_matrix(matrix[:3, :3], about_point=np.zeros(3))
    mobject.shift(matrix[:3, 3])


def emit(payload: dict) -> None:
    if os.environ.get("STUDIO_BINARY_FD"):
        send_packet(json.dumps(payload, ensure_ascii=False).encode("utf-8"))
        return
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def find_scene(scene_file: Path, scene_name: str, original_file=None):
    # Execute the edited buffer, but preserve the source identity used by assets.
    origin = str(Path(original_file or scene_file).resolve())
    namespace = {"__name__": "<run_path>", "__file__": origin,
                 "__package__": "", "__spec__": None}
    exec(compile(scene_file.read_bytes(), origin, "exec"), namespace)
    candidate = namespace.get(scene_name)
    if isinstance(candidate, type) and issubclass(candidate, Scene):
        return candidate
    scenes = [value for value in namespace.values() if isinstance(value, type) and issubclass(value, Scene) and value is not Scene]
    if not scenes:
        raise RuntimeError("scene.py 中没有找到可渲染的场景")
    return scenes[0]


_warm_frame = None


def release_scene_resources(scene):
    # This worker owns a single offscreen context at a time. Manim's shader
    # caches retain released contexts, and uniform mirrors are keyed by Python
    # object id: after eviction an id can be reused by a new program, causing
    # required uniforms to be skipped (missing fills after repeated seeks).
    from manimlib.shader_wrapper import VShaderWrapper
    from manimlib.utils.shaders import get_shader_program, image_path_to_texture, PROGRAM_UNIFORM_MIRRORS
    PROGRAM_UNIFORM_MIRRORS.clear()
    get_shader_program.cache_clear()
    image_path_to_texture.cache_clear()
    VShaderWrapper.get_fill_canvas.cache_clear()
    try:
        scene.camera.ctx.release()
    except Exception:
        pass


def release_warm_frame():
    global _warm_frame
    if _warm_frame is not None:
        release_scene_resources(_warm_frame["scene"])
    _warm_frame = None


def can_reuse_clip(scene, animations, object_keyframes):
    # Only built-in, absolute-time interpolation is reusable. Stateful user
    # updaters and custom animations retain the full reconstruction path.
    if object_keyframes or getattr(scene, "ggb_constructions", []):
        return False
    allowed = {"AnimationGroup", "LaggedStart", "Transform", "ReplacementTransform", "FadeIn", "FadeOut", "GrowFromPoint", "GrowFromCenter", "GrowArrow", "Rotate", "ShowCreation", "Write", "MoveAlongPath", "_MethodAnimation"}
    def pure(animation):
        cls = type(animation)
        if not cls.__module__.startswith("manimlib.animation.") or cls.__name__ not in allowed:
            return False
        rate = getattr(animation, "rate_func", None)
        if rate is not None and not getattr(rate, "__module__", "").startswith("manimlib.utils."):
            return False
        return all(pure(child) for child in getattr(animation, "animations", []))
    if not all(pure(animation) for animation in animations):
        return False
    for mob in [*scene.get_mobject_family_members(), scene.camera.frame]:
        for updater in mob.get_updaters():
            if updater == getattr(scene, "update_selection_highlight", None) and getattr(updater, "__module__", "") == "manimlib.scene.interactive_scene":
                continue
            names = set(getattr(getattr(updater, "__code__", None), "co_names", ()))
            if mob is not scene.camera.frame or getattr(updater, "__name__", "") != "studio_camera_update" or not names <= {"getattr", "time", "interpolate", "np", "clip", "smooth"}:
                return False
    return True


def save_image(image, output, request):
    if request.get("binary"):
        import io
        import struct
        buffer = io.BytesIO()
        image.save(buffer, format="PNG", compress_level=1)
        payload = buffer.getbuffer()
        # The dedicated channel cannot get mixed with user scene stdout.
        send_packet(payload)
    else:
        temporary = output.with_suffix(".tmp.png")
        image.save(temporary, format="PNG", optimize=False)
        os.replace(temporary, output)


def send_packet(payload):
    import struct
    fd = int(os.environ["STUDIO_BINARY_FD"])
    for part in (struct.pack(">I", len(payload)), payload):
        view = memoryview(part)
        while view:
            view = view[_channel.write(fd, view):]


def render_frame(request: dict) -> dict:
    global _warm_frame
    started = time.perf_counter()
    project = Path(request["project"])
    scene_file = Path(request.get("sceneFile") or (project / "scene.py"))
    # The bundled embeddable Python uses python311._pth and intentionally
    # ignores PYTHONPATH.  Exact previews execute a copy under
    # `.studio-preview`, so explicitly expose the imported project's root
    # where manim_imports_ext.py and custom/ live.
    for import_root in (scene_file.parent, project):
        import_path = str(import_root.resolve())
        if import_path in sys.path:
            sys.path.remove(import_path)
        sys.path.insert(0, import_path)
    scene_name = str(request.get("scene") or "MainScene")
    target = max(0.0, float(request.get("time") or 0.0))
    width = max(320, min(3840, int(request.get("width") or 1920)))
    height = max(180, min(2160, int(request.get("height") or 1080)))
    output = Path(request["output"])
    output.parent.mkdir(parents=True, exist_ok=True)
    try:
        keyframe_payload = json.loads((project / ".studio" / "object-keyframes.json").read_text(encoding="utf-8"))
        object_keyframes = keyframe_payload.get("objects", {}) if isinstance(keyframe_payload, dict) else {}
    except (OSError, ValueError):
        object_keyframes = {}
    try:
        base_payload = json.loads((project / ".studio" / "base-transforms.json").read_text(encoding="utf-8"))
        base_transforms = base_payload.get("objects", {}) if isinstance(base_payload, dict) else {}
    except (OSError, ValueError):
        base_transforms = {}
    signature = (request.get("cacheSignature"), str(scene_file.resolve()), scene_file.read_bytes(), scene_name, width, height,
                 json.dumps(object_keyframes, sort_keys=True), json.dumps(base_transforms, sort_keys=True))
    if request.get("cacheSignature") and _warm_frame is not None and _warm_frame["signature"] == signature and _warm_frame["start"] <= target < _warm_frame["end"] - 1e-7:
        try:
            _warm_frame["draw"](target)
            save_image(_warm_frame["scene"].get_image(), output, request)
            return {"ok": True, "id": request.get("id"), "time": target, "renderMs": round((time.perf_counter()-started)*1000), "output": str(output), "mode": request.get("mode", "exact"), "reusedClip": True}
        except Exception:
            release_warm_frame()
    release_warm_frame()
    warm_candidate = None
    object_registry = {}
    object_base_centers = {}
    applied_base_transforms = set()

    def register_locals(values):
        for name, value in values.items():
            if name != "self" and not name.startswith("studio_") and isinstance(value, Mobject):
                _studio_apply_visual_style(name, value)
                object_registry.setdefault(name, value)
                object_base_centers.setdefault(name, np.asarray(value.get_center(), dtype=float).copy())
                # An ordinary viewport edit (without I) is the object's base
                # state for the whole timeline.  The live renderer already
                # composes this state, so exact scrub frames must do the same.
                # Once explicit keys exist their matrices are complete states
                # and already receive global edits when they are persisted.
                if name not in applied_base_transforms and not object_keyframes.get(name):
                    matrix = base_transforms.get(name)
                    if isinstance(matrix, list) and len(matrix) == 16:
                        apply_affine(value, matrix)
                    applied_base_transforms.add(name)

    def apply_object_keyframes(scene_time):
        for name, keys in object_keyframes.items():
            value = object_registry.get(name)
            if value is not None and isinstance(keys, list) and keys:
                matrix = keyframe_matrix(keys, scene_time)
                position = edge_keyframe_position(object_registry, keys, scene_time)
                if position is not None:
                    matrix = np.asarray(matrix, dtype=float).copy()
                    matrix[:3, 3] = np.asarray(position, dtype=float) - object_base_centers[name]
                apply_affine(value, matrix)

    scene_class = find_scene(scene_file, scene_name, project / "scene.py")
    scene = scene_class(
        camera_config={"resolution": (width, height), "fps": 60, "background_color": _STUDIO_BACKGROUND},
        file_writer_config={"write_to_movie": False, "save_last_frame": False, "quiet": True},
        skip_animations=True,
        preview_while_skipping=False,
        show_animation_progress=False,
    )
    # Match the interactive bootstrap before user construct() overrides it.
    scene.camera.background_rgba = [34 / 255, 34 / 255, 34 / 255, 1.0]
    cursor = 0.0
    original_play = scene.play
    original_wait = scene.wait

    def exact_play(*proto_animations, run_time=None, rate_func=None, lag_ratio=None):
        nonlocal cursor, warm_candidate
        caller = inspect.currentframe().f_back
        if caller is not None:
            register_locals(caller.f_locals)
        animations = list(map(prepare_animation, proto_animations))
        for animation in animations:
            animation.update_rate_info(run_time, rate_func, lag_ratio)
        duration = float(scene.get_run_time(animations))
        if target >= cursor + duration - 1e-7:
            original_play(*proto_animations, run_time=run_time, rate_func=rate_func, lag_ratio=lag_ratio)
            cursor += duration
            return

        local_time = max(0.0, target - cursor)
        scene.pre_play()
        scene.begin_animations(animations)
        for animation in animations:
            animation.update_mobjects(local_time)
            animation.interpolate(0.0 if animation.run_time <= 0 else local_time / animation.run_time)
        apply_object_keyframes(target)
        scene.update_frame(dt=local_time, force_draw=True)
        if request.get("cacheSignature") and can_reuse_clip(scene, animations, object_keyframes):
            clip_start = cursor
            def redraw(at):
                scene.time = at
                for animation in animations:
                    animation.interpolate(0.0 if animation.run_time <= 0 else (at-clip_start)/animation.run_time)
                scene.update_frame(dt=0, force_draw=True)
            warm_candidate = {"scene": scene, "draw": redraw, "start": cursor, "end": cursor+duration, "signature": signature}
        raise FrameReached()

    def exact_wait(duration=None, *args, **kwargs):
        nonlocal cursor, warm_candidate
        caller = inspect.currentframe().f_back
        if caller is not None:
            register_locals(caller.f_locals)
        actual = float(scene.default_wait_time if duration is None else duration)
        if target >= cursor + actual - 1e-7:
            original_wait(duration, *args, **kwargs)
            cursor += actual
            return
        apply_object_keyframes(target)
        scene.update_frame(dt=max(0.0, target - cursor), force_draw=True)
        if request.get("cacheSignature") and can_reuse_clip(scene, [], object_keyframes):
            def redraw_wait(at):
                scene.time = at
                scene.update_frame(dt=0, force_draw=True)
            warm_candidate = {"scene": scene, "draw": redraw_wait, "start": cursor, "end": cursor+actual, "signature": signature}
        raise FrameReached()

    scene.play = exact_play
    scene.wait = exact_wait
    scene.virtual_animation_start_time = 0.0
    scene.real_animation_start_time = time.time()
    try:
        scene.setup()
        try:
            scene.construct()
            apply_object_keyframes(target)
            scene.update_frame(force_draw=True)
        except FrameReached:
            pass

        save_image(scene.get_image(), output, request)
        render_ms = round((time.perf_counter() - started) * 1000)
        if warm_candidate is not None:
            _warm_frame = warm_candidate
        return {"ok": True, "id": request.get("id"), "time": target, "renderMs": render_ms, "output": str(output), "mode": request.get("mode", "exact")}
    finally:
        # Invalid user code or an output failure must release its context too.
        # Only a successfully retained warm clip keeps GPU resources alive.
        if _warm_frame is None or _warm_frame["scene"] is not scene:
            release_scene_resources(scene)
            del scene
            gc.collect()


def main() -> None:
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    emit({"ready": True})
    for raw_line in sys.stdin:
        try:
            request = json.loads(raw_line)
            emit(render_frame(request))
        except Exception as error:
            emit({
                "ok": False,
                "id": request.get("id") if "request" in locals() else None,
                "message": str(error),
                "traceback": traceback.format_exc(),
            })


if __name__ == "__main__":
    main()
