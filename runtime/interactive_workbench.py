"""AST plans and live checkpoint operations. No source writes in this module."""
import ast
import hashlib
import json
import math
import os
import re
import sys
import textwrap
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


def construct(source, scene):
    tree = ast.parse(source)
    cls = next(n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == scene)
    fn = next(n for n in cls.body if isinstance(n, ast.FunctionDef) and n.name == 'construct')
    return tree, fn


def tracker_nodes(source, scene):
    _, fn = construct(source, scene)
    result = []
    for n in fn.body:
        if not isinstance(n, ast.Assign) or len(n.targets) != 1 or not isinstance(n.targets[0], ast.Name):
            continue
        call = n.value
        if not isinstance(call, ast.Call) or not isinstance(call.func, ast.Name) or call.func.id != 'ValueTracker' or len(call.args) != 1:
            continue
        try:
            value = float(ast.literal_eval(call.args[0]))
        except (ValueError, TypeError):
            continue
        if math.isfinite(value):
            result.append((n.targets[0].id, value, call.args[0]))
    return result


def editable_proposal(source, base, request):
    """Inspect the timeline without importing or running any proposed code."""
    from scene_duration import object_inventory
    from parameter_annotations import annotations
    def scenes(code):
        return {c.name: c for c in ast.parse(code).body if isinstance(c, ast.ClassDef)
                and any(isinstance(f, ast.FunctionDef) and f.name == 'construct' for f in c.body)}
    def section(code, cls):
        return '\n'.join(code.splitlines()[cls.lineno-1:cls.end_lineno])

    old, current = scenes(base), scenes(source)
    if not current or old.keys() - current.keys():
        raise ValueError('请保留原场景类名和 construct 方法。')
    report = {}
    for name, cls in current.items():
        if name in old and section(source, cls) == section(base, old[name]):
            continue
        objs = object_inventory(source, name)
        before = {o['name']:o for o in object_inventory(base,name)} if name in old else {}
        names = {o['name'] for o in objs}
        added = names - before.keys()
        _, fn = construct(source,name)
        shown = set()
        calls = [n for n in ast.walk(fn) if isinstance(n,ast.Call)]
        for call in calls:
            f = call.func
            if isinstance(f,ast.Attribute) and isinstance(f.value,ast.Name) and f.value.id=='self' and f.attr in ('add','play','add_foreground_mobject'):
                shown.update(n.id for arg in call.args for n in ast.walk(arg) if isinstance(n,ast.Name))
        actual = names & shown
        if not actual:
            raise ValueError('没有可编辑的画面对象。请把对象单独赋值，再用 self.add 或 self.play 加入场景。')
        grouped = any(isinstance(c.func,ast.Name) and c.func.id in ('Group','VGroup') and len(c.args)>1 for c in calls)
        compound = re.search(r'双缝|干涉实验|多个对象|逐层|分层|分别控制|分别编辑|分开编辑|拆分|double.slit', request,re.I)
        removing = re.search(r'只保留|删除|去掉|移除|清空|合并成|remove|delete', request,re.I)
        if len(actual)<2 and ((compound and added) or (len(before)>1 and not removing) or (grouped and added)):
            raise ValueError('只生成了一条有效轨道。请把不同部件拆成独立对象，分别加入场景。')
        if added and not (actual & before.keys()) and not removing and re.search(r'双缝|double.slit', request, re.I) and len(actual)<5:
            raise ValueError('双缝实验请至少拆出入射波、挡板、两个狭缝和干涉场，分别加入时间轴。')
        if added - actual:
            raise ValueError('新对象没有加入时间轴：'+'、'.join(sorted(added-actual)))
        for obj in objs:
            key = obj['name']
            if key in before and not before[key]['label'] and not obj['label']:
                continue
            if not re.search('[一-鿿]',obj['label'] or '') or not obj['description'].strip():
                raise ValueError('缺少中文对象名或用途：'+key+'。请补全 studio-name。')
        params = annotations(source,name)
        prior = {k for k,_,_ in tracker_nodes(base,name)} - annotations(base,name).keys() if name in old else set()
        controls = []
        loaded = {c.func.value.id for c in calls if isinstance(c.func, ast.Attribute)
                  and c.func.attr == 'get_value' and isinstance(c.func.value, ast.Name)}
        for key,_,_ in tracker_nodes(source,name):
            if key in prior and key not in params:
                continue
            note = params.get(key,{})
            if note.get('owner') not in names | {'@scene','@internal'} or not all(isinstance(note.get(k),str) and note[k].strip() for k in ('label','description')):
                raise ValueError('参数缺少归属对象、中文名称或说明：'+key)
            if note['owner']!='@internal' and key in loaded:
                controls.append(key)
        if added and len(actual)>1:
            if not controls:
                raise ValueError('新场景缺少可调参数。请使用数值 ValueTracker 驱动画面并补全 studio-param。')
            if not re.search(r'(?m)^\s*#(?!\s*studio-).*?[一-鿿]',section(source,cls)):
                raise ValueError('请在 construct 里用中文注释讲解搭建过程和参数的作用。')
        report[name] = dict(objects=sorted(actual),controls=controls)
    return dict(ok=True,scenes=report)


