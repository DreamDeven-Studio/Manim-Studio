"""GeoGebra construction runtime for Manim Studio.

The importer keeps the complete GeoGebra XML graph in construction.json.  This
module turns its geometric nodes into Manim mobjects and attaches updaters so
dependent objects continue to react when free points or animated sliders move.
"""

from __future__ import annotations

import ast
import json
import math
from pathlib import Path
import re

import numpy as np
from manimlib import *


BACKGROUND = "#202124"
POINT_COLOR = "#F2CF4A"
GEOMETRY_COLOR = "#E7E5DF"
AUXILIARY_COLOR = "#8B9098"
ACCENT_COLOR = "#4F9FC6"


def _first(raw, tag):
    values = (raw.get("children") or {}).get(tag) or []
    return values[0] if values else None


def _attrs(raw, tag):
    child = _first(raw, tag)
    return dict(child.get("attrs") or {}) if child else {}


def _float(value, fallback=0.0):
    try:
        result = float(value)
        return result if np.isfinite(result) else fallback
    except (TypeError, ValueError):
        return fallback


def _bool(value, fallback=False):
    if value is None:
        return fallback
    return str(value).lower() in {"1", "true", "yes"}


def _unit(vector, fallback=(0.0, 0.0, 1.0)):
    value = np.asarray(vector, dtype=float)
    length = float(np.linalg.norm(value))
    return np.asarray(fallback, dtype=float) if length < 1e-9 else value / length


def _safe_expression(expression, variables):
    """Evaluate numeric GeoGebra expressions without executing Python code."""
    source = str(expression or "").strip()
    if "=" in source and not any(token in source for token in ("==", "<=", ">=")):
        source = source.split("=", 1)[1].strip()
    source = source.replace("^", "**").replace("π", "pi").replace("*°", "*pi/180").replace("°", "*pi/180")
    source = re.sub(r"\b(?:If)\s*\(", "where(", source)
    allowed_functions = {
        "sin": np.sin, "cos": np.cos, "tan": np.tan,
        "asin": np.arcsin, "acos": np.arccos, "atan": np.arctan,
        "sqrt": np.sqrt, "abs": abs, "exp": np.exp, "ln": np.log,
        "log": np.log10, "floor": np.floor, "ceil": np.ceil,
        "min": min, "max": max, "where": lambda condition, yes, no: yes if condition else no,
    }
    names = {"pi": math.pi, "e": math.e, **allowed_functions, **variables}
    try:
        tree = ast.parse(source, mode="eval")
    except SyntaxError:
        return None
    allowed_nodes = (
        ast.Expression, ast.Constant, ast.Name, ast.Load, ast.BinOp, ast.UnaryOp,
        ast.BoolOp, ast.Compare, ast.Call, ast.Add, ast.Sub, ast.Mult, ast.Div,
        ast.Pow, ast.Mod, ast.USub, ast.UAdd, ast.And, ast.Or, ast.Eq, ast.NotEq,
        ast.Lt, ast.LtE, ast.Gt, ast.GtE,
    )
    for node in ast.walk(tree):
        if not isinstance(node, allowed_nodes):
            return None
        if isinstance(node, ast.Name) and node.id not in names:
            return None
        if isinstance(node, ast.Call) and (not isinstance(node.func, ast.Name) or node.func.id not in allowed_functions):
            return None
    try:
        return eval(compile(tree, "<ggb-expression>", "eval"), {"__builtins__": {}}, names)
    except Exception:
        return None


