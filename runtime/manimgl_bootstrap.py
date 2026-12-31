"""Start ManimGL with crisp Windows 11 DPI handling and smooth live preview."""

from __future__ import annotations

import studio_frame_channel as _channel
_channel.connect("MANIM_STUDIO_MAC_PREVIEW_FD")

import ctypes
import gc
from ctypes import wintypes
import base64
import inspect
import json
import math
import os
import re
import runpy
import sys
import time

import embedded_macos
import numpy as np
runpy.run_path(os.path.join(os.path.dirname(__file__), "math_acceleration.py"))["install"]()
runpy.run_path(os.path.join(os.path.dirname(__file__), "spline_acceleration.py"))["install"]()

# The portable runtime must also resolve helper modules beside scene.py.
project_root = os.getcwd()
if project_root not in sys.path:
    sys.path.insert(0, project_root)

# The packaged app uses Python's embeddable distribution, whose ._pth file
# ignores PYTHONPATH and omits the working directory. Imported 3b1b projects
# keep manim_imports_ext.py and custom/ in that working directory.
_studio_project_root = os.path.abspath(os.getcwd())
if _studio_project_root not in sys.path:
    sys.path.insert(0, _studio_project_root)


if os.name == "nt":
    try:
        ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    except Exception:
        pass

import pyglet

pyglet.options.dpi_scaling = "real"

from manimlib.scene.scene import Scene
from manimlib.scene.interactive_scene import InteractiveScene
from manimlib.window import Window as ManimWindow
from manimlib import config as manim_config_module
from manimlib.animation.animation import prepare_animation
from manimlib.constants import BLACK, BLUE, FRAME_SHAPE, GREEN, ORANGE, ORIGIN, RED, RIGHT, UP, WHITE, YELLOW
from manimlib.mobject.geometry import Arrow, Circle, DashedLine, Dot, Line, Polygon, Rectangle, Square
from manimlib.mobject.svg.text_mobject import Text
from manimlib.mobject.mobject import Mobject
from manimlib.mobject.types.vectorized_mobject import VGroup, VMobject
from manimlib.utils.color import color_to_rgba
runpy.run_path(os.path.join(os.path.dirname(__file__), "runtime_log_dedup.py"))["install"]()
runpy.run_path(os.path.join(os.path.dirname(__file__), "render_group_batching.py"))["install"]()
runpy.run_path(os.path.join(os.path.dirname(__file__), "curve_batch.py"))["install"]()
runpy.run_path(os.path.join(os.path.dirname(__file__), "alignment_cache.py"))["install"]()
runpy.run_path(os.path.join(os.path.dirname(__file__), "line_geometry.py"))["install"]()
runpy.run_path(os.path.join(os.path.dirname(__file__), "svg_point_cache.py"))["install"]()
runpy.run_path(os.path.join(os.path.dirname(__file__), "multisample_preview.py"))["install"]()
# Register app-private fonts before constructing any Text objects.
import os as _font_os, runpy as _font_runpy
if _font_os.environ.get("MANIM_STUDIO_FONT_HELPER"):
    _font_runpy.run_path(_font_os.environ["MANIM_STUDIO_FONT_HELPER"])["apply_fonts"]()

from pyglet.window import key as pyglet_key
from pyglet.window import mouse as pyglet_mouse


_STUDIO_BACKGROUND = "#222222"
_STUDIO_POINT = "#FFFF00"
_STUDIO_GEOMETRY = "#F2F2F2"
_STUDIO_AUXILIARY = "#AAAAAA"
_STUDIO_ACCENT = "#58B6D5"


_original_scene_init = Scene.__init__
_original_scene_run = Scene.run
_original_window_context = ManimWindow.init_mgl_context


def _studio_window_context(self):
    # Warm reconstruction keeps the same native window/GL context. Creating a
    # new wrapper each time also creates distinct shader-cache keys and leaves
    # the old driver allocations alive indefinitely.
    if getattr(self, "_ctx", None) is None:
        _original_window_context(self)
    self.ctx.gc_mode = "context_gc"
    # Pixel readback may have left an offscreen FBO bound. The next Camera
    # detects the current framebuffer as its window target, so restore it now.
    self.ctx.screen.use()


def _studio_collect_gl_resources(ctx):
    # ModernGL 5.12 destructors enqueue mglo even after explicit release(),
    # which replaces mglo with InvalidObject. Manim routinely releases buffers
    # while rebuilding animated geometry. Skip only that known tombstone;
    # genuine driver/release failures must still propagate.
    from moderngl import InvalidObject
    count = 0
    while ctx.objects:
        resource = ctx.objects.popleft()
        if isinstance(resource, InvalidObject):
            continue
        resource.release()
        count += 1
    return count


def _studio_run_with_resource_collection(self):
    if self.window is not None:
        # run_scenes has now replaced its old scene list and loop variable.
        # Collect cycles only at this reconstruction boundary, on the GL thread.
        # Shared cached programs/textures remain live and are reused.
        gc.collect()
        _studio_collect_gl_resources(self.window.ctx)
        from manimlib.utils.shaders import PROGRAM_UNIFORM_MIRRORS
        PROGRAM_UNIFORM_MIRRORS.clear()
    return _original_scene_run(self)


ManimWindow.init_mgl_context = _studio_window_context
Scene.run = _studio_run_with_resource_collection
_original_update_frame = Scene.update_frame
_original_begin_animations = Scene.begin_animations
_original_play = Scene.play
_original_wait = Scene.wait
_original_progress_animations = Scene.progress_through_animations
_reversible_timeline = runpy.run_path(os.path.join(os.path.dirname(__file__), "reversible_timeline.py"))
_original_mouse_drag = Scene.on_mouse_drag
_original_mouse_motion = Scene.on_mouse_motion
_original_mouse_press = Scene.on_mouse_press
_original_mouse_release = Scene.on_mouse_release
_original_interactive_mouse_drag = InteractiveScene.on_mouse_drag
_original_interactive_mouse_motion = InteractiveScene.on_mouse_motion
_original_selection_highlight = InteractiveScene.update_selection_highlight
_original_selection_rectangle = InteractiveScene.update_selection_rectangle
_original_key_press = Scene.on_key_press
_original_interactive_key_press = InteractiveScene.on_key_press
_original_key_release = Scene.on_key_release
_original_interactive_key_release = InteractiveScene.on_key_release
_original_window_focus = ManimWindow.focus
_MglPygletWindow = ManimWindow.__mro__[1]
_original_mgl_pyglet_init = _MglPygletWindow.__init__

_studio_start_time = max(0.0, float(os.environ.get("MANIM_STUDIO_START_TIME", "0") or 0))
_studio_control_file = os.environ.get("MANIM_STUDIO_CONTROL_FILE", "")
_studio_dependencies_file = os.environ.get("MANIM_STUDIO_DEPENDENCIES_FILE", "")
_studio_dependencies = None
if _studio_dependencies_file:
    try:
        _studio_dependencies = runpy.run_path(os.path.join(os.path.dirname(__file__), "scene_dependencies.py"))["install"](project_root)
    except Exception:
        pass  # Optional metadata must not prevent scene construction.
_studio_control_cache = {}
_studio_control_signature = None
_studio_control_checked_at = 0.0


# The host already supplies the screen geometry. Avoid loading all AppKit
# classes through PyObjC merely to size an offscreen preview window.
if sys.platform == "darwin" and (os.environ.get("MANIM_STUDIO_MAS") == "1" or os.environ.get("STUDIO_EMBEDDED") == "1"):
    from screeninfo import Monitor as _StudioMonitor
    def _embedded_monitor(self, index):
        bounds = json.loads(os.environ.get("MANIM_STUDIO_DISPLAY", "{}"))
        return _StudioMonitor(x=int(bounds.get("x", 0)), y=int(bounds.get("y", 0)),
                              width=int(bounds.get("width", 1920)), height=int(bounds.get("height", 1080)),
                              is_primary=True)
    ManimWindow.get_monitor = _embedded_monitor

_studio_mac_preview = None
if os.environ.get("MANIM_STUDIO_MAC_PREVIEW_FD"):
    PreviewBridge = runpy.run_path(os.path.join(os.path.dirname(__file__), "mac_preview.py"))["PreviewBridge"]
    _studio_mac_preview = PreviewBridge(int(os.environ["MANIM_STUDIO_MAC_PREVIEW_FD"]), os.environ["MANIM_STUDIO_MAC_PREVIEW_SESSION"])


def _studio_mgl_pyglet_init(self, **kwargs):
    # Create the native OpenGL surface hidden. Electron first docks and sizes
    # it, then signals `embedded`; only then do we reveal it. This removes the
    # intermittent one-frame desktop popup during every timeline reconstruction.
    if _studio_control_file and (os.name == "nt" or _studio_mac_preview):
        kwargs["visible"] = False
    return _original_mgl_pyglet_init(self, **kwargs)


_MglPygletWindow.__init__ = _studio_mgl_pyglet_init


def _read_studio_control():
    global _studio_control_cache, _studio_control_signature, _studio_control_checked_at
    if not _studio_control_file:
        return {}
    now = time.perf_counter()
    # Several runtime hooks ask for the same control state during one rendered
    # frame. Avoid repeating both the filesystem stat and JSON parse.
    if now - _studio_control_checked_at < 1 / 240:
        return _studio_control_cache
    _studio_control_checked_at = now
    try:
        stat = os.stat(_studio_control_file)
        signature = (stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size)
        if signature == _studio_control_signature:
            return _studio_control_cache
        with open(_studio_control_file, "r", encoding="utf-8") as handle:
            value = json.load(handle)
        _studio_control_cache = value if isinstance(value, dict) else {}
        _studio_control_signature = signature
        return _studio_control_cache
    except (OSError, ValueError):
        # Atomic host writes can expose a very short replacement window. Keep
        # the last valid state instead of briefly unpausing or clearing tools.
        return _studio_control_cache


def _studio_camera_pose(scene):
    frame = scene.camera.frame
    center = frame.get_center()
    height = float(frame.get_height())
    # Integer truncation could turn a nominal 90° preset into an 89° key.
    # Keep fractional angles for manual rotation as well.
    def number(value):
        value = round(float(value), 5)
        return str(int(value)) if value.is_integer() else str(value)

    parts = [number(v) for v in np.degrees(frame.get_euler_angles())]
    if np.any(np.abs(center) > 1e-7):
        parts.append("center=(" + ", ".join(number(v) for v in center) + ")")
    if abs(height - 8.0) > 1e-7:
        parts.append("height=" + number(height))
    return f"reorient({', '.join(parts)})"


def _studio_handle_camera_request(scene, control=None):
    if control is None:
        control = _read_studio_control()
    request_id = str(control.get("cameraRequest", "") or "")
    if not request_id or request_id == getattr(scene, "_studio_camera_request", ""):
        return
    # A click on an axis may be followed immediately by Add camera.
    # Defer the acknowledgement while the preset is interpolating. A manual
    # drag interrupts the transition and remains immediately recordable.
    if getattr(scene, "_studio_camera_transition", None):
        return
    scene._studio_camera_request = request_id
    print(f"MANIM_STUDIO_CAMERA:{request_id}:{_studio_camera_pose(scene)}", flush=True)


def _studio_matrix_payload(matrix):
    values = np.asarray(matrix, dtype=float).reshape(4, 4).reshape(-1)
    return [round(float(value), 8) for value in values]


def _studio_is_stable_affine(matrix):
    try:
        value = np.asarray(matrix, dtype=float).reshape(4, 4)
    except (TypeError, ValueError):
        return False
    if not np.all(np.isfinite(value)):
        return False
    if not np.allclose(value[3], [0.0, 0.0, 0.0, 1.0], atol=1e-6):
        return False
    return abs(float(np.linalg.det(value[:3, :3]))) > 1e-8


def _studio_affine_between(before, after):
    """Estimate the affine transform applied by a viewport G/R/S operation."""
    if getattr(before, "_studio_billboard_point", False) or getattr(after, "_studio_billboard_point", False):
        # A billboard point rebuilds its vertices every frame so it keeps a
        # constant screen-space circle.  Fitting those camera-facing vertices
        # as an object transform produces huge translations and a singular Z
        # axis.  A geometry point's persistent state is its centre only.
        delta = np.asarray(after.get_center(), dtype=float) - np.asarray(before.get_center(), dtype=float)
        result = np.identity(4)
        result[:3, 3] = delta[:3]
        return result
    before_points = []
    after_points = []
    for left, right in zip(before.get_family(), after.get_family()):
        left_points = np.asarray(left.get_points(), dtype=float)
        right_points = np.asarray(right.get_points(), dtype=float)
        if len(left_points) and left_points.shape == right_points.shape:
            before_points.append(left_points[:, :3])
            after_points.append(right_points[:, :3])
    if not before_points:
        delta = np.asarray(after.get_center(), dtype=float) - np.asarray(before.get_center(), dtype=float)
        result = np.identity(4)
        result[:3, 3] = delta[:3]
        return result
    source = np.vstack(before_points)
    target = np.vstack(after_points)
    design = np.column_stack([source, np.ones(len(source))])
    # Fit displacement around identity rather than the target coordinates
    # directly.  Lines, circles and other planar geometry do not constrain the
    # perpendicular axis; a direct least-squares fit therefore collapses that
    # axis to zero and saves a non-invertible transform.
    coefficients, *_ = np.linalg.lstsq(design, target - source, rcond=None)
    result = np.identity(4)
    result[:3, :3] += coefficients[:3, :].T
    result[:3, 3] = coefficients[3, :]
    return result


def _studio_object_name(scene, mobject):
    registry = getattr(scene, "_studio_object_registry", {})
    for name, candidate in registry.items():
        if candidate is mobject:
            return name
    family_ids = {id(member) for member in mobject.get_family()}
    for name, candidate in registry.items():
        if id(candidate) in family_ids or any(id(member) in family_ids for member in candidate.get_family()):
            return name
    return None


def _studio_record_overlay_changes(scene, originals):
    overlays = getattr(scene, "_studio_object_overlays", {})
    changes = []
    for mobject, original in originals:
        name = _studio_object_name(scene, mobject)
        if not name:
            continue
        delta = _studio_affine_between(original, mobject)
        overlays[name] = delta @ np.asarray(overlays.get(name, np.identity(4)), dtype=float)
        changes.append((name, delta, overlays[name].copy()))
        # Keep a just-finished viewport edit alive until I captures it. The
        # keyframe updater would otherwise overwrite it on the very next draw.
        state = getattr(scene, "_studio_keyframe_states", {}).get(name)
        if state is not None:
            state["last"] = overlays[name].copy()
            state["manual_override"] = True
    return changes


def _studio_emit_base_transform_changes(scene, changes):
    """Persist ordinary viewport edits as the object's global base state.

    Pressing I uses the same transform machinery but deliberately skips this
    event; in that case the renderer records a time-specific keyframe instead.
    """
    for name, delta, matrix in changes or []:
        payload = {
            "name": name,
            "delta": _studio_matrix_payload(delta),
            "matrix": _studio_matrix_payload(matrix),
        }
        encoded = base64.b64encode(json.dumps(payload).encode("utf-8")).decode("ascii")
        print(f"MANIM_STUDIO_BASE_TRANSFORM:{encoded}", flush=True)


def _studio_matrix_to_trs(matrix):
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


def _studio_quaternion_matrix(quaternion):
    w, x, y, z = np.asarray(quaternion, dtype=float)
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])


def _studio_interpolate_affine(left, right, alpha):
    left_position, left_rotation, left_scale = _studio_matrix_to_trs(left)
    right_position, right_rotation, right_scale = _studio_matrix_to_trs(right)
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
    result[:3, :3] = _studio_quaternion_matrix(rotation) @ np.diag((1 - alpha) * left_scale + alpha * right_scale)
    return result


def _studio_keyframe_matrix(keys, scene_time):
    if not keys:
        return np.identity(4)
    ordered = sorted(keys, key=lambda item: float(item.get("time", 0)))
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
            left = np.asarray(previous.get("matrix", np.identity(4)), dtype=float).reshape(4, 4)
            right = np.asarray(current.get("matrix", np.identity(4)), dtype=float).reshape(4, 4)
            return _studio_interpolate_affine(left, right, alpha)
    return np.identity(4)


def _studio_edge_key_location(scene, binding):
    if not isinstance(binding, dict):
        return None
    parent_name = str(binding.get("parentName", binding.get("parent_name", "")) or "")
    parent = getattr(scene, "_studio_object_registry", {}).get(parent_name)
    if parent is None:
        return None
    members = _studio_edge_member_data(parent)
    member_index = int(binding.get("memberIndex", binding.get("member_index", 0)) or 0)
    if member_index < 0 or member_index >= len(members):
        return None
    pairs = members[member_index][2]
    if not pairs:
        return None
    lengths = [float(np.linalg.norm(np.asarray(end) - np.asarray(start))) for start, end in pairs]
    total = float(sum(lengths))
    if total <= 1e-8:
        return None
    edge_index = min(max(0, int(binding.get("edgeIndex", binding.get("edge_index", 0)) or 0)), len(pairs) - 1)
    edge_alpha = float(np.clip(float(binding.get("alpha", 0.0)), 0.0, 1.0))
    distance = float(sum(lengths[:edge_index]) + edge_alpha * lengths[edge_index])
    closed = float(np.linalg.norm(np.asarray(pairs[0][0]) - np.asarray(pairs[-1][1]))) <= 1e-6
    return {"parent": parent_name, "member": member_index, "pairs": pairs, "lengths": lengths, "total": total, "distance": distance, "closed": closed}


def _studio_edge_position_at(location, distance):
    total = float(location["total"])
    distance = float(distance % total) if location["closed"] else float(np.clip(distance, 0.0, total))
    traversed = 0.0
    for (start, end), length in zip(location["pairs"], location["lengths"]):
        if distance <= traversed + length + 1e-8:
            alpha = 0.0 if length <= 1e-8 else np.clip((distance - traversed) / length, 0.0, 1.0)
            return (1.0 - alpha) * np.asarray(start, dtype=float) + alpha * np.asarray(end, dtype=float)
        traversed += length
    return np.asarray(location["pairs"][-1][1], dtype=float)


def _studio_edge_keyframe_position(scene, keys, scene_time):
    ordered = sorted(keys, key=lambda item: float(item.get("time", 0)))
    if not ordered:
        return None
    first = ordered[0]
    if scene_time <= float(first.get("time", 0)):
        location = _studio_edge_key_location(scene, first.get("edgeBinding"))
        return _studio_edge_position_at(location, location["distance"]) if location is not None else None
    last = ordered[-1]
    if scene_time >= float(last.get("time", 0)):
        location = _studio_edge_key_location(scene, last.get("edgeBinding"))
        return _studio_edge_position_at(location, location["distance"]) if location is not None else None
    for previous, current in zip(ordered, ordered[1:]):
        start_time = float(previous.get("time", 0))
        end_time = float(current.get("time", start_time))
        if scene_time > end_time:
            continue
        if str(current.get("motionPath", "linear")) != "edge":
            return None
        left = _studio_edge_key_location(scene, previous.get("edgeBinding"))
        right = _studio_edge_key_location(scene, current.get("edgeBinding"))
        if left is None or right is None or left["parent"] != right["parent"] or left["member"] != right["member"]:
            return None
        alpha = float(np.clip((scene_time - start_time) / max(1e-6, end_time - start_time), 0.0, 1.0))
        if str(current.get("transition", "smooth")) == "instant":
            alpha = 0.0 if scene_time < end_time - 1e-8 else 1.0
        else:
            alpha = alpha * alpha * (3.0 - 2.0 * alpha)
        start_distance = left["distance"]
        end_distance = right["distance"]
        if not left["closed"]:
            delta = end_distance - start_distance
        else:
            forward = (end_distance - start_distance) % left["total"]
            backward = -((start_distance - end_distance) % left["total"])
            direction = str(current.get("edgeDirection", "shortest"))
            if direction == "clockwise":
                delta = backward
            elif direction == "counterclockwise":
                delta = forward
            else:
                delta = forward if abs(forward) <= abs(backward) else backward
        return _studio_edge_position_at(left, start_distance + alpha * delta)
    return None


def _studio_keyframe_visibility(keys, scene_time):
    visible = None
    for key in sorted(keys, key=lambda item: float(item.get("time", 0))):
        if float(key.get("time", 0)) > scene_time + 1e-8:
            break
        if "visible" in key:
            visible = bool(key.get("visible"))
    return visible


def _studio_apply_affine(mobject, matrix):
    matrix = np.asarray(matrix, dtype=float).reshape(4, 4)
    mobject.apply_matrix(matrix[:3, :3], about_point=np.zeros(3))
    mobject.shift(matrix[:3, 3])


def _studio_attach_object_keyframe_updater(scene, name, value):
    if name in scene._studio_keyframe_updaters or not scene._studio_object_keyframes.get(name, []):
        return
    state = {
        "last": np.asarray(scene._studio_object_overlays.get(name, np.identity(4)), dtype=float).copy(),
        "manual_override": False,
        "suspended_constraint_updaters": [],
        "base_center": np.asarray(value.get_center(), dtype=float).copy(),
    }

    # A point constrained to an edge normally has an updater which writes its
    # position every frame. Once that point owns a transform track, the track
    # is the authoritative position; leaving the constraint updater active
    # makes the point reach its keyframe and immediately snap back.
    if isinstance(getattr(value, "studio_edge_binding", None), dict):
        for updater in list(value.get_updaters()):
            updater_name = str(getattr(updater, "__name__", ""))
            if updater is _studio_follow_bound_point or (updater_name.startswith("studio_") and updater_name.endswith("_follow")):
                value.remove_updater(updater)
                state["suspended_constraint_updaters"].append(updater)

    scene._studio_keyframe_states[name] = state
    # Keep registration at scene level. ManimGL suspends mobject updaters while
    # FadeIn/Rotate/etc. animate that object, which made keyframes work only
    # after clicking a diamond. Scene-level evaluation runs after animation
    # interpolation and therefore remains active throughout playback.
    scene._studio_keyframe_updaters[name] = True


def _studio_detach_object_keyframe_updater(scene, name, value):
    """Return an object to its construction constraint after its last key is removed."""
    state = scene._studio_keyframe_states.pop(name, None)
    scene._studio_keyframe_updaters.pop(name, None)
    if state is None or value is None:
        return
    current = list(value.get_updaters())
    for updater in state.get("suspended_constraint_updaters", []):
        if updater not in current:
            value.add_updater(updater)


def _studio_evaluate_object_keyframes(scene, target_time=None):
    target_time = float(scene.time if target_time is None else target_time)
    active = getattr(scene, "_studio_animating_keyed_names", set())
    for name, state in getattr(scene, "_studio_keyframe_states", {}).items():
        if state.get("manual_override", False):
            continue
        value = scene._studio_object_registry.get(name)
        keys = scene._studio_object_keyframes.get(name, [])
        if value is None or not keys:
            continue
        desired = _studio_keyframe_matrix(keys, target_time)
        edge_position = _studio_edge_keyframe_position(scene, keys, target_time)
        if edge_position is not None:
            desired = np.asarray(desired, dtype=float).copy()
            desired[:3, 3] = np.asarray(edge_position, dtype=float) - np.asarray(state["base_center"], dtype=float)
        if name in active:
            # Animation.interpolate rebuilt the object from its clean starting
            # state for this frame, so compose the full keyframed transform.
            if abs(float(state.get("active_time", -1e30)) - target_time) <= 1e-8:
                continue
            delta = desired
            state["active_time"] = target_time
        else:
            try:
                delta = desired @ np.linalg.inv(state["last"])
            except np.linalg.LinAlgError:
                delta = desired
        _studio_apply_affine(value, delta)
        state["last"] = desired
        scene._studio_object_overlays[name] = desired.copy()
    _studio_refresh_geometry_dependencies(scene)
    # Dependency updaters often rebuild their drawable with ``become``. Apply
    # time-specific visibility afterwards so a keyed line/polygon cannot flash
    # back into view merely because one of its defining points moved.
    for name, state in getattr(scene, "_studio_keyframe_states", {}).items():
        value = scene._studio_object_registry.get(name)
        keys = scene._studio_object_keyframes.get(name, [])
        if value is None or not keys or state.get("manual_override", False):
            continue
        timeline_visible = _studio_keyframe_visibility(keys, target_time)
        if timeline_visible is None:
            continue
        value._studio_timeline_visible = timeline_visible
        value.set_opacity(1.0 if timeline_visible else 0.0)
        if not timeline_visible and value in getattr(scene, "selection", []):
            scene.clear_selection()


def _studio_refresh_geometry_dependencies(scene, passes=3):
    """Refresh constructed geometry after point tracks, even during animations.

    ManimGL may suspend a line/polygon updater while FadeIn or another
    animation owns that object. Calling only the dependency updater explicitly
    keeps constructions attached to their defining points. A few bounded
    passes also propagate chains such as keyed point -> rectangle -> point on
    rectangle -> another line.
    """
    registry = getattr(scene, "_studio_object_registry", {})
    forced_names = getattr(scene, "_studio_animated_dependency_names", set())
    connections = [
        (name, value) for name, value in registry.items()
        if isinstance(getattr(value, "studio_connection", None), dict)
    ]
    if not connections:
        return
    for _pass in range(max(1, min(int(passes), 8))):
        changed = False
        for name, value in connections:
            updater = getattr(value, "_studio_dependency_updater", None)
            if not callable(updater):
                continue
            before = getattr(value, "_studio_connection_signature", None)
            # FadeIn/FadeOut/Transform rebuild their mobject from a clean copy
            # before every rendered frame. The defining points may be unchanged
            # at that instant, so the normal signature cache would incorrectly
            # leave the freshly reset line at its old position. Animated
            # dependencies must be reconstructed unconditionally before draw.
            if name in forced_names and _pass == 0:
                value._studio_connection_signature = None
            updater(value)
            changed = changed or before != getattr(value, "_studio_connection_signature", None)
        if not changed:
            break


def _studio_begin_keyframed_animations(scene, animations):
    animated_ids = {
        id(member)
        for animation in animations
        for member in animation.mobject.get_family()
    }
    active = {
        name
        for name, value in scene._studio_object_registry.items()
        if scene._studio_object_keyframes.get(name, [])
        and any(id(member) in animated_ids for member in value.get_family())
    }
    scene._studio_animated_dependency_names = {
        name
        for name, value in scene._studio_object_registry.items()
        if isinstance(getattr(value, "studio_connection", None), dict)
        and any(id(member) in animated_ids for member in value.get_family())
    }
    for name in active:
        state = scene._studio_keyframe_states.get(name)
        value = scene._studio_object_registry.get(name)
        if state is None or value is None or state.get("manual_override", False):
            continue
        try:
            _studio_apply_affine(value, np.linalg.inv(state["last"]))
        except np.linalg.LinAlgError:
            pass
        state["last"] = np.identity(4)
        state["active_time"] = -1e30
        scene._studio_object_overlays[name] = np.identity(4)
    scene._studio_animating_keyed_names = active
    return active


def _studio_finish_keyframed_animations(scene, active, target_time=None):
    """Reapply the persistent transform after Manim finishes an animation.

    ``finish_animations`` performs its final interpolation from the animation's
    clean starting object, which removes the keyframe overlay applied during
    the preceding frames. Reset our bookkeeping and compose that overlay once
    more before entering the following wait/pause section.
    """
    scene._studio_animating_keyed_names = set(active)
    for name in active:
        state = scene._studio_keyframe_states.get(name)
        if state is None or state.get("manual_override", False):
            continue
        state["last"] = np.identity(4)
        state["active_time"] = -1e30
        scene._studio_object_overlays[name] = np.identity(4)
    _studio_evaluate_object_keyframes(scene, scene.time if target_time is None else target_time)
    scene._studio_animating_keyed_names = set()
    scene._studio_animated_dependency_names = set()


def _studio_invalidate_active_keyframe_samples(scene):
    """Mark active overlays dirty after animation interpolation rebuilt them."""
    for name in getattr(scene, "_studio_animating_keyed_names", set()):
        state = getattr(scene, "_studio_keyframe_states", {}).get(name)
        if state is not None:
            state["active_time"] = -1e30


