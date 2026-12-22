"""Plan a position edit without executing user code or guessing indentation."""
import ast
import json
import math
import re
import sys


def plan(data):
    source, target, scene = data['source'], data['target'], data['scene']
    x, y = float(data['x']), float(data['y'])
    if not target.isidentifier() or not all(math.isfinite(n) for n in (x, y)):
        raise ValueError('对象或坐标无效')
    # Remove only our own generated statement, including an old bad indent.
    pattern = re.compile(r'^\s*' + re.escape(target) + r'\.shift\([^\n]*# studio-position:' + re.escape(target) + r'(?:\s|$)')
    lines = source.splitlines(keepends=True)
    start = next(i for i, line in enumerate(lines) if re.match(r'^class\s+' + re.escape(scene) + r'\b', line))
    end = next((i for i in range(start + 1, len(lines)) if re.match(r'^class\s', lines[i])), len(lines))
    removed = [i for i, line in enumerate(lines) if start <= i < end and pattern.match(line)]
    clean = ''.join(line for i, line in enumerate(lines) if i not in removed)
    tree = ast.parse(clean)
    cls = next((n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == scene), None)
    construct = next((n for n in cls.body if isinstance(n, ast.FunctionDef) and n.name == 'construct'), None) if cls else None
    if construct is None:
        raise ValueError('找不到当前场景的 construct')
    candidates = []
    for statement in construct.body:
        for node in ast.walk(statement):
            names = node.targets if isinstance(node, ast.Assign) else [node.target] if isinstance(node, ast.AnnAssign) else []
            if any(isinstance(name, ast.Name) and name.id == target for name in names):
                candidates.append(statement)
                break
    if len(candidates) != 1:
        raise ValueError('对象定义不唯一，无法安全修改坐标')
    statement = candidates[0]
    # An absolute-position updater would undo a one-off shift on the next frame.
    # Do not write a misleading edit; its ValueTracker controls remain editable.
    for node in ast.walk(construct):
        if (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
                and isinstance(node.func.value, ast.Name) and node.func.value.id == target
                and node.func.attr in {'add_updater', 'f_always', 'always'}):
            raise ValueError('此对象由逐帧更新控制，请调节它的驱动参数；直接偏移会被下一帧覆盖')
    # Groups can be created empty and filled by a later loop. Move the populated
    # object, not its empty constructor.
    for later in construct.body:
        if later.lineno <= statement.lineno:
            continue
        # Once displayed/animated, later mutations are part of the animation,
        # not initialization. Moving after them changes the wrong time interval.
        if any(isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
               and isinstance(node.func.value, ast.Name) and node.func.value.id == 'self'
               and node.func.attr in {'add', 'play', 'wait'} for node in ast.walk(later)):
            break
        if isinstance(later, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            continue
        if any(isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
               and isinstance(node.func.value, ast.Name) and node.func.value.id == target
               and node.func.attr in {'add', 'add_to_back', 'set_submobjects', 'become'}
               for node in ast.walk(later)):
            statement = later
    clean_lines = clean.splitlines(keepends=True)
    indent = re.match(r'[ \t]*', clean_lines[statement.lineno - 1]).group()
    newline = '\r\n' if '\r\n' in source else '\n'
    at = statement.end_lineno
    if not clean_lines[at - 1].endswith(('\n', '\r')):
        clean_lines[at - 1] += newline
    # For an object created in a loop, place the shift after the loop: the name
    # represents the last registered instance, just as in the live inspector.
    line = f'{indent}{target}.shift(RIGHT * {x:.2f} + UP * {y:.2f})  # studio-position:{target} {x:.2f} {y:.2f}{newline}'
    clean_lines.insert(at, line)
    result = ''.join(clean_lines)
    compile(result, 'scene.py', 'exec')
    return {'ok': True, 'source': result}


if __name__ == '__main__':
    try:
        result = plan(json.loads(sys.stdin.buffer.read().decode('utf-8')))
    except Exception as exc:
        result = {'ok': False, 'message': f'坐标修改未保存：{exc}'}
    print(json.dumps(result))
