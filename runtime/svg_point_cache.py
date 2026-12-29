"""Reuse validated SVG path geometry across renderer processes.

Uses Manim's existing bounded disk cache. Values are numeric .npy bytes;
loading never enables pickle. SVG style and text labels still use Manim's
normal construction path.
"""
import functools
import hashlib
import io
import os
from pathlib import Path
import numpy as np


def install():
    if os.environ.get('MANIM_STUDIO_SVG_POINT_CACHE', '1') != '1':
        return None
    from manimlib.mobject.svg import svg_mobject
    from manimlib.mobject.types import vectorized_mobject
    from manimlib.utils.cache import _cache
    cls = svg_mobject.VMobjectFromSVGPath
    original = cls.init_points
    if getattr(original, '_studio_svg_cache', None) is not None:
        return original._studio_svg_cache
    handle_commands = cls.handle_commands
    fingerprint = hashlib.sha256()
    for module in (svg_mobject, vectorized_mobject):
        fingerprint.update(Path(module.__file__).read_bytes())
    prefix = 'studio-svg-points-v1:' + fingerprint.hexdigest() + ':'
    stats = {'diskHits': 0, 'misses': 0, 'invalid': 0}

    @functools.wraps(original)
    def init_points(self):
        if type(self) is not cls or getattr(self.handle_commands, '__func__', None) is not handle_commands:
            return original(self)
        path_string = self.path_obj.d()
        if path_string in svg_mobject.PATH_TO_POINTS:
            return original(self)
        key = prefix + hashlib.sha256(path_string.encode('utf8')).hexdigest()
        try:
            blob = _cache.get(key)
            if isinstance(blob, bytes) and len(blob) <= 8 * 1024 * 1024:
                points = np.load(io.BytesIO(blob), allow_pickle=False)
                if points.dtype in (np.dtype('float32'),np.dtype('float64')) and points.ndim == 2 and points.shape[1] == 3 and np.isfinite(points).all():
                    self.set_points(points)
                    svg_mobject.PATH_TO_POINTS[path_string] = points.copy()
                    stats['diskHits'] += 1
                    return
                stats['invalid'] += 1
        except Exception:
            stats['invalid'] += 1
        original(self)
        stats['misses'] += 1
        points = self.get_points()
        if points.nbytes <= 8 * 1024 * 1024:
            try:
                stream = io.BytesIO()
                np.save(stream, points, allow_pickle=False)
                _cache.set(key, stream.getvalue())
            except Exception:
                pass
    init_points._studio_svg_cache = stats
    cls.init_points = init_points
    return stats
