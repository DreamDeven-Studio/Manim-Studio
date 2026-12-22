"""Bounded live seeking within an absolute-time animation or static wait.

No Python execution is skipped: callers only enable this for pure built-in
clips. Stateful updaters retain Manim's ordinary execution path.
"""
import json
import time
import ast
import inspect
import textwrap
from functools import lru_cache


@lru_cache(maxsize=64)
def camera_track(updater):
    """Recognize only the generated absolute-time camera interpolation body."""
    if getattr(updater, "__name__", "") != "studio_camera_update":
        return False
    try:
        tree = ast.parse(textwrap.dedent(inspect.getsource(updater)))
        function = tree.body[0]
        if not isinstance(function, ast.FunctionDef) or function.decorator_list:
            return False
        if [arg.arg for arg in function.args.args] != ["frame"]:
            return False
        allowed = (ast.Module, ast.FunctionDef, ast.arguments, ast.arg, ast.If,
                   ast.Return, ast.Assign, ast.Expr, ast.Call, ast.Name, ast.Load,
                   ast.Store, ast.Attribute, ast.Constant, ast.Compare, ast.Lt,
                   ast.LtE, ast.Gt, ast.GtE, ast.BinOp, ast.Sub, ast.Div,
                   ast.Subscript, ast.UnaryOp, ast.USub)
        calls = 0
        for node in ast.walk(tree):
            if not isinstance(node, allowed):
                return False
            if isinstance(node, ast.Assign) and (len(node.targets) != 1 or not isinstance(node.targets[0], ast.Name) or node.targets[0].id not in {"studio_t", "studio_alpha"}):
                return False
            if isinstance(node, ast.Name) and node.id not in {"frame", "self", "getattr", "studio_t", "studio_alpha", "studio_camera_frames", "np", "smooth"}:
                return False
            if isinstance(node, ast.Call):
                name = ast.unparse(node.func)
                if node.keywords or name not in {"getattr", "frame.interpolate", "np.clip", "smooth"}:
                    return False
                if name == "getattr" and ast.unparse(node) != "getattr(self, '_studio_camera_editing', False)":
                    return False
                calls += name == "frame.interpolate"
            if isinstance(node, ast.Attribute) and ast.unparse(node) not in {"self.time", "frame.interpolate", "np.clip"}:
                return False
        return calls > 0
    except (OSError, TypeError, SyntaxError):
        return False


def reusable(scene, animations):
    allowed = {"AnimationGroup", "LaggedStart", "Transform", "ReplacementTransform",
               "FadeIn", "FadeOut", "GrowFromPoint", "GrowFromCenter", "GrowArrow",
               "Rotate", "ShowCreation", "Write", "MoveAlongPath", "_MethodAnimation"}
    def pure(animation):
        cls = type(animation)
        rate = getattr(animation, "rate_func", None)
        return (cls.__module__.startswith("manimlib.animation.") and cls.__name__ in allowed
                and (rate is None or getattr(rate, "__module__", "").startswith("manimlib.utils."))
                and all(pure(child) for child in getattr(animation, "animations", [])))
    if not all(pure(animation) for animation in animations):
        return False
    if getattr(scene, "ggb_constructions", []):
        return False
    for mob in [*scene.get_mobject_family_members(), scene.camera.frame]:
        for updater in mob.get_updaters():
            # Selection decoration has no effect on scene state.
            if updater == getattr(scene, "update_selection_highlight", None):
                continue
            if mob is scene.camera.frame and camera_track(updater):
                continue
            return False
    return True


def apply_seek(scene, control):
    clip = getattr(scene, "_studio_reversible_clip", None)
    request = control.get("warmSeek") or {}
    if not clip or not isinstance(request, dict) or not request.get("id"):
        return False
    if request["id"] == clip.get("handled"):
        return False
    target = float(request.get("time", -1))
    if not clip["start"] <= target < clip["end"]:
        return False
    clip["draw"](target)
    scene.time = target
    scene.virtual_animation_start_time = target
    scene.real_animation_start_time = time.time()
    clip["handled"] = request["id"]
    print(f"MANIM_STUDIO_TIME:{target:.4f}", flush=True)
    return True


