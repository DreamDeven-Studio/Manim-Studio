"""Insert validated geometry into the selected construct() only."""
import ast
import json
import re
import sys

def insert(data):
    source, block = data["source"], data["block"]
    tree = ast.parse(source)
    scenes = [c for c in tree.body if isinstance(c,ast.ClassDef) and any(isinstance(m,ast.FunctionDef) and m.name=='construct' for m in c.body)]
    scene = next((c for c in scenes if c.name==data.get("scene")),scenes[0])
    method = next(m for m in scene.body if isinstance(m,ast.FunctionDef) and m.name=='construct')
    lines = source.splitlines()
    if method.body[0].lineno == method.lineno:
        raise ValueError("请将 construct 方法体另起一行。")
    indent = re.match(r'\s*',lines[method.body[0].lineno-1])[0]
    end = method.body[-1].lineno-1 if isinstance(method.body[-1],ast.Return) else method.end_lineno
    marker = next((i for i in range(method.lineno,end) if '# studio-default-exits:start' in lines[i]),end)
    lines[marker:marker] = [indent+s for s in block.splitlines()]
    if 'from ggb_runtime import load_ggb, GGBObject' not in lines:
        place = next((m.lineno-1 for m in tree.body if isinstance(m,ast.ClassDef)),scene.lineno-1)
        if scene.decorator_list:
            place=min(place,scene.decorator_list[0].lineno-1)
        lines.insert(place,'from ggb_runtime import load_ggb, GGBObject')
    result='\n'.join(lines)+'\n'
    ast.parse(result)
    return result

try:
    print(json.dumps({"ok":True,"content":insert(json.load(sys.stdin))}))
except Exception as exc:
    print(json.dumps({"ok":False,"message":str(exc)}))