def _studio_apply_visual_style(name, mobject):
    """Apply the Studio presentation palette to managed geometry, including old projects."""
    binding = getattr(mobject, "studio_edge_binding", None)
    connection = getattr(mobject, "studio_connection", None)
    managed = str(name).startswith("annotation_") or isinstance(binding, dict) or isinstance(connection, dict)
    if not managed:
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
        lower_name = str(name).lower()
        if isinstance(value, VMobject) and any(token in lower_name for token in ("line", "segment", "polyline", "circle", "polygon", "square", "rectangle", "arrow", "dashed")):
            value.set_stroke(_STUDIO_GEOMETRY, width=2.5)

    apply_style(mobject)
    if isinstance(connection, dict) and not getattr(mobject, "_studio_visual_style_updater", False):
        mobject.add_updater(apply_style)
        mobject._studio_visual_style_updater = True


def _studio_register_scene_locals(scene):
    """Associate scene variable names with mobjects for persistent keyframes."""
    frame = inspect.currentframe()
    caller = frame.f_back.f_back if frame and frame.f_back else None
    if caller is None:
        return
    registry = scene._studio_object_registry
    # Timed helpers call play/wait inside construct: retain the outer named
    # objects as well as helper-local objects so first-frame selection works.
    scope = dict(caller.f_locals)
    outer = caller
    while outer is not None:
        if outer.f_locals.get("self") is scene and outer.f_code.co_name == "construct":
            scope = dict(outer.f_locals)
            break
        outer = outer.f_back
    for name, value in scope.items():
        if name.startswith("studio_") or name == "self" or not isinstance(value, Mobject):
            continue
        previous = registry.get(name)
        if previous is not value:
            if previous is not None:
                _studio_detach_object_keyframe_updater(scene, name, previous)
                scene._studio_applied_base_transforms.discard(name)
                scene._studio_object_overlays.pop(name, None)
            registry[name] = value
            base_matrix = np.identity(4)
            # Once an object has time-specific keys, those matrices are the
            # complete transform track. Otherwise apply the saved base state
            # directly so an ordinary edit affects the whole animation.
            if name not in scene._studio_applied_base_transforms and not scene._studio_object_keyframes.get(name, []):
                matrix = scene._studio_base_transforms.get(name)
                if isinstance(matrix, list) and len(matrix) == 16:
                    try:
                        _studio_apply_affine(value, matrix)
                        base_matrix = np.asarray(matrix, dtype=float).reshape(4, 4)
                    except (TypeError, ValueError, np.linalg.LinAlgError):
                        pass
                scene._studio_applied_base_transforms.add(name)
            scene._studio_object_overlays.setdefault(name, base_matrix)
        if getattr(value, "studio_internal_vertex", False):
            value.set_opacity(0.0)
            value.ggb_visible = False
            for member in value.get_family():
                if member not in scene.unselectables:
                    scene.unselectables.append(member)
        connection = getattr(value, "studio_connection", None)
        if isinstance(connection, dict) and not callable(getattr(value, "_studio_dependency_updater", None)):
            expected = f"studio_{name}_follow"
            dependency_updater = next((updater for updater in value.get_updaters() if getattr(updater, "__name__", "") == expected), None)
            if dependency_updater is not None:
                value._studio_dependency_updater = dependency_updater
        if isinstance(getattr(value, "studio_edge_binding", None), dict) or str(getattr(value, "ggb_type", "")).lower() in {"point", "point3d"}:
            _studio_attach_billboard_point(scene, value)
        _studio_apply_visual_style(name, value)
        _studio_attach_object_keyframe_updater(scene, name, value)


def _studio_handle_inspector_position(scene, control):
    request = control.get("inspectorPosition") or {}
    if not isinstance(request, dict) or not request.get("id") or request["id"] == getattr(scene, "_studio_inspector_request", None):
        return
    scene._studio_inspector_request = request["id"]
    name = request.get("target")
    mob = getattr(scene, "_studio_object_registry", {}).get(name)
    if mob is None:
        return
    values = np.array([request.get("x"), request.get("y"), request.get("originX"), request.get("originY")], dtype=float)
    if not np.isfinite(values).all():
        return
    gesture = request.get("gesture")
    previous = getattr(scene, "_studio_inspector_position", {})
    old = previous.get("offset", np.zeros(3)) if previous.get("gesture") == gesture and previous.get("target") == name else np.zeros(3)
    offset = np.array([values[0]-values[2], values[1]-values[3], 0.0])
    mob.shift(offset-old)
    scene._studio_inspector_position = {"gesture": gesture, "target": name, "offset": offset}
    state = getattr(scene, "_studio_keyframe_states", {}).get(name)
    if state is not None:
        state["manual_override"] = True


def _studio_handle_object_transform_request(scene, control=None):
    if control is None:
        control = _read_studio_control()
    request = control.get("objectTransformRequest") or {}
    request_id = str(request.get("id", "") or "") if isinstance(request, dict) else ""
    if not request_id or request_id == getattr(scene, "_studio_object_transform_request", ""):
        return
    scene._studio_object_transform_request = request_id
    requested_name = str(request.get("target", "") or "")
    selected = list(getattr(scene, "selection", []))
    selected_name = _studio_object_name(scene, selected[0]) if selected else None
    name = requested_name if requested_name in scene._studio_object_registry else selected_name
    if not name:
        print(f"MANIM_STUDIO_OBJECT_TRANSFORM:{request_id}:ERROR", flush=True)
        return
    matrix = scene._studio_object_overlays.get(name, np.identity(4))
    result = {"name": name, "matrix": _studio_matrix_payload(matrix), "center": scene._studio_object_registry[name].get_center().tolist()}
    binding = getattr(scene._studio_object_registry.get(name), "studio_edge_binding", None)
    if isinstance(binding, dict) and str(binding.get("parent_name", "") or ""):
        result["edgeBinding"] = {
            "parentName": str(binding.get("parent_name", "") or ""),
            "memberIndex": int(binding.get("member_index", 0)),
            "edgeIndex": int(binding.get("edge_index", 0)),
            "alpha": float(binding.get("alpha", 0.0)),
        }
    payload = base64.b64encode(json.dumps(result).encode("utf-8")).decode("ascii")
    print(f"MANIM_STUDIO_OBJECT_TRANSFORM:{request_id}:{payload}", flush=True)


def _studio_emit_camera_orientation(scene, force=False):
    now = time.perf_counter()
    if not force and now - getattr(scene, "_studio_last_camera_emit", 0.0) < 1 / 30:
        return
    scene._studio_last_camera_emit = now
    matrix = scene.camera.frame.get_inverse_camera_rotation_matrix().reshape(-1)
    values = ",".join(f"{float(value):.6f}" for value in matrix)
    if not force and values == getattr(scene, "_studio_last_camera_payload", None):
        return
    scene._studio_last_camera_payload = values
    print(f"MANIM_STUDIO_ORIENTATION:{values}", flush=True)


def _studio_native_cursor_state(scene):
    """Read the cursor from the embedded Win32 child even when it lacks focus.

    Keyboard shortcuts are handled by Electron and forwarded through the live
    control file.  During that focus hand-off Windows can stop delivering
    WM_MOUSEMOVE to pyglet, leaving Blender-style G/R/S operations frozen at
    their launch point.  Polling the child client coordinates is deterministic
    and uses the same pixel conversion as pyglet's own mouse event path.
    """
    if os.name != "nt" or not getattr(scene, "window", None):
        return None
    try:
        native = getattr(scene.window, "_window", None)
        hwnd = getattr(native, "_view_hwnd", None) or getattr(native, "_hwnd", None)
        if not hwnd:
            return None
        cursor = wintypes.POINT()
        if not ctypes.windll.user32.GetCursorPos(ctypes.byref(cursor)):
            return None
        if not ctypes.windll.user32.ScreenToClient(hwnd, ctypes.byref(cursor)):
            return None
        client = wintypes.RECT()
        if ctypes.windll.user32.GetClientRect(hwnd, ctypes.byref(client)):
            width = max(1, int(client.right - client.left))
            height = max(1, int(client.bottom - client.top))
        else:
            width = max(1, int(getattr(native, "_width", scene.window.size[0])))
            height = max(1, int(getattr(native, "_height", scene.window.size[1])))
        if cursor.x < 0 or cursor.y < 0 or cursor.x >= width or cursor.y >= height:
            return None
        mouse_scale = max(1e-8, float(getattr(native, "_mouse_scale", 1.0)))
        pixel_x = float(cursor.x) / mouse_scale
        pixel_y = float(height - cursor.y) / mouse_scale
        point = scene.window.pixel_coords_to_space_coords(pixel_x, pixel_y)
        return {
            "point": point,
            "pixel": (int(cursor.x), int(cursor.y)),
            "client_size": (width, height),
        }
    except Exception:
        return None


def _studio_native_modal_cursor(scene):
    state = _studio_native_cursor_state(scene)
    if state is None:
        return None
    return state["point"], state["pixel"]


def _studio_poll_modal_cursor(scene):
    transform = getattr(scene, "_studio_modal_transform", None)
    if not transform:
        return False
    sample = _studio_native_modal_cursor(scene)
    if sample is None:
        return False
    point, pixel = sample
    if pixel == transform.get("native_cursor_pixel"):
        return False
    transform["native_cursor_pixel"] = pixel
    return _studio_update_modal_transform(scene, point)


def _studio_native_left_button_down():
    if os.name != "nt":
        return None
    try:
        return bool(ctypes.windll.user32.GetAsyncKeyState(0x01) & 0x8000)
    except Exception:
        return None


def _studio_poll_point_drag_cursor(scene):
    """Drive point dragging from the latest cursor once per rendered frame.

    WM_MOUSEMOVE is allowed to queue, especially while the OpenGL preview is
    busy. Consuming those messages in order produces the apparent momentum
    seen after reversing direction. The rendered point must instead sample the
    current physical cursor directly, just like GeoGebra does.
    """
    drag = getattr(scene, "_studio_point_drag", None)
    if not drag:
        return False
    left_down = _studio_native_left_button_down()
    if left_down is True:
        drag["native_button_seen_down"] = True
    elif left_down is False and drag.get("native_button_seen_down", False):
        return _studio_finish_point_drag(scene, commit=True)
    sample = _studio_native_modal_cursor(scene)
    if sample is None:
        return False
    point, pixel = sample
    if pixel == drag.get("native_cursor_pixel"):
        return False
    drag["native_cursor_pixel"] = pixel
    return _studio_update_point_drag(scene, point, d_point=None)


def _studio_editor_interaction_enabled(scene, control=None):
    """Editor picking belongs to the paused viewport, never live playback."""
    if not _studio_control_file:
        return True
    if control is None:
        control = _read_studio_control()
    return bool(control.get("paused", False))


def _studio_clear_editor_hover(scene):
    """Remove transient editor-only overlays without changing selection."""
    if getattr(scene, "_studio_placement_preview", None) is not None:
        _studio_remove_placement_preview(scene)
    if getattr(scene, "_studio_path_preview", None) is not None:
        _studio_remove_path_preview(scene)
    _studio_remove_point_hover(scene)
    if getattr(scene, "_studio_gizmo", None) is not None:
        _studio_remove_gizmo(scene)
    scene._studio_gizmo_hover = None
    scene._studio_hover_cursor_pixel = None


def _studio_selection_rectangle(scene, rect):
    _original_selection_rectangle(scene, rect)
    # Keep the original rectangle for picking; only its presentation is dashed.
    points = rect.get_points()
    previous = getattr(rect, "_studio_dash_points", None)
    if previous is not None and np.array_equal(points, previous):
        return rect
    rect._studio_dash_points = points.copy()
    rect.set_submobjects([])
    rect.set_stroke(opacity=0, recurse=False)
    outline = VMobject().set_points(points.copy()).set_stroke("#58B6D5", 2).set_fill(opacity=0)
    length = outline.get_arc_length()
    if length > 1e-4 and np.isfinite(length):
        dashes = VGroup()
        for a, b in zip(points[::2][:-1], points[::2][1:]):
            count = max(1, min(64, int(np.linalg.norm(b-a) / .12)))
            for i in range(count):
                dashes.add(Line(a+(b-a)*i/count, a+(b-a)*(i+.55)/count,
                                stroke_color="#58B6D5", stroke_width=2))
        dashes.fix_in_frame()
        rect.add(dashes)
    return rect


def _studio_selection_highlight(scene, highlight):
    # Selection is presentation state: playback must not hide it or draw the
    # original solid object outline underneath our dashed bounds.
    highlight.tracked_mobjects = list(scene.selection)
    _studio_update_selection_box(scene, highlight)


def _studio_update_selection_box(scene, highlight):
    box = getattr(highlight, "_studio_focus_box", None)
    highlight.set_submobjects([])
    points = []
    for mob in scene.selection:
        bounds = mob.get_bounding_box()
        for x in (bounds[0][0], bounds[2][0]):
            for y in (bounds[0][1], bounds[2][1]):
                for z in (bounds[0][2], bounds[2][2]):
                    p = np.array([x, y, z])
                    points.append(p if mob.is_fixed_in_frame() else _studio_project_world_to_fixed(scene, p))
    if points:
        points = np.asarray(points)
        lo, hi = points.min(axis=0), points.max(axis=0)
        if np.all(np.isfinite(points)):
            if box is None:
                box = VGroup().fix_in_frame()
                highlight._studio_focus_box = box
            lo[:2] -= .06
            hi[:2] += .06
            corners = [np.array([lo[0],lo[1],0]), np.array([hi[0],lo[1],0]),
                       np.array([hi[0],hi[1],0]), np.array([lo[0],hi[1],0])]
            segments = []
            for a,b in zip(corners, corners[1:]+corners[:1]):
                count = max(1,min(64,int(np.linalg.norm(b-a)/.12)))
                segments.extend((a+(b-a)*i/count,a+(b-a)*(i+.55)/count) for i in range(count))
            if len(box.submobjects) != len(segments):
                box.set_submobjects([Line(a,b,stroke_color="#58B6D5",stroke_width=2).fix_in_frame() for a,b in segments])
            else:
                for line,(a,b) in zip(box.submobjects,segments):
                    line.put_start_and_end_on(a,b)
            highlight.add(box)



def _studio_poll_hover_cursor(scene, control=None):
    """Keep passive geometry hover alive while the embedded child lacks focus."""
    if not _studio_editor_interaction_enabled(scene, control):
        _studio_clear_editor_hover(scene)
        return False
    mode = getattr(scene, "_studio_interaction_mode", "view")
    placement_active = getattr(scene, "_studio_placement_kind", None) == "point"
    if mode not in {"select", "point", "point_on_object", "segment", "line", "dashed", "arrow", "polygon", "circle", "polyline", "square", "rectangle", "edge"} and not placement_active:
        if getattr(scene, "_studio_placement_preview", None) is not None:
            _studio_remove_placement_preview(scene)
        _studio_remove_point_hover(scene)
        scene._studio_hover_cursor_pixel = None
        return False
    sample = _studio_native_modal_cursor(scene)
    if sample is None:
        if getattr(scene, "_studio_placement_preview", None) is not None:
            _studio_remove_placement_preview(scene)
        _studio_remove_point_hover(scene)
        scene._studio_hover_cursor_pixel = None
        return False
    point, pixel = sample
    now = time.perf_counter()
    previous_pixel = getattr(scene, "_studio_hover_cursor_pixel", None)
    previous_update = float(getattr(scene, "_studio_hover_cursor_update", 0.0))
    if pixel == previous_pixel and now - previous_update < 1 / 30:
        return False
    scene._studio_hover_cursor_pixel = pixel
    scene._studio_hover_cursor_update = now
    scene.mouse_point.move_to(point)
    path_modes = {"segment", "line", "dashed", "arrow", "polygon", "circle", "polyline", "square", "rectangle"}
    if mode in {"select", "point", "point_on_object", *path_modes}:
        point_hovered = _studio_update_point_hover(scene, point)
        if point_hovered:
            _studio_remove_placement_preview(scene)
            if mode in {"point", "point_on_object"}:
                return True
    else:
        _studio_remove_point_hover(scene)
    if mode in {"segment", "line", "dashed", "arrow", "polygon", "circle", "polyline", "square", "rectangle"}:
        if not point_hovered:
            _studio_update_placement_preview(scene, point)
        return _studio_update_path_preview(scene, point)
    return _studio_update_placement_preview(scene, point)


def _studio_sync_host_control(scene, control=None):
    if control is None:
        control = _read_studio_control()
    if _studio_mac_preview:
        _studio_mac_preview.apply_input(scene, control)
    show_request = control.get("showWindow")
    if show_request and not os.getenv("STUDIO_EMBEDDED") and show_request != getattr(scene, "_studio_show_window", None):
        scene._studio_show_window = show_request
        if scene.window is not None:
            scene.window._window.set_visible(True)
            scene.window._window.activate()
    character_target = control.get("characterTarget") or {}
    character_target_id = str(character_target.get("id", "") or "") if isinstance(character_target, dict) else ""
    if character_target_id and character_target_id != getattr(scene, "_studio_character_target_request", ""):
        scene._studio_character_target_request = character_target_id
        scene._studio_character_target = dict(character_target)
    visibility = control.get("objectVisibility") or {}
    visibility_id = str(visibility.get("id", "") or "") if isinstance(visibility, dict) else ""
    if visibility_id and visibility_id != getattr(scene, "_studio_object_visibility_request", ""):
        scene._studio_object_visibility_request = visibility_id
        name = str(visibility.get("name", "") or "")
        visible = bool(visibility.get("visible", True))
        mobject = scene._studio_object_registry.get(name)
        if mobject is not None:
            mobject.ggb_visibility_override = visible
            construction = getattr(mobject, "ggb_construction", None)
            if construction is not None:
                construction._style(name, mobject)
            else:
                mobject.ggb_visible = visible
                mobject.set_opacity(1.0 if visible else 0.0)
            for label in (getattr(mobject, "ggb_label_mobject", None), getattr(mobject, "studio_label_mobject", None)):
                if label is not None:
                    label.set_opacity(1.0 if getattr(mobject, "ggb_visible", visible) else 0.0)
            if not visible and mobject in getattr(scene, "selection", []):
                scene.clear_selection()
                _studio_update_gizmo(scene, force=True)
    selection_choice = control.get("selectionChoice") or {}
    selection_choice_id = str(selection_choice.get("id", "") or "") if isinstance(selection_choice, dict) else ""
    if selection_choice_id and selection_choice_id != getattr(scene, "_studio_selection_choice_request", ""):
        selected = scene._studio_object_registry.get(str(selection_choice.get("name", "") or ""))
        if selection_choice.get("onlyVisible"):
            scene._studio_selection_choice_request = selection_choice_id
            active = {id(member) for root in scene.mobjects for member in root.get_family()
                      if root is not getattr(scene, "selection_highlight", None) and root is not getattr(scene, "_studio_program_selection", None)}
            visible = selected is not None and bool(getattr(selected, "ggb_visible", True)) and any(
                id(member) in active and member.has_points() and (
                    not isinstance(member, VMobject) or
                    np.max(member.get_fill_opacity()) > .001 or
                    (np.max(member.get_stroke_opacity()) > .001 and np.max(member.get_stroke_width()) > 0))
                for member in selected.get_family())
            if visible:
                _studio_select_picked(scene, selected)
            if _studio_control_file:
                with open(_studio_control_file + '.selection.json', 'w', encoding='utf8') as reply:
                    json.dump({'id':selection_choice_id,'visible':bool(visible)}, reply)
            selected = None  # Query already selected, or must leave selection unchanged.
        if selected is not None and float(scene.time) + .01 >= float(selection_choice.get("time", 0)) and bool(getattr(selected, "ggb_visible", True)):
            scene._studio_selection_choice_request = selection_choice_id
            additive = bool(selection_choice.get("additive", False))
            _studio_select_picked(scene, selected, additive=additive, toggle=additive)
            _studio_update_gizmo(scene, force=True)
    overlay = getattr(scene, "_studio_program_selection", None)
    if overlay is not None:
        _studio_update_selection_box(scene, overlay)
    keyframe_update = control.get("objectKeyframes") or {}
    keyframe_update_id = str(keyframe_update.get("id", "") or "") if isinstance(keyframe_update, dict) else ""
    if keyframe_update_id and keyframe_update_id != getattr(scene, "_studio_object_keyframes_request", ""):
        scene._studio_object_keyframes_request = keyframe_update_id
        objects = keyframe_update.get("objects", {})
        scene._studio_object_keyframes = objects if isinstance(objects, dict) else {}
        for name in list(scene._studio_keyframe_states):
            if not scene._studio_object_keyframes.get(name, []):
                _studio_detach_object_keyframe_updater(scene, name, scene._studio_object_registry.get(name))
        for name, value in scene._studio_object_registry.items():
            _studio_attach_object_keyframe_updater(scene, name, value)
            state = scene._studio_keyframe_states.get(name)
            if state is not None:
                # The object is already at the matrix that was just captured.
                # Resume evaluation from there without rebuilding the scene.
                state["last"] = np.asarray(scene._studio_object_overlays.get(name, np.identity(4)), dtype=float).copy()
                state["manual_override"] = False
    mode = str(control.get("interactionMode", "view") or "view")
    if mode in {"view", "select", "annotate", "point", "point_on_object", "segment", "line", "dashed", "arrow", "polygon", "circle", "polyline", "square", "rectangle", "edge", "move", "rotate", "scale"}:
        previous_mode = getattr(scene, "_studio_interaction_mode", "view")
        mode_request = str(control.get("interactionModeRequest", "") or "")
        fresh_mode_request = bool(mode_request and mode_request != getattr(scene, "_studio_interaction_mode_request", ""))
        if fresh_mode_request:
            scene._studio_interaction_mode_request = mode_request
        scene._studio_interaction_mode = mode
        if (previous_mode != mode or fresh_mode_request) and isinstance(scene, InteractiveScene):
            # Toolbar tools are persistent Blender-style tools.  They only
            # reveal a gizmo; they must never start a keyboard modal operation.
            if getattr(scene, "_studio_modal_transform", None):
                _studio_finish_modal_transform(scene, commit=False)
            if getattr(scene, "_studio_transform_drag", None):
                _studio_finish_gizmo_drag(scene, commit=False)
            if getattr(scene, "_studio_point_drag", None):
                _studio_finish_point_drag(scene, commit=False)
            if getattr(scene, "_studio_edge_drag", None):
                _studio_finish_edge_drag(scene, commit=False)
            scene._studio_gizmo_hover = None
            if previous_mode == "edge" and mode != "edge":
                scene._studio_selected_edge_snap = None
            if previous_mode in {"segment", "line", "dashed", "arrow", "polygon", "circle", "polyline", "square", "rectangle"} or mode in {"segment", "line", "dashed", "arrow", "polygon", "circle", "polyline", "square", "rectangle"}:
                _studio_cancel_path(scene)
            _studio_update_gizmo(scene, force=True)
            _studio_remove_placement_preview(scene)
            _studio_remove_point_hover(scene)
    modal_request = control.get("modalTransform") or {}
    request_id = str(modal_request.get("id", "") or "") if isinstance(modal_request, dict) else ""
    if request_id and request_id != getattr(scene, "_studio_modal_transform_request", ""):
        scene._studio_modal_transform_request = request_id
        _studio_begin_modal_transform(scene, str(modal_request.get("mode", "") or ""))
    shortcuts = control.get("interactionShortcuts")
    if isinstance(shortcuts, dict):
        scene._studio_interaction_shortcuts = {
            key: str(value).upper().replace(" ", "")
            for key, value in shortcuts.items()
            if key in {"view", "select", "move", "rotate", "scale"}
        }
    point_label = control.get("pointLabel") or {}
    point_label_id = str(point_label.get("id", "") or "") if isinstance(point_label, dict) else ""
    if point_label_id and point_label_id != getattr(scene, "_studio_point_label_request", ""):
        scene._studio_point_label_request = point_label_id
        _studio_set_live_point_label(scene, point_label.get("name"), point_label.get("text"), bool(point_label.get("visible")))
    placement = control.get("placement")
    placement_id = str(placement.get("id", "") or "") if isinstance(placement, dict) else ""
    if placement_id and placement_id != getattr(scene, "_studio_placement_request", ""):
        scene._studio_placement_request = placement_id
        scene._studio_placement_kind = str(placement.get("kind", "point") or "point")
        _studio_remove_placement_preview(scene)
    elif not placement_id and getattr(scene, "_studio_placement_kind", None):
        scene._studio_placement_kind = None
        _studio_remove_placement_preview(scene)
    undo_request = str(control.get("transformUndoRequest", "") or "")
    if undo_request and undo_request != getattr(scene, "_studio_transform_undo_request", ""):
        scene._studio_transform_undo_request = undo_request
        if not getattr(scene, "_studio_modal_transform", None):
            _studio_undo_live_action(scene)
    redo_request = str(control.get("transformRedoRequest", "") or "")
    if redo_request and redo_request != getattr(scene, "_studio_transform_redo_request", ""):
        scene._studio_transform_redo_request = redo_request
        if not getattr(scene, "_studio_modal_transform", None):
            _studio_redo_live_action(scene)
    reset_request = str(control.get("resetSelectedPositionRequest", "") or "")
    if reset_request and reset_request != getattr(scene, "_studio_reset_position_request", ""):
        scene._studio_reset_position_request = reset_request
        _studio_reset_selected_position(scene)
    _studio_handle_object_transform_request(scene, control)
    _studio_handle_inspector_position(scene, control)
    if control.get("embedded", False) and not getattr(scene, "_studio_embedded_visible", False):
        scene._studio_embedded_visible = True
        try:
            scene.window.visible = not bool(_studio_mac_preview)
        except Exception:
            pass
    view = control.get("cameraView") or {}
    request_id = str(view.get("id", "") or "") if isinstance(view, dict) else ""
    if request_id and request_id != getattr(scene, "_studio_camera_view_request", ""):
        pose = view.get("pose") or []
        frame = scene.camera.frame
        start_frame = frame.copy()
        target_frame = frame.copy()
        if view.get("center", False):
            target_frame.move_to(np.zeros(3))
            scene._studio_camera_view_request = request_id
        elif isinstance(pose, list) and len(pose) >= 3:
            target_frame.reorient(float(pose[0]), float(pose[1]), float(pose[2]))
            scene._studio_camera_view_request = request_id
        else:
            target_frame = None
        if target_frame is not None:
            # Quaternion signs describe the same orientation, but interpolating
            # opposite signs takes the long path (and may briefly collapse to
            # zero). Keep both endpoints in the same hemisphere so the camera
            # always takes Blender's short, natural route.
            start_quat = np.array(start_frame.uniforms["orientation"], dtype=float)
            target_quat = np.array(target_frame.uniforms["orientation"], dtype=float)
            if float(np.dot(start_quat, target_quat)) < 0:
                target_frame.uniforms["orientation"][:] = -target_quat
            try:
                duration = float(view.get("duration", 0.2) or 0.2)
            except (TypeError, ValueError):
                duration = 0.2
            getattr(scene, "_studio_redo_actions", []).clear()
            scene._studio_undo_actions.append(("camera", start_frame.copy()))
            scene._studio_transform_undo_count = getattr(scene, "_studio_transform_undo_count", 0) + 1
            print(f"MANIM_STUDIO_TRANSFORM_HISTORY:{scene._studio_transform_undo_count}", flush=True)
            scene._studio_camera_transition = {
                "start": start_frame,
                "target": target_frame,
                "started": time.perf_counter(),
                "duration": min(0.45, max(0.08, duration)),
            }

    transition = getattr(scene, "_studio_camera_transition", None)
    if transition:
        duration = transition["duration"]
        alpha = min(1.0, max(0.0, (time.perf_counter() - transition["started"]) / duration))
        # Blender-like ease-in/ease-out without the sluggish tail of a longer
        # cinematic easing curve.
        eased = alpha * alpha * (3.0 - 2.0 * alpha)
        frame = scene.camera.frame
        frame.interpolate(transition["start"], transition["target"], eased)
        quaternion = np.array(frame.uniforms["orientation"], dtype=float)
        norm = float(np.linalg.norm(quaternion))
        if norm > 1e-8:
            frame.uniforms["orientation"][:] = quaternion / norm
        if alpha >= 1.0:
            scene._studio_camera_transition = None