def community_timing(source, scene, data):
    """Edit one whole CE play, keeping sibling animations and comments intact."""
    _, fn = construct(source, scene)
    line = int(data['line'])
    mode = data['mode']
    amount = float(data['seconds'])
    if mode not in ('move', 'resize', 'trim-start') or not math.isfinite(amount):
        raise ValueError('无效的时间线操作。')
    matches = [
        n.value for n in fn.body
        if isinstance(n, ast.Expr) and isinstance(n.value, ast.Call)
        and n.lineno == line and isinstance(n.value.func, ast.Attribute)
        and n.value.func.attr == 'play' and isinstance(n.value.func.value, ast.Name)
        and n.value.func.value.id == 'self'
    ]
    if len(matches) != 1:
        raise ValueError('循环或条件中的动画，请在代码中修改时长。')
    call = matches[0]
    raw = source.encode('utf-8')
    lines = raw.splitlines(keepends=True)
    offset = sum(map(len, lines[:line - 1]))
    indent = lines[line - 1][:call.col_offset]
    after = lines[call.end_lineno - 1][call.end_col_offset:].strip()
    if indent.strip() or (after and not after.startswith(b'#')) or any(k.arg is None for k in call.keywords):
        raise ValueError('请在代码中修改这段动画的时长。')
    if not call.args or any(isinstance(n, ast.Starred) for n in call.args):
        raise ValueError('请在代码中修改这段动画的时长。')
    # The editor controls only waits it inserted itself. A user-written wait
    # before this statement is never consumed or moved.
    previous = lines[line - 2] if line >= 2 else b''
    marker = re.fullmatch(re.escape(indent) + rb'self\.wait\((\d+\.\d+)\) +# studio-delay:clip-\d+\s*', previous)
    delay = float(marker[1]) if marker else 0
    time_arg = next((kw.value for kw in call.keywords if kw.arg == 'run_time'), None)
    if time_arg is not None and not (isinstance(time_arg, ast.Constant)
                                    and type(time_arg.value) in (float, int)
                                    and math.isfinite(time_arg.value)):
        raise ValueError('这段动画由表达式控制时长，请在代码中调整。')
    duration = float(time_arg.value) if time_arg else 1.0
    if mode == 'trim-start':
        amount = max(-delay, min(amount, duration - .1))
        duration -= amount
    elif mode == 'resize':
        duration = max(.1, amount)
    if mode != 'move':
        if time_arg:
            start = sum(map(len, lines[:time_arg.lineno-1])) + time_arg.col_offset
            end = sum(map(len, lines[:time_arg.end_lineno-1])) + time_arg.end_col_offset
            value = f'{duration:.2f}'.encode()
        else:
            last = max([*call.args, *call.keywords], key=lambda n: (n.end_lineno, n.end_col_offset))
            start = end = sum(map(len, lines[:last.end_lineno-1])) + last.end_col_offset
            value = f', run_time={duration:.2f}'.encode()
        raw = raw[:start] + value + raw[end:]
    if mode != 'resize':
        delay = max(0, delay + amount)
        index = max(0, int(data.get('clipIndex', 0)))
        eol = b'\r\n' if b'\r\n' in source.encode() else b'\n'
        wait = indent + f'self.wait({delay:.2f})  # studio-delay:clip-{index}'.encode() + eol
        raw = raw[:offset - (len(previous) if marker else 0)] + (wait if delay >= .05 else b'') + raw[offset:]
    updated = raw.decode('utf-8')
    compile(updated, 'scene.py', 'exec')
    return dict(ok=True, source=updated)