def run_clip(scene, duration, animations=(), elapsed=0.0):
    # Partial playback retains the original clip origin for interpolation and
    # backwards seeks, while first displaying the requested offset.
    initial_time = float(scene.time)
    start = initial_time - elapsed
    camera_updaters = [updater for updater in scene.camera.frame.get_updaters()
                       if getattr(updater, "__name__", "") == "studio_camera_update" and camera_track(updater)] if hasattr(scene.camera, "frame") else []
    def interpolate(at):
        for animation in animations:
            animation.interpolate(min(1, max(0, (at-start)/animation.run_time)) if animation.run_time > 0 else 1)
    history = getattr(scene, "_studio_clip_history", [])
    if history and abs(history[-1]["end"]-start) > 1e-5:
        history = []
    entry = {"start": start, "end": start+duration, "interpolate": interpolate,
             "state": scene.get_state() if hasattr(scene, "get_state") else None}
    history = (history+[entry])[-4:]
    scene._studio_clip_history = history
    displayed = [entry]
    def draw(at):
        chosen = next((item for item in history if item["start"] <= at < item["end"]-1e-7), entry)
        if displayed[0] is not chosen:
            if chosen["state"] is not None:
                clock = scene.time
                scene.restore_state(chosen["state"])
                scene.time = clock
            displayed[0] = chosen
        chosen["interpolate"](at)
        # Paused editing temporarily removes camera updaters. A cached seek
        # must still evaluate the absolute camera track at the requested time.
        clock = scene.time
        editing = getattr(scene, "_studio_camera_editing", False)
        try:
            scene.time = at
            scene._studio_camera_editing = False
            for updater in camera_updaters:
                updater(scene.camera.frame)
        finally:
            scene.time = clock
            scene._studio_camera_editing = editing
    clip = {"start": history[0]["start"], "end": start+duration, "draw": draw}
    scene._studio_reversible_clip = clip
    print("MANIM_STUDIO_SEEK_RANGE:"+json.dumps([clip["start"], clip["end"]]), flush=True)
    try:
        draw(initial_time)
        scene.update_frame(dt=0)
        while scene.time < start+duration-1e-7 and not scene.is_window_closing():
            frame_started = time.perf_counter()
            # update_frame may pause and seek; derive the next time from the
            # current scene, never from a stale Python range iterator.
            dt = min(1/scene.camera.fps, start+duration-scene.time)
            draw(scene.time+dt)
            scene.update_frame(dt=dt)
            scene.emit_frame()
            if not getattr(scene, "_studio_fast_forwarding", False):
                remaining = 1/scene.camera.fps-(time.perf_counter()-frame_started)
                if remaining > 0:
                    time.sleep(remaining)
    finally:
        scene._studio_last_reversible = clip
        scene._studio_reversible_clip = None
        print("MANIM_STUDIO_SEEK_RANGE:null", flush=True)


def replay_completed(scene):
    clip = getattr(scene, "_studio_last_reversible", None)
    if not clip or abs(scene.time-clip["end"]) > 1e-5 or not reusable(scene, []):
        return False
    scene._studio_reversible_clip = clip
    print("MANIM_STUDIO_SEEK_RANGE:"+json.dumps([clip["start"], clip["end"]]), flush=True)
    final_state = scene.get_state()
    complete = True
    while not scene.is_window_closing():
        started = time.perf_counter()
        # At the end the host pauses us. Its next seek is handled in the same
        # pause loop, so replay never needs a second Python process.
        scene.update_frame(dt=0)
        if scene.time < clip["end"]-1e-7:
            complete = False
            dt = min(1/scene.camera.fps, clip["end"]-scene.time)
            clip["draw"](scene.time+dt)
            scene.update_frame(dt=dt)
            scene.emit_frame()
        elif not complete:
            scene.restore_state(final_state)
            complete = True
            scene.update_frame(dt=0, force_draw=True)
            print(f"MANIM_STUDIO_PLAYBACK_COMPLETE:{float(scene.time):.6f}", flush=True)
        remaining = 1/scene.camera.fps-(time.perf_counter()-started)
        if remaining > 0:
            time.sleep(remaining)
    return True