def _studio_fast_forward_target(scene, control):
    seek = control.get("warmSeek") or {}
    target = float(seek.get("time", 0.0)) if isinstance(seek, dict) else 0.0
    if _studio_control_file:
        target = max(target, _studio_start_time)
    return target if np.isfinite(target) and target > float(scene.time) + 1e-6 else None


_studio_reload_request_id = ""


def _studio_rebuild_at(target):
    global _studio_start_time
    _studio_start_time = max(0.0, target)
    # Internal reconstruction must not acknowledge a synthetic UI request.
    # Otherwise the unchanged external reload id is replayed on the next frame.
    from IPython.terminal.embed import KillEmbedded
    raise KillEmbedded()


def _studio_handle_reload(control):
    global _studio_reload_request_id
    request = control.get("reloadScene") or {}
    request_id = request.get("id")
    if request_id and request_id != _studio_reload_request_id:
        target = float(request.get("time", 0) or 0)
        if not np.isfinite(target):
            return
        _studio_reload_request_id = request_id
        _studio_rebuild_at(target)
    # A newer drag can move backwards while an internal forward reconstruction
    # is in flight. The host still knows the last displayed time at that point.
    # Honor the new target instead of pinning reconstruction to the old maximum.
    seek = control.get("warmSeek") or {}
    if seek.get("id"):
        target = float(seek.get("time", 0) or 0)
        if np.isfinite(target) and target < _studio_start_time - 1e-6:
            _studio_rebuild_at(target)


def _studio_paused_force_draw(scene, control, first=False):
    """Let native event-driven drawing idle only for genuinely static scenes."""
    if os.environ.get('MANIM_STUDIO_IDLE_DRAW', '1') != '1':
        return True
    if _studio_mac_preview and _studio_mac_preview.needs_capture(scene.camera, control):
        return True
    signature = (id(control), float(scene.time), tuple(id(mob) for mob in scene.mobjects))
    changed = signature != getattr(scene, '_studio_idle_signature', None)
    scene._studio_idle_signature = signature
    if first or changed or getattr(scene, 'selection', ()):
        return True
    if getattr(scene, '_studio_interaction_mode', 'view') not in {'view', 'select'}:
        return True
    if any(getattr(scene, name, None) for name in (
            '_studio_camera_transition', '_studio_modal_transform', '_studio_transform_drag',
            '_studio_point_drag', '_studio_edge_drag', '_studio_object_keyframes')):
        return True
    highlight = getattr(scene, 'selection_highlight', None)
    for mob in scene.mobjects:
        if mob is highlight:
            # No selected objects: the native highlight only tracks selection.
            if mob.get_updaters() != [scene.update_selection_highlight] or mob.submobjects:
                return True
        elif mob.has_updaters():
            return True
    # Scene.update_frame still updates objects and pumps native events. Its
    # existing has_undrawn_event flag decides whether to draw mouse/resize input.
    return False


def _studio_pause_loop(scene, control=None):
    if getattr(scene, "_studio_inside_pause", False):
        return
    if control is None:
        control = _read_studio_control()
    _studio_handle_reload(control)
    pause_after = max(0.0, float(control.get("pauseAfter", 0.0) or 0.0))
    _reversible_timeline["apply_seek"](scene, control)
    if _studio_fast_forward_target(scene, control) is not None:
        return control
    if not control.get("paused", False) or float(scene.time) + 1e-6 < pause_after:
        return
    scene._studio_inside_pause = True
    # A paused draw must not sleep to catch up with a seek in virtual time.
    scene.virtual_animation_start_time = scene.time
    scene.real_animation_start_time = time.time()
    # Tell the host only after reconstruction has genuinely reached the
    # requested frame.  Native window docking happens much earlier and is not
    # a valid signal that the interactive scene is ready to replace the exact
    # scrub image.
    first_paused_draw = True
    frame = scene.camera.frame
    studio_camera_updaters = [
        updater for updater in frame.get_updaters()
        if getattr(updater, "__name__", "") == "studio_camera_update"
    ]
    # Freeze the camera at this timeline instant, not at whichever pose the
    # previous pause left behind. On an exact seek the pause loop runs before
    # Manim's normal updater pass, so apply the track once explicitly.
    for updater in studio_camera_updaters:
        try:
            updater(frame, 0)
        except TypeError:
            updater(frame)
    scene._studio_camera_editing = True
    for updater in studio_camera_updaters:
        frame.remove_updater(updater)
    # The animation has just interpolated its clean object for this frame.
    # Force one matching keyframe composition before the paused render loop;
    # otherwise the cached active_time makes Space pause show the clean object.
    _studio_invalidate_active_keyframe_samples(scene)
    try:
        while control.get("paused", False) and not scene.is_window_closing():
            paused_frame_started = time.perf_counter()
            _studio_handle_reload(control)
            _reversible_timeline["apply_seek"](scene, control)
            if _studio_fast_forward_target(scene, control) is not None:
                break
            # update_frame alone does not reliably pump pyglet's native message
            # queue while this pause loop owns the render thread.  In that
            # state the first Space press pauses correctly, but the following
            # Space key-up / key-down can remain queued until rendering resumes.
            # Dispatch explicitly so play/pause and camera input stay responsive
            # for the entire paused state.
            try:
                scene.window._window.dispatch_events()
            except Exception:
                pass
            _studio_sync_host_control(scene, control)
            _studio_poll_modal_cursor(scene)
            _studio_poll_point_drag_cursor(scene)
            # Paused interactive editing owns its own render loop, so passive
            # edge hover must be polled here as well as in update_frame. Most
            # annotation work happens while the timeline is paused.
            _studio_poll_hover_cursor(scene, control)
            _studio_handle_camera_request(scene, control)
            _studio_handle_object_transform_request(scene, control)
            _studio_handle_inspector_position(scene, control)
            # The paused editor loop bypasses Scene.update_frame, so keep the
            # object gizmo projected against the current camera here as well.
            # This is what makes it stay glued to the object during orbit,
            # pan and zoom instead of lagging at its old screen position.
            _studio_update_gizmo(scene)
            _studio_evaluate_object_keyframes(scene)
            _original_update_frame(scene, dt=0, force_draw=_studio_paused_force_draw(scene, control, first_paused_draw))
            if first_paused_draw and _studio_control_file:
                print(f"MANIM_STUDIO_TIME:{float(scene.time):.4f}", flush=True)
                first_paused_draw = False
            _studio_emit_camera_orientation(scene)
            remaining = 1 / 60 - (time.perf_counter() - paused_frame_started)
            if remaining > 0:
                time.sleep(remaining)
            control = _read_studio_control()
    finally:
        scene._studio_camera_editing = False
        for updater in studio_camera_updaters:
            frame.add_updater(updater, call=False)
        scene._studio_inside_pause = False
        # Playback must start its wall clock here, not catch up with time spent
        # paused, editing or waiting for the native window to be docked.
        scene.virtual_animation_start_time = scene.time
        scene.real_animation_start_time = time.time()
    return control


def _studio_update_frame(self, *args, **kwargs):
    control = _read_studio_control()
    _studio_sync_host_control(self, control)
    control = _studio_pause_loop(self, control) or control
    dt = kwargs.get("dt", args[0] if args else 0)
    self._studio_fast_forwarding = _studio_fast_forward_target(self, control) is not None
    if self._studio_fast_forwarding:
        # Pump native events while reconstructing without drawing.
        now = time.perf_counter()
        seek = control.get("warmSeek") or {}
        target = float(seek.get("time", 0) or 0)
        seek_id = seek.get("id")
        if seek_id and target > _studio_start_time + 1e-6:
            if target - self.time > 2.0:
                # Long stateful jumps are cheaper to rebuild than to replay first.
                _studio_rebuild_at(target)
            if getattr(self, "_studio_forward_budget_id", None) != seek_id:
                self._studio_forward_budget_id = seek_id
                self._studio_forward_budget_started = now
            elif now - self._studio_forward_budget_started > .08 and target - self.time > .5:
                # Bound expensive updater replay; use the established start-time
                # reconstruction path in the same process/window instead.
                _studio_rebuild_at(target)
        if now - getattr(self, "_studio_reconstruction_events_at", 0.0) >= 1 / 60:
            self._studio_reconstruction_events_at = now
            if self.window is not None:
                self.window._window.dispatch_events()
        # Keep every animation/updater step, but do not draw, pick objects or
        # wait for wall-clock playback while catching up to a forward seek.
        _studio_evaluate_object_keyframes(self, float(self.time) + float(dt or 0))
        previous_skip = self.skip_animations
        self.skip_animations = True
        try:
            result = _original_update_frame(self, dt=dt, force_draw=False)
        finally:
            self.skip_animations = previous_skip
        self.virtual_animation_start_time = self.time
        self.real_animation_start_time = time.time()
        return result
    _studio_poll_modal_cursor(self)
    _studio_poll_point_drag_cursor(self)
    _studio_poll_hover_cursor(self, control)
    dt = kwargs.get("dt", args[0] if args else 0)
    _studio_evaluate_object_keyframes(self, float(self.time) + float(dt or 0))
    # Reproject before drawing, not after it.  Updating after the draw caused
    # an avoidable one-frame wobble while the camera was moving.
    _studio_update_gizmo(self)
    result = _original_update_frame(self, *args, **kwargs)
    _studio_handle_camera_request(self, control)
    _studio_handle_object_transform_request(self, control)
    _studio_handle_inspector_position(self, control)
    if _studio_control_file:
        _studio_emit_camera_orientation(self)
    if _studio_control_file and not getattr(self, "_studio_inside_pause", False):
        # Reconstructing the scene up to the requested start time is an internal
        # operation. Do not publish those intermediate times to the UI, otherwise
        # the playhead visibly jumps 0 -> entrance -> requested time.
        if float(self.time) + 1e-6 < _studio_start_time:
            return result
        now = time.perf_counter()
        if now - getattr(self, "_studio_last_time_emit", 0.0) >= 0.08:
            self._studio_last_time_emit = now
            print(f"MANIM_STUDIO_TIME:{float(self.time):.4f}", flush=True)
    return result


def _studio_scene_init(self, *args, **kwargs):
    if _studio_control_file:
        # Reconstructing earlier clips must not draw every skipped clip's end.
        kwargs["preview_while_skipping"] = False
    _original_scene_init(self, *args, **kwargs)
    self.camera.background_rgba = list(color_to_rgba(_STUDIO_BACKGROUND, 1.0))
    initial_control = _read_studio_control()
    self._studio_cursor = 0.0
    self._studio_inside_pause = False
    self._studio_last_time_emit = 0.0
    self._studio_last_camera_emit = 0.0
    self._studio_camera_request = ""
    self._studio_camera_view_request = ""
    self._studio_camera_transition = None
    self._studio_embedded_visible = False
    self._studio_camera_editing = False
    self._studio_middle_drag_mode = None
    self._studio_middle_drag_started = 0.0
    self._studio_middle_drag_pending = np.zeros(3)
    self._studio_middle_drag_snapshot = None
    self._studio_undo_actions = []
    self._studio_redo_actions = []
    self._studio_interaction_mode = "view"
    self._studio_interaction_mode_request = str(initial_control.get("interactionModeRequest", "") or "")
    self._studio_interaction_shortcuts = {"view": "Q", "select": "W", "move": "G", "rotate": "R", "scale": "S"}
    self._studio_transform_drag = None
    self._studio_point_drag = None
    self._studio_edge_drag = None
    self._studio_selected_edge_snap = None
    self._studio_selected_construction = None
    self._studio_path_points = []
    self._studio_path_preview = None
    self._studio_modal_transform = None
    initial_modal = initial_control.get("modalTransform") or {}
    self._studio_modal_transform_request = str(initial_modal.get("id", "") or "") if isinstance(initial_modal, dict) else ""
    self._studio_gizmo = None
    self._studio_gizmo_handles = []
    self._studio_gizmo_hover = None
    self._studio_transform_undo_count = 0
    self._studio_transform_undo_request = ""
    self._studio_transform_redo_request = ""
    self._studio_placement_request = ""
    self._studio_point_label_request = ""
    self._studio_placement_kind = None
    self._studio_placement_preview = None
    self._studio_placement_snap = None
    self._studio_point_hover = None
    self._studio_hover_cursor_pixel = None
    self._studio_hover_cursor_update = 0.0
    self._studio_object_registry = {}
    self._studio_object_overlays = {}
    self._studio_base_transforms = {}
    self._studio_applied_base_transforms = set()
    self._studio_keyframe_updaters = {}
    self._studio_keyframe_states = {}
    self._studio_object_keyframes_request = ""
    self._studio_animating_keyed_names = set()
    self._studio_animated_dependency_names = set()
    self._studio_object_transform_request = ""
    self._studio_object_visibility_request = ""
    self._studio_selection_choice_request = ""
    self._studio_character_target_request = ""
    self._studio_character_target = None
    self._studio_object_keyframes = {}
    try:
        with open(os.path.join(os.getcwd(), ".studio", "object-keyframes.json"), "r", encoding="utf-8") as handle:
            payload = json.load(handle)
            self._studio_object_keyframes = payload.get("objects", {}) if isinstance(payload, dict) else {}
    except (OSError, ValueError):
        pass
    try:
        with open(os.path.join(os.getcwd(), ".studio", "base-transforms.json"), "r", encoding="utf-8") as handle:
            payload = json.load(handle)
            objects = payload.get("objects", {}) if isinstance(payload, dict) else {}
            self._studio_base_transforms = {
                name: matrix for name, matrix in objects.items()
                if _studio_is_stable_affine(matrix)
            }
    except (OSError, ValueError):
        pass
    # Windows may deliver repeated key-press messages while Space is still
    # physically held. Playback is a toggle, so a time-only debounce can turn
    # one ordinary press into "play, then pause again". Keep a proper
    # press/release latch instead.
    self._studio_space_down = False
    if self.window is not None:
        # A fresh pyglet window otherwise flashes at its default desktop
        # position before Electron has found and docked it.
        if _studio_control_file:
            try:
                native_window = getattr(self.window, "_window", None)
                hwnd = getattr(native_window, "_hwnd", None)
                if hwnd:
                    ctypes.windll.user32.ShowWindow(hwnd, 0)
            except Exception:
                pass
        self.camera.fps = max(30, int(os.environ.get("MANIM_STUDIO_PREVIEW_FPS", "60")))


Scene.__init__ = _studio_scene_init
Scene.update_frame = _studio_update_frame


def _studio_window_focus(self):
    """Focus without ManimGL's hide/show workaround, which flashes in a dock."""
    if _studio_mac_preview:
        return
    if not _studio_control_file:
        return _original_window_focus(self)
    try:
        self._window.activate()
    except Exception:
        return _original_window_focus(self)


ManimWindow.focus = _studio_window_focus


def _studio_unlock_keyframe_animation_data(scene):
    # Transform locks unchanged point data for FadeIn. The scene-level track
    # also moves those points, so they must be rebuilt before composing the
    # next absolute keyframe; otherwise a translation accumulates every frame.
    # Keep the optimization for all objects without a transform track.
    for name in getattr(scene, "_studio_animating_keyed_names", set()):
        value = scene._studio_object_registry.get(name)
        if value is not None:
            value.unlock_data()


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


def _studio_begin_animations(self, animations):
    _studio_prepare_character_fades(animations)
    result = _original_begin_animations(self, animations)
    _studio_unlock_keyframe_animation_data(self)
    return result


def _studio_play(self, *proto_animations, run_time=None, rate_func=None, lag_ratio=None):
    _studio_register_scene_locals(self)
    animations = list(map(prepare_animation, proto_animations))
    for animation in animations:
        animation.update_rate_info(run_time, rate_func, lag_ratio)
    if _studio_start_time <= getattr(self, "_studio_cursor", 0.0):
        active = _studio_begin_keyframed_animations(self, animations)
        try:
            return _original_play(self, *animations, run_time=run_time, rate_func=rate_func, lag_ratio=lag_ratio)
        finally:
            _studio_finish_keyframed_animations(self, active)
    duration = float(self.get_run_time(animations))
    cursor = self._studio_cursor
    if _studio_start_time >= cursor + duration - 1e-7:
        previous = self.skip_animations
        self.skip_animations = True
        try:
            _original_play(self, *proto_animations, run_time=run_time, rate_func=rate_func, lag_ratio=lag_ratio)
        finally:
            self.skip_animations = previous
        self._studio_cursor += duration
        return
    local_time = max(0.0, _studio_start_time - cursor)
    active = _studio_begin_keyframed_animations(self, animations)
    self.pre_play()
    self.begin_animations(animations)
    last_t = local_time
    for animation in animations:
        animation.update_mobjects(local_time)
        animation.interpolate(0.0 if animation.run_time <= 0 else local_time / animation.run_time)
    self.time += local_time
    self.virtual_animation_start_time = self.time
    self.real_animation_start_time = time.time()
    if (_studio_control_file and not self.skip_animations
            and not getattr(self, "_studio_object_keyframes", {})
            and _reversible_timeline["reusable"](self, animations)):
        try:
            _reversible_timeline["run_clip"](self, duration, animations, elapsed=local_time)
            self.finish_animations(animations)
            self.post_play()
            self._studio_cursor += duration
        finally:
            _studio_finish_keyframed_animations(self, active)
        return
    self.update_frame(dt=0, force_draw=True)
    # A seek need not land on a frame boundary. Include the final fractional
    # step, otherwise scene.time remains short of the clip's actual endpoint.
    while last_t < duration:
        frame_started = time.perf_counter()
        current = min(duration, last_t + 1 / self.camera.fps)
        dt = current - last_t
        last_t = current
        for animation in animations:
            animation.update_mobjects(dt)
            animation.interpolate(1.0 if animation.run_time <= 0 else current / animation.run_time)
        self.update_frame(dt)
        self.emit_frame()
        if _studio_control_file and not getattr(self, "_studio_fast_forwarding", False):
            # The partial-animation path above is used after seeking into the
            # middle of a clip.  Unlike Scene.play, this hand-written frame
            # loop has no preview clock of its own and would otherwise consume
            # the remainder as fast as the GPU can render it.  Pace it to the
            # configured preview FPS so Space resumes from the playhead instead
            # of appearing to jump straight to the end.
            remaining = 1 / self.camera.fps - (time.perf_counter() - frame_started)
            if remaining > 0:
                time.sleep(remaining)
    self.finish_animations(animations)
    self.post_play()
    _studio_finish_keyframed_animations(self, active)
    self._studio_cursor += duration


def _studio_progress_animations(self, animations):
    animations = list(animations)
    if (_studio_control_file and not self.skip_animations
            and not getattr(self, "_studio_object_keyframes", {})
            and _reversible_timeline["reusable"](self, animations)):
        return _reversible_timeline["run_clip"](self, float(self.get_run_time(animations)), animations)
    return _original_progress_animations(self, animations)


def _studio_wait(self, duration=None, *args, **kwargs):
    _studio_register_scene_locals(self)
    actual = float(self.default_wait_time if duration is None else duration)
    cursor = getattr(self, "_studio_cursor", 0.0)
    if _studio_start_time <= cursor:
        if (_studio_control_file and not self.skip_animations and not args and not kwargs
                and not getattr(self, "_studio_object_keyframes", {})
                and _reversible_timeline["reusable"](self, [])):
            self.pre_play()
            try:
                _reversible_timeline["run_clip"](self, actual)
            finally:
                self.post_play()
            return
        return _original_wait(self, duration, *args, **kwargs)
    if _studio_start_time >= cursor + actual - 1e-7:
        previous = self.skip_animations
        self.skip_animations = True
        try:
            _original_wait(self, duration, *args, **kwargs)
        finally:
            self.skip_animations = previous
        self._studio_cursor += actual
        return
    elapsed = max(0.0, _studio_start_time - cursor)
    self.update_mobjects(elapsed)
    self.time += elapsed
    self.virtual_animation_start_time = self.time
    self.real_animation_start_time = time.time()
    if (_studio_control_file and not self.skip_animations and not args and not kwargs
            and not getattr(self, "_studio_object_keyframes", {})
            and _reversible_timeline["reusable"](self, [])):
        self.pre_play()
        try:
            _reversible_timeline["run_clip"](self, actual, elapsed=elapsed)
        finally:
            self.post_play()
        self._studio_cursor += actual
        return
    self.update_frame(dt=0, force_draw=True)
    _original_wait(self, max(0.0, actual - elapsed), *args, **kwargs)
    self._studio_cursor += actual


def _studio_shift_is_down(modifiers, scene=None):
    """Read Shift reliably across the Electron/native child focus boundary."""
    if modifiers & pyglet_key.MOD_SHIFT:
        return True
    try:
        if scene is not None and scene.window is not None and any(
            scene.window.is_key_pressed(symbol)
            for symbol in (pyglet_key.LSHIFT, pyglet_key.RSHIFT)
        ):
            return True
    except Exception:
        pass
    if os.name != "nt":
        return False
    try:
        # Clicking the HTML camera gizmo briefly gives Electron keyboard focus.
        # GetAsyncKeyState keeps Blender-style panning correct even when pyglet's
        # modifier snapshot has not caught up by the first middle-mouse event.
        return any(
            ctypes.windll.user32.GetAsyncKeyState(virtual_key) & 0x8000
            for virtual_key in (0x10, 0xA0, 0xA1)  # Shift, left Shift, right Shift
        )
    except Exception:
        return False


def _studio_has_playback_modifier(modifiers):
    """Keep every modified Space chord available to Windows and the editor."""
    if modifiers & (pyglet_key.MOD_CTRL | pyglet_key.MOD_ALT | pyglet_key.MOD_SHIFT | pyglet_key.MOD_COMMAND):
        return True
    if os.name != "nt":
        return False
    try:
        return any(
            ctypes.windll.user32.GetAsyncKeyState(virtual_key) & 0x8000
            for virtual_key in (
                0x10, 0x11, 0x12,  # Shift, Ctrl, Alt
                0x5B, 0x5C,        # left and right Windows keys
            )
        )
    except Exception:
        return False


def _studio_project_world_to_fixed(scene, point):
    """Project a world point to the fixed-frame plane exactly like the shader.

    CameraFrame.to_fixed_frame_point only applies the view matrix. ManimGL's
    vertex shader then performs a perspective divide using the transformed Z
    value. Skipping that divide made overlays drift away from nearby 3D
    objects, especially after changing the view or dragging in a plane.
    """
    frame = scene.camera.frame
    viewed = np.asarray(frame.to_fixed_frame_point(point), dtype=float)
    depth_scale = float(frame.get_scale()) / max(1e-8, float(frame.get_focal_distance()))
    denominator = 1.0 - viewed[2] * depth_scale
    if abs(denominator) < 1e-6:
        denominator = 1e-6 if denominator >= 0 else -1e-6
    return np.array([viewed[0] / denominator, viewed[1] / denominator, 0.0])


def _studio_project_global_axis(scene, _origin, basis):
    """Project a global axis using the scene's world origin as its reference.

    The gizmo itself follows the selected object, but its directions must stay
    exactly parallel on screen to the visible world axes.  Measuring every
    direction at the selected object's depth introduces perspective convergence
    after either the object or the camera target is moved.  Always measuring at
    the world origin gives drawing, picking and dragging one stable reference.
    """
    basis = np.asarray(basis, dtype=float)
    frame = scene.camera.frame
    reference = np.zeros(3)
    projected = (
        _studio_project_world_to_fixed(scene, reference + basis)
        - _studio_project_world_to_fixed(scene, reference)
    )
    # Cancel camera zoom without normalising the axes independently.  Their
    # relative lengths still express foreshortening, including a view-facing
    # axis collapsing to a dot.
    projected *= float(frame.get_scale())
    projected[2] = 0.0
    return projected


def _studio_global_axis_vectors(scene):
    """Return a fixed-size, shared-scale projection of all three world axes."""
    projected_axes = {
        name: _studio_project_global_axis(scene, np.zeros(3), basis)
        for name, (basis, _color) in _STUDIO_AXES.items()
    }
    lengths = {
        name: float(np.linalg.norm(projected[:2]))
        for name, projected in projected_axes.items()
    }
    common_scale = max(1e-8, max(lengths.values(), default=1.0))
    vectors = {}
    collapsed = set()
    for name, projected in projected_axes.items():
        if lengths[name] / common_scale <= 0.14:
            vectors[name] = np.zeros(3)
            collapsed.add(name)
        else:
            vectors[name] = projected / common_scale
    return vectors, collapsed


def _studio_projected_bounds(scene, mobject):
    """Return screen-plane bounds, including for rotated 3D mobjects."""
    try:
        bounding_box = np.asarray(mobject.get_bounding_box(), dtype=float)
        lower, upper = bounding_box[0], bounding_box[2]
        corners = np.array([
            [x, y, z]
            for x in (lower[0], upper[0])
            for y in (lower[1], upper[1])
            for z in (lower[2], upper[2])
        ])
        if not mobject.is_fixed_in_frame():
            corners = np.array([_studio_project_world_to_fixed(scene, corner) for corner in corners])
        return corners[:, :2].min(axis=0), corners[:, :2].max(axis=0)
    except Exception:
        return None



def _studio_pick_named_point(scene, point, threshold=0.18):
    """Return the closest visible construction point and its registry name."""
    pointer_fixed = _studio_project_world_to_fixed(scene, point)
    visible_ids = set()
    try:
        for root in scene.mobjects:
            visible_ids.update(id(member) for member in root.get_family())
    except Exception:
        pass
    best = None
    for name, candidate in getattr(scene, "_studio_object_registry", {}).items():
        if not isinstance(candidate, Dot) and not isinstance(getattr(candidate, "studio_edge_binding", None), dict):
            continue
        if visible_ids and id(candidate) not in visible_ids:
            continue
        if not bool(getattr(candidate, "ggb_visible", True)) or (callable(getattr(candidate, "get_opacity", None)) and float(candidate.get_opacity()) <= 0.001):
            continue
        try:
            center_fixed = _studio_project_world_to_fixed(scene, candidate.get_center())
            distance = float(np.linalg.norm((pointer_fixed - center_fixed)[:2]))
        except Exception:
            continue
        if distance <= threshold and (best is None or distance < best[0]):
            best = (distance, str(name), candidate)
    return (best[1], best[2]) if best is not None else None


def _studio_pick_bound_point(scene, point, threshold=0.18):
    picked = _studio_pick_named_point(scene, point, threshold)
    return picked[1] if picked is not None else None


def _studio_remove_point_hover(scene):
    overlay = getattr(scene, "_studio_point_hover", None)
    if overlay is not None:
        scene.remove(overlay)
        for member in overlay.get_family():
            while member in scene.unselectables:
                scene.unselectables.remove(member)
    scene._studio_point_hover = None
    scene._studio_point_hover_target = None


def _studio_update_point_hover(scene, point=None, active=False, mobject=None):
    """Show a compact GeoGebra-style hit hint without changing the point."""
    if mobject is None:
        drag = getattr(scene, "_studio_point_drag", None)
        if active and drag:
            mobject = drag.get("mobject")
        elif point is not None:
            picked = _studio_pick_named_point(scene, point)
            mobject = picked[1] if picked is not None else None
    if mobject is None:
        _studio_remove_point_hover(scene)
        return False

    center = _studio_project_world_to_fixed(scene, mobject.get_center())
    color = _STUDIO_POINT if active else _STUDIO_ACCENT
    halo = Circle(radius=0.088).move_to(center)
    halo.set_fill(color, opacity=0.13 if active else 0.08).set_stroke(opacity=0)
    ring = Circle(radius=0.108).move_to(center)
    ring.set_fill(opacity=0).set_stroke(color, width=2.4 if active else 1.8, opacity=0.98 if active else 0.86)
    preview = VGroup(halo, ring).fix_in_frame().set_z_index(10000)
    previous = getattr(scene, "_studio_point_hover", None)
    if previous is not None:
        for member in previous.get_family():
            while member in scene.unselectables:
                scene.unselectables.remove(member)
        previous.become(preview)
        previous.fix_in_frame().set_z_index(10000)
        preview = previous
    else:
        scene.add(preview)
    for member in preview.get_family():
        if member not in scene.unselectables:
            scene.unselectables.append(member)
    scene._studio_point_hover = preview
    # Keep the visual hit hint and the following mouse press tied to the same
    # point.  The embedded native preview can report the first press a few
    # pixels away from the last hover after taking focus; without this target,
    # point mode treats that press as empty space and creates another point.
    scene._studio_point_hover_target = mobject
    return True


