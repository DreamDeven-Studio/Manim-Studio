"""Safely convert a GeoGebra .ggb archive into a Studio construction manifest."""

from __future__ import annotations

import argparse
import json
import hashlib
import re
from pathlib import Path, PurePosixPath
import shutil
import xml.etree.ElementTree as ET
import zipfile


MAX_ENTRIES = 4096
MAX_TOTAL_SIZE = 256 * 1024 * 1024
MAX_XML_SIZE = 64 * 1024 * 1024


def _safe_member(name: str) -> bool:
    path = PurePosixPath(name.replace("\\", "/"))
    return bool(name) and not path.is_absolute() and ".." not in path.parts


def _node_payload(node: ET.Element) -> dict:
    result = {"attrs": dict(node.attrib)}
    text = (node.text or "").strip()
    if text:
        result["text"] = text
    children: dict[str, list[dict]] = {}
    for child in node:
        children.setdefault(child.tag, []).append(_node_payload(child))
    if children:
        result["children"] = children
    return result


def conversion_report(manifest):
    """Conservative inventory; preservation is distinct from executable support."""
    supported_types = {"point", "segment", "line", "ray", "vector", "polygon", "conic", "circle", "angle", "numeric", "text", "boolean"}
    supported_commands = {"point", "segment", "line", "ray", "vector", "polygon", "rotate", "midpoint", "circle", "angle", "intersect", "orthogonalline", "perpendicularline", "parallelline", "angularbisector", "anglebisector", "linebisector", "perpendicularbisector", "center"}
    items = []
    for element in manifest["elements"]:
        reasons = []
        kind = element["type"].lower()
        command = manifest["commands"][element["command"]] if "command" in element else None
        children = element["raw"].get("children", {})
        if kind not in supported_types:
            reasons.append("此对象类型尚未完整转换")
        if command and command["name"].lower() not in supported_commands:
            reasons.append("此构造命令尚未完整转换：" + command["name"])
        if kind in {"boolean", "numeric", "angle"} and (kind == "boolean" or "slider" in children):
            pass  # Basic slider/checkbox pointers and project state are implemented.
        if kind == "conic" and command and command["name"].lower() != "circle":
            reasons.append("一般圆锥曲线尚未完整支持")
        if command and command["name"].lower() == "intersect":
            lookup = {e["label"]: e["type"].lower() for e in manifest["elements"]}
            if any(lookup.get(token) not in {"line", "ray", "segment"} for token in command["inputs"][:2]):
                reasons.append("此相交关系仅保留初始位置，未验证动态求交")
        for feature in ("ggbscript", "javascript", "dynamicColor"):
            if feature in children:
                reasons.append("需检查原生行为：" + feature)
        expression = next((item.get("exp", "") for item in manifest["expressions"] if item.get("label") == element["label"]), "")
        if kind == "text" and expression and not (expression.startswith('"') and expression.endswith('"')):
            reasons.append("动态文本表达式尚未完整转换")
        items.append({"label": element["label"], "type": element["type"], "command": command["name"] if command else None, "status": "needs-review" if reasons else "converted", "issues": reasons})
    issues = []
    if manifest.get("activeScripts"):
        issues.append("原文件中的脚本完整保存，但不执行")
    if manifest["assets"]:
        issues.append("图片资源完整保存，图像定位和交互尚未完整转换")
    if "spreadsheetView" in manifest["views"]:
        issues.append("电子表格行为未转换")
    return {"complete": False, "canConvert": not issues and not any(item["issues"] for item in items), "originalPreserved": True, "items": items, "issues": issues, "reviewCount": sum(bool(item["issues"]) for item in items), "note": "这是 Manim 转换结果，不能保证 GeoGebra 原生功能完全等价；原始文件与全部 XML 数据保留。"}


