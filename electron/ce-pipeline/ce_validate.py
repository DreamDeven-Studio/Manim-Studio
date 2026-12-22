"""Manim CE 提案的受限离屏校验器（对齐 studio 现有 ai_validate.py 的安全模型）。

与 ai_validate.py 的差别：
1. 引擎是 Manim Community（`manim`），不是 ManimGL（`manimlib`）。
2. 允许导入 {'manim', 'numpy', 'math', 'random', 'itertools', 'collections'}。
3. 保留同样的命名/参数批注检查与审计钩子（禁网络、禁子进程、禁越界写文件）。

本文件供 studio 的 AI 生成链路选择 CE 引擎时调用；运行环境必须是 CE 解释器。
"""

import ast
import json
import os
import pathlib
import sys
import tempfile
import traceback
import importlib.metadata

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
source = sys.stdin.buffer.read().decode("utf-8")
# 容忍 Windows 常见的 UTF-8 BOM：否则 ast.parse 会报
# "SyntaxError: invalid non-printable character U+FEFF"，看起来像语法错误，其实是编码问题。
# 记事本、PowerShell 的 Set-Content -Encoding UTF8 都会带 BOM。
if source.startswith('\ufeff'):
    source = source[1:]
scratch = pathlib.Path.cwd().resolve()
tempfile.tempdir = str(scratch)


def result(value):
    print('STUDIO_VALIDATION:' + json.dumps(value, ensure_ascii=True), flush=True)


def ce_hint(message: str) -> str:
    """把 ManimGL 专有写法映射成 Manim CE 的等价写法。

    每一条都对应本机实测撞到过的一次真实失败。只报原始错误时模型会连着两轮改不动
    （例如 'Camera' object has no attribute 'frame_top'），给出 CE 等价写法才有修复方向。
    """
    hints = [
        ('frame_top', 'CE 的 Camera 没有 frame_top/frame_bottom/frame_left/frame_right。'
                      '用 config.frame_height / config.frame_width 计算位置，'
                      '或直接用 mob.to_edge(UP) / to_corner(UL) 这类定位方法。'),
        ('frame_bottom', 'CE 没有 frame_bottom：用 config.frame_height 计算，或用 to_edge(DOWN)。'),
        ('frame_left', 'CE 没有 frame_left：用 config.frame_width 计算，或用 to_edge(LEFT)。'),
        ('frame_right', 'CE 没有 frame_right：用 config.frame_width 计算，或用 to_edge(RIGHT)。'),
        ("object has no attribute 'frame'", 'CE 的 Scene 没有 self.frame（那是 ManimGL 的写法）。'
                                             '取画面边界用 config.frame_height / config.frame_width；'
                                             '摆放元素用 to_edge / to_corner / move_to。'),
        ('reorient', 'CE 没有 self.frame.reorient。三维场景用 ThreeDScene 的 '
                     'self.set_camera_orientation(phi=..., theta=...) 与 self.move_camera(...)；'
                     '角度是弧度，需要时乘 DEGREES。'),
        ('SurfaceMesh', 'CE 0.21 没有 SurfaceMesh 类。线框改用 Surface.set_stroke(...) 配低透明度填充，'
                        '或把若干 Line 放进 VGroup。'),
        ('set_fill_by_value', 'Surface.set_fill_by_value 在 CE 里是有的，检查传参（axis / colors 等）。'),
        ('manimlib', '不要 import manimlib：这里装的是 Manim CE 的 manim 包。'
                     '把 manimlib 导入换成 from manim import ...，并按提示改用 CE 写法。'),
        ('set_color_by_tex', 'CE 0.21 的 set_color_by_tex / set_color_by_tex_to_color_map 存在但不生效'
                             '（实测颜色不变且不报错）。把公式拆成多个字符串参数再按下标着色：'
                             'eq = MathTex("y", "=", "A", r"\\sin(\\omega t)"); eq[0].set_color(BLUE)。'),
        ('file_writer_config', '不要用 ManimGL 的 file_writer_config；改用 config（如 config.background_color）。'),
        ('Only values of type Mobject', 'FadeIn/FadeOut 的偏移必须用关键字：'
                                        'FadeIn(mob, shift=UP * 0.2)、FadeOut(mob, shift=DOWN * 0.2)。'
                                        '写成 FadeIn(mob, UP * 0.2) 会被当成第二个 mobject。'),
        ('has a duration of 0 <= 0', 'CE 不允许 self.wait(0)。'
                                     '需要极短停顿时用 self.wait(1e-3)，或去掉这次 wait。'),
    ]
    lowered = message.lower()
    for needle, text in hints:
        if needle.lower() in lowered:
            return text
    return ''