def _studio_pick_point_for_press(scene, point):
    """Use the visible hover target as point-mode's focus-safe hit fallback."""
    # Presses need a slightly larger target than passive hover.  On Windows the
    # embedded child can move the first focused press by several physical
    # pixels; the old 0.18 radius then missed the point and point mode created a
    # second point at the press location instead of beginning a drag.
    picked = _studio_pick_named_point(scene, point, threshold=0.30)
    if picked is not None:
        return picked
    hovered = getattr(scene, "_studio_point_hover_target", None)
    if hovered is None:
        return None
    for name, candidate in getattr(scene, "_studio_object_registry", {}).items():
        if candidate is hovered and bool(getattr(candidate, "ggb_visible", True)):
            return str(name), candidate
    return None


def _studio_undo_live_action(scene):
    if getattr(scene, "_studio_transform_undo_count", 0) <= 0:
        return False
    actions = getattr(scene, "_studio_undo_actions", [])
    action = actions.pop() if actions else "object"
    redo_actions = getattr(scene, "_studio_redo_actions", [])
    if isinstance(action, tuple) and action[0] == "camera":
        scene._studio_camera_transition = None
        redo_actions.append(("camera", scene.camera.frame.copy()))
        scene.camera.frame.become(action[1])
        _studio_emit_camera_orientation(scene, force=True)
    else:
        scene.undo()
        redo_actions.append("object")
    scene._studio_redo_actions = redo_actions
    scene._studio_transform_undo_count -= 1
    print(f"MANIM_STUDIO_TRANSFORM_HISTORY:{scene._studio_transform_undo_count}", flush=True)
    return True


def _studio_redo_live_action(scene):
    redo_actions = getattr(scene, "_studio_redo_actions", [])
    if not redo_actions:
        return False
    action = redo_actions.pop()
    if isinstance(action, tuple) and action[0] == "camera":
        scene._studio_undo_actions.append(("camera", scene.camera.frame.copy()))
        scene._studio_camera_transition = None
        scene.camera.frame.become(action[1])
        _studio_emit_camera_orientation(scene, force=True)
    else:
        scene.redo()
        scene._studio_undo_actions.append("object")
    scene._studio_transform_undo_count += 1
    print(f"MANIM_STUDIO_TRANSFORM_HISTORY:{scene._studio_transform_undo_count}", flush=True)
    return True


def _studio_pick_mobject(scene, point, buff=0.12):
    bound_point = _studio_pick_bound_point(scene, point)
    if bound_point is not None:
        return bound_point
    scene.regenerate_selection_search_set()
    search_set = []
    for mobject in scene.get_selection_search_set():
        if getattr(mobject, "ggb_label_overlay", False) or getattr(mobject, "ggb_import_group", False) or not bool(getattr(mobject, "ggb_visible", True)):
            continue
        opacity = getattr(mobject, "get_opacity", None)
        try:
            if callable(opacity) and float(opacity()) <= 0.001:
                continue
        except Exception:
            pass
        search_set.append(mobject)
    direct = scene.point_to_mobject(point, search_set=search_set, buff=buff)
    if direct is not None:
        return direct
    fixed = scene.camera.frame.to_fixed_frame_point(point)[:2]
    for mobject in reversed(search_set):
        bounds = _studio_projected_bounds(scene, mobject)
        if bounds is None:
            continue
        lower, upper = bounds
        if np.all(fixed >= lower - buff) and np.all(fixed <= upper + buff):
            return mobject
    return None


def _studio_pick_candidates(scene, point, buff=0.12):
    """Return distinct named objects under the cursor, nearest first."""
    pointer_fixed = _studio_project_world_to_fixed(scene, point)
    candidates = []
    seen = set()
    named_point = _studio_pick_named_point(scene, point)
    if named_point is not None:
        name, mobject = named_point
        candidates.append((0.0, str(name), mobject, "point"))
        seen.add(id(mobject))
    scene.regenerate_selection_search_set()
    registry = getattr(scene, "_studio_object_registry", {})
    for mobject in reversed(list(scene.get_selection_search_set())):
        if id(mobject) in seen or getattr(mobject, "ggb_label_overlay", False) or getattr(mobject, "ggb_import_group", False):
            continue
        if not bool(getattr(mobject, "ggb_visible", True)):
            continue
        try:
            if callable(getattr(mobject, "get_opacity", None)) and float(mobject.get_opacity()) <= 0.001:
                continue
        except Exception:
            pass
        name = _studio_object_name(scene, mobject)
        if not name or registry.get(name) is not mobject:
            continue
        hit = scene.point_to_mobject(point, search_set=[mobject], buff=buff)
        bounds = _studio_projected_bounds(scene, mobject)
        if hit is None and bounds is not None:
            lower, upper = bounds
            hit = mobject if np.all(pointer_fixed[:2] >= lower - buff) and np.all(pointer_fixed[:2] <= upper + buff) else None
        if hit is None:
            continue
        center = _studio_project_world_to_fixed(scene, mobject.get_center())
        distance = float(np.linalg.norm((pointer_fixed - center)[:2]))
        kind = "connection" if isinstance(getattr(mobject, "studio_connection", None), dict) else "object"
        candidates.append((distance, str(name), mobject, kind))
        seen.add(id(mobject))
    return [(name, mobject, kind) for _distance, name, mobject, kind in sorted(candidates, key=lambda item: item[0])]


def _studio_emit_selection_candidates(scene, candidates, additive=False):
    if len(candidates) <= 1:
        return False
    payload = {
        "additive": bool(additive),
        "candidates": [
            {"name": name, "kind": kind, "label": str(getattr(mobject, "ggb_label", "") or name)}
            for name, mobject, kind in candidates
        ],
    }
    encoded = base64.b64encode(json.dumps(payload, ensure_ascii=False).encode("utf-8")).decode("ascii")
    print(f"MANIM_STUDIO_SELECTION_CANDIDATES:{encoded}", flush=True)
    return True


def _studio_view_plane_normal(scene):
    """World-space normal of the plane currently facing the camera."""
    try:
        normal = scene.camera.frame.get_inverse_camera_rotation_matrix().T.dot(np.array([0.0, 0.0, 1.0]))
    except Exception:
        normal = np.array([0.0, 0.0, 1.0])
    length = float(np.linalg.norm(normal))
    return np.array([0.0, 0.0, 1.0]) if length <= 1e-8 else np.asarray(normal, dtype=float) / length


def _studio_view_plane_delta(scene, start_point, current_point, reference_point=None):
    """Map a screen drag into the camera-facing plane at the object's depth."""
    frame = scene.camera.frame
    start_fixed = np.asarray(frame.to_fixed_frame_point(start_point), dtype=float)
    current_fixed = np.asarray(frame.to_fixed_frame_point(current_point), dtype=float)
    delta_fixed = current_fixed - start_fixed
    delta_fixed[2] = 0.0
    if reference_point is not None:
        reference_fixed = np.asarray(frame.to_fixed_frame_point(reference_point), dtype=float)
        try:
            depth_scale = float(frame.get_scale()) / max(1e-8, float(frame.get_focal_distance()))
            perspective_factor = 1.0 - float(reference_fixed[2]) * depth_scale
        except (AttributeError, TypeError, ValueError):
            perspective_factor = 1.0
        if np.isfinite(perspective_factor):
            if abs(perspective_factor) < 0.05:
                perspective_factor = 0.05 if perspective_factor >= 0 else -0.05
            delta_fixed[:2] *= perspective_factor
    return np.asarray(frame.from_fixed_frame_point(delta_fixed, relative=True), dtype=float)


def _studio_accumulate_drag(scene, drag, point, d_point=None):
    """Reject focus/DPI jumps in either Windows pointer representation.

    The first event after the embedded preview regains focus may contain either
    a stale absolute ``point`` or an accumulated ``d_point``.  Compute both
    displacement estimates and use the smaller one.  During a normal drag they
    agree; when focus/DPI state jumps, only the corrupted estimate is large.
    """
    frame = scene.camera.frame
    current = np.asarray(frame.to_fixed_frame_point(point), dtype=float)
    candidates = []
    if np.all(np.isfinite(current)):
        absolute_delta = current - np.asarray(drag["start_fixed"], dtype=float)
        absolute_delta[2] = 0.0
        candidates.append(absolute_delta)
    accumulated = np.asarray(drag.get("accumulated_fixed", np.zeros(3)), dtype=float)
    incremental_valid = False
    if d_point is not None:
        step = np.asarray(frame.to_fixed_frame_point(d_point, relative=True), dtype=float)
        step[2] = 0.0
        if np.all(np.isfinite(step)):
            event_count = int(drag.get("incremental_events", 0))
            if drag.get("prefer_incremental") and event_count == 0 and float(np.linalg.norm(step)) > 0.35:
                # The first event after pressing a point can inherit the old
                # embedded-window cursor position. Ignore only that implausible
                # first jump; subsequent deltas remain one-to-one with the mouse.
                step = np.zeros(3)
            accumulated = accumulated + step
            drag["accumulated_fixed"] = accumulated.copy()
            drag["incremental_events"] = event_count + 1
            incremental_valid = True
            candidates.append(accumulated)
    # A zero incremental delta is common on the first embedded-window drag
    # event.  It is not a valid reason to discard a moving absolute pointer.
    moving = [value for value in candidates if float(np.linalg.norm(value)) > 1e-8]
    if drag.get("prefer_incremental") and incremental_valid:
        delta = accumulated
    elif not moving:
        delta = np.zeros(3)
    elif len(moving) == 1:
        delta = moving[0]
    else:
        norms = [float(np.linalg.norm(value)) for value in moving]
        smallest = min(norms)
        largest = max(norms)
        # Embedded-focus jumps are often smaller than one scene unit, while a
        # real short drag is only a few hundredths of a unit.  The old 1.0
        # floor therefore accepted 5x-20x absolute-pointer jumps and made a
        # point outrun the mouse.  Prefer the smaller representation as soon
        # as the disagreement is both meaningful and disproportionate.
        delta = moving[norms.index(smallest)] if largest > max(0.08, smallest * 4.0) else moving[0]
    stable_fixed = np.asarray(drag["start_fixed"], dtype=float) + delta
    return delta, np.asarray(frame.from_fixed_frame_point(stable_fixed), dtype=float)


def _studio_fixed_drag_to_world(scene, delta_fixed, reference_point=None):
    frame = scene.camera.frame
    movement = np.asarray(delta_fixed, dtype=float).copy()
    movement[2] = 0.0
    if reference_point is not None:
        reference_fixed = np.asarray(frame.to_fixed_frame_point(reference_point), dtype=float)
        try:
            perspective_factor = 1.0 - float(reference_fixed[2]) * float(frame.get_scale()) / max(1e-8, float(frame.get_focal_distance()))
        except (AttributeError, TypeError, ValueError):
            perspective_factor = 1.0
        if np.isfinite(perspective_factor):
            if abs(perspective_factor) < 0.05:
                perspective_factor = 0.05 if perspective_factor >= 0 else -0.05
            movement[:2] *= perspective_factor
    return np.asarray(frame.from_fixed_frame_point(movement, relative=True), dtype=float)


def _studio_connection_members(scene, mobject):
    connection = getattr(mobject, "studio_connection", None)
    if not isinstance(connection, dict):
        return []
    registry = getattr(scene, "_studio_object_registry", {})
    result = []
    for name in connection.get("point_names", []):
        candidate = registry.get(name)
        if candidate is not None and candidate not in result:
            result.append(candidate)
    return result


def _studio_selection_members(scene, picked):
    """A constructed edge/face transforms through its defining points."""
    members = _studio_connection_members(scene, picked)
    return members if members else ([picked] if picked is not None else [])


def _studio_select_picked(scene, picked, additive=False, toggle=False):
    members = _studio_selection_members(scene, picked)
    if not members:
        return []
    if not hasattr(scene, "clear_selection"):
        scene.selection = Mobject().add(*members)
        overlay = getattr(scene, "_studio_program_selection", None)
        if overlay is None:
            overlay = Mobject()
            scene._studio_program_selection = overlay
            scene.add(overlay)
        return members
    if not additive:
        scene.clear_selection()
    if toggle:
        scene.toggle_from_selection(*members)
    else:
        scene.add_to_selection(*[member for member in members if member not in scene.selection])
    connection = getattr(picked, "studio_connection", None)
    scene._studio_selected_construction = picked if isinstance(connection, dict) and not additive else None
    return members


def _studio_remove_placement_preview(scene):
    preview = getattr(scene, "_studio_placement_preview", None)
    if preview is not None:
        scene.remove(preview)
        for member in preview.get_family():
            while member in scene.unselectables:
                scene.unselectables.remove(member)
    scene._studio_placement_preview = None
    scene._studio_placement_snap = None


def _studio_nearest_on_segment(point, start, end):
    point = np.asarray(point, dtype=float)
    start = np.asarray(start, dtype=float)
    end = np.asarray(end, dtype=float)
    vector = end - start
    denominator = float(np.dot(vector[:2], vector[:2]))
    alpha = 0.0 if denominator <= 1e-10 else float(np.clip(np.dot((point - start)[:2], vector[:2]) / denominator, 0.0, 1.0))
    nearest = start + alpha * vector
    return float(np.linalg.norm((point - nearest)[:2])), alpha, nearest


def _studio_edge_member_data(root):
    """Return drawable members with their real boundary segments."""
    result = []
    for member in root.get_family():
        if hasattr(member, "studio_edge_binding"):
            continue
        try:
            if callable(getattr(member, "get_anchors", None)):
                anchors = np.asarray(member.get_anchors(), dtype=float)
            elif callable(getattr(member, "get_points", None)):
                anchors = np.asarray(member.get_points(), dtype=float)
            else:
                continue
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


def _studio_closest_edge(scene, point, threshold=0.26, target=None):
    """Find the visible edge segment nearest the pointer in screen space."""
    pointer_fixed = _studio_project_world_to_fixed(scene, point)
    best = None
    for name, root in getattr(scene, "_studio_object_registry", {}).items():
        if target is not None and name != target:
            continue
        if not bool(getattr(root, "ggb_visible", True)):
            continue
        try:
            if callable(getattr(root, "get_opacity", None)) and float(root.get_opacity()) <= 0.001:
                continue
        except (IndexError, TypeError, ValueError):
            # Container objects such as Cube own no RGBA rows themselves;
            # their visible face submobjects do. They remain valid edge roots.
            pass
        # Live GeoGebra-style constructions store their dependency metadata on
        # the drawable root itself.  The old filter excluded every object with
        # ``studio_connection`` here, which made newly-created segments,
        # circles and polygons impossible to hit in edge mode.  Text-like
        # objects, on the other hand, may contain hundreds of glyph VMobjects;
        # scanning all of those on every mouse move is both useless and slow.
        connection = getattr(root, "studio_connection", None)
        ggb_type = str(getattr(root, "ggb_type", "") or "").lower()
        class_name = type(root).__name__.lower()
        if not isinstance(connection, dict) and not ggb_type and any(
            token in class_name for token in ("text", "tex", "label", "decimal", "svg", "image")
        ):
            continue
        for member_index, (member, _anchors, pairs) in enumerate(_studio_edge_member_data(root)):
            if member in scene.unselectables or hasattr(member, "studio_edge_binding"):
                continue
            for edge_index, (world_start, world_end) in enumerate(pairs):
                fixed_start = _studio_project_world_to_fixed(scene, world_start)
                fixed_end = _studio_project_world_to_fixed(scene, world_end)
                distance, alpha, snapped_fixed = _studio_nearest_on_segment(pointer_fixed, fixed_start, fixed_end)
                if best is None or distance < best[0]:
                    snapped_world = np.asarray(world_start, dtype=float) + alpha * (np.asarray(world_end, dtype=float) - np.asarray(world_start, dtype=float))
                    best = (distance, name, member_index, edge_index, alpha, fixed_start, fixed_end, snapped_fixed, snapped_world, world_start, world_end)
    if best is None or (threshold is not None and best[0] > threshold):
        return None
    return {
        "target": best[1],
        "member_index": best[2],
        "edge_index": best[3],
        "alpha": best[4],
        "fixed_start": best[5],
        "fixed_end": best[6],
        "fixed": best[7],
        "world": best[8],
        "world_start": np.asarray(best[9], dtype=float),
        "world_end": np.asarray(best[10], dtype=float),
    }

def _studio_update_placement_preview(scene, point):
    if not _studio_editor_interaction_enabled(scene):
        _studio_clear_editor_hover(scene)
        return False
    placement_active = getattr(scene, "_studio_placement_kind", None) == "point"
    mode = getattr(scene, "_studio_interaction_mode", "view")
    path_modes = {"segment", "line", "dashed", "arrow", "polygon", "circle", "polyline", "square", "rectangle"}
    show_snap_point = placement_active or mode in {"point", "point_on_object", *path_modes}
    consume_motion = placement_active or mode in {"point", "point_on_object"}
    show_edge = show_snap_point or mode == "edge"
    if not show_edge:
        if getattr(scene, "_studio_placement_preview", None) is not None:
            _studio_remove_placement_preview(scene)
        return False

    hovered = _studio_closest_edge(scene, point)
    selected = getattr(scene, "_studio_selected_edge_snap", None) if mode == "edge" else None
    snap = hovered or selected
    if snap is None:
        _studio_remove_placement_preview(scene)
        return consume_motion

    def same_edge(left, right):
        return bool(left and right and left.get("target") == right.get("target") and left.get("member_index") == right.get("member_index") and left.get("edge_index") == right.get("edge_index"))

    center = np.asarray(snap["fixed"], dtype=float)
    members = []
    if mode == "edge":
        chosen = same_edge(snap, selected)
        separator = Line(snap["fixed_start"], snap["fixed_end"])
        separator.set_stroke(WHITE, width=5.0 if chosen else 4.0, opacity=0.14 if chosen else 0.08)
        edge = Line(snap["fixed_start"], snap["fixed_end"])
        edge.set_stroke(ORANGE if chosen else BLUE, width=3.0 if chosen else 2.3, opacity=0.86 if chosen else 0.58)
        members.extend([separator, edge])
    else:
        edge = Line(snap["fixed_start"], snap["fixed_end"])
        edge.set_stroke(BLUE, width=2.0, opacity=0.34)
        vertex = Circle(radius=0.058)
        vertex.move_to(center)
        vertex.set_fill(opacity=0)
        vertex.set_stroke(BLUE, width=1.5, opacity=0.82)
        members.extend([edge, vertex])

    preview = VGroup(*members)
    preview.fix_in_frame()
    previous = getattr(scene, "_studio_placement_preview", None)
    if previous is not None:
        for member in previous.get_family():
            while member in scene.unselectables:
                scene.unselectables.remove(member)
        previous.become(preview)
        previous.fix_in_frame()
        preview = previous
    else:
        scene.add(preview)
    for member in preview.get_family():
        if member not in scene.unselectables:
            scene.unselectables.append(member)
    scene._studio_placement_preview = preview
    scene._studio_placement_snap = hovered if show_snap_point else None
    return consume_motion

def _studio_remove_path_preview(scene):
    preview = getattr(scene, "_studio_path_preview", None)
    if preview is not None:
        scene.remove(preview)
        for member in preview.get_family():
            while member in scene.unselectables:
                scene.unselectables.remove(member)
    scene._studio_path_preview = None


def _studio_path_centers(scene):
    centers = []
    for entry in getattr(scene, "_studio_path_points", []):
        mobject = entry.get("mobject") if isinstance(entry, dict) else None
        if mobject is not None:
            centers.append(np.asarray(mobject.get_center(), dtype=float))
    return centers


def _studio_extended_fixed_line(start, end):
    start = np.asarray(start, dtype=float)
    end = np.asarray(end, dtype=float)
    direction = end - start
    length = float(np.linalg.norm(direction[:2]))
    if length <= 1e-8:
        direction = np.array([1.0, 0.0, 0.0])
    else:
        direction = direction / length
    center = (start + end) / 2
    return center - direction * 24, center + direction * 24


def _studio_direction_candidates(scene):
    candidates = []
    projected_axes, collapsed = _studio_global_axis_vectors(scene)
    for name in ("x", "y", "z"):
        vector = np.asarray(projected_axes[name][:2], dtype=float)
        length = float(np.linalg.norm(vector))
        if name not in collapsed and length > 1e-7:
            candidates.append(vector / length)
    for root in getattr(scene, "_studio_object_registry", {}).values():
        if not bool(getattr(root, "ggb_visible", True)):
            continue
        binding = getattr(root, "studio_edge_binding", None)
        ggb_type = str(getattr(root, "ggb_type", "")).lower()
        if isinstance(root, Dot) or isinstance(binding, dict) or ggb_type in {"point", "point3d"}:
            continue
        for member in root.get_family():
            if not isinstance(member, VMobject):
                continue
            try:
                anchors = np.asarray(member.get_anchors(), dtype=float)
            except Exception:
                continue
            for start, end in zip(anchors[:-1], anchors[1:]):
                fixed_start = _studio_project_world_to_fixed(scene, start)
                fixed_end = _studio_project_world_to_fixed(scene, end)
                vector = np.asarray((fixed_end - fixed_start)[:2], dtype=float)
                length = float(np.linalg.norm(vector))
                if length > 1e-7:
                    candidates.append(vector / length)
    return candidates


def _studio_constrain_path_cursor(scene, origin, cursor):
    origin_fixed = np.asarray(_studio_project_world_to_fixed(scene, origin), dtype=float)
    cursor_fixed = np.asarray(_studio_project_world_to_fixed(scene, cursor), dtype=float)
    delta = cursor_fixed[:2] - origin_fixed[:2]
    distance = float(np.linalg.norm(delta))
    if distance <= 1e-8:
        return np.asarray(cursor, dtype=float)
    direction = delta / distance
    candidates = _studio_direction_candidates(scene)
    if not candidates:
        return np.asarray(cursor, dtype=float)
    ranked = sorted(
        ((abs(float(np.dot(direction, candidate))), candidate) for candidate in candidates),
        key=lambda item: item[0],
        reverse=True,
    )
    shift = _studio_shift_is_down(0, scene)
    locked = getattr(scene, "_studio_path_locked_direction", None)
    if shift and locked is not None:
        chosen = np.asarray(locked, dtype=float)
    elif shift or ranked[0][0] >= math.cos(math.radians(8.0)):
        chosen = np.asarray(ranked[0][1], dtype=float)
        if float(np.dot(direction, chosen)) < 0:
            chosen = -chosen
        if shift:
            scene._studio_path_locked_direction = chosen.copy()
    else:
        scene._studio_path_locked_direction = None
        return np.asarray(cursor, dtype=float)
    if not shift:
        scene._studio_path_locked_direction = None
    snapped_fixed = cursor_fixed.copy()
    snapped_fixed[:2] = origin_fixed[:2] + chosen * distance
    return np.asarray(scene.camera.frame.from_fixed_frame_point(snapped_fixed), dtype=float)


def _studio_update_path_preview(scene, point):
    mode = getattr(scene, "_studio_interaction_mode", "view")
    if mode not in {"segment", "line", "dashed", "arrow", "polygon", "circle", "polyline", "square", "rectangle"}:
        _studio_remove_path_preview(scene)
        return False
    points = _studio_path_centers(scene)
    if not points:
        return True
    picked = _studio_pick_named_point(scene, point)
    edge_snap = None if picked is not None else _studio_closest_edge(scene, point)
    if picked is not None:
        cursor = np.asarray(picked[1].get_center(), dtype=float)
    elif edge_snap is not None:
        cursor = np.asarray(edge_snap["world"], dtype=float)
    else:
        first_entry = scene._studio_path_points[0]
        first_pointer = np.asarray(first_entry.get("pointer", first_entry["mobject"].get_center()), dtype=float)
        cursor = points[0] + _studio_view_plane_delta(scene, first_pointer, point)
        cursor = _studio_constrain_path_cursor(scene, points[-1], cursor)
    fixed_points = [_studio_project_world_to_fixed(scene, value) for value in points]
    fixed_cursor = _studio_project_world_to_fixed(scene, cursor)
    members = []
    if mode == "circle":
        radius = max(0.001, float(np.linalg.norm((fixed_cursor - fixed_points[0])[:2])))
        members.append(Circle(radius=radius).move_to(fixed_points[0]).set_fill(BLUE, opacity=0.06).set_stroke(BLUE, width=2.0, opacity=0.78))
    elif mode == "square" and len(points) >= 1:
        base = cursor - points[0]
        normal = np.asarray(scene._studio_path_points[0].get("view_normal", _studio_view_plane_normal(scene)), dtype=float)
        perpendicular = np.cross(normal, base)
        if float(np.linalg.norm(perpendicular)) > 1e-8:
            perpendicular = perpendicular / np.linalg.norm(perpendicular) * np.linalg.norm(base)
            corners = [points[0], cursor, cursor + perpendicular, points[0] + perpendicular]
            members.append(Polygon(*[_studio_project_world_to_fixed(scene, value) for value in corners]).set_fill(BLUE, opacity=0.10).set_stroke(BLUE, width=2.0, opacity=0.78))
    elif mode == "rectangle" and len(points) >= 2:
        base = points[1] - points[0]
        normal = np.asarray(scene._studio_path_points[0].get("view_normal", _studio_view_plane_normal(scene)), dtype=float)
        perpendicular = np.cross(normal, base)
        length = float(np.linalg.norm(perpendicular))
        if length > 1e-8:
            perpendicular = perpendicular / length
            height = float(np.dot(cursor - points[1], perpendicular))
            offset = perpendicular * height
            corners = [points[0], points[1], points[1] + offset, points[0] + offset]
            members.append(Polygon(*[_studio_project_world_to_fixed(scene, value) for value in corners]).set_fill(BLUE, opacity=0.10).set_stroke(BLUE, width=2.0, opacity=0.78))
    elif mode == "line":
        start, end = _studio_extended_fixed_line(fixed_points[0], fixed_cursor)
        members.append(Line(start, end).set_stroke(BLUE, width=2.0, opacity=0.72))
    elif mode == "dashed":
        members.append(DashedLine(fixed_points[0], fixed_cursor, dash_length=0.12).set_stroke(BLUE, width=2.0, opacity=0.72))
    elif mode == "arrow":
        members.append(Arrow(fixed_points[0], fixed_cursor, buff=0).set_stroke(BLUE, width=2.0, opacity=0.78))
    else:
        preview_points = [*fixed_points, fixed_cursor]
        closes = mode == "polygon" and len(points) >= 3 and picked is not None and picked[0] == scene._studio_path_points[0].get("name")
        if closes:
            preview_points[-1] = fixed_points[0]
            shape = Polygon(*fixed_points).set_fill(BLUE, opacity=0.10).set_stroke(BLUE, width=2.0, opacity=0.78)
        else:
            shape = VMobject().set_points_as_corners(preview_points).set_stroke(BLUE, width=2.0, opacity=0.72)
        members.append(shape)
    for value in [*fixed_points, fixed_cursor]:
        members.append(Circle(radius=0.045).move_to(value).set_fill(BLUE, opacity=0.35).set_stroke(BLUE, width=1.2, opacity=0.85))
    preview = VGroup(*members).fix_in_frame()
    previous = getattr(scene, "_studio_path_preview", None)
    if previous is not None:
        for member in previous.get_family():
            while member in scene.unselectables:
                scene.unselectables.remove(member)
        previous.become(preview)
        previous.fix_in_frame()
        preview = previous
    else:
        scene.add(preview)
    for member in preview.get_family():
        if member not in scene.unselectables:
            scene.unselectables.append(member)
    scene._studio_path_preview = preview
    return True


