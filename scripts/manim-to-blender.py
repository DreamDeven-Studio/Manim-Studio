"""Export editable ManimGL geometry and animation to Blender."""
import argparse
from collections import Counter
import importlib.util
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from weakref import WeakKeyDictionary

SCRIPT = Path(__file__).resolve()


def clean_closed_contours(paths):
    """Remove retraced quadratic segments introduced by Manim path alignment."""
    cleaned = []
    for path in paths:
        segments = {}
        counts = Counter()
        for offset in range(0, len(path) - 2, 2):
            segment = path[offset:offset + 3]
            key = tuple(tuple(round(float(coord), 6) for coord in point) for point in segment)
            if key[0] == key[1] == key[2]:
                continue
            segments[key] = segment.tolist()
            counts[key] += 1
        remaining = [key for key in counts if counts[key] > counts[key[::-1]]]
        if len(remaining) == (len(path) - 1) // 2:
            cleaned.append(path.tolist())
            continue
        by_start = {key[0]: key for key in remaining}
        if len(by_start) != len(remaining) or set(by_start) != {key[2] for key in remaining}:
            cleaned.append(path.tolist())
            continue
        while by_start:
            first = next(iter(by_start))
            vertex = first
            contour = [segments[by_start[first]][0]]
            while vertex in by_start:
                key = by_start.pop(vertex)
                contour.extend(segments[key][1:])
                vertex = key[2]
            contour[-1] = contour[0]
            cleaned.append(contour)
    return cleaned


