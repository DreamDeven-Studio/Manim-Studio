"""App-private Pango fonts and the default for Manim Text, never system installation."""
import json, os, sys
from pathlib import Path

def inspect_font(filename):
    from fontTools.ttLib import TTFont
    with TTFont(filename, lazy=False) as font:
        if not any(tag in font for tag in ("glyf", "CFF ", "CFF2")):
            raise ValueError("字体没有可用轮廓")
        names = font["name"]
        family = names.getDebugName(16) or names.getDebugName(1)
        if not family or len(family) > 200:
            raise ValueError("无法读取字体名称")
        import manimpango
        if not manimpango.register_font(str(Path(filename).resolve())):
            raise ValueError("渲染器无法加载此字体")
        available = manimpango.list_fonts()
        if family not in available:
            family = names.getDebugName(1)
        if family not in available:
            raise ValueError("渲染器无法识别字体名称")
        style = (names.getDebugName(17) or names.getDebugName(2) or "").lower()
        return {"family": family, "label": names.getDebugName(4) or family,
                "slant": "OBLIQUE" if "oblique" in style else "ITALIC" if "italic" in style else "NORMAL",
                "weight": "BOLD" if font["OS/2"].usWeightClass >= 700 else "NORMAL"}

_registered = set()
def apply_fonts():
    settings = os.environ.get("MANIM_STUDIO_FONTS")
    if not settings:
        return
    import manimpango
    data = json.loads(Path(settings).read_text(encoding="utf-8"))
    for filename in data.get("files", []):
        if filename not in _registered:
            if not manimpango.register_font(filename):
                raise RuntimeError("无法加载字体: " + filename)
            _registered.add(filename)
    from manimlib.config import manim_config
    if data.get("family"):
        manim_config.text.font = data["family"]
    # A family containing only an oblique/bold face cannot be requested as NORMAL
    # on Windows Pango. Supply its actual style only when code did not specify one.
    from manimlib.mobject.svg.text_mobject import MarkupText
    import functools, inspect
    styles = {item["family"]: item for item in data.get("styles", [])}
    original = getattr(MarkupText.__init__, "_studio_original", MarkupText.__init__)
    signature = inspect.signature(original)
    engine_default = manim_config.text.font
    available = set(manimpango.list_fonts())
    cjk_fallback = next((name for name in ('Microsoft YaHei', 'Noto Sans CJK SC', 'Smiley Sans') if name in available), None)
    @functools.wraps(original)
    def with_font_style(self, *args, **kwargs):
        bound = signature.bind_partial(self, *args, **kwargs)
        family = bound.arguments.get("font") or manim_config.text.font
        text = str(bound.arguments.get("text", ""))
        # Retain explicit fonts and Latin defaults. Pango's generic Windows
        # default can lack Chinese glyphs, so provide an unconfigured fallback.
        if (not data.get("family") and 'font' not in bound.arguments
                and family == engine_default and cjk_fallback
                and any('\u3400' <= char <= '\u9fff' for char in text)):
            family = cjk_fallback
            kwargs['font'] = family
        style = styles.get(family, {})
        for key in ("slant", "weight"):
            if key not in bound.arguments and key in style:
                kwargs[key] = style[key]
        return original(self, *args, **kwargs)
    with_font_style._studio_original = original
    MarkupText.__init__ = with_font_style

if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if len(sys.argv) > 1:
        print(json.dumps(inspect_font(sys.argv[1]), ensure_ascii=False))
    else:
        import manimpango
        print(json.dumps(sorted(manimpango.list_fonts()), ensure_ascii=False))