def _studio_cancel_path(scene, rollback=True):
    created_names = [
        str(entry.get("name", ""))
        for entry in getattr(scene, "_studio_path_points", [])
        if isinstance(entry, dict) and entry.get("created") and entry.get("name")
    ]
    if rollback and created_names:
        for name in created_names:
            point = scene._studio_object_registry.pop(name, None)
            if point is None:
                continue
            scene.remove(point)
            for member in point.get_family():
                while member in scene.unselectables:
                    scene.unselectables.remove(member)
            scene._studio_object_overlays.pop(name, None)
            scene._studio_base_transforms.pop(name, None)
            scene._studio_keyframe_states.pop(name, None)
            scene._studio_keyframe_updaters.pop(name, None)
            if point in getattr(scene, "selection", []):
                scene.clear_selection()
        _studio_emit_geometry_edit({"kind": "cancel-created-points", "names": created_names})
    scene._studio_path_points = []
    scene._studio_path_locked_direction = None
    _studio_remove_path_preview(scene)


def _studio_commit_live_path(scene, style=None):
    entries = list(getattr(scene, "_studio_path_points", []))
    names = [entry.get("name") for entry in entries if isinstance(entry, dict) and entry.get("name")]
    mode = style or getattr(scene, "_studio_interaction_mode", "segment")
    required = 3 if mode == "polygon" else 2
    if len(names) < required:
        return False
    connection_style = {"line": "infinite_line", "dashed": "dashed", "arrow": "arrow", "polygon": "polygon", "circle": "circle", "segment": "segment", "polyline": "segment"}.get(mode, "segment")
    connection_type = {"infinite_line": "Line", "dashed": "DashedLine", "arrow": "Arrow", "polygon": "Polygon", "circle": "Circle", "segment": "Line"}.get(connection_style, "VMobject")
    circle_normal = entries[0].get("view_normal") if connection_style == "circle" and entries else None
    live_name, connection = _studio_add_live_connection(scene, names, connection_style, normal=circle_normal)
    internal_vertices = []
    if connection_style == "polygon":
        internal_vertices = [entry["name"] for entry in entries if entry.get("created") and entry.get("name")]
        for vertex_name in internal_vertices:
            _studio_make_internal_vertex(scene, vertex_name)
    point = np.asarray(connection.get_center(), dtype=float)
    fixed = _studio_project_world_to_fixed(scene, point)
    payload = {
        "world": [round(float(value), 6) for value in point[:3]],
        "fixed": [round(float(value), 6) for value in fixed[:3]],
        "target": None,
        "targetType": connection_type,
        "targets": names,
        "connectionStyle": connection_style,
        "circleNormal": [round(float(value), 8) for value in circle_normal] if circle_normal is not None else None,
        "name": live_name,
        "liveCommitted": True,
        "mode": "add",
        "kind": "connect",
        "internalVertices": internal_vertices,
    }
    encoded = base64.b64encode(json.dumps(payload, ensure_ascii=False).encode("utf-8")).decode("ascii")
    _studio_cancel_path(scene, rollback=False)
    print(f"MANIM_STUDIO_PLACEMENT_COMMIT:{encoded}", flush=True)
    return True


def _studio_emit_live_point_commit(scene, name, mobject, snap):
    world = np.asarray(mobject.get_center(), dtype=float)
    fixed = _studio_project_world_to_fixed(scene, world)
    payload = {
        "world": [round(float(value), 6) for value in world[:3]],
        "fixed": [round(float(value), 6) for value in fixed[:3]],
        "target": snap.get("target"),
        "targetType": None,
        "edgeMember": snap.get("member_index"),
        "edgeIndex": snap.get("edge_index"),
        "edgeAlpha": snap.get("alpha"),
        "name": name,
        "liveCommitted": True,
        "mode": "add",
        "kind": "point",
        "snapped": bool(snap.get("target")),
    }
    encoded = base64.b64encode(json.dumps(payload, ensure_ascii=False).encode("utf-8")).decode("ascii")
    print(f"MANIM_STUDIO_PLACEMENT_COMMIT:{encoded}", flush=True)


def _studio_commit_right_shape(scene, mode):
    entries = list(getattr(scene, "_studio_path_points", []))
    if mode == "square" and len(entries) == 2:
        first = np.asarray(entries[0]["mobject"].get_center(), dtype=float)
        second = np.asarray(entries[1]["mobject"].get_center(), dtype=float)
        normal = np.asarray(entries[0].get("view_normal", _studio_view_plane_normal(scene)), dtype=float)
        base = second - first
        perpendicular = np.cross(normal, base)
        length = float(np.linalg.norm(perpendicular))
        if length <= 1e-8:
            return False
        offset = perpendicular / length * np.linalg.norm(base)
        derived = [second + offset, first + offset]
    elif mode == "rectangle" and len(entries) == 3:
        first = np.asarray(entries[0]["mobject"].get_center(), dtype=float)
        second = np.asarray(entries[1]["mobject"].get_center(), dtype=float)
        third = np.asarray(entries[2]["mobject"].get_center(), dtype=float)
        derived = [first + (third - second)]
    else:
        return False

    parts = []
    for world in derived:
        name, mobject = _studio_add_live_point(scene, world, {})
        entries.append({"name": name, "mobject": mobject, "pointer": world, "view_normal": entries[0].get("view_normal"), "created": True})
        fixed = _studio_project_world_to_fixed(scene, world)
        parts.append({
            "kind": "point",
            "world": [round(float(value), 6) for value in world[:3]],
            "fixed": [round(float(value), 6) for value in fixed[:3]],
            "target": None,
            "targetType": None,
            "name": name,
            "liveCommitted": True,
        })

    names = [entry["name"] for entry in entries]
    live_name, connection = _studio_add_live_connection(scene, names, mode, normal=entries[0].get("view_normal"))
    internal_vertices = [entry["name"] for entry in entries if entry.get("created") and entry.get("name")]
    for vertex_name in internal_vertices:
        _studio_make_internal_vertex(scene, vertex_name)
    center = np.asarray(connection.get_center(), dtype=float)
    fixed = _studio_project_world_to_fixed(scene, center)
    parts.append({
        "kind": "connect",
        "world": [round(float(value), 6) for value in center[:3]],
        "fixed": [round(float(value), 6) for value in fixed[:3]],
        "target": None,
        "targetType": "Square" if mode == "square" else "Rectangle",
        "targets": names,
        "connectionStyle": mode,
        "name": live_name,
        "liveCommitted": True,
    })
    payload = {
        "kind": "compound",
        "world": parts[-1]["world"],
        "fixed": parts[-1]["fixed"],
        "target": None,
        "targetType": "Square" if mode == "square" else "Rectangle",
        "liveCommitted": True,
        "parts": parts,
        "shape": mode,
        "internalVertices": internal_vertices,
    }
    encoded = base64.b64encode(json.dumps(payload, ensure_ascii=False).encode("utf-8")).decode("ascii")
    _studio_cancel_path(scene, rollback=False)
    print(f"MANIM_STUDIO_PLACEMENT_COMMIT:{encoded}", flush=True)
    return True


def _studio_path_click(scene, point):
    mode = getattr(scene, "_studio_interaction_mode", "view")
    if mode not in {"segment", "line", "dashed", "arrow", "polygon", "circle", "polyline", "square", "rectangle"}:
        return False
    picked = _studio_pick_named_point(scene, point)
    entries = scene._studio_path_points
    created = picked is None
    if picked is None:
        snap = _studio_closest_edge(scene, point) or {}
        if snap:
            world = np.asarray(snap.get("world", point), dtype=float)
        elif entries:
            first_pointer = np.asarray(entries[0].get("pointer", entries[0]["mobject"].get_center()), dtype=float)
            world = np.asarray(entries[0]["mobject"].get_center(), dtype=float) + _studio_view_plane_delta(scene, first_pointer, point)
            world = _studio_constrain_path_cursor(scene, entries[-1]["mobject"].get_center(), world)
            if mode == "rectangle" and len(entries) == 2:
                first = np.asarray(entries[0]["mobject"].get_center(), dtype=float)
                second = np.asarray(entries[1]["mobject"].get_center(), dtype=float)
                normal = np.asarray(entries[0].get("view_normal", _studio_view_plane_normal(scene)), dtype=float)
                perpendicular = np.cross(normal, second - first)
                length = float(np.linalg.norm(perpendicular))
                if length > 1e-8:
                    perpendicular = perpendicular / length
                    world = second + perpendicular * float(np.dot(world - second, perpendicular))
        else:
            world = np.asarray(point, dtype=float)
        name, mobject = _studio_add_live_point(scene, world, snap)
        _studio_emit_live_point_commit(scene, name, mobject, snap)
    else:
        name, mobject = picked
    if mode == "polygon" and len(entries) >= 3 and name == entries[0].get("name"):
        return _studio_commit_live_path(scene, "polygon")
    if entries and name == entries[-1].get("name"):
        return True
    entries.append({"name": name, "mobject": mobject, "pointer": np.asarray(point, dtype=float), "view_normal": _studio_view_plane_normal(scene) if not entries else entries[0].get("view_normal"), "created": created})
    if mode in {"segment", "line", "dashed", "arrow", "circle"} and len(entries) >= 2:
        return _studio_commit_live_path(scene, mode)
    if mode == "square" and len(entries) >= 2:
        return _studio_commit_right_shape(scene, "square")
    if mode == "rectangle" and len(entries) >= 3:
        return _studio_commit_right_shape(scene, "rectangle")
    _studio_update_path_preview(scene, point)
    return True
def _studio_unique_live_name(scene, prefix):
    number = 1
    registry = getattr(scene, "_studio_object_registry", {})
    while f"annotation_{prefix}_{number}" in registry:
        number += 1
    return f"annotation_{prefix}_{number}"


def _studio_follow_bound_point(mobject):
    segment = _studio_binding_segment(getattr(mobject, "studio_edge_binding", None))
    if segment is None:
        return
    _member_index, _edge_index, start, end = segment
    alpha = float(mobject.studio_edge_binding.get("alpha", 0.0))
    mobject.move_to((1.0 - alpha) * start + alpha * end)


def _studio_attach_billboard_point(scene, point, radius=0.065):
    """Keep a geometry point circular and constant-size in the rendered frame."""
    if getattr(point, "_studio_billboard_point", False):
        return point
    template = Circle(radius=radius).get_points().copy()

    def face_camera(mobject):
        frame = scene.camera.frame
        center = np.asarray(mobject.get_center(), dtype=float)
        fixed_center = np.asarray(frame.to_fixed_frame_point(center), dtype=float)
        focal = max(1e-8, float(frame.get_focal_distance()))
        depth_scale = max(0.02, 1.0 - fixed_center[2] * float(frame.get_scale()) / focal)
        mobject.set_points(np.array([
            frame.from_fixed_frame_point(fixed_center + depth_scale * local)
            for local in template
        ]))

    point.add_updater(face_camera)
    point._studio_billboard_point = True
    point._studio_billboard_updater = face_camera
    face_camera(point)
    return point


def _studio_add_live_point(scene, world, snap=None):
    snap = snap or {}
    name = _studio_unique_live_name(scene, "point")
    point = Dot(np.asarray(world, dtype=float), radius=0.065).set_fill(_STUDIO_POINT, opacity=1.0).set_stroke(_STUDIO_BACKGROUND, width=1.0).set_z_index(3)
    parent_name = str(snap.get("target", "") or "")
    parent = scene._studio_object_registry.get(parent_name) if parent_name else None
    point.studio_label = {"text": _studio_default_point_label(name), "visible": False}
    point.studio_edge_binding = {
        "parent": parent,
        "parent_name": parent_name,
        "member_index": int(snap.get("member_index", 0) or 0),
        "edge_index": int(snap.get("edge_index", 0) or 0),
        "alpha": float(snap.get("alpha", 0.0) or 0.0),
    }
    if parent is not None:
        point.add_updater(_studio_follow_bound_point)
        _studio_follow_bound_point(point)
    _studio_attach_billboard_point(scene, point)
    scene.add(point)
    scene._studio_object_registry[name] = point
    scene._studio_object_overlays[name] = np.identity(4)
    return name, point


def _studio_make_internal_vertex(scene, name):
    """Keep a construction vertex available to dependents but out of the UI."""
    point = getattr(scene, "_studio_object_registry", {}).get(str(name or ""))
    if point is None:
        return False
    point.studio_internal_vertex = True
    point.ggb_visible = False
    point.set_opacity(0.0)
    for member in point.get_family():
        if member not in scene.unselectables:
            scene.unselectables.append(member)
    if point in getattr(scene, "selection", []):
        if hasattr(scene, "remove_from_selection"):
            scene.remove_from_selection(point)
        else:
            scene.clear_selection()
    return True


def _studio_oriented_circle(center, radius, normal, color=_STUDIO_GEOMETRY, width=2.5):
    normal = np.asarray(normal, dtype=float)
    normal_length = float(np.linalg.norm(normal))
    normal = np.array([0.0, 0.0, 1.0]) if normal_length <= 1e-8 else normal / normal_length
    circle = Circle(radius=radius).set_fill(opacity=0).set_stroke(color, width=width)
    base_normal = np.array([0.0, 0.0, 1.0])
    cosine = float(np.clip(np.dot(base_normal, normal), -1.0, 1.0))
    axis = np.cross(base_normal, normal)
    axis_length = float(np.linalg.norm(axis))
    if axis_length > 1e-8:
        circle.rotate(float(np.arccos(cosine)), axis=axis / axis_length, about_point=ORIGIN)
    elif cosine < 0:
        circle.rotate(np.pi, axis=RIGHT, about_point=ORIGIN)
    return circle.move_to(np.asarray(center, dtype=float))


def _studio_rotate_vector(vector, angle, axis):
    vector = np.asarray(vector, dtype=float)
    axis = np.asarray(axis, dtype=float)
    length = float(np.linalg.norm(axis))
    if length <= 1e-8:
        return vector.copy()
    axis = axis / length
    return vector * np.cos(angle) + np.cross(axis, vector) * np.sin(angle) + axis * np.dot(axis, vector) * (1.0 - np.cos(angle))


def _studio_official_right_shape(points, style, normal):
    """Build a real ManimGL Square/Rectangle on the construction plane."""
    values = [np.asarray(point, dtype=float) for point in points]
    if len(values) < 4:
        return Square(side_length=1.0) if style == "square" else Rectangle(width=1.0, height=1.0)
    horizontal = values[1] - values[0]
    vertical = values[3] - values[0]
    width = max(0.001, float(np.linalg.norm(horizontal)))
    height = max(0.001, float(np.linalg.norm(vertical)))
    horizontal = horizontal / width
    vertical = vertical / height
    plane_normal = np.asarray(normal, dtype=float)
    normal_length = float(np.linalg.norm(plane_normal))
    if normal_length <= 1e-8:
        plane_normal = np.cross(horizontal, vertical)
        normal_length = float(np.linalg.norm(plane_normal))
    plane_normal = np.array([0.0, 0.0, 1.0]) if normal_length <= 1e-8 else plane_normal / normal_length
    vertical = np.cross(plane_normal, horizontal)
    if float(np.dot(vertical, values[3] - values[0])) < 0:
        vertical = -vertical
        plane_normal = -plane_normal
    shape = Square(side_length=width) if style == "square" else Rectangle(width=width, height=height)
    shape.apply_matrix(np.column_stack([horizontal, vertical, plane_normal]))
    return shape.move_to(np.mean(values, axis=0))


def _studio_constrain_right_shape_points(scene, names, style, normal, previous):
    """Keep four editable handles rectangular while one corner is dragged."""
    objects = [scene._studio_object_registry.get(name) for name in names]
    if len(objects) != 4 or any(value is None for value in objects):
        return [np.asarray(value.get_center(), dtype=float) for value in objects if value is not None]
    points = [np.asarray(value.get_center(), dtype=float) for value in objects]
    if previous is None or np.asarray(previous).shape != (4, 3):
        return points
    old = [np.asarray(value, dtype=float) for value in previous]
    changed = [index for index in range(4) if float(np.linalg.norm(points[index] - old[index])) > 1e-7]
    if style == "square" and len(changed) == 2:
        start = changed[0] if (changed[0] + 1) % 4 in changed else changed[1]
        end = (start + 1) % 4
        if end in changed:
            opposite_end = (start + 2) % 4
            opposite_start = (start + 3) % 4
            direction = old[end] - old[start]
            direction_length = float(np.linalg.norm(direction))
            moving_midpoint = 0.5 * (points[start] + points[end])
            fixed_midpoint = 0.5 * (old[opposite_start] + old[opposite_end])
            side_length = float(np.linalg.norm(moving_midpoint - fixed_midpoint))
            if direction_length > 1e-8 and side_length > 1e-8:
                direction = direction / direction_length
                half_edge = 0.5 * side_length * direction
                points[start] = moving_midpoint - half_edge
                points[end] = moving_midpoint + half_edge
                points[opposite_end] = fixed_midpoint + half_edge
                points[opposite_start] = fixed_midpoint - half_edge
                for point_object, value in zip(objects, points):
                    point_object.move_to(value)
                return points
    if len(changed) != 1:
        return points
    index = changed[0]
    opposite = (index + 2) % 4
    next_index = (index + 1) % 4
    previous_index = (index - 1) % 4
    moving = points[index]
    fixed = old[opposite]
    diagonal = fixed - moving
    if float(np.linalg.norm(diagonal)) <= 1e-8:
        return old
    if style == "square":
        plane_normal = np.asarray(normal, dtype=float)
        normal_length = float(np.linalg.norm(plane_normal))
        if normal_length <= 1e-8:
            plane_normal = np.cross(old[next_index] - old[index], old[previous_index] - old[index])
            normal_length = float(np.linalg.norm(plane_normal))
        plane_normal = np.array([0.0, 0.0, 1.0]) if normal_length <= 1e-8 else plane_normal / normal_length
        perpendicular = np.cross(plane_normal, diagonal)
        candidate = 0.5 * (diagonal + perpendicular)
        alternative = 0.5 * (diagonal - perpendicular)
        if float(np.dot(candidate, old[next_index] - old[index])) < float(np.dot(alternative, old[next_index] - old[index])):
            candidate, alternative = alternative, candidate
        points[next_index] = moving + candidate
        points[previous_index] = moving + alternative
    else:
        next_axis = old[next_index] - old[index]
        previous_axis = old[previous_index] - old[index]
        next_length = float(np.linalg.norm(next_axis))
        previous_length = float(np.linalg.norm(previous_axis))
        if next_length <= 1e-8 or previous_length <= 1e-8:
            return old
        next_axis = next_axis / next_length
        previous_axis = previous_axis / previous_length
        points[next_index] = moving + next_axis * float(np.dot(diagonal, next_axis))
        points[previous_index] = moving + previous_axis * float(np.dot(diagonal, previous_axis))
    points[opposite] = fixed
    for point_object, value in zip(objects, points):
        point_object.move_to(value)
    return points


def _studio_selected_circle(scene):
    connection = getattr(scene, "_studio_selected_construction", None)
    metadata = getattr(connection, "studio_connection", None)
    return connection if isinstance(metadata, dict) and metadata.get("style") == "circle" else None


def _studio_emit_circle_plane(scene, connection):
    if connection is None:
        return
    name = _studio_object_name(scene, connection)
    metadata = getattr(connection, "studio_connection", None)
    if not name or not isinstance(metadata, dict):
        return
    normal = np.asarray(metadata.get("normal", [0.0, 0.0, 1.0]), dtype=float)
    length = float(np.linalg.norm(normal))
    normal = np.array([0.0, 0.0, 1.0]) if length <= 1e-8 else normal / length
    _studio_emit_geometry_edit({"kind": "circle-plane", "name": name, "normal": [round(float(value), 8) for value in normal]})


def _studio_add_live_connection(scene, names, style="segment", normal=None):
    prefix = {"infinite_line": "line", "dashed": "dashed", "arrow": "arrow", "polygon": "polygon", "circle": "circle", "square": "square", "rectangle": "rectangle"}.get(style, "segment")
    name = _studio_unique_live_name(scene, prefix)
    points = [np.asarray(scene._studio_object_registry[target].get_center(), dtype=float) for target in names if target in scene._studio_object_registry]
    if style == "circle":
        initial_radius = max(0.001, float(np.linalg.norm(points[1] - points[0]))) if len(points) >= 2 else 1.0
        connection = Circle(radius=initial_radius).move_to(points[0] if points else ORIGIN)
    elif style in {"square", "rectangle"} and len(points) >= 4:
        connection = _studio_official_right_shape(points, style, normal if normal is not None else _studio_view_plane_normal(scene))
    elif style == "polygon" and len(points) >= 3:
        connection = Polygon(*points)
    elif style == "dashed" and len(points) >= 2:
        connection = DashedLine(points[0], points[1], dash_length=0.12)
    elif style == "arrow" and len(points) >= 2:
        connection = Arrow(points[0], points[1], buff=0)
    elif len(points) >= 2:
        connection = Line(points[0], points[1])
    else:
        connection = Line(LEFT, RIGHT)
    circle_normal = np.asarray(normal if normal is not None else _studio_view_plane_normal(scene), dtype=float)
    connection.studio_connection = {"point_names": list(names), "style": style, "normal": circle_normal}
    connection._studio_constraint_points = np.asarray(points, dtype=float).copy() if style in {"square", "rectangle"} and len(points) == 4 else None

    def follow(mobject):
        points = [np.asarray(scene._studio_object_registry[target].get_center(), dtype=float) for target in names if target in scene._studio_object_registry]
        if len(points) < 2:
            return
        current_style = str(mobject.studio_connection.get("style", style))
        current_normal = np.asarray(mobject.studio_connection.get("normal", circle_normal), dtype=float)
        if current_style in {"square", "rectangle"}:
            points = _studio_constrain_right_shape_points(
                scene,
                names,
                current_style,
                current_normal,
                getattr(mobject, "_studio_constraint_points", None),
            )
            mobject._studio_constraint_points = np.asarray(points, dtype=float).copy()
        signature = (current_style, *current_normal.tolist(), *np.asarray(points, dtype=float).reshape(-1).tolist())
        if signature == getattr(mobject, "_studio_connection_signature", None):
            return
        mobject._studio_connection_signature = signature
        if current_style == "circle":
            radius = max(0.001, float(np.linalg.norm(points[1] - points[0])))
            mobject.become(_studio_oriented_circle(points[0], radius, mobject.studio_connection.get("normal", circle_normal)))
        elif current_style in {"square", "rectangle"} and len(points) >= 4:
            mobject.become(_studio_official_right_shape(points, current_style, current_normal).set_fill(_STUDIO_GEOMETRY, opacity=0.04).set_stroke(_STUDIO_GEOMETRY, width=2.5))
        elif current_style == "polygon" and len(points) >= 3:
            mobject.become(Polygon(*points).set_fill(_STUDIO_GEOMETRY, opacity=0.04).set_stroke(_STUDIO_GEOMETRY, width=2.5))
        elif current_style == "dashed":
            mobject.become(DashedLine(points[0], points[-1], dash_length=0.12, color=_STUDIO_AUXILIARY).set_stroke(width=2.2))
        elif current_style == "arrow":
            mobject.become(Arrow(points[0], points[-1], buff=0, color=_STUDIO_GEOMETRY).set_stroke(width=2.5))
        elif current_style == "infinite_line":
            direction = points[1] - points[0]
            length = float(np.linalg.norm(direction))
            direction = np.array([1.0, 0.0, 0.0]) if length <= 1e-8 else direction / length
            mobject.become(Line(points[0] - direction * 20, points[0] + direction * 20, color=_STUDIO_GEOMETRY).set_stroke(width=2.5))
        else:
            mobject.set_points_as_corners(points)
            mobject.set_stroke(_STUDIO_GEOMETRY, width=2.5)

    connection.add_updater(follow)
    connection._studio_dependency_updater = follow
    follow(connection)
    connection.set_z_index(1)
    scene.add(connection)
    scene.bring_to_front(*[scene._studio_object_registry[target] for target in names if target in scene._studio_object_registry])
    scene._studio_object_registry[name] = connection
    scene._studio_object_overlays[name] = np.identity(4)
    return name, connection

def _studio_commit_placement(scene, point, persistent=False):
    mode = getattr(scene, "_studio_interaction_mode", "view")
    persistent = persistent or mode == "annotate"
    kind = getattr(scene, "_studio_placement_kind", None)
    if not kind and mode in {"point", "point_on_object"}:
        kind = "point"
        persistent = True
    if not kind:
        return False
    _studio_update_placement_preview(scene, point)
    snap = getattr(scene, "_studio_placement_snap", None) or {}
    if mode == "point_on_object" and not snap.get("target"):
        return False
    world = np.asarray(snap.get("world", point), dtype=float)
    fixed = np.asarray(snap.get("fixed", _studio_project_world_to_fixed(scene, world)), dtype=float)
    live_name = None
    if str(kind) == "point":
        live_name, _point = _studio_add_live_point(scene, world, snap)
    payload = {
        "world": [round(float(value), 6) for value in world[:3]],
        "fixed": [round(float(value), 6) for value in fixed[:3]],
        "target": snap.get("target"),
        "targetType": None,
        "edgeMember": snap.get("member_index"),
        "edgeIndex": snap.get("edge_index"),
        "edgeAlpha": snap.get("alpha"),
        "name": live_name,
        "liveCommitted": bool(live_name),
        "mode": "add",
        "kind": str(kind),
        "snapped": bool(snap.get("target")),
    }
    encoded = base64.b64encode(json.dumps(payload, ensure_ascii=False).encode("utf-8")).decode("ascii")
    if not persistent:
        scene._studio_placement_kind = None
    _studio_remove_placement_preview(scene)
    print(f"MANIM_STUDIO_PLACEMENT_COMMIT:{encoded}", flush=True)
    return True

def _studio_emit_geometry_edit(payload):
    encoded = base64.b64encode(json.dumps(payload, ensure_ascii=False).encode("utf-8")).decode("ascii")
    print(f"MANIM_STUDIO_GEOMETRY_EDIT:{encoded}", flush=True)


def _studio_binding_segment(binding):
    parent = binding.get("parent") if isinstance(binding, dict) else None
    if parent is None:
        return None
    members = _studio_edge_member_data(parent)
    if not members:
        return None
    member_index = min(max(0, int(binding.get("member_index", 0))), len(members) - 1)
    pairs = members[member_index][2]
    edge_index = min(max(0, int(binding.get("edge_index", 0))), len(pairs) - 1)
    return member_index, edge_index, pairs[edge_index][0], pairs[edge_index][1]


def _studio_detach_bound_point(scene, mobject):
    """Keep a constrained point independent from its parent's affine scale."""
    binding = getattr(mobject, "studio_edge_binding", None)
    parent = binding.get("parent") if isinstance(binding, dict) else None
    if parent is None:
        return False
    try:
        attached = any(member is mobject for member in parent.get_family()[1:])
    except Exception:
        attached = False
    if not attached:
        return False
    try:
        parent.remove(mobject)
    except Exception:
        return False
    if mobject not in scene.mobjects:
        scene.add(mobject)
    return True


def _studio_detach_bound_points(scene, parent):
    for candidate in getattr(scene, "_studio_object_registry", {}).values():
        binding = getattr(candidate, "studio_edge_binding", None)
        if isinstance(binding, dict) and binding.get("parent") is parent:
            _studio_detach_bound_point(scene, candidate)