def capture(scene_name, start, end, fps, destination):
    start = float(start)
    end = float(end) if end else None
    fps = int(fps)
    count = math.ceil((end - start) * fps - 1e-9) if end is not None else 1
    sys.argv = [str(SCRIPT), 'scene.py', scene_name, '-w', '-l']
    sys.path.insert(0, str(Path.cwd()))
    import numpy as np
    from manimlib import Scene
    from manimlib.constants import FRAME_HEIGHT, FRAME_WIDTH
    from manimlib.mobject.types.point_cloud_mobject import PMobject
    from manimlib.mobject.types.surface import Surface
    from manimlib.mobject.types.vectorized_mobject import VMobject
    from manimlib.utils.color import color_to_rgba

    class SnapshotReady(BaseException):
        pass

    spec = importlib.util.spec_from_file_location('scene', Path.cwd() / 'scene.py')
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    scene_class = getattr(module, scene_name)
    if not isinstance(scene_class, type) or not issubclass(scene_class, Scene):
        raise ValueError(f'{scene_name} 不是 ManimGL 场景')

    frames = []
    identities = WeakKeyDictionary()
    next_identity = 0
    skipped = Counter()

    class SnapshotScene(scene_class):
        def update_frame(self, dt=0, force_draw=False):
            self.increment_time(dt)
            self.update_mobjects(dt)
            while len(frames) < count and self.time + 1e-8 >= start + len(frames) / fps:
                frames.append(snapshot_objects(self))
            if len(frames) == count:
                raise SnapshotReady

        def emit_frame(self):
            pass

    def snapshot_objects(scene):
        nonlocal next_identity
        objects = []
        names = {id(value): key for key, value in vars(scene).items() if not key.startswith('_')}
        for mob in scene.get_mobject_family_members():
            if mob is scene.frame or not mob.has_points():
                continue
            points = mob.get_points()
            if not np.isfinite(points).all():
                skipped[type(mob).__name__] += 1
                continue
            if mob not in identities:
                identities[mob] = next_identity
                next_identity += 1
            item = {'id': identities[mob], 'name': names.get(id(mob), type(mob).__name__), 'type': type(mob).__name__,
                    'fixed': mob.is_fixed_in_frame()}
            if isinstance(mob, Surface):
                if mob.get_opacity() <= 0:
                    continue
                item.update(kind='mesh', points=points.tolist(),
                            faces=mob.get_triangle_indices().reshape(-1, 3).tolist(),
                            rgba=np.asarray(color_to_rgba(mob.get_color(), mob.get_opacity())).tolist())
            elif isinstance(mob, VMobject):
                fill = mob.get_fill_opacity()
                stroke = mob.get_stroke_opacity() if mob.get_stroke_width() > 0 else 0
                if max(fill, stroke) <= 0:
                    continue
                # Use the same cached contour breaks as Manim's fill triangulation.
                ends = mob.get_subpath_end_indices()
                starts = [0, *(ends[:-1] + 2)]
                paths = [points[a:b + 1] for a, b in zip(starts, ends)
                         if b - a >= 2 and (b - a) % 2 == 0]
                if not paths:
                    skipped[type(mob).__name__] += 1
                    continue
                planar = bool(np.max(np.abs(points[:, 2] - points[0, 2])) < 1e-6)
                closed = all(np.allclose(p[0], p[-1], atol=1e-6) for p in paths)
                filled = bool(fill > 0 and planar and closed)
                if fill > 0 and not filled and stroke <= 0:
                    skipped[type(mob).__name__] += 1
                    continue
                if fill > 0 and not filled and closed:
                    skipped[f'{type(mob).__name__} fill'] += 1
                color = mob.get_fill_color() if filled else mob.get_stroke_color()
                contours = clean_closed_contours(paths) if filled else [p.tolist() for p in paths]
                if not contours:
                    continue
                item.update(kind='curve', paths=contours, filled=filled,
                            width=0 if filled else float(mob.get_stroke_width()),
                            rgba=np.asarray(color_to_rgba(color, fill if filled else stroke)).tolist())
            elif isinstance(mob, PMobject):
                rgba = mob.data['rgba']
                visible = np.broadcast_to(rgba[:, 3], (len(points),)) > 0
                if not visible.any():
                    continue
                first = rgba[np.flatnonzero(visible)[0] if len(rgba) > 1 else 0]
                item.update(kind='points', points=points[visible].tolist(), rgba=first.tolist(),
                            radius=max(0.001, float(getattr(mob, 'radius', 0.025))))
            else:
                skipped[type(mob).__name__] += 1
                continue
            objects.append(item)
        camera = scene.frame
        rotation = camera.get_orientation().as_quat().tolist()
        return {
            'seconds': scene.time,
            'objects': objects,
            'camera': {
                'location': camera.get_implied_camera_location().tolist(),
                'rotation': [rotation[3], *rotation[:3]],
                'vertical_fov': float(camera.get_field_of_view()),
            },
        }

    scene = SnapshotScene(file_writer_config={'write_to_movie': False, 'save_last_frame': False})
    scene.setup()
    if end is not None and fps > scene.camera.fps:
        raise ValueError(f'输出帧率不能超过 Manim 场景帧率（{scene.camera.fps:g}）')
    try:
        scene.construct()
    except SnapshotReady:
        pass
    if len(frames) < count and scene.time + 1e-8 >= start + len(frames) / fps:
        frames.append(snapshot_objects(scene))
    if len(frames) != count:
        raise ValueError(f'场景在 {scene.time:g} 秒结束，无法覆盖指定取样区间')
    if not any(frame['objects'] for frame in frames):
        raise ValueError('指定时段没有可导出的几何体')
    Path(destination).write_text(json.dumps({'scene': scene_name, 'seconds': frames[0]['seconds'],
        'frames': frames, 'fps': fps, 'animated': end is not None,
        'frame_shape': [FRAME_WIDTH, FRAME_HEIGHT],
        'background': list(map(float, scene.camera.background_rgba[:3])),
        'skipped': dict(skipped)}, allow_nan=False), encoding='utf-8')


def color_cube_edges(items):
    # Only recolor connected components with all 12 edges of an axis-aligned cube.
    palettes = (
        ('#58B6D5', '#37A1CF', '#81D5E9', '#307DAD'),
        ('#83B65B', '#58A477', '#B7D985', '#42906B'),
        ('#C86B61', '#E98E72', '#F7B18C', '#AD5868'),
    )
    graph = {}
    edges = []
    for item in items:
        if item['type'] != 'Line' or item['fixed'] or len(item.get('paths', ())) != 1:
            continue
        path = item['paths'][0]
        a, b = (tuple(round(coord, 4) for coord in point) for point in (path[0], path[-1]))
        axes = [i for i in range(3) if a[i] != b[i]]
        if len(axes) == 1:
            graph.setdefault(a, set()).add(b)
            graph.setdefault(b, set()).add(a)
            edges.append((a, b, axes[0], item))
    unseen = set(graph)
    while unseen:
        component = set()
        queue = [unseen.pop()]
        while queue:
            vertex = queue.pop()
            component.add(vertex)
            adjacent = graph[vertex] & unseen
            queue.extend(adjacent)
            unseen.difference_update(adjacent)
        if len(component) != 8 or any(len(graph[vertex]) != 3 for vertex in component):
            continue
        bounds = [sorted(set(coords)) for coords in zip(*component)]
        if any(len(axis) != 2 for axis in bounds):
            continue
        lengths = [high - low for low, high in bounds]
        if min(lengths) < 1e-3 or max(lengths) - min(lengths) > 3e-4:
            continue
        cube_edges = [(a, axis, item) for a, b, axis, item in edges if a in component]
        if len(cube_edges) != 12:
            continue
        cube_id = '-'.join(str(i) for i in sorted(item['id'] for _, _, item in cube_edges))
        center = [(low + high) / 2 for low, high in bounds]
        for a, axis, item in cube_edges:
            others = [i for i in range(3) if i != axis]
            variant = 2 * int(a[others[0]] == bounds[others[0]][1]) + int(a[others[1]] == bounds[others[1]][1])
            color = palettes[axis][variant]
            item['rgba'][:3] = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
            item['width'] = max(item['width'], 3.4)
            item['name'] = f'立方体边 {"XYZ"[axis]}-{variant + 1}'
            item['cube_axis'] = 'XYZ'[axis]
            item['cube_id'] = cube_id
            item['cube_center'] = center