def plan(data):
    source, scene = data['source'], data['scene']
    action = data['action']
    if action == 'community-timing':
        return community_timing(source, scene, data)
    if action == 'editable-proposal':
        return editable_proposal(source, data.get('base',''), data.get('request',''))
    if action == 'visibility':
        target = data['target']
        if not target.isidentifier():
            raise ValueError('对象名称无效')
        lines = source.splitlines(keepends=True)
        start = next(i for i, line in enumerate(lines) if re.match(r'^class\s+' + re.escape(scene) + r'\b', line))
        end = next((i for i in range(start + 1, len(lines)) if re.match(r'^class\s', lines[i])), len(lines))
        marker = re.compile(r'^[ \t]*' + re.escape(target) + r'\.set_opacity\([^\n]*# studio-visibility:' + re.escape(target) + r'\b')
        clean = ''.join(line for i, line in enumerate(lines) if not (start <= i < end and marker.match(line)))
        _, fn = construct(clean, scene)
        assignments = []
        for statement in fn.body:
            for node in ast.walk(statement):
                names = node.targets if isinstance(node, ast.Assign) else [node.target] if isinstance(node, ast.AnnAssign) else []
                if any(isinstance(name, ast.Name) and name.id == target for name in names):
                    assignments.append(statement)
        if len(assignments) != 1:
            raise ValueError('对象定义不唯一，无法安全修改显隐')
        statement = assignments[0]
        for later in fn.body:
            if later.lineno <= statement.lineno:
                continue
            if any(isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and isinstance(n.func.value, ast.Name)
                   and n.func.value.id == target and n.func.attr in {'add', 'add_to_back', 'set_submobjects', 'become'} for n in ast.walk(later)):
                statement = later
        clean_lines = clean.splitlines(keepends=True)
        indent = re.match(r'^[ \t]*', clean_lines[statement.lineno - 1]).group()
        visible = bool(data['visible'])
        entry = f'{indent}{target}.set_opacity({"1.0" if visible else "0.0"})  # studio-visibility:{target} visible={int(visible)}\n'
        if not clean_lines[statement.end_lineno - 1].endswith('\n'):
            clean_lines[statement.end_lineno - 1] += '\n'
        clean_lines.insert(statement.end_lineno, entry)
        updated = ''.join(clean_lines)
        compile(updated, 'scene.py', 'exec')
        return dict(ok=True, source=updated)
    if action == 'parameters':
        from parameter_annotations import annotations
        notes = annotations(source, scene)
        return dict(ok=True, parameters=[dict(name=n, value=v, **{k:val for k,val in notes.get(n,{}).items() if k != 'line'}) for n, v, _ in tracker_nodes(source, scene)])
    if action == 'parameter-annotation':
        from parameter_annotations import write_annotation
        from scene_duration import object_inventory
        if data['target'] not in [name for name, _, _ in tracker_nodes(source, scene)]:
            raise ValueError('找不到可标注的参数')
        owners = {obj['name'] for obj in object_inventory(source, scene)} | {'@scene', '@internal'}
        if data['owner'] not in owners:
            raise ValueError('请选择当前场景的对象、场景设置或内部控制')
        return dict(ok=True, source=write_annotation(source, scene, data['target'], data['owner'], data['label'], data['description']))
    if action == 'parameter':
        value = float(data['value'])
        if not math.isfinite(value):
            raise ValueError('参数必须是有限数值')
        matches = [n for name, _, n in tracker_nodes(source, scene) if name == data['target']]
        if len(matches) != 1:
            raise ValueError('参数定义不唯一或不是数值常量')
        n = matches[0]
        # AST columns are UTF-8 bytes, not Python string indices.
        lines = source.encode('utf-8').splitlines(keepends=True)
        start = sum(map(len, lines[:n.lineno-1])) + n.col_offset
        end = sum(map(len, lines[:n.end_lineno-1])) + n.end_col_offset
        raw = source.encode('utf-8')
        updated = (raw[:start] + repr(value).encode() + raw[end:]).decode('utf-8')
        compile(updated, 'scene.py', 'exec')
        return dict(ok=True, source=updated)
    if action != 'block':
        raise ValueError('未知操作')
    tree, fn = construct(source, scene)
    start, end = int(data['start']), int(data['end'])
    statements = [n for n in fn.body if n.lineno <= end and n.end_lineno >= start]
    if not statements or any(n.lineno < start or n.end_lineno > end for n in statements):
        raise ValueError('请选中 construct 中完整的动画语句，不要截断括号或循环')
    # Deliberately bounded: repeated side effects, arbitrary loops and external
    # I/O cannot be restored using a Manim scene snapshot.
    for n in statements:
        if not (isinstance(n, ast.Expr) and isinstance(n.value, ast.Call)
                and isinstance(n.value.func, ast.Attribute)
                and isinstance(n.value.func.value, ast.Name)
                and n.value.func.value.id == 'self' and n.value.func.attr in {'play', 'wait'}):
            raise ValueError('局部运行请选择完整的 self.play / self.wait；对象创建和其他逻辑请正常播放')
        if any(isinstance(x, (ast.NamedExpr, ast.Lambda, ast.Await, ast.Yield)) for x in ast.walk(n)):
            raise ValueError('这段含有自定义执行逻辑，请正常播放')
    lines = source.splitlines(keepends=True)
    a, b = statements[0].lineno, statements[-1].end_lineno
    block = textwrap.dedent(''.join(lines[a-1:b]))
    # Retain module imports / helper classes, replace only this construct body.
    prefix = ''.join(lines[fn.body[0].lineno-1:a-1])
    indent = ' ' * fn.body[0].col_offset
    body = indent + 'self.skip_animations = True\n' + prefix
    body += indent + 'self.skip_animations = False\n'
    body += indent + 'self._studio_workbench_prepare(locals())\n'
    generated = ''.join(lines[:fn.body[0].lineno-1]) + body + ''.join(lines[fn.end_lineno:])
    compile(generated, 'local-scene.py', 'exec')
    unsafe = any(isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
                 and n.func.attr in {'add_updater', 'always', 'always_redraw'} for n in tree.body for n in ast.walk(n))
    unsafe = unsafe or 'always_redraw(' in prefix or 'always(' in prefix
    key = hashlib.sha256((generated + scene).encode()).hexdigest()
    return dict(ok=True, source=generated, block=block, key=key, reusable=not unsafe)