def parse_ggb(source: Path, destination: Path) -> dict:
    if source.suffix.lower() != ".ggb":
        raise ValueError("请选择 .ggb 文件。")
    if not zipfile.is_zipfile(source):
        raise ValueError("这个文件不是有效的 GeoGebra GGB 压缩包。")

    destination.mkdir(parents=True, exist_ok=True)
    assets = destination / "assets"
    assets.mkdir(exist_ok=True)
    with zipfile.ZipFile(source, "r") as archive:
        entries = archive.infolist()
        if len(entries) > MAX_ENTRIES:
            raise ValueError("GGB 文件包含过多条目。")
        if sum(max(0, entry.file_size) for entry in entries) > MAX_TOTAL_SIZE:
            raise ValueError("GGB 解压后的内容过大。")
        if any(not _safe_member(entry.filename) for entry in entries):
            raise ValueError("GGB 文件包含不安全的路径。")
        try:
            xml_entry = archive.getinfo("geogebra.xml")
        except KeyError as error:
            raise ValueError("GGB 文件中缺少 geogebra.xml。") from error
        if xml_entry.file_size > MAX_XML_SIZE:
            raise ValueError("geogebra.xml 过大。")
        xml_bytes = archive.read(xml_entry)
        upper_prefix = xml_bytes[:4096].upper()
        if b"<!DOCTYPE" in upper_prefix or b"<!ENTITY" in upper_prefix:
            raise ValueError("不支持包含外部实体的 GGB XML。")
        (destination / "geogebra.xml").write_bytes(xml_bytes)

        copied_assets = []
        for entry in entries:
            normalized = PurePosixPath(entry.filename.replace("\\", "/"))
            if entry.is_dir() or normalized.name in {"geogebra.xml", "geogebra_thumbnail.png"}:
                continue
            if normalized.suffix.lower() not in {".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp"}:
                continue
            target_name = f"{len(copied_assets):04d}-{normalized.name}"
            target = assets / target_name
            with archive.open(entry) as incoming, target.open("wb") as outgoing:
                shutil.copyfileobj(incoming, outgoing)
            copied_assets.append({"source": entry.filename, "file": f"assets/{target_name}"})

        script_names = [entry.filename for entry in entries if PurePosixPath(entry.filename).suffix.lower() in {".js", ".ggbscript"}]
        active_scripts = []
        for name in script_names:
            script = archive.read(name).decode("utf-8",errors="replace").strip()
            if script and not re.fullmatch(r"function\s+ggbOnInit\s*\(\s*\)\s*\{\s*\}\s*;?",script):
                active_scripts.append(name)

    root = ET.fromstring(xml_bytes)
    construction = root.find("construction")
    if construction is None:
        raise ValueError("geogebra.xml 中没有 construction 节点。")

    commands = []
    expressions = []
    elements = []
    output_to_command: dict[str, int] = {}
    for child in construction:
        if child.tag == "command":
            input_node = child.find("input")
            output_node = child.find("output")
            inputs = [value for key, value in sorted((input_node.attrib if input_node is not None else {}).items(), key=lambda item: int(item[0][1:])) if key.startswith("a")]
            outputs = [value for key, value in sorted((output_node.attrib if output_node is not None else {}).items(), key=lambda item: int(item[0][1:])) if key.startswith("a")]
            command = {"name": child.attrib.get("name", ""), "inputs": inputs, "outputs": outputs, "raw": _node_payload(child)}
            index = len(commands)
            commands.append(command)
            for label in outputs:
                output_to_command[label] = index
        elif child.tag == "expression":
            expressions.append(dict(child.attrib))
        elif child.tag == "element":
            elements.append({
                "label": child.attrib.get("label", ""),
                "type": child.attrib.get("type", "unknown"),
                "raw": _node_payload(child),
            })

    for element in elements:
        if element["label"] in output_to_command:
            element["command"] = output_to_command[element["label"]]

    views = {}
    for tag in ("euclidianView", "euclidianView3D", "algebraView", "spreadsheetView", "kernel"):
        node = root.find(tag)
        if node is not None:
            views[tag] = _node_payload(node)

    manifest = {
        "schema": 1,
        "sourceName": source.name,
        "format": root.attrib.get("format"),
        "version": root.attrib.get("version"),
        "app": root.attrib.get("app"),
        "construction": dict(construction.attrib),
        "views": views,
        "expressions": expressions,
        "commands": commands,
        "elements": elements,
        "assets": copied_assets,
        "preservedScripts": script_names,
        "activeScripts": active_scripts,
        "scriptsExecuted": False,
    }
    original = source.read_bytes()
    (destination / "original.ggb").write_bytes(original)
    manifest["original"] = {"file": "original.ggb", "sha256": hashlib.sha256(original).hexdigest()}
    manifest["conversionReport"] = conversion_report(manifest)
    (destination / "conversion-report.json").write_text(json.dumps(manifest["conversionReport"], ensure_ascii=False, indent=2), encoding="utf-8")
    (destination / "construction.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("source")
    parser.add_argument("destination")
    args = parser.parse_args()
    manifest = parse_ggb(Path(args.source), Path(args.destination))
    print(json.dumps({
        "ok": True,
        "sourceName": manifest["sourceName"],
        "objectCount": len(manifest["elements"]),
        "commandCount": len(manifest["commands"]),
        "assetCount": len(manifest["assets"]),
        "scriptCount": len(manifest["preservedScripts"]),
        "conversionReport": manifest["conversionReport"],
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