def build_blend(snapshot, destination, collection_name, existing, cube_colors):
    import bpy
    from mathutils import Vector

    data = json.loads(Path(snapshot).read_text(encoding='utf-8'))
    if existing:
        bpy.ops.wm.open_mainfile(filepath=existing, use_scripts=False)
    else:
        bpy.ops.wm.read_factory_settings(use_empty=True)
    collection = bpy.data.collections.new(collection_name)
    bpy.context.scene.collection.children.link(collection)
    collection['manim_scene'] = data['scene']
    collection['manim_seconds'] = data['seconds']
    collection['manim_skipped'] = json.dumps(data['skipped'], ensure_ascii=False)
    def linear(rgb):
        return tuple(c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in rgb)

    scene = bpy.context.scene
    frames = data['frames']
    if cube_colors == '1':
        for frame in frames:
            color_cube_edges(frame['objects'])
    camera_data = bpy.data.cameras.new('Manim 渲染相机')
    camera_data.sensor_fit = 'VERTICAL'
    camera_data.clip_start = .01
    camera = bpy.data.objects.new('Manim 渲染相机', camera_data)
    camera.rotation_mode = 'QUATERNION'
    collection.objects.link(camera)
    overlay = bpy.data.objects.new('Manim 屏幕固定层', None)
    collection.objects.link(overlay)
    overlay.parent = camera
    overlay.location.z = -.5

    if not existing:
        scene.camera = camera
        scene.render.engine = 'BLENDER_EEVEE'
        scene.render.resolution_x = 1920
        scene.render.resolution_y = 4 * round(480 * data['frame_shape'][1] / data['frame_shape'][0])
        scene.render.resolution_percentage = 100
        scene.view_settings.view_transform = 'Standard'
        world = bpy.data.worlds.new('Manim 背景')
        world.color = linear(data['background'])
        world.use_nodes = True
        world.node_tree.nodes['Background'].inputs['Color'].default_value = (*linear(data['background']), 1)
        scene.world = world
    materials = {}
    point_groups = {}
    lower = [math.inf] * 3
    upper = [-math.inf] * 3
    def geometry_center(item):
        paths = item['paths'] if item['kind'] == 'curve' else [item['points']]
        return Vector([(min(axis) + max(axis)) / 2
                       for axis in zip(*(point for path in paths for point in path))])

    def curve_coordinates(item, offset):
        for path in item['paths']:
            vertices = [Vector(p) - offset for p in path]
            cyclic = (vertices[0] - vertices[-1]).length < 1e-6
            anchors = vertices[::2]
            if cyclic:
                anchors = anchors[:-1]
            handles_left = list(anchors)
            handles_right = list(anchors)
            for index, control in enumerate(vertices[1::2]):
                following = (index + 1) % len(anchors)
                handles_right[index] = anchors[index] + (control - anchors[index]) * (2 / 3)
                handles_left[following] = anchors[following] + (control - anchors[following]) * (2 / 3)
            yield cyclic, list(zip(anchors, handles_left, handles_right))

    def make_object(item, origin, parent):
        name = item['name']
        kind = item['kind']
        if kind == 'curve':
            geometry = bpy.data.curves.new(name, 'CURVE')
            geometry.dimensions = '2D' if item['filled'] else '3D'
            geometry.fill_mode = 'BOTH' if item['filled'] else 'FULL'
            geometry.bevel_depth = item['width'] * 0.003
            for cyclic, controls in curve_coordinates(item, origin):
                spline = geometry.splines.new('BEZIER')
                spline.bezier_points.add(len(controls) - 1)
                spline.use_cyclic_u = cyclic
                for point, (co, left, right) in zip(spline.bezier_points, controls):
                    point.handle_left_type = point.handle_right_type = 'FREE'
                    point.co, point.handle_left, point.handle_right = co, left, right
        else:
            geometry = bpy.data.meshes.new(name)
            geometry.from_pydata([Vector(p) - origin for p in item['points']], [], item.get('faces', []))
            geometry.update()
        obj = bpy.data.objects.new(name, geometry)
        collection.objects.link(obj)
        obj.parent = parent
        parent_center = Vector(item['cube_center']) if 'cube_center' in item else Vector((0, 0, 0))
        obj.location = origin - parent_center
        if 'cube_axis' in item:
            obj['manim_cube_axis'] = item['cube_axis']
        obj['manim_type'] = item['type']
        rgba = tuple(item['rgba'])
        if rgba not in materials:
            material = bpy.data.materials.new(f'Manim {len(materials) + 1}')
            rgba_linear = (*linear(rgba[:3]), rgba[3])
            material.diffuse_color = rgba_linear
            material.use_nodes = True
            nodes = material.node_tree.nodes
            links = material.node_tree.links
            nodes.clear()
            output_node = nodes.new('ShaderNodeOutputMaterial')
            emission = nodes.new('ShaderNodeEmission')
            emission.inputs['Color'].default_value = rgba_linear
            shader = emission.outputs[0]
            if rgba[3] < .999:
                material.surface_render_method = 'BLENDED'
                blend = nodes.new('ShaderNodeMixShader')
                blend.inputs[0].default_value = rgba[3]
                links.new(nodes.new('ShaderNodeBsdfTransparent').outputs[0], blend.inputs[1])
                links.new(shader, blend.inputs[2])
                shader = blend.outputs[0]
            links.new(shader, output_node.inputs['Surface'])
            materials[rgba] = material
        geometry.materials.append(materials[rgba])
        obj.color = materials[rgba].diffuse_color
        if kind == 'points':
            radius = item['radius']
            if radius not in point_groups:
                nodes = bpy.data.node_groups.new('Manim 点集显示', 'GeometryNodeTree')
                nodes.interface.new_socket(name='Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
                nodes.interface.new_socket(name='Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
                source = nodes.nodes.new('NodeGroupInput')
                destination_node = nodes.nodes.new('NodeGroupOutput')
                points = nodes.nodes.new('GeometryNodeMeshToPoints')
                points.inputs['Radius'].default_value = radius
                nodes.links.new(source.outputs['Geometry'], points.inputs['Mesh'])
                nodes.links.new(points.outputs['Points'], destination_node.inputs['Geometry'])
                point_groups[radius] = nodes
            modifier = obj.modifiers.new('Manim 点集显示', 'NODES')
            modifier.node_group = point_groups[radius]
        return obj

    def topology(item):
        style = (item['kind'], item['fixed'], item.get('cube_id'), tuple(item['rgba']))
        if item['kind'] == 'curve':
            paths = tuple((len(path), math.dist(path[0], path[-1]) < 1e-6) for path in item['paths'])
            return style + (item['filled'], item['width'], paths)
        return style + (len(item['points']), item.get('radius'),
                        tuple(tuple(face) for face in item.get('faces', [])))

    if data['animated'] and not existing:
        scene.render.fps = data['fps']
        scene.render.fps_base = 1
    step = scene.render.fps / scene.render.fps_base / data['fps']
    start_frame = scene.frame_start if existing else 1
    end_frame = start_frame - 1 + math.ceil(len(frames) * step - 1e-8)
    last_rotation = None
    for index, frame in enumerate(frames):
        sample = frame['camera']
        camera.location = sample['location']
        rotation = sample['rotation']
        if last_rotation and sum(a * b for a, b in zip(rotation, last_rotation)) < 0:
            rotation = [-value for value in rotation]
        camera.rotation_quaternion = rotation
        last_rotation = rotation
        tangent = math.tan(sample['vertical_fov'] / 2)
        camera_data.lens = camera_data.sensor_height / (2 * tangent)
        overlay.scale = (2 * abs(overlay.location.z) * tangent / data['frame_shape'][1],) * 3
        if data['animated']:
            keyframe = start_frame + index * step
            camera.keyframe_insert(data_path='location', frame=keyframe)
            camera.keyframe_insert(data_path='rotation_quaternion', frame=keyframe)
            camera_data.keyframe_insert(data_path='lens', frame=keyframe)
            overlay.keyframe_insert(data_path='scale', frame=keyframe)
    runs = []
    active = {}
    for index, frame in enumerate(frames):
        current = {}
        for item in frame['objects']:
            paths = item['paths'] if item['kind'] == 'curve' else [item['points']]
            for path in paths:
                for axis, coordinates in enumerate(zip(*path)):
                    lower[axis] = min(lower[axis], min(coordinates))
                    upper[axis] = max(upper[axis], max(coordinates))
            signature = topology(item)
            previous = active.get(item['id'])
            if previous and previous[0] == signature:
                run = previous[1]
            else:
                run = []
                runs.append(run)
            run.append((index, item))
            current[item['id']] = (signature, run)
        active = current

    cube_controls = {}
    for index, frame in enumerate(frames):
        cubes = {item['cube_id']: Vector(item['cube_center']) for item in frame['objects'] if 'cube_id' in item}
        for cube_id, center in cubes.items():
            if cube_id not in cube_controls:
                control = bpy.data.objects.new('立方体｜整体控制', None)
                collection.objects.link(control)
                control.location = center
                control.empty_display_type = 'PLAIN_AXES'
                control.empty_display_size = .25
                cube_controls[cube_id] = control
            control = cube_controls[cube_id]
            if data['animated']:
                control.delta_location = center - control.location
                control.keyframe_insert(data_path='delta_location', frame=start_frame + index * step)

    for run in runs:
        first, initial = run[0]
        last = run[-1][0]
        origin = geometry_center(initial)
        parent = overlay if initial['fixed'] else cube_controls.get(initial.get('cube_id'))
        obj = make_object(initial, origin, parent)
        if not data['animated']:
            continue
        if first > 0 or last < len(frames) - 1:
            changes = [(start_frame, first > 0)]
            if first > 0:
                changes.append((start_frame + first * step, False))
            if last < len(frames) - 1:
                changes.append((start_frame + (last + 1) * step, True))
            for frame, hidden in changes:
                obj.hide_viewport = obj.hide_render = hidden
                obj.keyframe_insert(data_path='hide_viewport', frame=frame)
                obj.keyframe_insert(data_path='hide_render', frame=frame)
        if all(item == initial for _, item in run):
            continue
        obj.shape_key_add(name='Basis')
        keys = obj.data.shape_keys
        keys.use_relative = False
        for index, item in run:
            key = obj.shape_key_add(name=f'Manim {index + 1}', from_mix=False)
            key.interpolation = 'KEY_LINEAR'
            center = geometry_center(item)
            displacement = center - origin
            if 'cube_center' in item:
                displacement -= Vector(item['cube_center']) - Vector(initial['cube_center'])
            obj.delta_location = displacement
            obj.keyframe_insert(data_path='delta_location', frame=start_frame + index * step)
            if item['kind'] == 'curve':
                controls = (control for _, path in curve_coordinates(item, center) for control in path)
                for point, (co, left, right) in zip(key.data, controls, strict=True):
                    point.co, point.handle_left, point.handle_right = co, left, right
            else:
                key.data.foreach_set('co', [value for point in item['points'] for value in Vector(point) - center])
            keys.eval_time = key.frame
            keys.keyframe_insert(data_path='eval_time', frame=start_frame + index * step)
    if data['animated']:
        collection['manim_samples'] = len(frames)
        collection['manim_fps'] = data['fps']
        collection['manim_last_sample_seconds'] = frames[-1]['seconds']
        scene.frame_end = max(scene.frame_end if existing else 1, end_frame)
        if not existing:
            scene.frame_set(start_frame)
    for screen in (() if existing else bpy.data.screens):
        for area in screen.areas:
            if area.type == 'VIEW_3D':
                viewport = area.spaces.active
                viewport.shading.color_type = 'OBJECT'
                viewport.shading.light = 'FLAT'
                viewport.shading.background_type = 'WORLD'
                viewport.overlay.show_overlays = False
                region = viewport.region_3d
                region.view_location = (Vector(lower) + Vector(upper)) / 2
                region.view_distance = max(1.0, (Vector(upper) - Vector(lower)).length * 1.2)
                region.view_perspective = 'CAMERA'
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=destination)
    print(f"已导出 {len(runs)} 个对象片段，{len(frames)} 帧，起始取样 {data['seconds']:.3f} 秒。")
    if data['skipped']:
        print('未转换：' + json.dumps(data['skipped'], ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('project', type=Path, help='包含 scene.py 的 Manim Studio 工程目录')
    parser.add_argument('output', type=Path, help='新建 .blend 路径')
    parser.add_argument('--scene', default='MainScene')
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--time', type=float, help='单帧取样时间，单位秒')
    mode.add_argument('--range', dest='clip', nargs=2, type=float, metavar=('START', 'END'),
                      help='动画起止时间，单位秒')
    parser.add_argument('--fps', type=int, default=24, help='动画取样帧率（默认 24）')
    parser.add_argument('--blender', type=Path, help='Blender 可执行文件路径')
    parser.add_argument('--into', type=Path, help='合并进现有 Blender 工程的副本')
    parser.add_argument('--cube-colors', action='store_true', help='为识别到的立方体棱线按方向配色')
    parser.add_argument('--open', action='store_true', help='导出后在新 Blender 进程打开')
    args = parser.parse_args()
    project, output = args.project.resolve(), args.output.resolve()
    start, end = args.clip if args.clip else (args.time, None)
    if not math.isfinite(start) or start < 0:
        parser.error('起始时间必须是有限的非负数')
    if args.fps < 1 or args.fps > 120:
        parser.error('--fps 必须在 1 到 120 之间')
    if end is not None and (not math.isfinite(end) or end <= start or (end - start) * args.fps > 600):
        parser.error('结束时间必须大于起始时间，单次动画最多取样 600 帧')
    if not (project / 'scene.py').is_file():
        parser.error('工程内找不到 scene.py')
    if output.suffix.lower() != '.blend' or output.exists() or not output.parent.is_dir():
        parser.error('请选择现有文件夹中的新 .blend 文件名')
    existing = args.into.resolve() if args.into else None
    if existing and (existing.suffix.lower() != '.blend' or not existing.is_file()):
        parser.error('--into 必须指定现有的 .blend 文件')
    mac_blender = Path.home() / 'Library/Application Support/Steam/steamapps/common/Blender/Blender.app/Contents/MacOS/Blender'
    choices = [args.blender] if args.blender else [
        Path(shutil.which('blender') or '/Applications/Blender.app/Contents/MacOS/Blender'),
        mac_blender,
    ]
    blender = next((p.resolve() for p in choices if p.is_file() and os.access(p, os.X_OK)), None)
    if blender is None:
        parser.error('未找到 Blender，请用 --blender 指定可执行文件')
    tex = Path.home() / 'Library/TinyTeX/bin/universal-darwin'
    env = dict(os.environ)
    env['PATH'] = os.pathsep.join([str(tex), '/opt/homebrew/bin', env.get('PATH', '')])
    with tempfile.TemporaryDirectory(prefix='manim-blender-') as scratch:
        work = Path(scratch) / 'project'
        if sys.platform == 'darwin':
            subprocess.run(['/bin/cp', '-cR', str(project), str(work)], check=True)
        else:
            shutil.copytree(project, work)
        snapshot = Path(scratch) / 'snapshot.json'
        subprocess.run([sys.executable, str(SCRIPT), '--capture', args.scene, str(start),
                        str(end) if end is not None else '', str(args.fps), str(snapshot)], cwd=work, env=env, check=True)
        fd, staged_path = tempfile.mkstemp(prefix='.manim-blender-', suffix='.blend', dir=output.parent)
        os.close(fd)
        candidate = Path(staged_path)
        try:
            subprocess.run([str(blender), '--background', '--factory-startup', '--disable-autoexec',
                            '--python-exit-code', '1', '--python', str(SCRIPT), '--', '--build',
                            str(snapshot), str(candidate), project.name,
                            str(existing) if existing else '', '1' if args.cube_colors else '0'], check=True)
            os.link(candidate, output)
        finally:
            candidate.unlink(missing_ok=True)
    print(output)
    if args.open:
        subprocess.Popen([str(blender), str(output)], start_new_session=True)


if __name__ == '__main__':
    if '--build' in sys.argv and '--' in sys.argv and sys.argv.index('--build') == sys.argv.index('--') + 1:
        build_blend(*sys.argv[sys.argv.index('--') + 2:])
    elif len(sys.argv) == 7 and sys.argv[1] == '--capture':
        capture(*sys.argv[2:])
    else:
        main()
