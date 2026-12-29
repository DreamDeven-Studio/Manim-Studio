"""Build ordinary zero-buffer straight lines in one geometry allocation."""
import functools
import os
import numpy as np


def install():
    if os.environ.get('MANIM_STUDIO_LINE_GEOMETRY', '1') != '1':
        return
    from manimlib.mobject.geometry import Line
    original = Line.set_points_by_ends
    if getattr(original, '_studio_line_geometry', False):
        return
    # Subclasses and custom geometry hooks keep their original behavior.
    hooks = {name: getattr(Line, name) for name in ('clear_points', 'start_new_path', 'add_arc_to', 'add_line_to', 'set_points')}
    alphas = {False: np.linspace(0, 1, 3)[1:, None], True: np.linspace(0, 1, 5)[1:, None]}

    @functools.wraps(original)
    def set_points_by_ends(self, start, end, buff=0, path_arc=0):
        if (type(self) is not Line or buff != 0 or path_arc != 0 or self.has_points()
                or any(getattr(getattr(self, name), '__func__', None) is not fn for name, fn in hooks.items())):
            return original(self, start, end, buff, path_arc)
        a = alphas[bool(self.long_lines)]
        # Upstream stores the first anchor before interpolating the remaining
        # points. Preserve that float32 rounding, including mixed precision.
        start = np.asarray(start, dtype=self.data['point'].dtype)
        end = np.asarray(end)
        points = np.empty((len(a)+1, 3))
        points[0] = start
        points[1:] = (1-a)*start + a*end
        self.set_points(points)
        return self
    set_points_by_ends._studio_line_geometry = True
    Line.set_points_by_ends = set_points_by_ends