def _studio_begin_point_drag(scene, mobject, point):
    binding = getattr(mobject, "studio_edge_binding", None)
    if not isinstance(binding, dict):
        binding = {"parent": None, "parent_name": "", "member_index": 0, "edge_index": 0, "alpha": 0.0}
        mobject.studio_edge_binding = binding
    _studio_detach_bound_point(scene, mobject)
    native_start = _studio_native_cursor_state(scene)
    scene._studio_point_drag = {
        "mobject": mobject,
        "name": _studio_object_name(scene, mobject),
        "binding": binding,
        "binding_start": {
            "parent": binding.get("parent"),
            "parent_name": str(binding.get("parent_name", "") or ""),
            "member_index": int(binding.get("member_index", 0)),
            "edge_index": int(binding.get("edge_index", 0)),
            "alpha": float(binding.get("alpha", 0.0)),
        },
        "original": mobject.copy(),
        # get_center() can expose a view backed by the mobject's point array.
        # move_to() mutates that storage, so keeping the view here turns an
        # absolute drag into cumulative motion on every rendered frame.
        "original_center": np.asarray(mobject.get_center(), dtype=float).copy(),
        "start_pointer": np.asarray(point, dtype=float),
        "start_fixed": np.asarray(scene.camera.frame.to_fixed_frame_point(point), dtype=float),
        # Keep the native client-pixel press position as the drag baseline.
        # An owned popup and its Electron owner can use different logical DPI
        # spaces.  Subtracting a pyglet press coordinate from a later Win32
        # cursor coordinate mixes those spaces and makes a tiny drag fly far
        # away.  Pixel-to-pixel displacement is invariant to that mismatch.
        "native_start_pixel": native_start["pixel"] if native_start is not None else None,
        "native_client_size": native_start["client_size"] if native_start is not None else None,
        "native_cursor_pixel": None,
        # GetAsyncKeyState can still be false in the first rendered frame of a
        # press. Do not interpret that transient state as an immediate release;
        # first observe the physical button down at least once.
        "native_button_seen_down": False,
        "accumulated_fixed": np.zeros(3),
        "incremental_events": 0,
        # Point handles must use the same absolute-pointer mapping as ordinary
        # selected models.  Pyglet's d_point can be DPI-scaled when the native
        # preview is embedded (for example at 144 DPI), which makes a point
        # outrun the mouse even though whole-object dragging remains correct.
        "prefer_incremental": False,
        "updaters": list(mobject.get_updaters()),
        "scene_state": _studio_capture_transform_state(scene),
        "detached": False,
        "changed": False,
    }
    _studio_update_point_hover(scene, point, active=True, mobject=mobject)
    return True


def _studio_pixel_drag_delta(start, current, width, height):
    """Convert a physical client-pixel gesture to Manim fixed-frame units."""
    delta = np.zeros(3)
    delta[0] = (float(current[0]) - float(start[0])) * float(FRAME_SHAPE[0]) / max(1, int(width))
    delta[1] = (float(start[1]) - float(current[1])) * float(FRAME_SHAPE[1]) / max(1, int(height))
    return delta


def _studio_native_point_drag_delta(scene, drag):
    """Return a delta from press position to the latest physical cursor.

    Native client pixels are used at both ends of the subtraction. This avoids
    mixing pyglet's logical-DPI press coordinate with the owned popup's physical
    Win32 cursor coordinate, which is what made embedded point drags overshoot.
    """
    state = _studio_native_cursor_state(scene)
    if state is None:
        return None
    start_pixel = drag.get("native_start_pixel")
    client_size = drag.get("native_client_size")
    if start_pixel is not None and client_size is not None:
        delta = _studio_pixel_drag_delta(
            start_pixel,
            state["pixel"],
            client_size[0],
            client_size[1],
        )
    else:
        current_fixed = np.asarray(scene.camera.frame.to_fixed_frame_point(state["point"]), dtype=float)
        delta = current_fixed - np.asarray(drag["start_fixed"], dtype=float)
    delta[2] = 0.0
    return delta if np.all(np.isfinite(delta)) else None


def _studio_update_point_drag(scene, point, modifiers=0, d_point=None):
    drag = getattr(scene, "_studio_point_drag", None)
    if not drag:
        return False
    mobject = drag["mobject"]
    binding = drag["binding"]
    parent = binding.get("parent") if isinstance(binding, dict) else None
    alt = bool(modifiers & pyglet_key.MOD_ALT)
    # Keep the absolute pointer as the preferred representation, matching
    # model dragging.  d_point is retained only as a fallback for the rare
    # embedded-focus event where the absolute pointer itself is stale; the
    # accumulator rejects whichever representation makes the implausible jump.
    delta_fixed = _studio_native_point_drag_delta(scene, drag)
    if delta_fixed is None:
        delta_fixed, stable_point = _studio_accumulate_drag(scene, drag, point, d_point)
    else:
        stable_fixed = np.asarray(drag["start_fixed"], dtype=float) + delta_fixed
        stable_point = np.asarray(scene.camera.frame.from_fixed_frame_point(stable_fixed), dtype=float)
    snap_threshold = 0.24
    if parent is None or alt:
        if parent is not None and alt and not drag["detached"]:
            mobject.clear_updaters()
            drag["detached"] = True
        movement = _studio_fixed_drag_to_world(scene, delta_fixed, drag["original_center"])
        free_position = drag["original_center"] + movement
        snap = None if alt or not hasattr(scene, "_studio_object_registry") else _studio_closest_edge(scene, stable_point, threshold=snap_threshold)
        drag["pending_snap"] = snap
        mobject.move_to(np.asarray(snap["world"], dtype=float) if snap is not None else free_position)
        drag["changed"] = float(np.linalg.norm(movement)) > 1e-6
        _studio_update_point_hover(scene, stable_point, active=True, mobject=mobject)
        return True
    parent_name = str(binding.get("parent_name", "") or "") or (_studio_object_name(scene, parent) or "")
    snap = _studio_closest_edge(scene, stable_point, threshold=snap_threshold, target=parent_name or None)
    if snap is None:
        if not drag["detached"]:
            mobject.clear_updaters()
            drag["detached"] = True
        movement = _studio_fixed_drag_to_world(scene, delta_fixed, drag["original_center"])
        mobject.move_to(drag["original_center"] + movement)
        drag["pending_snap"] = _studio_closest_edge(scene, stable_point, threshold=snap_threshold) if hasattr(scene, "_studio_object_registry") else None
        drag["changed"] = float(np.linalg.norm(movement)) > 1e-6
        _studio_update_point_hover(scene, stable_point, active=True, mobject=mobject)
        return True
    drag["pending_snap"] = snap
    binding["member_index"] = int(snap["member_index"])
    binding["edge_index"] = int(snap["edge_index"])
    binding["alpha"] = float(snap["alpha"])
    mobject.move_to(np.asarray(snap["world"], dtype=float))
    drag["changed"] = True
    _studio_update_point_hover(scene, stable_point, active=True, mobject=mobject)
    return True


def _studio_finish_point_drag(scene, commit=True):
    drag = getattr(scene, "_studio_point_drag", None)
    if not drag:
        return False
    mobject = drag["mobject"]
    if not commit:
        mobject.become(drag["original"])
        mobject.clear_updaters()
        for updater in drag["updaters"]:
            mobject.add_updater(updater)
    elif drag["changed"]:
        binding = drag["binding"]
        pending_snap = drag.get("pending_snap")
        if pending_snap is not None:
            binding["parent_name"] = str(pending_snap.get("target", "") or "")
            binding["parent"] = scene._studio_object_registry.get(binding["parent_name"])
            binding["member_index"] = int(pending_snap.get("member_index", 0))
            binding["edge_index"] = int(pending_snap.get("edge_index", 0))
            binding["alpha"] = float(pending_snap.get("alpha", 0.0))
            mobject.move_to(np.asarray(pending_snap["world"], dtype=float))
            drag["detached"] = False
        if drag["detached"]:
            binding["parent"] = None
            binding["parent_name"] = ""
        else:
            mobject.clear_updaters()
            for updater in drag["updaters"]:
                mobject.add_updater(updater)
        has_keyframes = bool(scene._studio_object_keyframes.get(drag["name"], []))
        if binding.get("parent") is None or has_keyframes:
            # A constrained point changes its edge alpha while it has no
            # animation track, so that edit belongs to the global construction.
            # Once keys exist, however, the point track owns the pose. Record
            # the actual drag delta as an overlay; otherwise every press of I
            # captures the identity matrix and the point never animates.
            changes = _studio_record_overlay_changes(scene, [(mobject, drag["original"])])
            # With no track, a drag changes the point's persistent base
            # position. With an existing track it is only the current pose
            # waiting to be captured by I; shifting every old key here makes
            # the whole track move and then appear to rebound.
            if not has_keyframes:
                _studio_emit_base_transform_changes(scene, changes)
        binding_start = drag.get("binding_start", {})
        binding_changed = (
            binding.get("parent") is not binding_start.get("parent")
            or str(binding.get("parent_name", "") or "") != str(binding_start.get("parent_name", "") or "")
            or int(binding.get("member_index", 0)) != int(binding_start.get("member_index", 0))
            or int(binding.get("edge_index", 0)) != int(binding_start.get("edge_index", 0))
            or abs(float(binding.get("alpha", 0.0)) - float(binding_start.get("alpha", 0.0))) > 1e-6
        )
        if binding_changed and not has_keyframes:
            payload = {
                "kind": "point-binding",
                "name": drag["name"],
                "parent": binding.get("parent_name") or None,
                "edgeMember": int(binding.get("member_index", 0)),
                "edgeIndex": int(binding.get("edge_index", 0)),
                "edgeAlpha": round(float(binding.get("alpha", 0.0)), 6),
            }
            _studio_emit_geometry_edit(payload)
        scene.undo_stack.append(drag["scene_state"])
        scene.redo_stack.clear()
        scene._studio_transform_undo_count = getattr(scene, "_studio_transform_undo_count", 0) + 1
        getattr(scene, "_studio_redo_actions", []).clear()
        scene._studio_undo_actions.append("object")
        print(f"MANIM_STUDIO_TRANSFORM_HISTORY:{scene._studio_transform_undo_count}", flush=True)
    scene._studio_point_drag = None
    _studio_remove_point_hover(scene)
    _studio_update_gizmo(scene, force=True)
    return True

def _studio_begin_edge_drag(scene, snap, point):
    if not snap or not snap.get("target"):
        return False
    root = scene._studio_object_registry.get(snap["target"])
    if root is None:
        return False
    _studio_detach_bound_points(scene, root)
    scene._studio_selected_edge_snap = snap
    midpoint = 0.5 * (np.asarray(snap["world_start"]) + np.asarray(snap["world_end"]))
    center = np.asarray(root.get_center(), dtype=float)
    connection = getattr(root, "studio_connection", None)
    point_names = list(connection.get("point_names", [])) if isinstance(connection, dict) and connection.get("style") in {"polygon", "square", "rectangle"} else []
    polygon_points = [
        (name, scene._studio_object_registry.get(name))
        for name in point_names
        if scene._studio_object_registry.get(name) is not None
    ]
    if len(polygon_points) >= 3:
        centers = [np.asarray(value.get_center(), dtype=float) for _name, value in polygon_points]
        best = None
        for index, (first, second) in enumerate(zip(centers, centers[1:] + centers[:1])):
            distance = float(np.linalg.norm(0.5 * (first + second) - midpoint))
            if best is None or distance < best[0]:
                best = (distance, index, first, second)
        _distance, edge_index, first, second = best
        first_item = polygon_points[edge_index]
        second_item = polygon_points[(edge_index + 1) % len(polygon_points)]
        edge_direction = second - first
        normal = np.asarray(connection.get("normal", _studio_view_plane_normal(scene)), dtype=float)
        movement = np.cross(normal, edge_direction)
        length = float(np.linalg.norm(movement))
        if length <= 1e-8:
            return False
        movement = movement / length
        if float(np.dot(midpoint - center, movement)) < 0:
            movement = -movement
        originals = [(first_item[1], first_item[1].copy()), (second_item[1], second_item[1].copy())]
        scene.clear_selection()
        scene.add_to_selection(root)
        scene._studio_edge_drag = {
            "name": snap["target"],
            "root": root,
            "direction_vector": movement,
            "point_originals": originals,
            "start_fixed": np.asarray(scene.camera.frame.to_fixed_frame_point(point), dtype=float),
            "accumulated_fixed": np.zeros(3),
            "scene_state": _studio_capture_transform_state(scene),
            "changed": False,
        }
        return True

    offset = midpoint - center
    length = float(np.linalg.norm(offset))
    if length <= 1e-8:
        edge_direction = np.asarray(snap["world_end"]) - np.asarray(snap["world_start"])
        movement = np.cross(_studio_view_plane_normal(scene), edge_direction)
        length = float(np.linalg.norm(movement))
        offset = movement if length > 1e-8 else RIGHT
        length = float(np.linalg.norm(offset))
    direction_vector = offset / max(1e-8, length)
    try:
        points = np.asarray(root.get_all_points(), dtype=float)
    except Exception:
        box = np.asarray(root.get_bounding_box(), dtype=float)
        points = box
    projections = np.dot(points, direction_vector)
    lower = float(np.min(projections))
    upper = float(np.max(projections))
    selected = float(np.dot(midpoint, direction_vector))
    outward = 1.0 if abs(selected - upper) <= abs(selected - lower) else -1.0
    opposite = lower if outward > 0 else upper
    extent = max(1e-5, upper - lower)
    fixed = center + direction_vector * (opposite - float(np.dot(center, direction_vector)))
    scene.clear_selection()
    scene.add_to_selection(root)
    scene._studio_edge_drag = {
        "name": snap["target"],
        "root": root,
        "direction_vector": direction_vector,
        "direction": outward,
        "extent": extent,
        "fixed": fixed,
        "start_fixed": np.asarray(scene.camera.frame.to_fixed_frame_point(point), dtype=float),
        "accumulated_fixed": np.zeros(3),
        "original": root.copy(),
        "scene_state": _studio_capture_transform_state(scene),
        "changed": False,
    }
    return True


def _studio_update_edge_drag(scene, point, d_point=None):
    drag = getattr(scene, "_studio_edge_drag", None)
    if not drag:
        return False
    delta, stable_point = _studio_accumulate_drag(scene, drag, point, d_point)
    direction = np.asarray(drag["direction_vector"], dtype=float)
    origin = np.asarray(drag.get("fixed", drag["root"].get_center()), dtype=float)
    projected_start = np.asarray(scene.camera.frame.to_fixed_frame_point(origin), dtype=float)
    projected_end = np.asarray(scene.camera.frame.to_fixed_frame_point(origin + direction), dtype=float)
    projected = (projected_end - projected_start)[:2]
    denominator = float(np.dot(projected, projected))
    amount = float(np.dot(delta[:2], projected) / denominator) if denominator > 1e-8 else float(-delta[1])
    if drag.get("point_originals"):
        for mobject, original in drag["point_originals"]:
            mobject.move_to(np.asarray(original.get_center(), dtype=float) + direction * amount)
        drag["changed"] = abs(amount) > 1e-4
    else:
        factor = max(0.01, (drag["extent"] + drag["direction"] * amount) / drag["extent"])
        matrix = np.identity(3) + (factor - 1.0) * np.outer(direction, direction)
        drag["root"].become(drag["original"])
        if hasattr(drag["root"], "apply_matrix"):
            drag["root"].apply_matrix(matrix, about_point=drag["fixed"])
        else:
            drag["root"].stretch(factor, int(np.argmax(np.abs(direction))), about_point=drag["fixed"])
        drag["changed"] = abs(factor - 1.0) > 1e-4
    pointer = stable_point
    scene._studio_selected_edge_snap = _studio_closest_edge(scene, pointer, threshold=None, target=drag["name"])
    _studio_update_placement_preview(scene, pointer)
    return True


def _studio_finish_edge_drag(scene, commit=True, persist_base=True):
    drag = getattr(scene, "_studio_edge_drag", None)
    if not drag:
        return False
    originals = drag.get("point_originals") or [(drag["root"], drag["original"])]
    if not commit:
        if drag.get("point_originals"):
            for mobject, original in originals:
                mobject.move_to(original.get_center())
        else:
            drag["root"].become(drag["original"])
    elif drag["changed"]:
        changes = _studio_record_overlay_changes(scene, originals)
        if persist_base:
            _studio_emit_base_transform_changes(scene, changes)
        scene.undo_stack.append(drag["scene_state"])
        scene.redo_stack.clear()
        scene._studio_transform_undo_count = getattr(scene, "_studio_transform_undo_count", 0) + 1
        getattr(scene, "_studio_redo_actions", []).clear()
        scene._studio_undo_actions.append("object")
        print(f"MANIM_STUDIO_TRANSFORM_HISTORY:{scene._studio_transform_undo_count}", flush=True)
    scene._studio_edge_drag = None
    _studio_update_placement_preview(scene, np.asarray(scene.mouse_point.get_center(), dtype=float))
    return True

def _studio_default_point_label(name):
    match = re.search(r"(\d+)$", str(name or ""))
    index = max(0, int(match.group(1)) - 1) if match else 0
    result = ""
    while True:
        result = chr(ord("A") + index % 26) + result
        index = index // 26 - 1
        if index < 0:
            return result


def _studio_remove_live_point_label(scene, point):
    label = getattr(point, "studio_label_mobject", None)
    if label is None:
        return
    scene.remove(label)
    for member in label.get_family():
        while member in scene.unselectables:
            scene.unselectables.remove(member)
    point.studio_label_mobject = None


def _studio_set_live_point_label(scene, name, text, visible):
    point = getattr(scene, "_studio_object_registry", {}).get(str(name or ""))
    if point is None:
        return False
    _studio_remove_live_point_label(scene, point)
    clean = str(text or _studio_default_point_label(name)).strip() or _studio_default_point_label(name)
    point.studio_label = {"text": clean, "visible": bool(visible)}
    if not visible:
        return True
    label = Text(clean, font_size=28, color=WHITE)
    label.fix_in_frame()

    def follow(mobject):
        fixed = _studio_project_world_to_fixed(scene, point.get_center())
        mobject.move_to(fixed + np.array([0.16, 0.24, 0.0]))
        visible_ids = {id(member) for root in scene.mobjects for member in root.get_family()}
        opacity = float(np.max(np.asarray(point.get_opacity(), dtype=float))) if id(point) in visible_ids else 0.0
        mobject.set_opacity(opacity)

    label.add_updater(follow)
    follow(label)
    scene.add(label)
    for member in label.get_family():
        if member not in scene.unselectables:
            scene.unselectables.append(member)
    point.studio_label_mobject = label
    return True

def _studio_emit_geometry_context(scene, mobject, point):
    name = _studio_object_name(scene, mobject)
    if not name:
        return False
    binding = getattr(mobject, "studio_edge_binding", None)
    connection = getattr(mobject, "studio_connection", None)
    kind = "character" if bool(getattr(mobject, "studio_character", False)) else "point" if isinstance(binding, dict) else "connection" if isinstance(connection, dict) else "object"
    payload = {
        "name": name,
        "kind": kind,
        "visible": bool(getattr(mobject, "ggb_visible", True)) and (not callable(getattr(mobject, "get_opacity", None)) or float(mobject.get_opacity()) > 0.001),
        "ggb": bool(getattr(mobject, "ggb_label", None)),
        "time": round(float(getattr(scene, "time", 0.0)), 4),
        "blink": bool(getattr(mobject, "studio_character_blink", True)),
        "mouth": bool(getattr(mobject, "studio_character_mouth", False)),
        "expression": str(getattr(mobject, "studio_character_expression", "neutral")),
    }
    if isinstance(binding, dict):
        label_state = getattr(mobject, "studio_label", {})
        payload["label"] = str(label_state.get("text", _studio_default_point_label(name))) if isinstance(label_state, dict) else _studio_default_point_label(name)
        payload["labelVisible"] = bool(label_state.get("visible", False)) if isinstance(label_state, dict) else False
        snap = _studio_closest_edge(scene, point)
        payload["parent"] = binding.get("parent_name") or None
        payload["edgeMember"] = int(binding.get("member_index", 0))
        payload["edgeIndex"] = int(binding.get("edge_index", 0))
        payload["edgeAlpha"] = round(float(binding.get("alpha", 0.0)), 6)
        if snap:
            payload["snap"] = {
                "parent": snap.get("target"),
                "edgeMember": int(snap.get("member_index", 0)),
                "edgeIndex": int(snap.get("edge_index", 0)),
                "edgeAlpha": round(float(snap.get("alpha", 0.0)), 6),
            }
    elif isinstance(connection, dict):
        payload["style"] = str(connection.get("style", "line"))
    encoded = base64.b64encode(json.dumps(payload, ensure_ascii=False).encode("utf-8")).decode("ascii")
    print(f"MANIM_STUDIO_GEOMETRY_CONTEXT:{encoded}", flush=True)
    return True
_STUDIO_AXES = {
    "x": (np.array([1.0, 0.0, 0.0]), RED),
    "y": (np.array([0.0, 1.0, 0.0]), GREEN),
    "z": (np.array([0.0, 0.0, 1.0]), BLUE),
}


def _studio_remove_gizmo(scene):
    gizmo = getattr(scene, "_studio_gizmo", None)
    if gizmo is not None:
        scene.remove(gizmo)
        for member in gizmo.get_family():
            while member in scene.unselectables:
                scene.unselectables.remove(member)
    scene._studio_gizmo = None
    scene._studio_gizmo_handles = []


def _studio_fixed_axis_vectors(scene, center):
    center_fixed = _studio_project_world_to_fixed(scene, center)
    vectors, collapsed = _studio_global_axis_vectors(scene)
    return center_fixed, vectors, collapsed


def _studio_open_curve(points, color, width=3.0, opacity=1.0):
    curve = VMobject()
    curve.set_points_as_corners(points)
    curve.set_stroke(color, width=width, opacity=opacity)
    curve.set_fill(opacity=0)
    curve.fix_in_frame()
    return curve


def _studio_screen_arrow(start, end, color, highlighted=False, active=False):
    """Build a perspective-proof 2D arrow from a straight shaft and tip."""
    vector = np.asarray(end, dtype=float) - np.asarray(start, dtype=float)
    vector[2] = 0.0
    length = max(1e-8, float(np.linalg.norm(vector[:2])))
    direction = vector / length
    perpendicular = np.array([-direction[1], direction[0], 0.0])
    tip_length = 0.115
    tip_half_width = 0.050
    tip_base = np.asarray(end, dtype=float) - direction * tip_length
    display_color = YELLOW if active else color
    shaft = Line(start, tip_base).set_stroke(display_color, width=3.0 if highlighted or active else 2.15, opacity=1.0)
    tip = Polygon(
        np.asarray(end, dtype=float),
        tip_base + perpendicular * tip_half_width,
        tip_base - perpendicular * tip_half_width,
    ).set_fill(display_color, opacity=1.0).set_stroke(display_color, width=0.8)
    shaft.fix_in_frame()
    tip.fix_in_frame()
    return shaft, tip


def _studio_handle_key(handle):
    if not handle:
        return None
    kind = handle.get("kind")
    if kind in {"axis", "axis-dot", "ring"}:
        return kind, handle.get("axis")
    if kind == "plane":
        return kind, *handle.get("axes", ())
    return (kind,)


def _studio_circle_points(center, radius, count=65):
    return [
        center + radius * np.array([np.cos(angle), np.sin(angle), 0.0])
        for angle in np.linspace(0.0, 2 * np.pi, count)
    ]


def _studio_world_ring_points(scene, center, normal, radius=0.72, count=73):
    normal = np.asarray(normal, dtype=float)
    helper = np.array([0.0, 0.0, 1.0]) if abs(normal[2]) < 0.8 else np.array([0.0, 1.0, 0.0])
    first = np.cross(normal, helper)
    first /= max(1e-8, float(np.linalg.norm(first)))
    second = np.cross(normal, first)
    center_fixed = _studio_project_world_to_fixed(scene, center)
    offsets = np.array([
        _studio_project_global_axis(scene, center, np.cos(angle) * first + np.sin(angle) * second)
        for angle in np.linspace(0.0, 2 * np.pi, count)
    ])
    projected_radius = max(1e-6, float(np.max(np.linalg.norm(offsets[:, :2], axis=1))))
    return [center_fixed + offset * (radius / projected_radius) for offset in offsets]


def _studio_add_overlay(scene, group, handles):
    group.fix_in_frame()
    scene.add(group)
    for member in group.get_family():
        if member not in scene.unselectables:
            scene.unselectables.append(member)
    scene._studio_gizmo = group
    scene._studio_gizmo_handles = handles


def _studio_selection_center(scene):
    """Read the transform origin from the selected objects themselves.

    InteractiveScene.selection is a wrapper Group whose cached bounding box can
    temporarily disagree with its children after a 3D drag.  The gizmo must
    never have an independent position, so rebuild the union bounds directly
    from the real selected mobjects on every update.
    """
    boxes = []
    for mobject in scene.selection:
        try:
            mobject.refresh_bounding_box(recurse_down=True)
            box = np.asarray(mobject.get_bounding_box(), dtype=float)
            if box.shape[0] >= 3 and np.isfinite(box).all():
                boxes.append(box)
        except Exception:
            continue
    if not boxes:
        return np.array(scene.selection.get_center(), dtype=float)
    lower = np.min(np.array([box[0] for box in boxes]), axis=0)
    upper = np.max(np.array([box[2] for box in boxes]), axis=0)
    return (lower + upper) / 2.0


