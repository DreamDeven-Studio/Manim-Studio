"""Static proposal review. No proposed module is imported or evaluated."""
import ast
import json
import sys

def check(source, ce=False):
    tree = ast.parse(source)
    imports = {'numpy','math','itertools','collections','random','functools','typing','dataclasses','__future__',
               'manim' if ce else 'manimlib'}
    for node in ast.walk(tree):
        if isinstance(node, (ast.ImportFrom, ast.Import)):
            modules = [node.module or ''] if isinstance(node, ast.ImportFrom) else [n.name for n in node.names]
            if any(m.split('.')[0] not in imports for m in modules):
                raise ValueError("请只使用目标 Manim 引擎和常规数学、数据模块。")
        if isinstance(node, ast.Call):
            target = getattr(node.func, 'id', getattr(node.func, 'attr',''))
            if target in {'open','exec','eval','compile','__import__','system','popen','breakpoint','input'}:
                raise ValueError("提案包含不支持的外部操作。")
    names = [n.name for n in tree.body if isinstance(n, ast.ClassDef)
             and any(isinstance(m,ast.FunctionDef) and m.name=='construct' for m in n.body)]
    if not names:
        raise ValueError("请提供有 construct 方法的完整场景。")
    return dict(ok=True, engine='Manim CE' if ce else 'ManimGL', scenes=names)

if __name__ == '__main__':
    try:
        data=json.load(sys.stdin)
        result=check(data['source'],data['ce'])
        if not data['ce']:
            from interactive_workbench import editable_proposal
            result['editable']=editable_proposal(data['source'],data['base'],data['request'])
    except Exception as exc:
        result=dict(ok=False,message=str(exc))
    print(json.dumps(result))
