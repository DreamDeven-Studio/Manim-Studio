"""Bound Rich formatting/IPC for repeated known TeX size warnings.

The original warning remains visible once per five seconds, with a count of
intervening duplicates. Errors and all other diagnostics are untouched.
"""
from collections import OrderedDict
import logging
import os
import time


class TexWarningFilter(logging.Filter):
    def __init__(self, clock=time.monotonic):
        super().__init__()
        self.clock = clock
        self.entries = OrderedDict()

    def filter(self, record):
        if record.levelno != logging.WARNING or record.funcName != 'substr_to_path_count':
            return True
        if os.path.basename(record.pathname) != 'tex_mobject.py':
            return True
        message = record.getMessage()
        if not (message.startswith('Estimated size of ') and message.endswith(' does not match true size')):
            return True
        # Bound retained text as well as entry count; unusual huge warnings
        # retain their ordinary logging path.
        if len(message) > 4096:
            return True
        now = self.clock()
        previous = self.entries.pop(message, None)
        if previous is not None and now - previous[0] < 5:
            self.entries[message] = (previous[0], previous[1] + 1)
            return False
        self.entries[message] = (now, 0)
        while len(self.entries) > 256:
            self.entries.popitem(last=False)
        if previous is not None and previous[1]:
            record.msg = message + f' [repeated {previous[1]} times in the previous interval]'
            record.args = ()
        return True


def install():
    if os.environ.get('MANIM_STUDIO_LOG_DEDUP', '1') != '1':
        return
    from manimlib.logger import log
    if not any(getattr(f, '_studio_tex_warning_filter', False) for f in log.filters):
        filter_ = TexWarningFilter()
        filter_._studio_tex_warning_filter = True
        log.addFilter(filter_)