def _studio_update_gizmo(scene, force=False):
    if not isinstance(scene, InteractiveScene):
        return
    if not _studio_editor_interaction_enabled(scene):
        _studio_remove_gizmo(scene)
        return
    mode = getattr(scene, "_studio_interaction_mode", "view")
    selection = list(scene.selection)
    selected_points = [
        mobject for mobject in selection
        if isinstance(getattr(mobject, "studio_edge_binding", None), dict)
    ]
    visible = (mode in {"move", "rotate", "scale"} and bool(selection)) or (mode == "select" and bool(selected_points))
    visible = visible and not getattr(scene, "_studio_modal_transform", None)
    if not visible:
        _studio_remove_gizmo(scene)
        return
    active_drag = getattr(scene, "_studio_transform_drag", None)
    center = _studio_selection_center(scene)
    frame = scene.camera.frame
    orientation = tuple(np.round(np.asarray(frame.uniforms.get("orientation", [0, 0, 0, 1]), dtype=float), 6))
    camera_center = tuple(np.round(np.asarray(frame.get_center(), dtype=float), 6))
    camera_size = (round(float(frame.get_width()), 6), round(float(frame.get_height()), 6))
    hover_key = getattr(scene, "_studio_gizmo_hover", None)
    active_key = _studio_handle_key(active_drag.get("handle")) if active_drag else None
    selected_point_centers = tuple(
        tuple(np.round(_studio_project_world_to_fixed(scene, mobject.get_center()), 6))
        for mobject in selected_points
    )
    signature = (mode, tuple(np.round(center, 6)), orientation, camera_center, camera_size, len(selection), selected_point_centers, hover_key, active_key)
    if not force and signature == getattr(scene, "_studio_gizmo_signature", None):
        return
    scene._studio_gizmo_signature = signature
    _studio_remove_gizmo(scene)
    center_fixed, directions, collapsed_axes = _studio_fixed_axis_vectors(scene, center)
    parts = []
    handles = []

    if mode == "select":
        for selected_point in selected_points:
            point_center = _studio_project_world_to_fixed(scene, selected_point.get_center())
            vertex = Circle(radius=0.105).set_fill(opacity=0).set_stroke(ORANGE, width=2.0, opacity=0.92)
            vertex.move_to(point_center).fix_in_frame()
            parts.append(vertex)
        if parts:
            _studio_add_overlay(scene, VGroup(*parts), handles)
        return

    if mode in {"move", "scale"}:
        # Blender keeps transform tools compact and at a stable screen size.
        length = 0.72
        for name, (_basis, color) in _STUDIO_AXES.items():
            if name in collapsed_axes:
                handle_key = ("axis-dot", name)
                active = active_key == handle_key
                highlighted = hover_key == handle_key
                display_color = YELLOW if active else color
                if mode == "move":
                    shape = Circle(radius=0.050 if highlighted or active else 0.046).set_fill(display_color, opacity=0.30 if highlighted or active else 0.18).set_stroke(display_color, width=2.4 if highlighted or active else 1.8, opacity=1.0)
                else:
                    shape = Square(side_length=0.095 if highlighted or active else 0.085).set_fill(display_color, opacity=1.0).set_stroke(display_color, width=1.2 if highlighted or active else 0.8)
                shape.move_to(center_fixed).fix_in_frame()
                parts.append(shape)
                handles.append({"kind": "axis-dot", "axis": name, "center": center_fixed.copy(), "radius": 0.07})
                continue
            end = center_fixed + directions[name] * length
            handle_key = ("axis", name)
            active = active_key == handle_key
            highlighted = hover_key == handle_key
            display_color = YELLOW if active else color
            if mode == "move":
                shaft, tip = _studio_screen_arrow(center_fixed, end, color, highlighted=highlighted, active=active)
                parts.extend([shaft, tip])
                shape = None
            else:
                shape = Line(center_fixed, end).set_stroke(display_color, width=3.0 if highlighted or active else 2.2)
                block = Square(side_length=0.118 if highlighted or active else 0.105).set_fill(display_color, opacity=1).set_stroke(display_color, width=1.2 if highlighted or active else 0.8)
                block.move_to(end)
                parts.append(block)
            if shape is not None:
                shape.fix_in_frame()
                parts.append(shape)
            handles.append({"kind": "axis", "axis": name, "start": center_fixed.copy(), "end": end.copy()})

        # Blender plane handles use the colour of the axis perpendicular to
        # that plane: XY is blue (Z normal), YZ is red (X normal), XZ is green
        # (Y normal).  Build an actual small parallelogram between both axes
        # instead of the previous centre-overlapping kite shape.
        plane_specs = (
            ("x", "y", BLUE),
            ("y", "z", RED),
            ("x", "z", GREEN),
        )
        for first, second, color in plane_specs:
            if first in collapsed_axes or second in collapsed_axes:
                continue
            offset = 0.19
            size = 0.115
            a = center_fixed + directions[first] * offset + directions[second] * offset
            b = a + directions[first] * size
            c = b + directions[second] * size
            d = a + directions[second] * size
            handle_key = ("plane", first, second)
            active = active_key == handle_key
            highlighted = hover_key == handle_key
            display_color = YELLOW if active else color
            plane = Polygon(a, b, c, d).set_fill(display_color, opacity=0.50 if highlighted or active else 0.24).set_stroke(display_color, width=2.0 if highlighted or active else 1.25, opacity=1.0 if highlighted or active else 0.92)
            plane.fix_in_frame()
            parts.append(plane)
            handles.append({"kind": "plane", "axes": (first, second), "polygon": np.array([a, b, c, d])})

        if mode == "scale":
            uniform_active = active_key == ("uniform",)
            uniform_hovered = hover_key == ("uniform",)
            outer = Circle(radius=0.90).set_stroke(YELLOW if uniform_active else WHITE, width=2.4 if uniform_hovered or uniform_active else 1.35, opacity=1.0 if uniform_hovered or uniform_active else 0.78).set_fill(opacity=0)
            outer.move_to(center_fixed).fix_in_frame()
            centre = Circle(radius=0.085).set_fill(WHITE, opacity=0.10).set_stroke(WHITE, width=1.25, opacity=0.82)
            centre.move_to(center_fixed).fix_in_frame()
            parts.extend([outer, centre])
            handles.append({"kind": "uniform", "center": center_fixed.copy(), "radius": 0.90})

    elif mode == "rotate":
        for name, (basis, color) in _STUDIO_AXES.items():
            points = _studio_world_ring_points(scene, center, basis, radius=0.72)
            handle_key = ("ring", name)
            active = active_key == handle_key
            highlighted = hover_key == handle_key
            parts.append(_studio_open_curve(points, YELLOW if active else color, width=3.4 if highlighted or active else 2.35, opacity=1.0 if highlighted or active else 0.92))
            handles.append({"kind": "ring", "axis": name, "points": np.asarray(points)})
        outer_points = _studio_circle_points(center_fixed, 0.90)
        outer_active = active_key == ("view-ring",)
        outer_hovered = hover_key == ("view-ring",)
        parts.append(_studio_open_curve(outer_points, YELLOW if outer_active else WHITE, width=2.5 if outer_hovered or outer_active else 1.45, opacity=1.0 if outer_hovered or outer_active else 0.82))
        handles.append({"kind": "view-ring", "center": center_fixed.copy(), "radius": 0.90})

    # A small Blender-like pivot target makes the actual transform origin
    # readable without competing with the selected object.
    pivot_ring = Circle(radius=0.075).set_fill(opacity=0).set_stroke(WHITE, width=1.1, opacity=0.78)
    pivot_dot = Circle(radius=0.022).set_fill(YELLOW, opacity=0.95).set_stroke(YELLOW, width=0.6, opacity=0.95)
    pivot_ring.move_to(center_fixed).fix_in_frame()
    pivot_dot.move_to(center_fixed).fix_in_frame()
    parts.extend([pivot_ring, pivot_dot])

    if parts:
        _studio_add_overlay(scene, VGroup(*parts), handles)


def _studio_point_segment_distance(point, start, end):
    vector = end[:2] - start[:2]
    denominator = float(np.dot(vector, vector))
    if denominator < 1e-8:
        return float(np.linalg.norm(point[:2] - start[:2]))
    alpha = max(0.0, min(1.0, float(np.dot(point[:2] - start[:2], vector) / denominator)))
    return float(np.linalg.norm(point[:2] - (start[:2] + alpha * vector)))


def _studio_point_in_polygon(point, polygon):
    x, y = point[:2]
    inside = False
    vertices = polygon[:, :2]
    previous = vertices[-1]
    for current in vertices:
        x1, y1 = previous
        x2, y2 = current
        if (y1 > y) != (y2 > y):
            denominator = y2 - y1
            if abs(denominator) < 1e-9:
                denominator = 1e-9 if denominator >= 0 else -1e-9
            crossing = (x2 - x1) * (y - y1) / denominator + x1
            if x < crossing:
                inside = not inside
        previous = current
    return inside


def _studio_hit_gizmo(scene, point):
    fixed = np.array(scene.camera.frame.to_fixed_frame_point(point), dtype=float)
    best = None
    best_distance = 1e9
    for handle in getattr(scene, "_studio_gizmo_handles", []):
        kind = handle["kind"]
        if kind == "plane" and _studio_point_in_polygon(fixed, handle["polygon"]):
            return handle
        if kind == "axis-dot":
            distance = float(np.linalg.norm((fixed - handle["center"])[:2]))
        if kind == "axis":
            distance = _studio_point_segment_distance(fixed, handle["start"], handle["end"])
        elif kind == "ring":
            points = handle["points"]
            distance = min(_studio_point_segment_distance(fixed, a, b) for a, b in zip(points, points[1:]))
        elif kind in {"uniform", "view-ring"}:
            distance = abs(float(np.linalg.norm((fixed - handle["center"])[:2])) - handle["radius"])
        elif kind != "axis-dot":
            continue
        if distance < best_distance:
            best, best_distance = handle, distance
    return best if best_distance <= 0.13 else None


def _studio_capture_transform_state(scene):
    gizmo = getattr(scene, "_studio_gizmo", None)
    if gizmo is not None:
        scene.remove(gizmo)
    try:
        return scene.get_state()
    finally:
        if gizmo is not None:
            scene.add(gizmo)


def _studio_reset_selected_position(scene):
    """Move the current selection's shared centre to the world origin."""
    if len(scene.selection) == 0:
        return False
    for selected in list(scene.selection):
        _studio_detach_bound_points(scene, selected)
    originals = [(mobject, mobject.copy()) for mobject in scene.selection]
    scene_state = _studio_capture_transform_state(scene)
    offset = -np.asarray(_studio_selection_center(scene), dtype=float)
    if float(np.linalg.norm(offset)) <= 1e-8:
        return True
    for mobject, _original in originals:
        mobject.shift(offset)
    changes = _studio_record_overlay_changes(scene, originals)
    _studio_emit_base_transform_changes(scene, changes)
    scene.undo_stack.append(scene_state)
    if len(scene.undo_stack) > scene.max_num_saved_states:
        scene.undo_stack.pop(0)
    scene.redo_stack.clear()
    scene._studio_transform_undo_count = getattr(scene, "_studio_transform_undo_count", 0) + 1
    getattr(scene, "_studio_redo_actions", []).clear()
    scene._studio_undo_actions.append("object")
    try:
        scene.selection.refresh_bounding_box(recurse_down=True)
    except Exception:
        pass
    _studio_update_gizmo(scene, force=True)
    print(f"MANIM_STUDIO_TRANSFORM_HISTORY:{scene._studio_transform_undo_count}", flush=True)
    return True


def _studio_begin_gizmo_drag(scene, handle, point, mode=None):
    if len(scene.selection) == 0:
        return False
    for selected in list(scene.selection):
        _studio_detach_bound_points(scene, selected)
    center = _studio_selection_center(scene)
    fixed = np.array(scene.camera.frame.to_fixed_frame_point(point), dtype=float)
    circle = _studio_selected_circle(scene)
    circle_normal = np.asarray(circle.studio_connection.get("normal", [0.0, 0.0, 1.0]), dtype=float).copy() if circle is not None else None
    scene._studio_transform_drag = {
        "mode": mode or getattr(scene, "_studio_interaction_mode", "move"),
        "handle": handle,
        "center": center,
        "center_fixed": _studio_project_world_to_fixed(scene, center),
        "start_fixed": fixed,
        "accumulated_fixed": np.zeros(3),
        "last_point": np.array(point, dtype=float),
        "originals": [(mobject, mobject.copy()) for mobject in scene.selection],
        "scene_state": _studio_capture_transform_state(scene),
        "changed": False,
        "circle": circle,
        "circle_normal": circle_normal,
    }
    _studio_update_gizmo(scene, force=True)
    return True


def _studio_finish_gizmo_drag(scene, commit, persist_base=True):
    drag = getattr(scene, "_studio_transform_drag", None)
    if not drag:
        return False
    if not commit:
        for mobject, original in drag["originals"]:
            mobject.become(original)
        if drag.get("circle") is not None and drag.get("circle_normal") is not None:
            drag["circle"].studio_connection["normal"] = drag["circle_normal"].copy()
    elif drag.get("changed"):
        changes = _studio_record_overlay_changes(scene, drag["originals"])
        if persist_base:
            _studio_emit_base_transform_changes(scene, changes)
        _studio_emit_circle_plane(scene, drag.get("circle"))
        scene.undo_stack.append(drag["scene_state"])
        if len(scene.undo_stack) > scene.max_num_saved_states:
            scene.undo_stack.pop(0)
        scene.redo_stack.clear()
        scene._studio_transform_undo_count = getattr(scene, "_studio_transform_undo_count", 0) + 1
        getattr(scene, "_studio_redo_actions", []).clear()
        scene._studio_undo_actions.append("object")
        print(f"MANIM_STUDIO_TRANSFORM_HISTORY:{scene._studio_transform_undo_count}", flush=True)
    try:
        scene.selection.refresh_bounding_box(recurse_down=True)
    except Exception:
        pass
    scene._studio_transform_drag = None
    _studio_update_gizmo(scene, force=True)
    return True


def _studio_projected_axis_amount(scene, center, axis, delta_fixed):
    vectors, collapsed = _studio_global_axis_vectors(scene)
    projected = vectors[axis]
    denominator = float(np.dot(projected[:2], projected[:2]))
    # When the constrained axis points into the camera its screen projection
    # collapses to a dot. Blender maps vertical mouse motion to depth in that
    # case, keeping the dot handle useful instead of freezing the transform.
    return float(np.dot(delta_fixed[:2], projected[:2]) / denominator) if axis not in collapsed and denominator > 1e-7 else float(-delta_fixed[1])


def _studio_update_gizmo_drag(scene, point, d_point=None):
    drag = getattr(scene, "_studio_transform_drag", None)
    if not drag or len(scene.selection) == 0:
        return False
    delta, stable_point = _studio_accumulate_drag(scene, drag, point, d_point)
    current = np.asarray(drag["start_fixed"], dtype=float) + delta
    handle = drag["handle"]
    for mobject, original in drag["originals"]:
        mobject.become(original)
    if drag.get("circle") is not None and drag.get("circle_normal") is not None:
        drag["circle"].studio_connection["normal"] = drag["circle_normal"].copy()
    mode = drag["mode"]
    center = drag["center"]
    kind = handle["kind"]
    if mode == "move":
        if kind in {"axis", "axis-dot"}:
            amount = float(-delta[1]) if kind == "axis-dot" else _studio_projected_axis_amount(scene, center, handle["axis"], delta)
            movement = _STUDIO_AXES[handle["axis"]][0] * amount
        elif kind == "plane":
            axes = handle["axes"]
            axis_vectors, _collapsed = _studio_global_axis_vectors(scene)
            projected = [axis_vectors[axis][:2] for axis in axes]
            coefficients = np.linalg.lstsq(np.column_stack(projected), delta[:2], rcond=None)[0]
            movement = sum(value * _STUDIO_AXES[axis][0] for value, axis in zip(coefficients, axes))
        else:
            movement = _studio_fixed_drag_to_world(scene, delta, center)
        for mobject, _original in drag["originals"]:
            mobject.shift(movement)
    elif mode == "rotate":
        previous = drag["start_fixed"] - drag["center_fixed"]
        current_vector = current - drag["center_fixed"]
        if np.linalg.norm(previous[:2]) > 1e-5 and np.linalg.norm(current_vector[:2]) > 1e-5:
            angle = float(np.arctan2(current_vector[1], current_vector[0]) - np.arctan2(previous[1], previous[0]))
            if kind == "ring":
                axis = _STUDIO_AXES[handle["axis"]][0]
            else:
                axis = scene.camera.frame.get_inverse_camera_rotation_matrix().T.dot(np.array([0.0, 0.0, 1.0]))
            for mobject, _original in drag["originals"]:
                mobject.rotate(angle, axis=axis, about_point=center)
            if drag.get("circle") is not None and drag.get("circle_normal") is not None:
                drag["circle"].studio_connection["normal"] = _studio_rotate_vector(drag["circle_normal"], angle, axis)
    elif mode == "scale":
        if kind in {"axis", "axis-dot"}:
            amount = float(-delta[1]) if kind == "axis-dot" else _studio_projected_axis_amount(scene, center, handle["axis"], delta)
            for mobject, _original in drag["originals"]:
                mobject.stretch(max(0.01, 1.0 + amount), {"x": 0, "y": 1, "z": 2}[handle["axis"]], about_point=center)
        elif kind == "plane":
            axes = handle["axes"]
            axis_vectors, _collapsed = _studio_global_axis_vectors(scene)
            projected = [axis_vectors[axis][:2] for axis in axes]
            coefficients = np.linalg.lstsq(np.column_stack(projected), delta[:2], rcond=None)[0]
            factor = max(0.01, 1.0 + float(np.mean(coefficients)))
            for axis in axes:
                for mobject, _original in drag["originals"]:
                    mobject.stretch(factor, {"x": 0, "y": 1, "z": 2}[axis], about_point=center)
        else:
            start_distance = max(1e-4, float(np.linalg.norm((drag["start_fixed"] - drag["center_fixed"])[:2])))
            distance = max(1e-4, float(np.linalg.norm((current - drag["center_fixed"])[:2])))
            for mobject, _original in drag["originals"]:
                mobject.scale(max(0.01, min(100.0, distance / start_distance)), about_point=center)
    drag["last_point"] = np.array(point, dtype=float)
    drag["changed"] = float(np.linalg.norm(delta[:2])) > 1e-4
    try:
        scene.selection.refresh_bounding_box(recurse_down=True)
    except Exception:
        pass
    _studio_update_gizmo(scene, force=True)
    return True


def _studio_finish_modal_transform(scene, commit, persist_base=True):
    transform = getattr(scene, "_studio_modal_transform", None)
    if not transform:
        return False
    guide = transform.get("guide")
    if guide is not None:
        scene.remove(guide)
        if guide in scene.unselectables:
            scene.unselectables.remove(guide)
    if commit:
        changes = _studio_record_overlay_changes(scene, transform["originals"])
        if persist_base:
            _studio_emit_base_transform_changes(scene, changes)
        _studio_emit_circle_plane(scene, transform.get("circle"))
        scene.undo_stack.append(transform["scene_state"])
        if len(scene.undo_stack) > scene.max_num_saved_states:
            scene.undo_stack.pop(0)
        scene.redo_stack.clear()
        scene._studio_transform_undo_count = getattr(scene, "_studio_transform_undo_count", 0) + 1
        getattr(scene, "_studio_redo_actions", []).clear()
        scene._studio_undo_actions.append("object")
        print(f"MANIM_STUDIO_TRANSFORM_HISTORY:{scene._studio_transform_undo_count}", flush=True)
    else:
        for mobject, original in transform["originals"]:
            mobject.become(original)
        if transform.get("circle") is not None and transform.get("circle_normal") is not None:
            transform["circle"].studio_connection["normal"] = transform["circle_normal"].copy()
    scene._studio_modal_transform = None
    scene._studio_transform_drag = None
    _studio_update_gizmo(scene, force=True)
    return True


def _studio_mouse_angle_delta(center_fixed, previous_fixed, current_fixed):
    """Return the signed incremental mouse angle used by Blender's R mode.

    Measuring consecutive vectors instead of comparing every frame with the
    launch vector avoids the +/- pi discontinuity and permits rotations beyond
    one full turn.
    """
    previous = np.asarray(previous_fixed, dtype=float)[:2] - np.asarray(center_fixed, dtype=float)[:2]
    current = np.asarray(current_fixed, dtype=float)[:2] - np.asarray(center_fixed, dtype=float)[:2]
    previous_length = float(np.linalg.norm(previous))
    current_length = float(np.linalg.norm(current))
    if previous_length <= 1e-5 or current_length <= 1e-5:
        return 0.0, False
    previous /= previous_length
    current /= current_length
    cross = previous[0] * current[1] - previous[1] * current[0]
    dot = float(np.clip(np.dot(previous, current), -1.0, 1.0))
    return float(np.arctan2(cross, dot)), True


def _studio_make_modal_guide(start, end, color=YELLOW):
    """Build the fixed-in-frame dashed guide used by Blender-style R/S modes."""
    guide = DashedLine(start, end, dash_length=0.08)
    guide.set_stroke(color, width=1.35, opacity=0.9)
    guide.fix_in_frame()
    return guide


def _studio_update_modal_guide(guide, start, end, color=YELLOW):
    """Replace a dashed guide's dash geometry without treating it as a Line.

    ``DashedLine`` is a VGroup whose points live on its child dashes. Calling
    ``put_start_and_end_on`` on the group raises because the group itself has no
    points. ``become`` safely replaces the whole dash family while retaining
    the object already registered with the scene and its unselectable list.
    """
    replacement = _studio_make_modal_guide(start, end, color)
    guide.become(replacement)
    guide.fix_in_frame()
    return guide


def _studio_begin_modal_transform(scene, mode):
    if not isinstance(scene, InteractiveScene) or mode not in {"move", "rotate", "scale"}:
        return False
    if getattr(scene, "_studio_modal_transform", None):
        _studio_finish_modal_transform(scene, commit=False)
    if len(scene.selection) == 0:
        picked = _studio_pick_mobject(scene, scene.mouse_point.get_center())
        if picked is not None:
            _studio_select_picked(scene, picked)
    if len(scene.selection) == 0:
        return False
    for selected in list(scene.selection):
        _studio_detach_bound_points(scene, selected)
    _studio_remove_gizmo(scene)
    frame = scene.camera.frame
    center = _studio_selection_center(scene)
    if center is None:
        return False
    point = np.array(scene.mouse_point.get_center(), dtype=float)
    center_fixed = _studio_project_world_to_fixed(scene, center)
    point_fixed = np.array(frame.to_fixed_frame_point(point), dtype=float)
    if float(np.linalg.norm((point_fixed - center_fixed)[:2])) < 0.04:
        point_fixed = center_fixed + np.array([0.6, 0.0, 0.0])
    scene_state = scene.get_state()
    circle = _studio_selected_circle(scene)
    circle_normal = np.asarray(circle.studio_connection.get("normal", [0.0, 0.0, 1.0]), dtype=float).copy() if circle is not None else None
    guide = None
    # Blender's G operation simply attaches the selection to the cursor.
    # Only R and S use the centre-to-cursor dashed measurement guide.
    if mode in {"rotate", "scale"}:
        guide = _studio_make_modal_guide(center_fixed, point_fixed)
        scene.add(guide)
        scene.unselectables.append(guide)
    scene._studio_modal_transform = {
        "mode": mode,
        "axis": None,
        "center": center,
        "center_fixed": center_fixed,
        "start_fixed": point_fixed,
        "previous_fixed": point_fixed.copy(),
        "angle": 0.0,
        "native_cursor_pixel": None,
        "last_point": point,
        "originals": [(mobject, mobject.copy()) for mobject in scene.selection],
        "scene_state": scene_state,
        "guide": guide,
        "circle": circle,
        "circle_normal": circle_normal,
    }
    return True


def _studio_update_modal_transform(scene, point):
    transform = getattr(scene, "_studio_modal_transform", None)
    if not transform or len(scene.selection) == 0:
        return False
    frame = scene.camera.frame
    current_fixed = np.array(frame.to_fixed_frame_point(point), dtype=float)
    center_fixed = transform["center_fixed"]
    start_fixed = transform["start_fixed"]
    transform["last_point"] = np.array(point, dtype=float)
    guide_end = current_fixed.copy()
    guide_end[2] = center_fixed[2]
    if float(np.linalg.norm((guide_end - center_fixed)[:2])) < 0.02:
        guide_end = center_fixed + np.array([0.02, 0.0, 0.0])
    axis = transform.get("axis")
    color = {"x": RED, "y": GREEN, "z": BLUE}.get(axis, YELLOW)
    if transform.get("guide") is not None:
        _studio_update_modal_guide(transform["guide"], center_fixed, guide_end, color)
    for mobject, original in transform["originals"]:
        mobject.become(original)
    if transform.get("circle") is not None and transform.get("circle_normal") is not None:
        transform["circle"].studio_connection["normal"] = transform["circle_normal"].copy()
    mode = transform["mode"]
    center = transform["center"]
    if mode == "move":
        delta_fixed = current_fixed - start_fixed
        delta_fixed[2] = 0
        if axis:
            basis = _STUDIO_AXES[axis][0]
            amount = _studio_projected_axis_amount(scene, center, axis, delta_fixed)
            delta = basis * amount
        else:
            delta = frame.from_fixed_frame_point(delta_fixed, relative=True)
        scene.selection.shift(delta)
    elif mode == "rotate":
        previous_fixed = transform.get("previous_fixed", start_fixed)
        delta_angle, valid_angle = _studio_mouse_angle_delta(center_fixed, previous_fixed, current_fixed)
        if valid_angle:
            transform["angle"] = float(transform.get("angle", 0.0) + delta_angle)
            transform["previous_fixed"] = current_fixed.copy()
            angle = transform["angle"]
            if axis:
                rotation_axis = {"x": np.array([1.0, 0.0, 0.0]), "y": np.array([0.0, 1.0, 0.0]), "z": np.array([0.0, 0.0, 1.0])}[axis]
            else:
                rotation_axis = frame.get_inverse_camera_rotation_matrix().T.dot(np.array([0.0, 0.0, 1.0]))
            for mobject, _original in transform["originals"]:
                mobject.rotate(angle, axis=rotation_axis, about_point=center)
            if transform.get("circle") is not None and transform.get("circle_normal") is not None:
                transform["circle"].studio_connection["normal"] = _studio_rotate_vector(transform["circle_normal"], angle, rotation_axis)
    elif mode == "scale":
        start_distance = max(1e-4, float(np.linalg.norm((start_fixed - center_fixed)[:2])))
        current_distance = max(1e-4, float(np.linalg.norm((current_fixed - center_fixed)[:2])))
        ratio = max(0.01, min(100.0, current_distance / start_distance))
        if axis:
            scene.selection.stretch(ratio, {"x": 0, "y": 1, "z": 2}[axis], about_point=center)
        else:
            scene.selection.scale(ratio, about_point=center)
    return True


def _studio_mouse_press(self, point, button, mods):
    if button & pyglet_mouse.LEFT and getattr(self, "_studio_interaction_mode", "view") != "annotate":
        for construction in getattr(self, "ggb_constructions", []):
            if construction.handle_control(point, "press"):
                return
    self.mouse_point.move_to(point)
    # Playback is a clean presentation surface.  Future runtime interactions
    # (for example a clickable card) are dispatched before this guard; editor
    # selection, construction and transforms stay paused-only.
    if not _studio_editor_interaction_enabled(self):
        return _original_mouse_press(self, point, button, mods)
    if getattr(self, "_studio_interaction_mode", "view") == "annotate" and button & pyglet_mouse.LEFT:
        fixed = _studio_project_world_to_fixed(self, point)
        payload = {"world": [float(x) for x in point[:3]], "fixed": [float(x) for x in fixed[:3]], "target": None, "targetType": None, "mode": "add", "source": "canvas-add"}
        encoded = base64.b64encode(json.dumps(payload).encode("utf-8")).decode("ascii")
        print(f"MANIM_STUDIO_ANNOTATION_REQUEST:{encoded}", flush=True)
        return
    character_target = getattr(self, "_studio_character_target", None)
    if isinstance(character_target, dict):
        if button & pyglet_mouse.RIGHT:
            payload = {**character_target, "canceled": True, "point": [float(value) for value in np.asarray(point, dtype=float)[:3]]}
            self._studio_character_target = None
            encoded = base64.b64encode(json.dumps(payload, ensure_ascii=False).encode("utf-8")).decode("ascii")
            print(f"MANIM_STUDIO_CHARACTER_TARGET:{encoded}", flush=True)
            return
        if button & pyglet_mouse.LEFT:
            picked = _studio_pick_mobject(self, point)
            target_name = _studio_object_name(self, picked) if picked is not None else ""
            if target_name == str(character_target.get("character", "")):
                picked = None
                target_name = ""
            target_point = np.asarray(picked.get_center() if picked is not None else point, dtype=float)
            payload = {**character_target, "target": target_name or "", "point": [round(float(value), 6) for value in target_point[:3]], "canceled": False}
            self._studio_character_target = None
            encoded = base64.b64encode(json.dumps(payload, ensure_ascii=False).encode("utf-8")).decode("ascii")
            print(f"MANIM_STUDIO_CHARACTER_TARGET:{encoded}", flush=True)
            return
    if getattr(self, "_studio_placement_kind", None):
        if button & pyglet_mouse.LEFT:
            _studio_commit_placement(self, point)
            return
        if button & pyglet_mouse.RIGHT:
            self._studio_placement_kind = None
            _studio_remove_placement_preview(self)
            print("MANIM_STUDIO_COMMAND:PLACEMENT_CANCEL", flush=True)
            return
    if getattr(self, "_studio_interaction_mode", "view") in {"point", "point_on_object"}:
        if button & pyglet_mouse.LEFT:
            picked = _studio_pick_point_for_press(self, point)
            if picked is not None:
                picked_point = picked[1]
                self.mouse_drag_point.move_to(point)
                self._studio_selected_construction = None
                self.clear_selection()
                self.add_to_selection(picked_point)
                _studio_update_gizmo(self, force=True)
                _studio_begin_point_drag(self, picked_point, point)
                return
            _studio_commit_placement(self, point, persistent=True)
            return
        if button & pyglet_mouse.RIGHT:
            self._studio_interaction_mode = "select"
            _studio_remove_placement_preview(self)
            print("MANIM_STUDIO_COMMAND:INTERACTION_MODE:select", flush=True)
            return
    if getattr(self, "_studio_interaction_mode", "view") in {"segment", "line", "dashed", "arrow", "polygon", "circle", "polyline", "square", "rectangle"}:
        if button & pyglet_mouse.LEFT:
            _studio_path_click(self, point)
            return
        if button & pyglet_mouse.RIGHT:
            _studio_cancel_path(self)
            return
    if isinstance(self, InteractiveScene) and button & pyglet_mouse.RIGHT:
        picked = _studio_pick_mobject(self, point)
        if picked is not None and _studio_emit_geometry_context(self, picked, point):
            return
    if getattr(self, "_studio_interaction_mode", "view") == "edge" and button & pyglet_mouse.LEFT:
        if _studio_begin_edge_drag(self, _studio_closest_edge(self, point), point):
            return
    if getattr(self, "_studio_modal_transform", None):
        if button & pyglet_mouse.LEFT:
            _studio_update_modal_transform(self, point)
            _studio_finish_modal_transform(self, commit=True)
            return
        if button & pyglet_mouse.RIGHT:
            _studio_finish_modal_transform(self, commit=False)
            return
    if getattr(self, "_studio_transform_drag", None) and button & pyglet_mouse.RIGHT:
        _studio_finish_gizmo_drag(self, commit=False)
        return
    if button & pyglet_mouse.MIDDLE:
        # Manual navigation always wins immediately over a preset transition.
        self._studio_camera_transition = None
        self._studio_middle_drag_mode = "pan" if _studio_shift_is_down(mods, self) else "pending"
        self._studio_middle_drag_started = time.perf_counter()
        self._studio_middle_drag_pending = np.zeros(3)
        self._studio_middle_drag_snapshot = self.camera.frame.copy()
        return _original_mouse_press(self, point, button, mods)
    mode = getattr(self, "_studio_interaction_mode", "view")
    if isinstance(self, InteractiveScene) and button & pyglet_mouse.LEFT and mode != "view":
        self.mouse_drag_point.move_to(point)
        self.regenerate_selection_search_set()
        if mode == "select":
            picked_named_point = _studio_pick_named_point(self, point)
            picked_point = picked_named_point[1] if picked_named_point is not None else None
            # Choosing "point" from an ambiguity menu selects it first. The
            # following press must start dragging immediately instead of
            # reopening the same point/edge/face chooser forever.
            if picked_point is not None and picked_point in self.selection and getattr(self, "_studio_selected_construction", None) is None and not _studio_shift_is_down(mods, self):
                self.mouse_drag_point.move_to(point)
                if len(self.selection) > 1:
                    _studio_begin_gizmo_drag(self, {"kind": "free", "axis": None}, point, mode="move")
                else:
                    _studio_begin_point_drag(self, picked_point, point)
                return
            if mods & pyglet_key.MOD_ALT:
                candidates = _studio_pick_candidates(self, point)
                if _studio_emit_selection_candidates(self, candidates, additive=_studio_shift_is_down(mods, self)):
                    return
            if picked_point is not None:
                self._studio_selected_construction = None
                if _studio_shift_is_down(mods, self):
                    self.toggle_from_selection(picked_point)
                    _studio_update_gizmo(self, force=True)
                    return
                self.clear_selection()
                self.add_to_selection(picked_point)
                _studio_update_gizmo(self, force=True)
                _studio_begin_point_drag(self, picked_point, point)
                return
            picked = _studio_pick_mobject(self, point)
            if picked is not None:
                if _studio_shift_is_down(mods, self):
                    self.toggle_from_selection(*_studio_selection_members(self, picked))
                    _studio_update_gizmo(self, force=True)
                    return
                members = _studio_selection_members(self, picked)
                if not members or any(member not in self.selection for member in members):
                    _studio_select_picked(self, picked)
                _studio_begin_gizmo_drag(self, {"kind": "free", "axis": None}, point, mode="move")
                return
            additive = _studio_shift_is_down(mods, self)
            if not additive:
                self.clear_selection()
                self._studio_selected_construction = None
            self._studio_select_additive = additive
            self._studio_select_start = np.array(self.camera.frame.to_fixed_frame_point(point), dtype=float)
            self.enable_selection()
            return
        handle = _studio_hit_gizmo(self, point)
        if handle is not None and _studio_begin_gizmo_drag(self, handle, point):
            return
        picked = _studio_pick_mobject(self, point)
        if picked is None:
            self.clear_selection()
            self._studio_selected_construction = None
            self._studio_gizmo_hover = None
            _studio_update_gizmo(self, force=True)
            return
        if picked is not None:
            expected = _studio_selection_members(self, picked)
            if any(member not in self.selection for member in expected):
                _studio_select_picked(self, picked)
                self._studio_gizmo_hover = None
        if len(self.selection) == 0:
            self._studio_transform_drag = None
            return
        # Selecting in a transform tool reveals the persistent gizmo.  The
        # transform itself begins only when one of its handles is dragged.
        _studio_update_gizmo(self, force=True)
        return
    return _original_mouse_press(self, point, button, mods)


