"""Restricted offscreen compatibility check; never run inside the user's project."""
import ast, json, os, sys, traceback, pathlib, importlib.metadata
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
source = sys.stdin.buffer.read().decode("utf-8")
scratch = pathlib.Path.cwd().resolve()
import tempfile
tempfile.tempdir = str(scratch)

def result(value):
    print('STUDIO_VALIDATION:' + json.dumps(value, ensure_ascii=True), flush=True)

try:
    tree = ast.parse(source, filename='proposal.py')
    from scene_duration import object_inventory
    from interactive_workbench import tracker_nodes
    from parameter_annotations import annotations
    import re
    missing = []
    for cls in tree.body:
        if not isinstance(cls, ast.ClassDef) or not any(isinstance(n, ast.FunctionDef) and n.name == 'construct' for n in cls.body):
            continue
        for obj in object_inventory(source, cls.name):
            if not re.search(r'[\u3400-\u9fff]', obj.get('label') or '') or not obj.get('description', '').strip():
                missing.append(cls.name + '.' + obj['name'])
        notes = annotations(source, cls.name)
        owners = {obj['name'] for obj in object_inventory(source, cls.name)} | {'@scene', '@internal'}
        for name, _, _ in tracker_nodes(source, cls.name):
            note = notes.get(name, {})
            if note.get('owner') not in owners or not note.get('label', '').strip() or not note.get('description', '').strip():
                raise ValueError('参数批注不完整：' + cls.name + '.' + name + '。补充 # studio-param:' + name + ' {"owner":"所属对象变量名或@scene或@internal","label":"简短中文名","description":"用途说明"}；保留用户已有批注。')
    if missing:
        raise ValueError('对象中文命名不完整：' + ', '.join(missing) + '。请在对应场景类内补充 # studio-name:变量名 简短中文名 | 一句用途说明；名称概括画面内容和用途，不能直接使用英文变量名。保留已有用户中文名称，不改变动画或变量名。')
    allowed_imports = {'manimlib', 'numpy', 'math', 'random', 'itertools', 'collections'}
    forbidden = {'eval','exec','compile','open','input','globals','locals','vars','getattr','setattr','delattr','__import__','breakpoint','help','exit','quit','os','sys','subprocess','ctypes','builtins','importlib'}
    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            modules = [a.name for a in node.names] if isinstance(node,ast.Import) else [node.module or '']
            if any(m.split('.')[0] not in allowed_imports for m in modules) or getattr(node,'level',0):
                raise ValueError('VALIDATION_UNSUPPORTED: External imports require manual review; do not remove needed imports just to pass validation')
        if isinstance(node, ast.Name) and (node.id in forbidden or node.id.startswith('__')):
            raise ValueError('VALIDATION_UNSUPPORTED: dynamic/system access is not allowed in automatic validation')
        if isinstance(node, ast.Attribute) and node.attr.startswith('_'):
            raise ValueError('VALIDATION_UNSUPPORTED: private/dynamic attribute access requires manual review')
    import manimlib as m
    # Register app-private fonts before constructing any Text objects.
    import os as _font_os, runpy as _font_runpy
    if _font_os.environ.get("MANIM_STUDIO_FONT_HELPER"):
        _font_runpy.run_path(_font_os.environ["MANIM_STUDIO_FONT_HELPER"])["apply_fonts"]()
    version = importlib.metadata.version('manimgl')
    # Initialise OpenGL and trusted library dependencies before enabling the audit policy.
    camera = m.Camera(resolution=(320,180), fps=6)
    roots = [pathlib.Path(sys.base_prefix).resolve(), pathlib.Path(m.__file__).resolve().parents[1], scratch]
    def within(p, root):
        try: p.relative_to(root); return True
        except ValueError: return False
    def audit(event,args):
        if event == 'open' and isinstance(args[0],(str,bytes,os.PathLike)):
            p=pathlib.Path(os.fsdecode(args[0])).resolve()
            mode=args[1] or ''; flags=args[2] or 0
            writing=any(c in str(mode) for c in 'wax+') or bool(flags & (os.O_WRONLY|os.O_RDWR|os.O_CREAT|os.O_TRUNC))
            if (writing and not within(p,scratch)) or (not writing and not any(within(p,r) for r in roots)):
                raise PermissionError('VALIDATION_UNSUPPORTED: file access outside validation/runtime directories')
        if event == 'os.mkdir' and not within(pathlib.Path(args[0]).resolve(),scratch):
            raise PermissionError('VALIDATION_UNSUPPORTED: directory creation outside check directory')
        if event.startswith('ctypes.'):
            frame=sys._getframe(1); trusted=False
            while frame is not None:
                filename=pathlib.Path(frame.f_code.co_filename).resolve()
                if within(filename,roots[1] / 'OpenGL'): trusted=True; break
                frame=frame.f_back
            if not trusted: raise PermissionError('VALIDATION_UNSUPPORTED: native library access is not permitted')
        if event == 'os.remove' and args[1] in (None, -1) and within(pathlib.Path(args[0]).resolve(), scratch):
            return  # Manim removes its own intermediate text SVG inside this check directory.
        if event.startswith(('socket.','subprocess.')) or (event.startswith('os.') and event not in {'os.listdir','os.scandir','os.mkdir'}):
            raise PermissionError('VALIDATION_UNSUPPORTED: process/network/system changes are not permitted: '+event)
    sys.addaudithook(audit)
    # Interactive controls are not used during offscreen validation. Scene methods remain real.
    m.InteractiveScene=m.Scene
    namespace={'__name__':'studio_proposal'}
    exec(compile(tree,'proposal.py','exec'),namespace)
    classes=[v for v in namespace.values() if isinstance(v,type) and issubclass(v,m.Scene) and v.__module__=='studio_proposal']
    if not classes: raise ValueError('No Scene subclass found')
    checked=[]
    for cls in classes:
        scene=cls(window=None,camera_config={'resolution':(320,180),'fps':6},file_writer_config={'write_to_movie':False},skip_animations=False)
        scene.setup();scene.construct();scene.camera.capture(*scene.mobjects)
        checked.append(cls.__name__)
    result({'ok':True,'version':version,'scenes':checked,'scope':'offscreen-6fps'})
except BaseException as error:
    details=traceback.format_exc(limit=5)
    result({'ok':False,'error':type(error).__name__+': '+str(error),'details':details[-3000:],'unsupported':'VALIDATION_UNSUPPORTED' in str(error)})
