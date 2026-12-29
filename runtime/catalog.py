"""Index installed ManimGL definitions without importing or executing them."""
import ast
import importlib.util
import json
from pathlib import Path
import sys

def catalog(animation_only):
    root = Path(importlib.util.find_spec("manimlib").origin).parent
    items = {}
    for folder, kind in [("mobject","对象"),("animation","动画"),("camera","摄像机"),("scene","场景")]:
        if animation_only and folder != "animation":
            continue
        for src in sorted((root / folder).rglob("*.py")):
            tree = ast.parse(src.read_text(encoding="utf-8"))
            for cls in tree.body:
                if not isinstance(cls,ast.ClassDef) or not cls.name[0].isupper() or cls.name in items:
                    continue
                methods = [m for m in cls.body if isinstance(m,ast.FunctionDef)]
                init = next((m for m in methods if m.name=="__init__"),None)
                params = [a.arg for a in init.args.args+init.args.kwonlyargs if a.arg!="self"][:20] if init else []
                catalog_root = root/folder if animation_only else root
                items[cls.name] = dict(name=cls.name,kind=kind,module=src.relative_to(catalog_root).with_suffix("").as_posix(),
                    signature=ast.unparse(init.args) if init else "", parameters=params,
                    bases=[ast.unparse(b).split('.')[-1] for b in cls.bases],methods=[m.name for m in methods if not m.name.startswith('_')],
                    complexity=min(10,1+(len(params)+2)//3+(len(methods)+3)//4+(cls.end_lineno-cls.lineno+120)//120))
    if animation_only:
        names = {"Animation"}
        while True:
            more={k for k,item in items.items() if names.intersection(item["bases"])}-names
            if not more:break
            names.update(more)
        return [items[k] for k in sorted(names-{"Animation"})]
    return sorted(items.values(), key=lambda item:(item["kind"],item["name"]))

if __name__=="__main__":
    print(json.dumps(catalog(json.load(sys.stdin))))