def _studio_mouse_release(self, point, button, mods):
    if button & pyglet_mouse.LEFT:
        for construction in getattr(self, "ggb_constructions", []):
            if construction.handle_control(point, "release"):
                return
    if not _studio_editor_interaction_enabled(self):
        return _original_mouse_release(self, point, button, mods)
    if getattr(self, "_studio_point_drag", None) and button & (pyglet_mouse.LEFT | pyglet_mouse.RIGHT):
        _studio_finish_point_drag(self, commit=bool(button & pyglet_mouse.LEFT))
        return
    if getattr(self, "_studio_edge_drag", None) and button & (pyglet_mouse.LEFT | pyglet_mouse.RIGHT):
        _studio_finish_edge_drag(self, commit=bool(button & pyglet_mouse.LEFT))
        return
    if getattr(self, "_studio_modal_transform", None) and button & (pyglet_mouse.LEFT | pyglet_mouse.RIGHT):
        return
    if button & pyglet_mouse.MIDDLE:
        snapshot = getattr(self, "_studio_middle_drag_snapshot", None)
        if snapshot is not None:
            frame = self.camera.frame
            changed = np.linalg.norm(frame.get_center() - snapshot.get_center()) > 1e-6 or np.linalg.norm(frame.get_euler_angles() - snapshot.get_euler_angles()) > 1e-6 or abs(frame.get_height() - snapshot.get_height()) > 1e-6
            if changed:
                getattr(self, "_studio_redo_actions", []).clear()
                self._studio_undo_actions.append(("camera", snapshot))
                self._studio_transform_undo_count = getattr(self, "_studio_transform_undo_count", 0) + 1
                print(f"MANIM_STUDIO_TRANSFORM_HISTORY:{self._studio_transform_undo_count}", flush=True)
        self._studio_middle_drag_snapshot = None
        self._studio_middle_drag_mode = None
        self._studio_middle_drag_pending = np.zeros(3)
        return _original_mouse_release(self, point, button, mods)
    mode = getattr(self, "_studio_interaction_mode", "view")
    if isinstance(self, InteractiveScene) and button & pyglet_mouse.LEFT and mode != "view":
        self.mouse_point.move_to(point)
        if getattr(self, "_studio_transform_drag", None):
            _studio_finish_gizmo_drag(self, commit=True)
            return
        if mode == "select" and getattr(self, "is_selecting", False):
            self.is_selecting = False
            if self.selection_rectangle in self.mobjects:
                self.remove(self.selection_rectangle)
            start = getattr(self, "_studio_select_start", self.camera.frame.to_fixed_frame_point(point))[:2]
            current = self.camera.frame.to_fixed_frame_point(point)[:2]
            additions = []
            if float(np.linalg.norm(current - start)) < 0.06:
                picked = _studio_pick_mobject(self, point)
                if picked is not None:
                    additions.append(picked)
            else:
                box_lower = np.minimum(start, current)
                box_upper = np.maximum(start, current)
                self.regenerate_selection_search_set()
                for mobject in self.get_selection_search_set():
                    bounds = _studio_projected_bounds(self, mobject)
                    if bounds is None:
                        continue
                    lower, upper = bounds
                    if np.all(upper >= box_lower) and np.all(lower <= box_upper):
                        additions.append(mobject)
            expanded = []
            picked_construction = additions[0] if len(additions) == 1 and isinstance(getattr(additions[0], "studio_connection", None), dict) else None
            for candidate in additions:
                for member in _studio_selection_members(self, candidate):
                    if member not in expanded:
                        expanded.append(member)
            if getattr(self, "_studio_select_additive", False):
                self.add_to_selection(*[member for member in expanded if member not in self.selection])
                self._studio_selected_construction = None
            else:
                self.add_to_selection(*expanded)
                self._studio_selected_construction = picked_construction
        self._studio_transform_drag = None
        _studio_update_gizmo(self, force=True)
        return
    return _original_mouse_release(self, point, button, mods)


def _studio_mouse_motion(self, point, d_point):
    self.mouse_point.move_to(point)
    if not _studio_editor_interaction_enabled(self):
        _studio_clear_editor_hover(self)
        # Bypass InteractiveScene's orange selectable-object hover while the
        # timeline is playing.  Scene's base handler keeps normal window event
        # flow without running the expensive editor hit-test.
        return _original_mouse_motion(self, point, d_point)
    mode = getattr(self, "_studio_interaction_mode", "view")
    path_modes = {"segment", "line", "dashed", "arrow", "polygon", "circle", "polyline", "square", "rectangle"}
    if mode in {"select", "point", "point_on_object", *path_modes}:
        point_hovered = _studio_update_point_hover(self, point)
        if point_hovered:
            _studio_remove_placement_preview(self)
            if mode in {"point", "point_on_object"}:
                return
    else:
        _studio_remove_point_hover(self)
    if _studio_update_placement_preview(self, point):
        return
    if getattr(self, "_studio_interaction_mode", "view") in {"segment", "line", "dashed", "arrow", "polygon", "circle", "polyline", "square", "rectangle"} and _studio_update_path_preview(self, point):
        return
    if _studio_update_modal_transform(self, point):
        return
    if isinstance(self, InteractiveScene) and not getattr(self, "_studio_transform_drag", None):
        mode = getattr(self, "_studio_interaction_mode", "view")
        handle = _studio_hit_gizmo(self, point) if mode in {"move", "rotate", "scale"} else None
        hover_key = _studio_handle_key(handle)
        if hover_key != getattr(self, "_studio_gizmo_hover", None):
            self._studio_gizmo_hover = hover_key
            _studio_update_gizmo(self, force=True)
    if getattr(self, "_studio_forwarding_motion", False):
        return _original_mouse_motion(self, point, d_point)
    if isinstance(self, InteractiveScene):
        self._studio_forwarding_motion = True
        try:
            return _original_interactive_mouse_motion(self, point, d_point)
        finally:
            self._studio_forwarding_motion = False
    return _original_mouse_motion(self, point, d_point)


def _studio_blender_drag(self, point, d_point, buttons, modifiers):
    if buttons & pyglet_mouse.LEFT:
        for construction in getattr(self, "ggb_constructions", []):
            if construction.handle_control(point, "drag"):
                return
    if not _studio_editor_interaction_enabled(self):
        return _original_mouse_drag(self, point, d_point, buttons, modifiers)
    if buttons & pyglet_mouse.LEFT and _studio_update_point_drag(self, point, modifiers, d_point):
        return
    if buttons & pyglet_mouse.LEFT and _studio_update_edge_drag(self, point, d_point):
        return
    if buttons & pyglet_mouse.MIDDLE:
        self._studio_camera_transition = None
        mode = getattr(self, "_studio_middle_drag_mode", None)
        if mode is None:
            mode = "pan" if _studio_shift_is_down(modifiers, self) else "pending"
            self._studio_middle_drag_mode = mode
            self._studio_middle_drag_started = time.perf_counter()
            self._studio_middle_drag_pending = np.zeros(3)
        elif mode != "pan" and _studio_shift_is_down(modifiers, self):
            # Once a gesture is identified as Shift + middle mouse, lock it to
            # pan until release. It can never fall back to rotation mid-drag.
            mode = "pan"
            self._studio_middle_drag_mode = mode

        pending = getattr(self, "_studio_middle_drag_pending", np.zeros(3))
        if mode == "pan":
            self.camera.frame.shift(-(pending + d_point))
            self._studio_middle_drag_pending = np.zeros(3)
        else:
            pending = pending + d_point
            self._studio_middle_drag_pending = pending
            # Native focus transfer can delay the Shift flag for the first few
            # drag messages. Hold those pixels briefly instead of rotating, so
            # a pan gesture never produces the visible initial camera twist.
            # An embedded Mac gesture carries its own modifiers, so there is
            # no native focus transfer. The whole drag may fit in one packet.
            if not _studio_mac_preview and mode == "pending" and time.perf_counter() - self._studio_middle_drag_started < 0.075:
                return
            self._studio_middle_drag_mode = "rotate"
            self._studio_middle_drag_pending = np.zeros(3)
            frame_delta = self.camera.frame.to_fixed_frame_point(pending, relative=True)
            frame_delta *= self.pan_sensitivity
            self.camera.frame.increment_theta(-frame_delta[0])
            self.camera.frame.increment_phi(frame_delta[1])
        return
    mode = getattr(self, "_studio_interaction_mode", "view")
    if isinstance(self, InteractiveScene) and buttons & pyglet_mouse.LEFT and mode != "view":
        self.mouse_point.move_to(point)
        self.mouse_drag_point.move_to(point)
        drag = getattr(self, "_studio_transform_drag", None)
        if mode == "select" and getattr(self, "is_selecting", False):
            self.update_selection_rectangle(self.selection_rectangle)
            return
        if drag and len(self.selection) > 0:
            _studio_update_gizmo_drag(self, point, d_point)
            return
        if mode == "select" or not drag or len(self.selection) == 0:
            return
        _studio_update_gizmo_drag(self, point, d_point)
        return
    if getattr(self, "_studio_forwarding_drag", False):
        return _original_mouse_drag(self, point, d_point, buttons, modifiers)
    if isinstance(self, InteractiveScene):
        self._studio_forwarding_drag = True
        try:
            return _original_interactive_mouse_drag(self, point, d_point, buttons, modifiers)
        finally:
            self._studio_forwarding_drag = False
    return _original_mouse_drag(self, point, d_point, buttons, modifiers)


def _studio_key_press(self, symbol, modifiers):
    if symbol > 0x10FFFF:
        # Some Windows keyboard-layout messages arrive as pyglet sentinel
        # values rather than Unicode code points. InteractiveScene calls
        # chr(symbol) without Scene's overflow guard, so keep those events on
        # the safe base handler instead of crashing the live preview.
        return _original_key_press(self, symbol, modifiers)
    if getattr(self, "_studio_interaction_mode", "view") in {"segment", "line", "dashed", "arrow", "polygon", "circle", "polyline", "square", "rectangle"}:
        if symbol in {pyglet_key.ENTER, pyglet_key.RETURN}:
            _studio_commit_live_path(self)
            return
        if symbol == pyglet_key.ESCAPE:
            _studio_cancel_path(self)
            return
    if getattr(self, "_studio_point_drag", None) and symbol == pyglet_key.ESCAPE:
        _studio_finish_point_drag(self, commit=False)
        return
    if getattr(self, "_studio_edge_drag", None):
        if symbol == pyglet_key.ESCAPE:
            _studio_finish_edge_drag(self, commit=False)
            return
        if symbol == pyglet_key.I and not (modifiers & (pyglet_key.MOD_CTRL | pyglet_key.MOD_ALT)):
            _studio_finish_edge_drag(self, commit=True, persist_base=False)
            print("MANIM_STUDIO_COMMAND:INSERT_KEYFRAME", flush=True)
            return
    if symbol == pyglet_key.F and not (modifiers & (pyglet_key.MOD_CTRL | pyglet_key.MOD_ALT)):
        names = []
        for selected in list(getattr(self, "selection", [])):
            name = _studio_object_name(self, selected)
            value = self._studio_object_registry.get(name) if name else None
            if name and isinstance(getattr(value, "studio_edge_binding", None), dict) and name not in names:
                names.append(name)
        if len(names) >= 2:
            live_name, _connection = _studio_add_live_connection(self, names)
            point = np.asarray(self.mouse_point.get_center(), dtype=float)
            fixed = _studio_project_world_to_fixed(self, point)
            payload = {
                "world": [round(float(value), 6) for value in point[:3]],
                "fixed": [round(float(value), 6) for value in fixed[:3]],
                "target": None,
                "targetType": None,
                "targets": names,
                "connectionStyle": "line",
                "name": live_name,
                "liveCommitted": True,
                "mode": "add",
                "kind": "connect",
            }
            encoded = base64.b64encode(json.dumps(payload, ensure_ascii=False).encode("utf-8")).decode("ascii")
            print(f"MANIM_STUDIO_PLACEMENT_COMMIT:{encoded}", flush=True)
            return
    if (getattr(self, "_studio_placement_kind", None) or getattr(self, "_studio_interaction_mode", "view") == "annotate") and symbol == pyglet_key.ESCAPE:
        self._studio_placement_kind = None
        _studio_remove_placement_preview(self)
        print("MANIM_STUDIO_COMMAND:PLACEMENT_CANCEL", flush=True)
        return
    if symbol == pyglet_key.TAB and not (modifiers & (pyglet_key.MOD_CTRL | pyglet_key.MOD_ALT | pyglet_key.MOD_COMMAND)):
        next_mode = "select" if getattr(self, "_studio_interaction_mode", "view") in {"point", "point_on_object", "segment", "line", "dashed", "arrow", "polygon", "circle", "polyline", "square", "rectangle"} else "point_on_object"
        self._studio_interaction_mode = next_mode
        _studio_remove_placement_preview(self)
        _studio_update_gizmo(self, force=True)
        print(f"MANIM_STUDIO_COMMAND:INTERACTION_MODE:{next_mode}", flush=True)
        return
    modal = getattr(self, "_studio_modal_transform", None)
    if modal:
        if symbol in {pyglet_key.ESCAPE}:
            _studio_finish_modal_transform(self, commit=False)
            return
        if symbol in {pyglet_key.ENTER, pyglet_key.RETURN, pyglet_key.NUM_ENTER}:
            _studio_finish_modal_transform(self, commit=True)
            return
        if symbol == pyglet_key.I and not (modifiers & (pyglet_key.MOD_CTRL | pyglet_key.MOD_ALT)):
            _studio_poll_modal_cursor(self)
            _studio_finish_modal_transform(self, commit=True, persist_base=False)
            print("MANIM_STUDIO_COMMAND:INSERT_KEYFRAME", flush=True)
            return
        if 32 <= symbol <= 126 and chr(symbol).lower() in {"x", "y", "z"} and not (modifiers & (pyglet_key.MOD_CTRL | pyglet_key.MOD_ALT)):
            modal["axis"] = chr(symbol).lower()
            _studio_update_modal_transform(self, modal["last_point"])
            return
        if symbol == pyglet_key.Z and modifiers & (pyglet_key.MOD_CTRL | pyglet_key.MOD_COMMAND):
            _studio_finish_modal_transform(self, commit=False)
            return
    if getattr(self, "_studio_transform_drag", None) and symbol == pyglet_key.ESCAPE:
        _studio_finish_gizmo_drag(self, commit=False)
        return
    if getattr(self, "_studio_transform_drag", None) and symbol == pyglet_key.I and not (modifiers & (pyglet_key.MOD_CTRL | pyglet_key.MOD_ALT)):
        _studio_finish_gizmo_drag(self, commit=True, persist_base=False)
        print("MANIM_STUDIO_COMMAND:INSERT_KEYFRAME", flush=True)
        return
    if symbol == pyglet_key.Z and modifiers & (pyglet_key.MOD_CTRL | pyglet_key.MOD_COMMAND):
        command = "REDO" if modifiers & pyglet_key.MOD_SHIFT else "UNDO"
        print(f"MANIM_STUDIO_COMMAND:{command}", flush=True)
        return
    if symbol == pyglet_key.G and modifiers & pyglet_key.MOD_ALT and not (modifiers & (pyglet_key.MOD_CTRL | pyglet_key.MOD_SHIFT | pyglet_key.MOD_COMMAND)):
        _studio_reset_selected_position(self)
        return
    if symbol == pyglet_key.SPACE and not _studio_has_playback_modifier(modifiers):
        if getattr(self, "_studio_space_down", False):
            return
        self._studio_space_down = True
        print("MANIM_STUDIO_COMMAND:PLAY_PAUSE", flush=True)
        return
    if symbol == pyglet_key.SPACE:
        return
    if symbol == pyglet_key.HOME:
        print("MANIM_STUDIO_COMMAND:CAMERA_VIEW:center", flush=True)
        return
    if symbol == pyglet_key.I and not (modifiers & (pyglet_key.MOD_CTRL | pyglet_key.MOD_ALT)):
        print("MANIM_STUDIO_COMMAND:INSERT_KEYFRAME", flush=True)
        return
    if symbol == pyglet_key.A and modifiers & pyglet_key.MOD_SHIFT and not (modifiers & (pyglet_key.MOD_CTRL | pyglet_key.MOD_ALT | pyglet_key.MOD_COMMAND)):
        point = self.mouse_point.get_center()
        fixed = _studio_project_world_to_fixed(self, point)
        payload = {
            "world": [float(value) for value in point[:3]],
            "fixed": [float(value) for value in fixed[:3]],
            "target": None,
            "targetType": None,
            "mode": "add",
        }
        encoded = base64.b64encode(json.dumps(payload).encode("utf-8")).decode("ascii")
        print(f"MANIM_STUDIO_ANNOTATION_REQUEST:{encoded}", flush=True)
        return
    if 32 <= symbol <= 126:
        key_name = chr(symbol).upper()
        chord = "+".join(filter(None, [
            "CMD" if modifiers & pyglet_key.MOD_COMMAND else "",
            "CTRL" if modifiers & pyglet_key.MOD_CTRL else "",
            "ALT" if modifiers & pyglet_key.MOD_ALT else "",
            "SHIFT" if modifiers & pyglet_key.MOD_SHIFT else "",
            key_name,
        ]))
        for mode, shortcut in getattr(self, "_studio_interaction_shortcuts", {}).items():
            if chord == shortcut.upper().replace(" ", ""):
                if mode in {"move", "rotate", "scale"}:
                    _studio_begin_modal_transform(self, mode)
                else:
                    self._studio_interaction_mode = mode
                    _studio_update_gizmo(self, force=True)
                    print(f"MANIM_STUDIO_COMMAND:INTERACTION_MODE:{mode}", flush=True)
                return
    standard_views = {
        pyglet_key.NUM_1: "back" if modifiers & pyglet_key.MOD_CTRL else "front",
        pyglet_key.NUM_3: "left" if modifiers & pyglet_key.MOD_CTRL else "right",
        pyglet_key.NUM_7: "bottom" if modifiers & pyglet_key.MOD_CTRL else "top",
    }
    if symbol in standard_views:
        print(f"MANIM_STUDIO_COMMAND:CAMERA_VIEW:{standard_views[symbol]}", flush=True)
        return
    if getattr(self, "_studio_forwarding_key", False):
        return _original_key_press(self, symbol, modifiers)
    if isinstance(self, InteractiveScene):
        self._studio_forwarding_key = True
        try:
            return _original_interactive_key_press(self, symbol, modifiers)
        finally:
            self._studio_forwarding_key = False
    return _original_key_press(self, symbol, modifiers)


def _studio_key_release(self, symbol, modifiers):
    if symbol == pyglet_key.SPACE:
        self._studio_space_down = False
        return _original_key_release(self, symbol, modifiers)
    # Windows/pyglet can occasionally surface synthetic mouse or focus events
    # as oversized key symbols. InteractiveScene.on_key_release calls
    # ``chr(symbol)`` unconditionally, so forwarding these values would raise
    # OverflowError and poison the live interaction callback.
    if not isinstance(symbol, (int, np.integer)) or not (0 <= int(symbol) <= 0x10FFFF):
        return
    if getattr(self, "_studio_forwarding_key_release", False):
        return _original_key_release(self, symbol, modifiers)
    if isinstance(self, InteractiveScene):
        self._studio_forwarding_key_release = True
        try:
            return _original_interactive_key_release(self, symbol, modifiers)
        finally:
            self._studio_forwarding_key_release = False
    return _original_key_release(self, symbol, modifiers)


# The wrappers also register named scene objects for the keyframe system. At
# time zero they immediately delegate to ManimGL's original play/wait logic.
Scene.begin_animations = _studio_begin_animations
Scene.progress_through_animations = _studio_progress_animations
Scene.play = _studio_play
Scene.wait = _studio_wait
runpy.run_path(os.path.join(os.path.dirname(__file__), "export_clock.py"))["install"](Scene)
Scene.on_mouse_drag = _studio_blender_drag
InteractiveScene.on_mouse_drag = _studio_blender_drag
Scene.on_mouse_motion = _studio_mouse_motion
InteractiveScene.on_mouse_motion = _studio_mouse_motion
Scene.on_mouse_press = _studio_mouse_press
InteractiveScene.on_mouse_press = _studio_mouse_press
Scene.on_mouse_release = _studio_mouse_release
InteractiveScene.on_mouse_release = _studio_mouse_release
InteractiveScene.update_selection_highlight = _studio_selection_highlight
InteractiveScene.update_selection_rectangle = _studio_selection_rectangle
Scene.on_key_press = _studio_key_press
InteractiveScene.on_key_press = _studio_key_press
Scene.on_key_release = _studio_key_release
InteractiveScene.on_key_release = _studio_key_release
Mobject.studio_follow_edge_binding = _studio_follow_bound_point

# Importing Scene has already initialised ManimGL's global config. Version
# 1.7.2 stores --fps as text, so normalise the value before scenes are built.
if isinstance(manim_config_module.manim_config.camera.fps, str):
    manim_config_module.manim_config.camera.fps = int(manim_config_module.manim_config.camera.fps)


# The owned native window resizes independently from the camera's framebuffer.
# Update the actual drawable viewport before every capture, including paused draws.
from manimlib.camera.camera import Camera as _StudioCamera
_studio_original_capture = _StudioCamera.capture

def _studio_capture_sized(self, *mobjects):
    if self.window is not None and self.ctx.gc_mode == "context_gc" and self.ctx.objects:
        _studio_collect_gl_resources(self.ctx)
    if _studio_mac_preview and self.window is not None:
        # The Mac editor presents the offscreen image itself. A hidden Cocoa
        # swap still waits for display sync and copies the image twice.
        native_window = self.window
        self.use_window_fbo(False)
        self.window = None
        try:
            result = _studio_original_capture(self, *mobjects)
        finally:
            self.window = native_window
        native_window._window.dispatch_events()
        _studio_mac_preview.capture(self, _read_studio_control())
        native_window._has_undrawn_event = False
        return result
    if self.window and self.window_fbo is not None:
        width, height = self.window._window.get_framebuffer_size()
        if width > 0 and height > 0:
            viewport = (0, 0, width, height)
            if self.window_fbo.viewport != viewport:
                self.window_fbo.viewport = viewport
    return _studio_original_capture(self, *mobjects)

_StudioCamera.capture = _studio_capture_sized

# Signal actual completion, never infer it from an estimated static duration.
_studio_original_interact = Scene.interact

def _studio_completed_interact(self):
    if self.window is not None:
        # Flush the cleaned-up final geometry and its exact clock before the
        # host pauses. Periodic progress may be up to 80ms behind completion.
        self.update_frame(dt=0, force_draw=True)
        if _studio_dependencies is not None:
            _studio_dependencies.save(_studio_dependencies_file)
        print(f"MANIM_STUDIO_PLAYBACK_COMPLETE:{float(self.time):.6f}", flush=True)
    if _studio_control_file and _reversible_timeline["replay_completed"](self):
        return
    return _studio_original_interact(self)

Scene.interact = _studio_completed_interact

import importlib.util as _workbench_import
_workbench_spec = _workbench_import.spec_from_file_location('studio_live_workbench', os.path.join(os.path.dirname(__file__), 'interactive_workbench.py'))
_studio_workbench_module = _workbench_import.module_from_spec(_workbench_spec)
_workbench_spec.loader.exec_module(_studio_workbench_module)
_studio_workbench_module.install(globals())



# Keep the upstream writer, including progress, audio and alpha handling.
_render_policy = runpy.run_path(os.path.join(os.path.dirname(__file__), "render_policy.py"))
_render_policy["install_writer_policy"](os.environ.get("MANIM_STUDIO_SCRUB_PROXY") == "1")
runpy.run_path(os.path.join(os.path.dirname(__file__), "surface_buffers.py"))["install"]()
import contextlib as _render_context
_heavy_render = any(arg in {"-w", "--write_file", "-o", "--open", "--finder"} for arg in sys.argv[1:])
_render_slot = (_render_policy["RenderSlot"]() if _heavy_render and os.environ.get("MANIM_STUDIO_RENDER_ADMISSION") == "1" and
                os.environ.get("MANIM_STUDIO_RENDER_RESERVED") != "1" else _render_context.nullcontext())
with _render_slot:
    runpy.run_module("manimlib.__main__", run_name="__main__")