def install(api):
    """Installed by the existing bootstrap in its render thread."""
    Scene, Mobject = api['Scene'], api['Mobject']
    read_control = api['_read_studio_control']
    original_sync = api['_studio_sync_host_control']

    def prepare(self, namespace):
        self._studio_workbench_ns = dict(namespace)
        self._studio_workbench_ns.update(self.construct.__globals__)
        self._studio_workbench_ns.update(namespace)
        self._studio_workbench_snapshot = self.get_state()
        self._studio_workbench_objects = [(v, v.copy()) for k, v in namespace.items() if isinstance(v, Mobject)]
        self._studio_workbench_time = self.time
        self._studio_object_registry.update({k:v for k,v in namespace.items() if isinstance(v, Mobject)})
        ready = os.environ.get('MANIM_STUDIO_WORKBENCH_READY')
        if ready:
            with open(ready, 'w', encoding='utf-8') as f:
                json.dump({'ok':True}, f)

    def restore(self):
        self.restore_state(self._studio_workbench_snapshot)
        for value, saved in self._studio_workbench_objects:
            value.become(saved)
        self.time = self._studio_workbench_time

    def sync(self, control):
        original_sync(self, control)
        if getattr(self, '_studio_workbench_busy', False):
            return
        request = control.get('workbenchRequest', {})
        if not request.get('id') or request['id'] == getattr(self, '_studio_workbench_last', None):
            return
        self._studio_workbench_last = request['id']
        self._studio_workbench_busy = True
        previous_pause = getattr(self, '_studio_inside_pause', False)
        try:
            if request['action'] == 'parameter':
                value = float(request['value'])
                if not math.isfinite(value):
                    raise ValueError('参数无效')
                target = self._studio_object_registry.get(request['target'])
                from manimlib import ValueTracker
                if not isinstance(target, ValueTracker):
                    raise ValueError('当前画面中找不到该数值控制器')
                previous_value = target.get_value()
                try:
                    target.set_value(value)
                    self.update_mobjects(0)
                except Exception:
                    # Invalid input must not poison subsequent scene updates.
                    target.set_value(previous_value)
                    try:
                        self.update_mobjects(0)
                    except Exception:
                        pass
                    raise
            else:
                if not hasattr(self, '_studio_workbench_snapshot'):
                    raise ValueError('片段起点尚未准备好')
                restore(self)
                self._studio_inside_pause = True
                exec(compile(request['block'], '<selected animation>', 'exec'), self._studio_workbench_ns)
            result = {'ok':True}
        except Exception as exc:
            if request['action'] != 'parameter' and hasattr(self, '_studio_workbench_snapshot'):
                restore(self)
            result = {'ok':False, 'message':str(exc)}
        finally:
            self._studio_inside_pause = previous_pause
            self._studio_workbench_busy = False
        response = request['response']
        with open(response + '.tmp', 'w', encoding='utf-8') as f:
            json.dump(result, f)
        os.replace(response + '.tmp', response)

    Scene._studio_workbench_prepare = prepare
    api['_studio_sync_host_control'] = sync
    original_completed = Scene.interact

    def interact(self):
        if hasattr(self, '_studio_workbench_snapshot'):
            return api['_studio_original_interact'](self)
        return original_completed(self)
    Scene.interact = interact

    # Native GL owns keyboard input while focused. Forward plain clipboard
    # content through the same persisted creation route as the add menu.
    from pyglet.window import key
    import base64
    import pyperclip
    for cls in (Scene, api['InteractiveScene']):
        previous = cls.on_key_press
        def pressed(self, symbol, modifiers, _previous=previous):
            if symbol in (key.V, ord('v')) and modifiers & (key.MOD_CTRL | key.MOD_COMMAND):
                content = pyperclip.paste()
                if content and len(content) <= 10000:
                    point = self.mouse_point.get_center()
                    payload = dict(kind='formula' if modifiers & key.MOD_SHIFT else 'text', content=content,
                                   world=point.tolist(), fixed=api['_studio_project_world_to_fixed'](self, point).tolist(), target=None)
                    encoded = base64.b64encode(json.dumps(payload).encode()).decode()
                    print('MANIM_STUDIO_PLACEMENT_COMMIT:' + encoded, flush=True)
                return
            return _previous(self, symbol, modifiers)
        cls.on_key_press = pressed


if __name__ == '__main__':
    # The desktop host exchanges UTF-8 JSON over pipes.
    sys.stdin.reconfigure(encoding='utf-8')
    sys.stdout.reconfigure(encoding='utf-8')
    try:
        result = plan(json.loads(sys.stdin.buffer.read().decode('utf-8')))
    except Exception as exc:
        result = dict(ok=False, message=str(exc))
    print(json.dumps(result))
