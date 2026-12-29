"""Keep authored time exact and quantize video frames globally, not per clip."""
import math
import os
import time


def samples(start, duration, fps):
    end = start + duration
    first = math.floor(start * fps + 1e-8) + 1
    last = math.floor(end * fps - 1e-8)
    return [index / fps - start for index in range(first, last + 1)] + [duration]


def install(scene_type):
    original_progress = scene_type.get_time_progression
    original_emit = scene_type.emit_frame
    original_tear_down = scene_type.tear_down
    original_update = scene_type.update_frame
    proxy = os.environ.get('MANIM_STUDIO_SCRUB_PROXY') == '1' and os.environ.get('MANIM_STUDIO_PROXY_DRAW_STRIDE', '1') != '0'

    def output_fps(scene):
        return min(15, scene.camera.fps) if proxy else scene.camera.fps

    def enabled(scene):
        return (scene.window is None and scene.file_writer.write_to_movie
                and scene.start_at_animation_number is None
                and scene.end_at_animation_number is None)

    def progression(self, run_time, n_iterations=None, desc="", override_skip_animations=False):
        if not enabled(self) or self.skip_animations:
            return original_progress(self, run_time, n_iterations, desc, override_skip_animations)
        self.file_writer.set_progress_display_description(sub_desc=desc)
        values = samples(float(self.time), float(run_time), float(self.camera.fps))
        if self.show_animation_progress:
            from tqdm.auto import tqdm
            return tqdm(values, total=len(values), leave=self.leave_progress_bars, desc=desc)
        return values

    def emit(self):
        if not enabled(self) or self.skip_animations:
            return original_emit(self)
        tick = math.floor(float(self.time) * output_fps(self) + 1e-8)
        previous = getattr(self, '_studio_export_tick', 0)
        if tick > previous:
            original_emit(self)
            self._studio_export_tick = tick
            if os.environ.get('MANIM_STUDIO_EXPORT_PROGRESS') == '1':
                now = time.perf_counter()
                if now - getattr(self, '_studio_export_progress_at', -1) >= .25:
                    self._studio_export_progress_at = now
                    print(f'MANIM_STUDIO_EXPORT_TIME:{float(self.time):.6f}', flush=True)

    def tear_down(self):
        if enabled(self) and not self.skip_animations:
            # Cover a final fractional frame once, without adding one per clip.
            final = math.ceil(float(self.time) * output_fps(self) - 1e-8)
            if final > getattr(self, '_studio_export_tick', 0):
                self.update_frame(dt=0, force_draw=True)
                original_emit(self)
                self._studio_export_tick = final
            if os.environ.get('MANIM_STUDIO_EXPORT_PROGRESS') == '1':
                print(f'MANIM_STUDIO_EXPORT_TIME:{float(self.time):.6f}', flush=True)
        return original_tear_down(self)

    def update(self, dt=0, force_draw=False):
        # Keep every authored simulation step and updater. Only the disposable
        # proxy's GL capture is decimated; native editing and exports stay intact.
        if not proxy or not enabled(self) or force_draw or self.skip_animations:
            return original_update(self, dt=dt, force_draw=force_draw)
        next_tick = math.floor((float(self.time) + float(dt)) * output_fps(self) + 1e-8)
        if next_tick > getattr(self, '_studio_export_tick', 0):
            return original_update(self, dt=dt, force_draw=force_draw)
        capture = self.camera.capture
        self.camera.capture = lambda *args, **kwargs: None
        try:
            return original_update(self, dt=dt, force_draw=force_draw)
        finally:
            self.camera.capture = capture

    scene_type.get_time_progression = progression
    scene_type.emit_frame = emit
    scene_type.tear_down = tear_down
    if proxy:
        scene_type.update_frame = update
