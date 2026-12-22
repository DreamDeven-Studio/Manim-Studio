"""Shared, scene-scoped comments for AI and manual parameter annotations."""
import ast
import json
import re


def annotations(source, scene):
    tree = ast.parse(source)
    cls = next(n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == scene)
    # Include comments preceding construct, but never another scene's comments.
    following = [n.lineno for n in tree.body if n.lineno > cls.lineno]
    end = min(following, default=len(source.splitlines()) + 1)
    result = {}
    for index, line in enumerate(source.splitlines()[cls.lineno:end-1], cls.lineno):
        match = re.match(r'\s*# studio-param:([A-Za-z_]\w*)\s+(\{.*\})\s*$', line)
        if not match:
            continue
        data = json.loads(match[2])
        if not isinstance(data, dict) or not all(isinstance(data.get(k), str) for k in ('owner', 'label', 'description')):
            raise ValueError('参数批注需要 owner、label、description 三个文字字段')
        if match[1] in result:
            raise ValueError('参数批注重复：' + match[1])
        result[match[1]] = {**data, 'line': index}
    return result


def write_annotation(source, scene, target, owner, label, description):
    clean = lambda s: ' '.join(str(s).split()).strip()
    data = dict(owner=clean(owner), label=clean(label)[:40], description=clean(description)[:300])
    if not data['label'] or not data['description']:
        raise ValueError('请填写参数名称和用途说明')
    existing = annotations(source, scene)
    lines = source.splitlines(keepends=True)
    entry = '# studio-param:' + target + ' ' + json.dumps(data, ensure_ascii=False) + '\n'
    if target in existing:
        i = existing[target]['line']
        lines[i] = re.match(r'\s*', lines[i]).group().replace('\n','') + entry
    else:
        cls = next(n for n in ast.parse(source).body if isinstance(n, ast.ClassDef) and n.name == scene)
        fn = next(n for n in cls.body if isinstance(n, ast.FunctionDef) and n.name == 'construct')
        lines.insert(fn.lineno - 1, ' ' * fn.col_offset + entry)
    updated = ''.join(lines)
    if ast.dump(ast.parse(updated)) != ast.dump(ast.parse(source)):
        raise ValueError('批注不得改变动画代码')
    return updated
