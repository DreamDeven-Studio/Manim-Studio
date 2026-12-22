"""Exact repeated-row Chebyshev evaluation; no GPU or precision changes.

The scene runtime may opt in before importing a scene. General arrays and
non-tensor calls always use NumPy's original implementation.
"""
import functools
import os
import numpy as np


def repeated_row_chebval(original, x, c, tensor=True):
    if (tensor is True and type(x) is np.ndarray and type(c) is np.ndarray
            and x.ndim == 2 and x.shape[0] > 1 and x.nbytes >= 32768
            and x.dtype.kind == 'f' and c.dtype.kind in 'fi'
            and c.ndim >= 1 and c.size and x.shape[1]
            and np.array_equal(x, np.broadcast_to(x[:1], x.shape))):
        # Each row follows the identical NumPy recurrence. Evaluate it once,
        # then return a writable independent array with the original shape.
        row = original(x[0], c, tensor=True)
        return np.broadcast_to(np.expand_dims(row, -2), c.shape[1:] + x.shape).copy()
    return original(x, c, tensor=tensor)


def install():
    from numpy.polynomial import chebyshev
    if os.environ.get('MANIM_STUDIO_REPEATED_GRID', '1') == '0':
        return
    original = chebyshev.chebval
    if getattr(original, '_studio_repeated_grid', False):
        return
    @functools.wraps(original)
    def evaluate(x, c, tensor=True):
        return repeated_row_chebval(original, x, c, tensor)
    evaluate._studio_repeated_grid = True
    chebyshev.chebval = evaluate
