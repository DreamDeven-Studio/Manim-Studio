import { ui } from "./i18n";
import { useState } from "react";

const number = String.raw`(?:\d+(?:\.\d*)?|\.\d+)`;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export type CubeSize = { values: number[]; edits: { start: number; end: number; axis: number }[]; insert: number; indent: string; side: number };

// Deliberately supports static Cube construction only. Never reinterpret an
// arbitrary Python expression, rotation or animated scale as a model dimension.
export function readCubeSize(source: string, name: string): CubeSize | null {
  const assignments = [...source.matchAll(new RegExp(`^([ \\t]*)${escape(name)}\\s*=\\s*Cube\\((?:\\s*(?:side_length\\s*=\\s*)?(${number})\\s*)?\\)([^\\r\\n]*)`, "gm"))];
  if (assignments.length !== 1) return null;
  const match = assignments[0];
  if (!/^(?:\.(?:set_color|move_to)\([^\n]*\))*\s*(?:#.*)?$/.test(match[3])) return null;
  if ([...match[3].matchAll(/\.([A-Za-z_]\w*)\s*\(/g)].some(m => !["set_color", "move_to"].includes(m[1]))) return null;
  const side = Number(match[2] || 2);
  if (!(side > 0 && Number.isFinite(side))) return null;
  const insert = match.index! + match[0].length;
  const tail = source.slice(insert);
  const firstPlay = /\bself\.(?:play|wait|add)\s*\(/.exec(tail);
  const cutoff = firstPlay ? firstPlay.index : tail.length;
  const edits: CubeSize["edits"] = [];
  const values = [side, side, side];
  for (const call of tail.matchAll(new RegExp(`^[ \\t]*${escape(name)}\\.(\\w+)\\(([^\\r\\n]*)`, "gm"))) {
    const method = call[1];
    if (["set_color", "set_opacity", "move_to", "shift"].includes(method)) continue;
    if (method !== "stretch" || call.index! >= cutoff) return null;
    const args = new RegExp(`^(${number})\\s*,\\s*([012])\\s*\\)\\s*(?:#.*)?$`).exec(call[2]);
    if (!args) return null;
    const axis = Number(args[2]);
    if (edits.some(e => e.axis === axis) || Number(args[1]) <= 0) return null;
    const start = insert + call.index! + call[0].length - call[2].length;
    edits.push({ start, end: start + args[1].length, axis });
    values[axis] *= Number(args[1]);
  }
  return { values, edits, insert, indent: match[1], side };
}

export function writeCubeSize(source: string, name: string, size: CubeSize, values: number[]): string {
  if (values.length !== 3 || values.some(v => !Number.isFinite(v) || v <= 0 || v > 10000)) return source;
  const changes = size.edits.map(e => ({ ...e, text: String(values[e.axis] / size.side) }));
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const missing = values.map((v, axis) => size.edits.some(e => e.axis === axis) || v === size.side ? "" : `${newline}${size.indent}${name}.stretch(${v / size.side}, ${axis})`).join("");
  changes.push({ start: size.insert, end: size.insert, axis: -1, text: missing });
  for (const edit of changes.sort((a, b) => b.start - a.start)) source = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
  return source;
}

export function CubeDimensions({ values, onApply }: { values: number[]; onApply: (values: number[]) => Promise<void> }) {
  const [draft, setDraft] = useState(values.map(String));
  const [busy, setBusy] = useState(false);
  const valid = draft.every(v => v.trim() && Number.isFinite(Number(v)) && Number(v) > 0 && Number(v) <= 10000);
  return <div className="cube-dimensions"><strong>{ui("模型尺寸")}</strong><div className="coordinate-fields">{["长 X", "宽 Y", "高 Z"].map((label, axis) => <label key={axis}>{ui(label)}<input aria-label={ui(label)} type="number" min="0.001" max="10000" step="0.1" value={draft[axis]} disabled={busy} onChange={e => setDraft(draft.map((v, i) => i === axis ? e.target.value : v))} /></label>)}</div><button disabled={!valid || busy || draft.every((v, i) => Number(v) === values[i])} onClick={async () => { setBusy(true); try { await onApply(draft.map(Number)); } finally { setBusy(false); } }}>{ui("应用尺寸")}</button><span className="inspector-hint">{ui("修改基础形状；位置、旋转和缩放由视口变换与关键帧单独控制。")}</span></div>;
}

