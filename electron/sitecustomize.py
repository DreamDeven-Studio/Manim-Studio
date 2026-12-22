"""Keep Manim Studio's Python caches inside its isolated local runtime."""

import os


def _install_local_appdirs_cache():
    cache_root = os.environ.get("MANIM_STUDIO_CACHE_DIR")
    if not cache_root:
        return
    try:
        import appdirs
    except Exception:
        return

    original = appdirs.user_cache_dir

    def studio_user_cache_dir(appname=None, appauthor=None, version=None, opinion=True):
        if appname in {"manim", "manim_downloads"}:
            suffix = str(appname or "cache")
            target = os.path.join(cache_root, suffix)
            os.makedirs(target, exist_ok=True)
            return target
        return original(appname, appauthor, version, opinion)

    appdirs.user_cache_dir = studio_user_cache_dir


_install_local_appdirs_cache()