try:
    tree = ast.parse(source, filename='proposal.py')

    from scene_duration import object_inventory
    from interactive_workbench import tracker_nodes
    from parameter_annotations import annotations
    import re

    missing = []
    for cls in tree.body:
        if not isinstance(cls, ast.ClassDef) or not any(
            isinstance(n, ast.FunctionDef) and n.name == 'construct' for n in cls.body
        ):
            continue
        for obj in object_inventory(source, cls.name):
            if not re.search(r'[\u3400-\u9fff]', obj.get('label') or '') or not obj.get('description', '').strip():
                missing.append(cls.name + '.' + obj['name'])
        notes = annotations(source, cls.name)
        owners = {obj['name'] for obj in object_inventory(source, cls.name)} | {'@scene', '@internal'}
        for name, _, _ in tracker_nodes(source, cls.name):
            note = notes.get(name, {})
            if note.get('owner') not in owners or not note.get('label', '').strip() or not note.get('description', '').strip():
                raise ValueError(
                    '参数批注不完整：' + cls.name + '.' + name + '。补充 # studio-param:' + name
                    + ' {"owner":"所属对象变量名或@scene或@internal","label":"简短中文名","description":"用途说明"}；保留用户已有批注。'
                )
    if missing:
        raise ValueError(
            '对象中文命名不完整：' + ', '.join(missing)
            + '。请在对应场景类内补充 # studio-name:变量名 简短中文名 | 一句用途说明；名称概括画面内容和用途，不能直接使用英文变量名。保留已有用户中文名称，不改变动画或变量名。'
        )

    # 背景色机械检查：CE 默认是纯黑，与 studio 的深灰主题不一致。
    # 实测生成过一版纯黑画面，靠抽帧才发现，所以改为硬性检查而不是只写在规则里。
    if not re.search(r'config\s*\.\s*background_color\s*=\s*["\']#222222["\']', source, re.IGNORECASE):
        raise ValueError(
            '缺少 studio 背景色：请在 import 之后加一行 config.background_color = "#222222"。'
            'CE 默认背景是纯黑，与 studio 的深灰主题不一致；不要用 #000000。'
        )

    allowed_imports = {'manim', 'numpy', 'math', 'random', 'itertools', 'collections'}
    forbidden = {
        'eval', 'exec', 'compile', 'open', 'input', 'globals', 'locals', 'vars',
        'getattr', 'setattr', 'delattr', '__import__', 'breakpoint', 'help', 'exit',
        'quit', 'os', 'sys', 'subprocess', 'ctypes', 'builtins', 'importlib',
    }
    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            modules = [a.name for a in node.names] if isinstance(node, ast.Import) else [node.module or '']
            if any(m.split('.')[0] not in allowed_imports for m in modules) or getattr(node, 'level', 0):
                raise ValueError(
                    'VALIDATION_UNSUPPORTED: External imports require manual review; do not remove needed imports just to pass validation'
                )
        if isinstance(node, ast.Name) and (node.id in forbidden or node.id.startswith('__')):
            # 说清是哪个名字、该怎么办。只报"不允许"时模型会连着两轮改不动。
            raise ValueError(
                'VALIDATION_UNSUPPORTED: dynamic/system access is not allowed in automatic validation'
                ' | 违规名字: ' + node.id
                + ' | 修法: 删掉所有使用 ' + node.id + ' 的语句。动画只需要 manim 的 API，'
                  '不需要打印、读写文件、导入模块或反射。不要为了绕过检查而保留它。'
            )
        if isinstance(node, ast.Attribute) and node.attr.startswith('_'):
            raise ValueError(
                'VALIDATION_UNSUPPORTED: private/dynamic attribute access requires manual review'
                ' | 违规属性: ' + node.attr
                + ' | 修法: 改用 manim 公开 API；不要访问下划线开头的私有属性。'
            )

    import manim as m

    version = importlib.metadata.version('manim')

    # CE 的画布初始化：不需要 OpenGL 上下文，用低分辨率渲染器即可。
    from manim import tempconfig
    from manim.renderer.cairo_renderer import CairoRenderer

    def within(p, root):
        try:
            p.relative_to(root)
            return True
        except ValueError:
            return False

    roots = [pathlib.Path(sys.base_prefix).resolve(), pathlib.Path(m.__file__).resolve().parents[1], scratch]

    # 只读放行的额外位置：
    #  - 本校验器自身及其所在目录（读自己的源码不该算越界）；
    #  - Python 自带的 lib/DLLs 目录（base_prefix/Lib 不在 base_prefix 之下时也要放行）。
    script_root = pathlib.Path(__file__).resolve().parent
    read_roots = list(roots) + [script_root, pathlib.Path(sys.prefix).resolve()]

    def trusted_frame() -> bool:
        """调用链里是否有「可信」的 Python 帧。

        用途：stdlib / manim 正常读取已安装文件或标准流时不该被拦；
        而用户脚本自己 open 文件时调用链里没有这些帧，仍然会被拦住。
        这样既保住"禁止读写外部文件"的本意，又不误伤正常的库行为。
        """
        frame = sys._getframe(2)
        while frame is not None:
            name = frame.f_code.co_filename
            if name.startswith('<'):
                return True
            try:
                p = pathlib.Path(name).resolve()
            except OSError:
                frame = frame.f_back
                continue
            if any(within(p, r) for r in (pathlib.Path(sys.base_prefix).resolve(), script_root)):
                return True
            if within(p, pathlib.Path(m.__file__).resolve().parents[1]):
                return True
            frame = frame.f_back
        return False

    # 公式渲染要起 TeX 编译器子进程，而下面的审计钩子默认禁止一切 subprocess。
    # 不放行的话，任何 MathTex 都会被判 VALIDATION_UNSUPPORTED——数学动画基本都要公式，
    # 这条不通整条管线就只剩纯文本动画（实测确认过）。
    # 因此只按**可执行文件名**放行已知的编译器，其余子进程一律照旧禁止。
    TEX_COMPILERS = {
        'latex', 'pdflatex', 'xelatex', 'lualatex', 'luatex', 'tex', 'pdftex',
        'dvisvgm', 'dvipng', 'dvips', 'makeindex', 'biber', 'bibtex',
    }

    def tex_command(args):
        """判断一次 subprocess 事件是否只是调用 TeX 编译器。

        实测的事件形状（Windows / Python 3.12）：
            ('subprocess.Popen', (None, 'latex -interaction=batchmode ... ', None, None))
        可执行文件位是 None，真正的命令在**第二个位置**的字符串里。
        所以要看 args[1] 的首个 token。照搬「args[0] 是命令行」的直觉会永远匹配不上。
        """
        for candidate in args[:2]:
            if isinstance(candidate, (list, tuple)):
                candidate = candidate[0] if candidate else ''
            if not isinstance(candidate, (str, bytes, os.PathLike)):
                continue
            text = os.fsdecode(candidate).strip()
            if not text:
                continue
            first = text.split()[0].strip('"\'')
            if pathlib.Path(first).stem.lower() in TEX_COMPILERS:
                return True
        return False

    def audit(event, args):
        if event == 'open' and isinstance(args[0], (str, bytes, os.PathLike)):
            raw = os.fsdecode(args[0])
            # Windows 设备路径（\\.\NUL 及 CON/PRN/AUX/NUL/COM*/LPT*）：不是真实文件，
            # 放行。实测 MiKTeX 经 PowerShell 包装时会写 \\.\NUL，被拦会导致任何 MathTex 失败。
            if raw.startswith('\\\\.\\') or raw.upper().split('.')[0] in {
                'NUL', 'CON', 'PRN', 'AUX', 'COM1', 'COM2', 'LPT1', 'LPT2',
            }:
                return
            p = pathlib.Path(raw).resolve()
            mode = args[1] or ''
            flags = args[2] or 0
            writing = any(c in str(mode) for c in 'wax+') or bool(flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC))
            if writing and not within(p, scratch):
                if trusted_frame():
                    return
                if os.environ.get('CE_VALIDATE_DEBUG'):
                    print('DEBUG_DENY open writing=%s path=%s' % (writing, p), file=sys.stderr)
                raise PermissionError('VALIDATION_UNSUPPORTED: file access outside validation/runtime directories')
            if not writing and not any(within(p, r) for r in read_roots):
                if trusted_frame():
                    return
                if os.environ.get('CE_VALIDATE_DEBUG'):
                    print('DEBUG_DENY open writing=%s path=%s' % (writing, p), file=sys.stderr)
                raise PermissionError('VALIDATION_UNSUPPORTED: file access outside validation/runtime directories')
        if event == 'os.mkdir' and not within(pathlib.Path(args[0]).resolve(), scratch):
            raise PermissionError('VALIDATION_UNSUPPORTED: directory creation outside check directory')
        if event.startswith('ctypes.'):
            frame = sys._getframe(1)
            trusted = False
            while frame is not None:
                filename = pathlib.Path(frame.f_code.co_filename).resolve()
                if any(within(filename, r) for r in roots):
                    trusted = True
                    break
                frame = frame.f_back
            if not trusted:
                raise PermissionError('VALIDATION_UNSUPPORTED: native library access is not permitted')
        if event == 'os.remove' and args[1] in (None, -1) and within(pathlib.Path(args[0]).resolve(), scratch):
            return  # Manim 清理自己的中间产物
        if event.startswith('subprocess.'):
            # 只放行 TeX 编译器（公式渲染必需）；其他子进程仍然禁止。
            if tex_command(args):
                return
            if os.environ.get('CE_VALIDATE_DEBUG'):
                try:
                    print('DEBUG_DENY ' + event + ' args=' + repr(args)[:400], file=sys.stderr)
                except Exception:
                    pass
            raise PermissionError('VALIDATION_UNSUPPORTED: process/network/system changes are not permitted: ' + event)
        if event.startswith('socket.') or (event.startswith('os.') and event not in {'os.listdir', 'os.scandir', 'os.mkdir'}):
            raise PermissionError('VALIDATION_UNSUPPORTED: process/network/system changes are not permitted: ' + event)

    sys.addaudithook(audit)

    namespace = {'__name__': 'studio_proposal'}
    exec(compile(tree, 'proposal.py', 'exec'), namespace)
    classes = [
        v for v in namespace.values()
        if isinstance(v, type) and issubclass(v, m.Scene) and v.__module__ == 'studio_proposal'
    ]
    if not classes:
        raise ValueError('No Scene subclass found')

    checked = []
    with tempconfig({
        "pixel_width": 320, "pixel_height": 180, "frame_rate": 6,
        "media_dir": str(scratch / "media"), "write_to_movie": False,
        "disable_caching": True, "verbosity": "ERROR", "progress_bar": "none",
    }):
        # LaTeX 中间产物默认会写到 media_dir 之外的 tex_dir；这里显式指到 scratch，
        # 否则公式渲染的文件写入会被审计钩子判为"越界写"（实测 MathTex 必然失败）。
        m.config.tex_dir = str(scratch / "tex")
        for cls in classes:
            # CE 0.21：Scene() 自行装配渲染器；这里只走真实的生命周期方法，
            # 不手工构造 renderer（CairoRenderer 的构造签名在 0.21 已变更）。
            scene = cls()
            scene.setup()
            scene.construct()
            scene.render()
            checked.append(cls.__name__)

    result({'ok': True, 'version': version, 'engine': 'manim-ce', 'scenes': checked, 'scope': 'offscreen-320x180-6fps'})
except BaseException as error:
    details = traceback.format_exc(limit=5)
    message = type(error).__name__ + ': ' + str(error)
    hint = ce_hint(message)
    result({
        'ok': False,
        # 把 ManimGL→CE 的常见不兼容映射成明确修法，随错误一起回喂给自动修复。
        # 实测：只说 "AttributeError: 'Camera' object has no attribute 'frame_top'"
        # 时模型会连着两轮改不动；给出 CE 的等价写法才有修复方向。
        'error': message + (('\nCE 修法提示：' + hint) if hint else ''),
        'hint': hint,
        'details': details[-3000:],
        'unsupported': 'VALIDATION_UNSUPPORTED' in str(error),
    })