class GGBConstruction:
    def __init__(self, scene, manifest_path, prefix="ggb"):
        self.scene = scene
        self.path = Path(manifest_path)
        if not self.path.is_absolute():
            self.path = Path.cwd() / self.path
        self.data = json.loads(self.path.read_text(encoding="utf-8"))
        self.prefix = prefix
        self.elements = {item.get("label", ""): item for item in self.data.get("elements", []) if item.get("label")}
        self.commands = self.data.get("commands", [])
        self.expressions = {item.get("label", ""): item.get("exp", "") for item in self.data.get("expressions", []) if item.get("label")}
        self.objects = {}
        self.labels = {}
        self.numeric_values = {}
        self.has_3d_view = any(item.get("type") in {"point3d", "line3d", "plane", "quadric", "surface", "polyhedron"} for item in self.elements.values())
        view = (self.data.get("views") or {}).get("euclidianView") or {}
        size = _attrs(view, "size")
        self.view_width = max(1.0, _float(size.get("width"), 800.0))
        self.view_height = max(1.0, _float(size.get("height"), 600.0))
        coord_system = _attrs(view, "coordSystem")
        self.x_zero = _float(coord_system.get("xZero"), self.view_width / 2)
        self.y_zero = _float(coord_system.get("yZero"), self.view_height / 2)
        self.x_scale = max(1e-9, abs(_float(coord_system.get("scale"), 50.0)))
        self.y_scale = max(1e-9, abs(_float(coord_system.get("yscale"), self.x_scale)))
        self.viewport_scale = min(FRAME_WIDTH / self.view_width, FRAME_HEIGHT / self.view_height)
        background = _attrs(view, "bgColor")
        self.background = "#%02X%02X%02X" % tuple(int(_float(background.get(k), 255)) for k in ("r", "g", "b"))
        if not self.has_3d_view:
            scene.camera.background_rgba[:] = [*color_to_rgb(self.background), 1]
        self.numeric_values = {label: _float(_attrs(item.get("raw") or {}, "value").get("val")) for label, item in self.elements.items() if item.get("type") in {"numeric", "angle"}}
        self._building = set()
        self.boolean_values = {label: _bool(_attrs(item.get("raw") or {}, "value").get("val")) for label, item in self.elements.items() if item.get("type") == "boolean"}
        self._active_control = None
        self._state_file = self.path.with_name("control-state.json")
        try:
            saved = json.loads(self._state_file.read_text(encoding="utf-8"))
            if saved.get("source") == self.data.get("original", {}).get("sha256"):
                for label,value in saved.get("numeric",{}).items():
                    if label in self.numeric_values and isinstance(value,(int,float)) and np.isfinite(value): self.numeric_values[label] = float(value)
                for label,value in saved.get("boolean",{}).items():
                    if label in self.boolean_values and isinstance(value,bool): self.boolean_values[label] = value
        except (OSError,ValueError,TypeError):
            pass
        self._build_all()
        constructions = getattr(scene, "ggb_constructions", [])
        scene.ggb_constructions = [*constructions, self]

    def _save_controls(self):
        state = {"source":self.data.get("original",{}).get("sha256"), "numeric":self.numeric_values, "boolean":self.boolean_values}
        temporary = self._state_file.with_suffix(".tmp")
        temporary.write_text(json.dumps(state,ensure_ascii=False),encoding="utf-8")
        temporary.replace(self._state_file)

    def handle_control(self, point, phase):
        """Studio pointer adapter for native Manim slider / checkbox objects."""
        fixed = np.asarray(self.scene.camera.frame.to_fixed_frame_point(point), dtype=float)
        if phase == "press":
            for label, target in reversed(list(self.objects.items())):
                if not getattr(target, "ggb_visible", False):
                    continue
                if not (hasattr(target, "ggb_slider_range") or getattr(target, "ggb_checkbox", False)):
                    continue
                low, high = target.get_bounding_box()[[0,2]]
                if np.all(fixed[:2] >= low[:2]-0.08) and np.all(fixed[:2] <= high[:2]+0.08):
                    if getattr(target, "ggb_checkbox", False):
                        self.boolean_values[label] = not self.boolean_values[label]
                        target.update(0)
                        self._save_controls()
                        for key, mob in self.objects.items(): self._style(key, mob)
                        return True
                    self._active_control = label
                    break
            else:
                return False
        if self._active_control is None:
            return False
        target = self.objects[self._active_control]
        start, end = target[0].get_start(), target[0].get_end()
        axis = end - start
        fraction = float(np.clip(np.dot(fixed-start,axis)/max(1e-12,np.dot(axis,axis)),0,1))
        minimum, maximum = target.ggb_slider_range
        target.ggb_value = minimum + fraction * (maximum-minimum)
        target.update(0)
        for key, mob in self.objects.items(): self._apply_geometry(key, mob)
        if phase == "release":
            self._active_control = None
            self._save_controls()
        return True

    def _screen_to_studio(self, x, y):
        return np.array([
            (float(x) - self.view_width / 2) * self.viewport_scale,
            (self.view_height / 2 - float(y)) * self.viewport_scale,
            0.0,
        ])

    def _map_2d_point(self, point):
        value = np.asarray(point, dtype=float)
        return self._screen_to_studio(
            self.x_zero + value[0] * self.x_scale,
            self.y_zero - value[1] * self.y_scale,
        )

    def _map_2d_radius(self, radius):
        return abs(float(radius)) * math.sqrt(self.x_scale * self.y_scale) * self.viewport_scale

    def _element_command(self, label):
        element = self.elements.get(label) or {}
        index = element.get("command")
        return self.commands[index] if isinstance(index, int) and 0 <= index < len(self.commands) else None

    def _coords(self, element):
        attrs = _attrs(element.get("raw") or {}, "coords")
        if not attrs:
            return np.zeros(3)
        try:
            x, y, z = (float(attrs.get(axis, 0.0)) for axis in ("x", "y", "z"))
        except (TypeError, ValueError):
            return np.full(3, float("nan"))
        if not np.all(np.isfinite([x, y, z])):
            return np.full(3, float("nan"))
        if "w" in attrs:
            w = _float(attrs.get("w"), 1.0)
            result = np.array([x, y, z]) / (w if abs(w) > 1e-9 else 1.0)
            return self._map_2d_point(result) if not self.has_3d_view and element.get("type") in {"point", "point3d"} else result
        if element.get("type") in {"point", "point3d"} and abs(z) > 1e-9:
            result = np.array([x / z, y / z, 0.0])
        else:
            result = np.array([x, y, z])
        return self._map_2d_point(result) if not self.has_3d_view and element.get("type") in {"point", "point3d"} else result

    def _style(self, label, mobject):
        element = self.elements.get(label) or {}
        raw = element.get("raw") or {}
        color = _attrs(raw, "objColor")
        resolved = GEOMETRY_COLOR
        if color:
            rgb = tuple(max(0, min(255, int(_float(color.get(key))))) for key in ("r", "g", "b"))
            resolved = "#%02X%02X%02X" % rgb
        fill_alpha = max(0.0, min(1.0, _float(color.get("alpha"), 0.18))) if color else 0.18
        line = _attrs(raw, "lineStyle")
        width = max(1.2, _float(line.get("thickness"), 3.0) * 0.72)
        element_type = str(element.get("type", "")).lower()
        try:
            if _attrs(raw, "slider"):
                pass
            elif element_type in {"point", "point3d"}:
                mobject.set_fill(resolved if color else POINT_COLOR, opacity=1.0).set_stroke(BACKGROUND, width=1.0, opacity=1.0)
                mobject.set_z_index(3)
            elif element_type in {"polygon", "polyhedron", "quadric", "surface"}:
                mobject.set_stroke(resolved, width=width, opacity=0.9)
                mobject.set_fill(resolved, opacity=fill_alpha)
            elif element_type == "boolean":
                pass
            elif element_type in {"text", "button"}:
                mobject.set_fill(resolved, opacity=1.0).set_stroke(opacity=0.0)
            elif element_type == "angle":
                source_width = _float(line.get("thickness"), 2.0)
                mobject.set_fill(resolved, opacity=fill_alpha)
                mobject.set_stroke(resolved, width=width if source_width > 0 else 0.0, opacity=0.92 if source_width > 0 else 0.0)
            else:
                mobject.set_fill(opacity=0.0).set_stroke(resolved, width=width, opacity=0.92)
        except Exception:
            pass
        show = _attrs(raw, "show")
        original_visible = _bool(show.get("object"), True) if show else True
        override = getattr(mobject, "ggb_visibility_override", None)
        visible = original_visible if override is None else bool(override)
        condition = _attrs(raw, "condition").get("showObject")
        if condition and override is None:
            variables = {**self.numeric_values, **self.boolean_values}
            evaluated = _safe_expression(condition, variables)
            if evaluated is not None:
                visible = bool(evaluated)
        if getattr(mobject, "ggb_invalid", False):
            visible = False
        mobject.ggb_visible = visible
        if not visible:
            mobject.set_opacity(0.0)
        mobject.set_z_index(10 * int(_float(_attrs(raw, "layer").get("val"))) + (5 if element_type in {"text", "boolean", "button"} else 3 if element_type in {"point", "point3d"} else 0))
        mobject.ggb_construction = self
        mobject.ggb_label = label
        mobject.ggb_type = element.get("type", "unknown")
        command = self._element_command(label)
        mobject.ggb_command = command.get("name") if command else None
        mobject.ggb_dependencies = list(command.get("inputs") or []) if command else []
        return mobject

    def _point(self, token, stack=None):
        token = str(token or "")
        mobject = self.objects.get(token)
        if isinstance(mobject, Dot) and token not in self.expressions and (not self._element_command(token) or str(self._element_command(token).get("name", "")).lower() == "point"):
            if getattr(mobject, "ggb_invalid", False):
                return np.full(3, float("nan"))
            return np.asarray(mobject.get_center(), dtype=float)
        value = self._geometry(token, stack or set())
        if value and value[0] == "point":
            return np.asarray(value[1], dtype=float)
        literal = re.match(r"^\s*\(([-+\d.eE]+)\s*,\s*([-+\d.eE]+)(?:\s*,\s*([-+\d.eE]+))?\)\s*$", token)
        if literal:
            value = np.array([_float(literal.group(1)), _float(literal.group(2)), _float(literal.group(3))])
            return value if self.has_3d_view else self._map_2d_point(value)
        return np.zeros(3)

    def _scalar(self, token, stack=None):
        token = str(token or "")
        if token in self.numeric_values:
            return float(self.numeric_values[token])
        if token in self.elements:
            raw = self.elements[token].get("raw") or {}
            value = _attrs(raw, "value").get("val")
            if value is not None:
                return _float(value)
        direct = _float(token, float("nan"))
        if np.isfinite(direct):
            return direct
        variables = {name: value for name, value in self.numeric_values.items() if str(name).isidentifier()}
        evaluated = _safe_expression(self.expressions.get(token, token), variables)
        return _float(evaluated)

    def _expanded_inputs(self, command):
        result = []
        for token in command.get("inputs") or []:
            value = str(token or "").strip()
            if value.startswith("{") and value.endswith("}"):
                result.extend(item.strip() for item in value[1:-1].split(",") if item.strip())
            else:
                result.append(token)
        return result

    def _line_points(self, command, stack):
        inputs = self._expanded_inputs(command)
        points = [self._point(token, stack) for token in inputs[:2]]
        if len(points) < 2:
            points += [np.zeros(3)] * (2 - len(points))
        name = str(command.get("name", "")).lower()
        if name in {"linebisector", "perpendicularbisector"} and len(inputs) == 1:
            segment = self._geometry(inputs[0], stack)
            if segment and segment[0] == "line":
                points = [segment[1],segment[2]]
        first, second = points
        direction = second - first
        if name in {"orthogonalline", "perpendicularline"} and len(inputs) >= 2:
            first = self._point(inputs[0], stack)
            reference = self._geometry(inputs[1], stack)
            if reference and reference[0] == "line":
                reference_direction = np.asarray(reference[2]) - np.asarray(reference[1])
                direction = np.array([-reference_direction[1], reference_direction[0], reference_direction[2]])
            else:
                direction = np.array([-direction[1], direction[0], direction[2]])
        if name in {"linebisector", "perpendicularbisector"} and len(points) >= 2:
            first = (points[0] + points[1]) / 2
            delta = points[1] - points[0]
            direction = np.array([-delta[1], delta[0], 0.0])
        if name in {"angularbisector", "anglebisector"} and len(inputs) >= 3:
            vertex = self._point(inputs[1], stack)
            direction = _unit(self._point(inputs[0], stack) - vertex) + _unit(self._point(inputs[2], stack) - vertex)
            first = vertex
        if name == "parallelline" and len(inputs) >= 2:
            reference = self._geometry(inputs[1], stack)
            if reference and reference[0] == "line":
                direction = reference[2] - reference[1]
                first = self._point(inputs[0], stack)
        if name in {"line", "segment", "ray", "vector"} and float(np.linalg.norm(second - first)) > 1e-9:
            return first, second
        direction = _unit(direction, (1.0, 0.0, 0.0))
        return first, first + direction

    def _circle_data(self, command, stack):
        inputs = self._expanded_inputs(command)
        points = [self._point(token, stack) for token in inputs[:3] if (token in self.elements and str(self.elements[token].get("type", "")).lower() in {"point", "point3d"}) or str(token).startswith("(")]
        if len(points) >= 3:
            a, b, c = points[:3]
            u, v = b - a, c - a
            normal = _unit(np.cross(u, v))
            uu, uv, vv = np.dot(u, u), np.dot(u, v), np.dot(v, v)
            denominator = 2 * (uu * vv - uv * uv)
            if abs(denominator) > 1e-9:
                center = a + (vv * (uu - uv) * u + uu * (vv - uv) * v) / denominator
                return center, float(np.linalg.norm(center - a)), normal
        center = points[0] if points else (self._point(inputs[0], stack) if inputs else np.zeros(3))
        if len(points) >= 2:
            radius = float(np.linalg.norm(points[1] - center))
        elif len(inputs) >= 2:
            radius = abs(self._scalar(inputs[1], stack))
            if not self.has_3d_view:
                radius = self._map_2d_radius(radius)
        else:
            radius = 1.0
        return center, max(1e-4, radius), np.array([0.0, 0.0, 1.0])

    def _text_value(self, label):
        value = str(self.expressions.get(label, label))
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        return value.replace(r'\"', '"')
    def _point_expression(self, expression, stack=None):
        value = str(expression or "").strip()
        if value in self.elements:
            return self._point(value, stack or set())
        match = re.match(r"^Midpoint\[(.*)\]$", value)
        if match:
            tokens = [item.strip() for item in match.group(1).split(",") if item.strip()]
            if len(tokens) == 1:
                geometry = self._geometry(tokens[0], stack or set())
                if geometry and geometry[0] == "line":
                    return (geometry[1] + geometry[2]) / 2
            points = [self._point(token, stack or set()) for token in tokens[:2]]
            if points:
                return np.mean(points, axis=0)
        return np.zeros(3)

    def _circumcircle(self, points):
        if len(points) < 3:
            return None
        a, b, c = [np.asarray(point, dtype=float) for point in points[:3]]
        if not all(np.all(np.isfinite(point)) for point in (a, b, c)):
            return None
        u, v = b - a, c - a
        normal = _unit(np.cross(u, v))
        uu, uv, vv = np.dot(u, u), np.dot(u, v), np.dot(v, v)
        denominator = 2 * (uu * vv - uv * uv)
        if abs(denominator) < 1e-9:
            return None
        center = a + (vv * (uu - uv) * u + uu * (vv - uv) * v) / denominator
        return center, float(np.linalg.norm(center - a)), normal

    def _arc_geometry(self, points):
        circle = self._circumcircle(points)
        if circle is None:
            return None
        center, radius, _normal = circle
        angles = [math.atan2(point[1] - center[1], point[0] - center[0]) for point in points[:3]]
        start, middle, end = angles
        ccw = (end - start) % (2 * math.pi)
        middle_ccw = (middle - start) % (2 * math.pi)
        sweep = ccw if middle_ccw <= ccw + 1e-8 else ccw - 2 * math.pi
        return center, radius, start, sweep
    def _geometry(self, label, stack=None):
        stack = set(stack or ())
        if label in stack:
            return None
        stack.add(label)
        element = self.elements.get(label)
        if not element:
            if label in {"xAxis", "yAxis"}:
                axis = RIGHT if label == "xAxis" else UP
                return "line", self._map_2d_point(-axis), self._map_2d_point(axis), "line"
            return None
        command = self._element_command(label)
        element_type = str(element.get("type", "")).lower()
        if command:
            name = str(command.get("name", "")).lower()
            inputs = self._expanded_inputs(command)
            if element_type == "angle" or name == "angle":
                points = [self._point(token, stack) for token in inputs[:3]]
                if len(inputs) == 2:
                    lines = [self._geometry(token, stack) for token in inputs]
                    if all(line and line[0] == "line" for line in lines):
                        p, r = lines[0][1], lines[0][2]-lines[0][1]
                        q, v = lines[1][1], lines[1][2]-lines[1][1]
                        cross = r[0]*v[1]-r[1]*v[0]
                        if abs(cross)>1e-9:
                            vertex = p + (((q-p)[0]*v[1]-(q-p)[1]*v[0])/cross)*r
                            points = [vertex+_unit(r),vertex,vertex+_unit(v)]
                if len(points) >= 3 and all(np.all(np.isfinite(point)) for point in points):
                    first, vertex, third = points[:3]
                    start = math.atan2(first[1] - vertex[1], first[0] - vertex[0])
                    end = math.atan2(third[1] - vertex[1], third[0] - vertex[0])
                    sweep = (end - start) % (2 * math.pi)
                    if sweep > math.pi:
                        sweep -= 2 * math.pi
                    arc_size = _float(_attrs(element.get("raw") or {}, "arcSize").get("val"), 30.0)
                    radius = arc_size * self.viewport_scale if not self.has_3d_view else 0.48
                    return "angle", vertex, start, sweep, radius
            if element_type == "conicpart" or name in {"circumcirclearc", "circlearc"}:
                points = [self._point(token, stack) for token in inputs[:3]]
                arc = self._arc_geometry(points)
                if arc is not None:
                    return "arc", *arc
            if element_type in {"point", "point3d"} and name == "point" and inputs:
                path = self._geometry(inputs[0], stack)
                inline = re.fullmatch(r"Circle[\[(]\s*([^,]+),\s*([^\])]+)[\])]", inputs[0])
                if path is None and inline:
                    radius = self._scalar(inline.group(2), stack)
                    path = ("circle", self._point(inline.group(1), stack), radius if self.has_3d_view else self._map_2d_radius(radius), OUT)
                current_object = self.objects.get(label)
                current = np.asarray(current_object.get_center(), dtype=float) if isinstance(current_object, Dot) and not getattr(current_object, "ggb_invalid", False) else self._coords(element)
                if path and path[0] == "circle" and np.all(np.isfinite(current)):
                    center, radius = np.asarray(path[1], dtype=float), float(path[2])
                    direction = _unit(current - center, (1.0, 0.0, 0.0))
                    return "point", center + radius * direction
                if path and path[0] == "line" and np.all(np.isfinite(current)):
                    first, second, mode = path[1:]
                    direction = _unit(second - first, (1.0, 0.0, 0.0))
                    alpha = float(np.dot(current - first, direction))
                    if mode == "segment":
                        alpha = max(0.0, min(float(np.linalg.norm(second - first)), alpha))
                    elif mode == "ray":
                        alpha = max(0.0, alpha)
                    return "point", first + alpha * direction
                return "point", self._coords(element)
            if element_type in {"point", "point3d"}:
                if name == "center" and inputs:
                    source_geometry = self._geometry(inputs[0], stack)
                    if source_geometry and source_geometry[0] in {"circle", "arc", "sphere"}:
                        return "point", np.asarray(source_geometry[1], dtype=float)
                points = [self._point(token, stack) for token in inputs]
                if name == "midpoint" and points:
                    return "point", np.mean(points[:2], axis=0)
                if name in {"translate"} and len(points) >= 2:
                    return "point", points[0] + points[1]
                if name in {"dilate"} and points:
                    factor = self._scalar(inputs[1], stack) if len(inputs) > 1 else 1.0
                    center = points[2] if len(points) > 2 else np.zeros(3)
                    return "point", center + factor * (points[0] - center)
                if name in {"rotate"} and points:
                    angle = self._scalar(inputs[1], stack) if len(inputs) > 1 else 0.0
                    center = points[2] if len(points) > 2 else np.zeros(3)
                    vector = points[0] - center
                    rotated = np.array([vector[0] * np.cos(angle) - vector[1] * np.sin(angle), vector[0] * np.sin(angle) + vector[1] * np.cos(angle), vector[2]])
                    return "point", center + rotated
                if name in {"intersect", "intersection"} and len(inputs) >= 2:
                    left, right = self._geometry(inputs[0], stack), self._geometry(inputs[1], stack)
                    if left and right and left[0] == right[0] == "line":
                        p, r = left[1], left[2] - left[1]
                        q, s = right[1], right[2] - right[1]
                        cross = r[0] * s[1] - r[1] * s[0]
                        if abs(cross) > 1e-9:
                            t = ((q[0] - p[0]) * s[1] - (q[1] - p[1]) * s[0]) / cross
                            return "point", p + t * r
                if name in {"intersect", "intersection"}:
                    return "point", self._coords(element)
                if points:
                    return "point", points[0]
            if name == "polygon" and element_type == "segment":
                outputs = command.get("outputs", [])
                index = outputs.index(label) - 1
                if 0 <= index < len(inputs):
                    return "line", self._point(inputs[index], stack), self._point(inputs[(index + 1) % len(inputs)], stack), "segment"
            if name in {"line", "segment", "ray", "vector", "orthogonalline", "perpendicularline", "parallelline", "perpendicularbisector", "anglebisector"} or element_type in {"line", "segment", "ray", "vector"}:
                first, second = self._line_points(command, stack)
                return "line", first, second, element_type
            if name in {"circle", "circlearc", "circle_sector", "sphere"} or element_type in {"circle", "quadric"}:
                center, radius, normal = self._circle_data(command, stack)
                return ("sphere", center, radius) if name == "sphere" or element_type == "quadric" else ("circle", center, radius, normal)
            if name in {"polygon", "polyline", "prism", "pyramid", "cube", "tetrahedron"} or element_type in {"polygon", "polyline", "polyhedron"}:
                points = [self._point(token, stack) for token in inputs if token in self.elements and str(self.elements[token].get("type", "")).lower() in {"point", "point3d"}]
                return "polygon", points
            if name == "plane" or element_type == "plane":
                points = [self._point(token, stack) for token in inputs if token in self.elements and str(self.elements[token].get("type", "")).lower() in {"point", "point3d"}]
                return "plane", points
        if element_type in {"point", "point3d"}:
            expression = self.expressions.get(label, "")
            if expression.startswith("(") and expression.endswith(")"):
                parts = expression[1:-1].split(",")
                if len(parts) in {2,3}:
                    coords = np.array([self._scalar(part, stack) for part in parts] + ([0] if len(parts)==2 else []))
                    return "point", coords if self.has_3d_view else self._map_2d_point(coords)
            return "point", self._coords(element)
        if element_type in {"line", "segment", "ray", "vector"}:
            coords = self._coords(element)
            a, b, c = (float(coords[index]) for index in range(3))
            if not self.has_3d_view and abs(a) + abs(b) > 1e-9:
                x_min = -self.x_zero / self.x_scale
                x_max = (self.view_width - self.x_zero) / self.x_scale
                y_min = (self.y_zero - self.view_height) / self.y_scale
                y_max = self.y_zero / self.y_scale
                if abs(b) >= abs(a):
                    raw_first = np.array([x_min, -(a * x_min + c) / b, 0.0])
                    raw_second = np.array([x_max, -(a * x_max + c) / b, 0.0])
                else:
                    raw_first = np.array([-(b * y_min + c) / a, y_min, 0.0])
                    raw_second = np.array([-(b * y_max + c) / a, y_max, 0.0])
                return "line", self._map_2d_point(raw_first), self._map_2d_point(raw_second), element_type
            direction = _unit(np.array([b, -a, 0.0]), (1.0, 0.0, 0.0))
            return "line", -direction * 10, direction * 10, element_type
        if element_type in {"conic", "circle"}:
            matrix = _attrs(element.get("raw") or {}, "matrix")
            q = np.array([[_float(matrix.get("A0"),1), _float(matrix.get("A3"))], [_float(matrix.get("A3")),_float(matrix.get("A1"),1)]])
            linear = np.array([_float(matrix.get("A4")),_float(matrix.get("A5"))])
            expression = self.expressions.get(label, "")
            if "=" in expression:
                left,right = expression.split("=",1)
                residual = f"({left})-({right})"
                def value(x,y): return _float(_safe_expression(residual,{**self.numeric_values,"x":x,"y":y}),float("nan"))
                c0 = value(0,0)
                ax = (value(1,0)+value(-1,0))/2-c0
                by = (value(0,1)+value(0,-1))/2-c0
                lx = (value(1,0)-value(-1,0))/2
                ly = (value(0,1)-value(0,-1))/2
                cross = (value(1,1)-c0-ax-by-lx-ly)/2
                candidate = np.array([[ax,cross],[cross,by]])
                if np.all(np.isfinite(candidate)) and np.isclose(value(2,3),4*ax+9*by+12*cross+2*lx+3*ly+c0):
                    q,linear = candidate,np.array([lx,ly])/2
                    matrix = {"A2":c0}
            if abs(np.linalg.det(q)) > 1e-10:
                center = -np.linalg.solve(q,linear)
                values, axes = np.linalg.eigh(q)
                rhs = -(_float(matrix.get("A2"))+np.dot(linear,center))
                squared = rhs / values
                if np.all(squared > 0):
                    return "ellipse", center, np.sqrt(squared), axes
                if np.any(squared > 0):
                    return "hyperbola", center, np.sqrt(np.abs(squared)), axes, int(np.argmax(squared))
            values, axes = np.linalg.eigh(q)
            primary = int(np.argmax(np.abs(values)))
            rotated_linear = axes.T @ linear
            if abs(values[primary])>1e-10 and abs(rotated_linear[1-primary])>1e-10:
                return "parabola", values[primary], rotated_linear, axes, primary, _float(matrix.get("A2"))
            return None
        if element_type == "text":
            raw = element.get("raw") or {}
            absolute = _attrs(raw, "absoluteScreenLocation")
            if absolute:
                return "text-fixed", self._screen_to_studio(_float(absolute.get("x")), _float(absolute.get("y")))
            start = _attrs(raw, "startPoint")
            if start.get("exp"):
                return "text", self._point_expression(start.get("exp"), stack)
            raw_point = np.array([_float(start.get("x")),_float(start.get("y")),0]) / (_float(start.get("z"),1) or 1)
            return "text", raw_point if self.has_3d_view else self._map_2d_point(raw_point)
        if element_type == "angle":
            return None
        if element_type == "conicpart":
            return None
        if element_type in {"function", "curve", "implicitpoly", "locus"}:
            return "function", self.expressions.get(label, "")
        return None

    def _make_slider(self, label, element):
        raw = element.get("raw") or {}
        value = self.numeric_values.get(label, _float(_attrs(raw, "value").get("val")))
        slider = _attrs(raw, "slider")
        minimum = self._scalar(slider.get("min", "0"))
        maximum = self._scalar(slider.get("max", "10"))
        if maximum <= minimum:
            maximum = minimum + 1.0
        self.numeric_values[label] = value
        color = _attrs(raw, "objColor")
        resolved = "#%02X%02X%02X" % tuple(int(_float(color.get(k))) for k in ("r", "g", "b"))
        start = self._screen_to_studio(_float(slider.get("x")), _float(slider.get("y"))) if _bool(slider.get("absoluteScreenLocation"), True) else self._map_2d_point([_float(slider.get("x")), _float(slider.get("y")), 0])
        length = _float(slider.get("width"), 200) * (self.viewport_scale if _bool(slider.get("absoluteScreenLocation"), True) else self.x_scale * self.viewport_scale)
        axis = RIGHT if _bool(slider.get("horizontal"), True) else UP
        line = Line(start, start + axis * length).set_stroke(resolved, width=1)
        knob = Dot(radius=4 * self.viewport_scale).set_fill(resolved, opacity=1).set_stroke(width=0)
        is_angle = element.get("type") == "angle"
        def value_text(v):
            return f"{label} = {math.degrees(v):.3g}°" if is_angle else f"{label} = {v:.3g}"
        caption = Text(value_text(value), font="Arial", font_size=16, fill_color=resolved).next_to(line, UP, buff=0.08)
        group = VGroup(line, knob, caption).fix_in_frame()
        group.ggb_slider_range = (minimum, maximum)
        group.ggb_value = value
        animation = _attrs(raw, "animation")
        initial = value

        def update(mobject):
            next_value = mobject.ggb_value
            if _bool(animation.get("playing"), False):
                speed = abs(self._scalar(animation.get("speed", "1"))) or 1.0
                span = maximum - minimum
                phase = ((float(self.scene.time) * speed + initial - minimum) / span)
                mode = int(_float(animation.get("type"), 0))
                progress = 1.0 - abs((phase % 2.0) - 1.0) if mode == 1 else phase % 1.0
                next_value = minimum + span * progress
                mobject.ggb_value = next_value
            self.numeric_values[label] = next_value
            alpha = (next_value - minimum) / (maximum - minimum)
            knob.move_to(line.get_start() + alpha * (line.get_end() - line.get_start()))
            if getattr(mobject, "_caption_value", None) != next_value:
                caption.become(Text(value_text(next_value), font="Arial", font_size=16, fill_color=resolved).next_to(line, UP, buff=0.08))
                mobject._caption_value = next_value

        group.add_updater(update)
        update(group)
        return group

    def _initial_mobject(self, label, element):
        element_type = str(element.get("type", "")).lower()
        command = self._element_command(label)
        command_name = str(command.get("name", "")).lower() if command else ""
        if element_type in {"numeric", "angle"} and _attrs(element.get("raw") or {}, "slider"):
            return self._make_slider(label, element)
        if element_type == "numeric":
            return ValueTracker(self.numeric_values.get(label, 0.0))
        if element_type in {"point", "point3d"}:
            coords = self._coords(element)
            valid = bool(np.all(np.isfinite(coords)))
            result = Dot(coords if valid else ORIGIN, radius=0.065)
            result.ggb_invalid = not valid
            return result
        if element_type == "angle":
            return Arc(radius=0.48, angle=math.pi / 3)
        if element_type == "text":
            raw = element.get("raw") or {}
            text = self._text_value(label)
            font = _attrs(raw, "font")
            # Match GeoGebra screen-pixel typography after fitting its saved viewport.
            font_size = 16 * _float(font.get("sizeM"), 1.0) + 2 * int(_float(font.get("size"), 0))
            plain_latex = re.fullmatch(r"\\text\{(.*)\}", text, re.S)
            if plain_latex:
                text = re.sub(r"\\vphantom\{[^}]*\}", "", plain_latex.group(1)).replace(r"\\", "\n")
            result = Tex(text, font_size=font_size, fill_color=GEOMETRY_COLOR) if _bool(_attrs(raw, "isLaTeX").get("val"), False) and not plain_latex else Text(text, font="Arial", font_size=font_size, fill_color=GEOMETRY_COLOR)
            if _attrs(raw, "absoluteScreenLocation"):
                result.fix_in_frame()
            return result
        if element_type in {"button", "boolean"}:
            raw = element.get("raw") or {}
            caption = _attrs(raw, "caption").get("val", label)
            caption = re.sub(r"^\$?\\text\{(.*)\}\$?$", r"\1", caption)
            location = {**_attrs(raw, "labelOffset"), **_attrs(raw, "absoluteScreenLocation"), **_attrs(raw, "checkbox")}
            anchor = self._screen_to_studio(_float(location.get("x")), _float(location.get("y")))
            box = Square(side_length=13*self.viewport_scale).set_fill(WHITE, opacity=1).set_stroke("#777777", width=1)
            text = Text(caption, font="Arial", font_size=16, fill_color=BLACK).next_to(box, RIGHT, buff=0.08)
            tick = VMobject().set_points_as_corners([box.get_left()+RIGHT*0.02, box.get_bottom()+UP*0.02, box.get_corner(UR)-RIGHT*0.01]).set_stroke("#5555CC", width=2)
            group = VGroup(box, text, tick).move_to(anchor, aligned_edge=UL).fix_in_frame()
            group.ggb_checkbox = True
            group.add_updater(lambda mob: tick.set_stroke(opacity=1 if self.boolean_values.get(label) else 0))
            return group
        if element_type in {"vector"} or command_name == "vector":
            return Arrow(ORIGIN, RIGHT)
        if element_type in {"line", "segment", "ray"} or command_name in {"line", "segment", "ray", "orthogonalline", "perpendicularline", "parallelline", "perpendicularbisector", "anglebisector"}:
            return Line(LEFT, RIGHT)
        if element_type in {"conic", "circle"} or command_name in {"circle", "circlearc", "circle_sector"}:
            return Circle(radius=1)
        if element_type == "conicpart" or command_name in {"circumcirclearc"}:
            return VMobject()
        if element_type in {"quadric"} or command_name == "sphere":
            return Sphere(radius=1)
        if element_type in {"polygon", "polyline", "polyhedron"} or command_name in {"polygon", "polyline", "prism", "pyramid", "cube", "tetrahedron"}:
            return Polygon(LEFT, RIGHT, UP)
        if element_type == "plane" or command_name == "plane":
            return Polygon(LEFT * 2 + DOWN, RIGHT * 2 + DOWN, RIGHT * 2 + UP, LEFT * 2 + UP)
        if element_type in {"function", "curve", "implicitpoly", "locus"}:
            return VMobject()
        return VMobject()

    def _oriented_circle(self, center, radius, normal):
        result = Circle(radius=max(1e-4, radius)).move_to(center)
        normal = _unit(normal)
        axis = np.cross(OUT, normal)
        if np.linalg.norm(axis) > 1e-8:
            result.rotate(math.acos(float(np.clip(np.dot(OUT, normal), -1, 1))), axis=axis, about_point=center)
        elif np.dot(OUT, normal) < 0:
            result.rotate(math.pi, axis=RIGHT, about_point=center)
        return result

    def _apply_geometry(self, label, mobject):
        geometry = self._geometry(label, set())
        if not geometry:
            self._style(label, mobject)
            return
        def signature_value(value):
            if isinstance(value, np.ndarray):
                return tuple(np.round(value.reshape(-1), 7))
            if isinstance(value, (list, tuple)):
                return tuple(signature_value(item) for item in value)
            if isinstance(value, (float, np.floating)):
                return round(float(value), 7)
            return value
        signature = signature_value(geometry)
        visibility = getattr(mobject, "ggb_visibility_override", None)
        if getattr(mobject, "_ggb_geometry_signature", None) == (signature, visibility):
            self._style(label, mobject)
            return
        mobject._ggb_geometry_signature = (signature, visibility)
        kind = geometry[0]
        try:
            if kind == "point":
                point = np.asarray(geometry[1], dtype=float)
                if not np.all(np.isfinite(point)):
                    mobject.ggb_invalid = True
                else:
                    mobject.ggb_invalid = False
                    mobject.move_to(point)
            elif kind == "line":
                first, second, mode = geometry[1:]
                if not np.all(np.isfinite([first, second])):
                    mobject.ggb_invalid = True
                else:
                    mobject.ggb_invalid = False
                    direction = _unit(second - first, (1, 0, 0))
                    if mode == "line":
                        first, second = first - 20 * direction, first + 20 * direction
                    elif mode == "ray":
                        second = first + 20 * direction
                    replacement = Arrow(first, second, buff=0) if mode == "vector" else Line(first, second)
                    line_style = _attrs((self.elements.get(label) or {}).get("raw") or {}, "lineStyle")
                    if mode != "vector" and int(_float(line_style.get("type"), 0)) != 0:
                        replacement = DashedVMobject(replacement, num_dashes=max(6, int(replacement.get_length() * 5)))
                    mobject.become(replacement)
            elif kind == "circle":
                mobject.become(self._oriented_circle(geometry[1], geometry[2], geometry[3]))
            elif kind == "parabola":
                coefficient, linear, axes, primary, constant = geometry[1:]
                vertex_t = -linear[primary]/coefficient
                points = []
                for t in np.linspace(vertex_t-15,vertex_t+15,241):
                    local = np.zeros(2)
                    local[primary]=t
                    local[1-primary]=-(coefficient*t*t+2*linear[primary]*t+constant)/(2*linear[1-primary])
                    raw = np.r_[axes@local,0]
                    points.append(raw if self.has_3d_view else self._map_2d_point(raw))
                mobject.become(VMobject().set_points_smoothly(points))
            elif kind in {"ellipse", "hyperbola"}:
                center, radii, axes = geometry[1:4]
                curves = []
                for sign in ([1] if kind == "ellipse" else [1,-1]):
                    points = []
                    for t in np.linspace(0,2*math.pi,129) if kind == "ellipse" else np.linspace(-3,3,161):
                        if kind == "ellipse": local = radii * np.array([math.cos(t),math.sin(t)])
                        else:
                            primary = geometry[4]
                            local = np.zeros(2)
                            local[primary] = sign*radii[primary]*math.cosh(t)
                            local[1-primary] = radii[1-primary]*math.sinh(t)
                        raw = np.r_[center+axes@local,0]
                        points.append(raw if self.has_3d_view else self._map_2d_point(raw))
                    curves.append(VMobject().set_points_smoothly(points))
                mobject.become(VGroup(*curves))
            elif kind == "angle":
                vertex, start, sweep, radius = geometry[1:]
                if abs(abs(sweep) - math.pi / 2) < 0.025:
                    first = radius * np.array([math.cos(start), math.sin(start), 0.0])
                    second = radius * np.array([math.cos(start + sweep), math.sin(start + sweep), 0.0])
                    mobject.become(Polygon(vertex, vertex + first, vertex + first + second, vertex + second))
                else:
                    mobject.become(Sector(radius=radius, start_angle=start, angle=sweep).shift(vertex))
            elif kind == "arc":
                center, radius, start, sweep = geometry[1:]
                mobject.become(Arc(start_angle=start, angle=sweep, radius=radius).shift(center))
            elif kind == "sphere":
                mobject.become(Sphere(radius=max(1e-4, geometry[2])).move_to(geometry[1]))
            elif kind == "polygon":
                points = geometry[1]
                if len(points) >= 3 and np.all(np.isfinite(points)):
                    mobject.become(Polygon(*points))
                elif len(points) == 2 and np.all(np.isfinite(points)):
                    mobject.become(Line(*points))
                else:
                    mobject.ggb_invalid = True
            elif kind == "text-fixed":
                mobject.move_to(geometry[1], aligned_edge=UL)
            elif kind == "text":
                mobject.move_to(geometry[1], aligned_edge=DL)
            elif kind == "function":
                expression = geometry[1]
                points = []
                variables = {name: value for name, value in self.numeric_values.items() if str(name).isidentifier()}
                if self.has_3d_view:
                    x_min, x_max = -8.0, 8.0
                else:
                    x_min = -self.x_zero / self.x_scale
                    x_max = (self.view_width - self.x_zero) / self.x_scale
                for x_value in np.linspace(x_min, x_max, 241):
                    y_value = _float(_safe_expression(expression, {**variables, "x": float(x_value)}), float("nan"))
                    if np.isfinite(y_value) and abs(y_value) < 100:
                        raw_point = np.array([x_value, y_value, 0.0])
                        points.append(raw_point if self.has_3d_view else self._map_2d_point(raw_point))
                if len(points) >= 2:
                    replacement = VMobject().set_points_smoothly(points)
                    mobject.become(replacement)
            elif kind == "plane":
                points = geometry[1]
                if len(points) >= 3:
                    origin, xpoint, ypoint = points[:3]
                    xaxis, yaxis = _unit(xpoint - origin), _unit(ypoint - origin)
                else:
                    origin, xaxis, yaxis = np.zeros(3), RIGHT, UP
                size = 4.0
                corners = [origin - size * xaxis - size * yaxis, origin + size * xaxis - size * yaxis, origin + size * xaxis + size * yaxis, origin - size * xaxis + size * yaxis]
                mobject.become(Polygon(*corners))
        finally:
            self._style(label, mobject)

    def _make_label(self, label, target):
        raw = (self.elements.get(label) or {}).get("raw") or {}
        show = _attrs(raw, "show")
        if self.elements[label].get("type") in {"boolean", "text", "button"} or _attrs(raw, "slider") or not _bool(show.get("label"), False) or getattr(target, "ggb_invalid", False):
            return None
        caption = _first(raw, "caption") or {}
        text = (caption.get("attrs") or {}).get("val") or caption.get("text") or label
        element_type = self.elements[label].get("type")
        mode = int(_float(_attrs(raw, "labelMode").get("val")))
        if mode == 2 and element_type == "angle":
            text = f"{math.degrees(self._scalar(label)):.3g}°"
        color = _attrs(raw, "objColor")
        resolved = "#%02X%02X%02X" % tuple(int(_float(color.get(k))) for k in ("r", "g", "b"))
        result = Text(str(text), font="Arial", font_size=16, fill_color=resolved)
        result.fix_in_frame()
        offset = _attrs(raw, "labelOffset")
        delta = np.array([0.06 + _float(offset.get("x")) * self.viewport_scale, 0.12 - _float(offset.get("y")) * self.viewport_scale, 0.0])

        def follow(mobject):
            viewed = np.asarray(self.scene.camera.frame.to_fixed_frame_point(target.get_center()), dtype=float)
            mobject.move_to(np.array([viewed[0], viewed[1], 0.0]) + delta)
            mobject.set_opacity(1.0 if getattr(target, "ggb_visible", True) and target.get_opacity() > 0.001 else 0.0)

        result.add_updater(follow)
        follow(result)
        result.ggb_label_overlay = True
        return result

    def _make_view(self):
        if self.has_3d_view: return VGroup()
        view = (self.data.get("views") or {}).get("euclidianView") or {}
        settings = _attrs(view,"evSettings")
        axes = (view.get("children") or {}).get("axis", [])
        show_axes = [_bool(axis.get("attrs",{}).get("show"),True) for axis in axes[:2]]
        show_axes = (show_axes+[ _bool(settings.get("axes"),False)]*2)[:2]
        xmin,xmax = -self.x_zero/self.x_scale,(self.view_width-self.x_zero)/self.x_scale
        ymin,ymax = (self.y_zero-self.view_height)/self.y_scale,self.y_zero/self.y_scale
        step = 10 ** math.floor(math.log10(max(1e-9,50/self.x_scale)))
        while step*self.x_scale<35: step *= 2
        group = VGroup()
        grid = _bool(settings.get("grid"),False)
        for axis,low,high in [(0,xmin,xmax),(1,ymin,ymax)]:
            for value in np.arange(math.ceil(low/step)*step,high+step/2,step)[:300]:
                if grid:
                    start = [value,ymin,0] if axis==0 else [xmin,value,0]
                    end = [value,ymax,0] if axis==0 else [xmax,value,0]
                    group.add(Line(self._map_2d_point(start),self._map_2d_point(end)).set_stroke("#DDDDDD",width=0.5))
                if show_axes[axis] and abs(value)>1e-8:
                    anchor = self._map_2d_point([value,0,0] if axis==0 else [0,value,0])
                    if xmin<=0<=xmax and ymin<=0<=ymax:
                        label = Text(f"{value:g}",font="Arial",font_size=12,fill_color="#444444")
                        label.next_to(anchor,DOWN if axis==0 else LEFT,buff=0.07)
                        group.add(label)
        if show_axes[0]: group.add(Line(self._map_2d_point([xmin,0,0]),self._map_2d_point([xmax,0,0])).set_stroke("#555555",width=1))
        if show_axes[1]: group.add(Line(self._map_2d_point([0,ymin,0]),self._map_2d_point([0,ymax,0])).set_stroke("#555555",width=1))
        return group

    def keep_objects(self, labels):
        """Remove deleted imported nodes, their labels, controls and trace updaters."""
        keep = set(labels)
        removed = set(self.objects) - keep
        for child in list(self.group.submobjects):
            if child in [self.objects[name] for name in removed] or getattr(child, "ggb_trace_target", None) in removed:
                child.clear_updaters()
                self.group.remove(child)
                self.scene.remove(child)
        for name in removed:
            overlay = self.labels.pop(name, None)
            if overlay is not None:
                overlay.clear_updaters()
                self.scene.remove(overlay)
            for mapping in [self.objects, self.elements, self.expressions, self.numeric_values, self.boolean_values]:
                mapping.pop(name, None)
        if self._active_control in removed:
            self._active_control = None
        self.group.ggb_members = list(self.objects)
        return self

    def _build_all(self):
        visible = []
        for label, element in self.elements.items():
            mobject = self._initial_mobject(label, element)
            self.objects[label] = mobject
            self._apply_geometry(label, mobject)
            if label in self.expressions or self._element_command(label) or element.get("type") in {"conic", "conicpart", "angle", "line", "segment", "ray", "vector", "polygon", "polyline", "plane", "quadric", "polyhedron", "function", "curve", "implicitpoly", "locus", "text"}:
                mobject.add_updater(lambda mob, name=label: self._apply_geometry(name, mob))
            self._style(label, mobject)
            visible.append(mobject)
        for label, target in self.objects.items():
            overlay = self._make_label(label, target)
            if overlay is not None:
                self.labels[label] = overlay
                overlay.set_z_index(10 * int(_float(_attrs(self.elements[label].get("raw") or {}, "layer").get("val"))) + 6)
                self.scene.add(overlay)
        traces = []
        for label, target in self.objects.items():
            if not _bool(_attrs(self.elements[label].get("raw") or {},"trace").get("val"),False): continue
            trail = VMobject().set_stroke(target.get_color(),width=1)
            previous = [None]
            def follow_trace(mob, name=label, last=previous):
                point = self.objects[name].get_center().copy()
                if not np.all(np.isfinite(point)): return
                if last[0] is None:
                    mob.start_new_path(point)
                elif np.linalg.norm(point-last[0])>1e-4:
                    mob.add_line_to(point)
                last[0] = point
            trail.ggb_trace_target = label
            trail.add_updater(follow_trace)
            traces.append(trail)
        self.group = Group(self._make_view(), *traces, *sorted(visible, key=lambda mob: mob.z_index))
        self.group.ggb_manifest = str(self.path)
        self.group.ggb_source_name = self.data.get("sourceName", self.path.name)
        self.group.ggb_members = list(self.objects)


def load_ggb(scene, manifest_path, prefix="ggb"):
    return GGBConstruction(scene, manifest_path, prefix)


def GGBObject(construction, label, visible_override=None):
    """Return a named imported mobject and optionally override GeoGebra visibility."""
    mobject = construction.objects.get(label, VMobject())
    mobject.ggb_visibility_override = visible_override
    construction._style(label, mobject)
    overlay = construction.labels.get(label)
    if overlay is not None:
        overlay.set_opacity(1.0 if getattr(mobject, "ggb_visible", True) else 0.0)
        mobject.ggb_label_mobject = overlay
    return mobject
