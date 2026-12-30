import { ui, applyLanguage, message as uiMessage } from "./i18n";
import {SceneStarter, starterTitle, starterKeys, sampleForSource} from "./SceneStarter";
import MacCameraGizmo from "./MacCameraGizmo";
import ProjectToolbar from "./ProjectToolbar";
import { projectBrowser, projectLabel, chapterOrder, type ProjectTab, type ProjectSort } from "./projectLibrary";
import { useProjectList } from "./useProjectList";
import { useMacPreview } from "./useMacPreview";
import { useModalFocus } from "./useModalFocus";
import AudioTrack from "./AudioTrack";
import CeFilmPanel, { isCommunityScene } from "./CeFilmPanel";
import studioTheme from "../studio-theme.json";
import * as React from "react";
// @ts-ignore: shared JavaScript hook ships unchanged in the installed patch.
import { useScrubPreview } from "./scrub-preview.mjs";
import LiveParameters, {PositionGuard} from "./LiveParameters";
import NumericSlider from "./NumericSlider";
import {DockWorkspace,DockHandle} from "./DockWorkspace";
import Membership from "./Membership";
import { createPortal } from "react-dom";
import { CubeDimensions, readCubeSize, writeCubeSize } from "./cubeDimensions";
import { UpdateNotice } from './UpdateNotice';
import { useEffect, useMemo, useRef, useState } from "react";
import { captureTimelinePointer } from "./timelinePointer";
import { timelineTicks, timelineFollowScroll } from "./timelineScale";
import Editor, { DiffEditor, loader } from "@monaco-editor/react";
import {
  Archive,
  ArrowLeft,
  Bot,
  BookOpen,
  Box,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CircleHelp,
  CircleStop,
  Clock3,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileVideo,
  Files,
  FileUp,
  FolderOpen,
  Plus,
  FolderPlus,
  History,
  Hand,
  Languages,
  KeyRound,
  Keyboard,
  Maximize2,
  MessageSquareText,
  Minus,
  MoreHorizontal,
  Minimize2,
  MousePointer2,
  Move3d,
  Pause,
  Pin,
  PenTool,
  BetweenHorizontalStart,
  Dot,
  Play,
  RefreshCw,
  Rotate3d,
  Save,
  Scale3d,
  Search,
  Send,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Video,
  WandSparkles,
  Waypoints,
  X,
} from "lucide-react";
import "./export-workflow.css";
import { DEFAULT_EXPORT_OPTIONS, EXPORT_FORMATS, RESOLUTION_PRESETS, type ExportOptions as StudioExportOptions } from "./exportPresets";

// Monaco's React wrapper defaults to a public CDN. Manim Studio is a local
// desktop application, so always load the editor from the files bundled in
// dist/monaco instead. This keeps the code pane available offline and avoids
// an endless "Loading..." state when the network is unavailable.
loader.config({
  paths: {
    vs: new URL("./monaco/vs", window.location.href).toString().replace(/\/$/, ""),
  },
});

const DEFAULT_CONFIG: StudioConfig = {
  provider: window.studioStore ? "openai-compatible" : "codex",
  baseUrl: "https://api.deepseek.com",
  model: window.studioStore ? "deepseek-flash" : "deepseek-chat",
  language: "system",
  apiKeyConfigured: false,
  projectName: "",
  projectPath: "",
  runtimeReady: false,
  latexReady: false,
  manimglPath: null,
  codexPath: null,
  uiZoom: 1,
};

type StudioCommandId = "undo" | "redo" | "save" | "playPause" | "startPreview" | "stopPreview" | "export" | "insertKeyframe" | "toggleTimeline" | "toggleConsole" | "focusPreview" | "openProjects" | "openShortcuts" | "toolView" | "toolSelect" | "toolMove" | "toolRotate" | "toolScale" | "resetPosition";
type StudioSnapshot = { code: string; cameraKeyframes: CameraKeyframe[]; objectKeyframes: Record<string, ObjectTransformKeyframe[]>; baseTransforms: Record<string, number[]>; playhead: number; selectedObjectName?: string | null };
const IS_MAC = window.studioPlatform === "darwin";
const SHORTCUT_STORAGE_KEY = IS_MAC ? "manim-studio-shortcuts-mac" : "manim-studio-shortcuts";
function displayShortcut(chord: string) {
  return IS_MAC ? chord.replace(/Cmd\+/g, "⌘ ").replace(/Alt\+/g, "⌥ ").replace(/Shift\+/g, "⇧ ").replace(/Ctrl\+/g, "⌃ ") : chord;
}
const STUDIO_COMMANDS: Array<{ id: StudioCommandId; label: string; group: string; defaultKey: string }> = [
  { id: "undo", label: "撤销", group: "编辑", defaultKey: (IS_MAC ? "Cmd" : "Ctrl") + "+Z" },
  { id: "redo", label: "重做", group: "编辑", defaultKey: (IS_MAC ? "Cmd" : "Ctrl") + "+Shift+Z" },
  { id: "save", label: "保存场景", group: "文件", defaultKey: (IS_MAC ? "Cmd" : "Ctrl") + "+S" },
  { id: "playPause", label: "播放 / 暂停", group: "预览", defaultKey: "Space" },
  { id: "startPreview", label: "从播放头实时预览", group: "预览", defaultKey: (IS_MAC ? "Cmd" : "Ctrl") + "+Enter" },
  { id: "stopPreview", label: "停止预览", group: "预览", defaultKey: "Shift+F5" },
  { id: "export", label: "打开导出窗口", group: "文件", defaultKey: (IS_MAC ? "Cmd" : "Ctrl") + "+Shift+E" },
  { id: "insertKeyframe", label: "插入全部变换关键帧", group: "动画", defaultKey: "I" },
  { id: "toggleTimeline", label: "显示 / 隐藏时间线", group: "视图", defaultKey: (IS_MAC ? "Cmd" : "Ctrl") + "+J" },
  { id: "toggleConsole", label: "显示 / 隐藏运行日志", group: "视图", defaultKey: (IS_MAC ? "Cmd" : "Ctrl") + "+`" },
  { id: "focusPreview", label: "专注预览", group: "视图", defaultKey: IS_MAC ? "Cmd+Shift+F" : "F11" },
  { id: "openProjects", label: "返回项目列表", group: "导航", defaultKey: (IS_MAC ? "Cmd" : "Ctrl") + "+Shift+P" },
  { id: "openShortcuts", label: "打开快捷键设置", group: "设置", defaultKey: (IS_MAC ? "Cmd" : "Ctrl") + "+Alt+K" },
  { id: "toolView", label: "查看模式", group: "视口工具", defaultKey: "Q" },
  { id: "toolSelect", label: "选择模式", group: "视口工具", defaultKey: "W" },
  { id: "toolMove", label: "移动模式", group: "视口工具", defaultKey: "G" },
  { id: "toolRotate", label: "旋转模式", group: "视口工具", defaultKey: "R" },
  { id: "toolScale", label: "缩放模式", group: "视口工具", defaultKey: "S" },
  { id: "resetPosition", label: "所选对象回到世界原点", group: "视口工具", defaultKey: "Alt+G" },
];

function shortcutFromEvent(event: KeyboardEvent) {
  const key = /^Key[A-Z]$/.test(event.code) ? event.code.slice(3) : event.code === "Backquote" ? "`" : event.code === "Space" ? "Space" : event.key === " " ? "Space" : event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (["Control", "Shift", "Alt", "Meta"].includes(key)) return "";
  return [event.metaKey ? "Cmd" : "", event.ctrlKey ? "Ctrl" : "", event.altKey ? "Alt" : "", event.shiftKey ? "Shift" : "", key].filter(Boolean).join("+");
}
type ProjectDialogState = { mode: "create" | "rename" | "folder" | "renameFolder"; project?: ProjectInfo; folder?:string } | null;
type DiffChoice = "pending" | "mine" | "ai";
type DiffHunk = {
  id: number;
  oldStart: number;
  oldEnd: number;
  oldLines: string[];
  newLines: string[];
};

function buildDiffHunks(original: string, modified: string): DiffHunk[] {
  const left = original.split("\n");
  const right = modified.split("\n");
  const rows = left.length;
  const cols = right.length;
  if (rows * cols > 4_000_000) {
    return [{ id: 0, oldStart: 0, oldEnd: rows, oldLines: left, newLines: right }];
  }
  const matrix = Array.from({ length: rows + 1 }, () => new Uint32Array(cols + 1));
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      matrix[i][j] = left[i] === right[j] ? matrix[i + 1][j + 1] + 1 : Math.max(matrix[i + 1][j], matrix[i][j + 1]);
    }
  }
  const hunks: DiffHunk[] = [];
  let i = 0;
  let j = 0;
  let current: DiffHunk | null = null;
  const finish = () => {
    if (current) {
      current.oldEnd = current.oldStart + current.oldLines.length;
      hunks.push(current);
      current = null;
    }
  };
  while (i < rows || j < cols) {
    if (i < rows && j < cols && left[i] === right[j]) {
      finish();
      i += 1;
      j += 1;
    } else {
      if (!current) current = { id: hunks.length, oldStart: i, oldEnd: i, oldLines: [], newLines: [] };
      if (j < cols && (i === rows || matrix[i][j + 1] >= matrix[i + 1][j])) {
        current.newLines.push(right[j]);
        j += 1;
      } else if (i < rows) {
        current.oldLines.push(left[i]);
        i += 1;
      }
    }
  }
  finish();
  return hunks;
}

function mergeHunks(original: string, hunks: DiffHunk[], choices: Record<number, DiffChoice>) {
  const lines = original.split("\n");
  [...hunks].reverse().forEach((hunk) => {
    if (choices[hunk.id] === "ai") lines.splice(hunk.oldStart, hunk.oldEnd - hunk.oldStart, ...hunk.newLines);
  });
  return lines.join("\n");
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(document.documentElement.lang, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function formatExportMeta(item: ExportRecord) {
  if (!item.format) return item.quality;
  const size = item.width && item.height ? `${item.width}×${item.height}` : item.quality;
  return `${item.format.toUpperCase()} · ${size}${item.fps ? ` · ${item.fps} FPS` : ""}${item.transparent ? " " + ui("· 透明") : ""}`;
}

function formatExportProgress(item: ExportRecord) {
  if (item.progress === 99) return ui("正在合成");
  return item.progressKnown === false ? `${ui("已渲染")} ${Math.floor(item.renderedTime || 0)} ${ui("秒")}` : `${Math.round(item.progress)}%`;
}


const SCENE_LABELS: Record<string,string> = {
  DotCloud:'粒子集',FullScreenRectangle:'全屏遮罩',MathTex:'公式',Sphere:'球体',Surface:'曲面',SurfaceMesh:'曲面网格',Text:'文字',Tex:'公式',TexText:'公式文字',Dot:'点',Dot3D:'三维点',Circle:'圆',Square:'正方形',Rectangle:'矩形',RoundedRectangle:'圆角矩形',Triangle:'三角形',Polygon:'多边形',Line:'线段',DashedLine:'虚线',Arrow:'箭头',Arrow3D:'三维箭头',Vector:'向量',Cube:'立方体',Prism:'棱柱',Cylinder:'圆柱',Cone:'圆锥',Torus:'圆环体',NumberPlane:'坐标平面',Axes:'坐标轴',ThreeDAxes:'三维坐标轴',NumberLine:'数轴',FunctionGraph:'函数曲线',ParametricCurve:'参数曲线',ParametricSurface:'参数曲面',VGroup:'对象组',Group:'对象组',Mobject:'对象',VMobject:'矢量对象',Object:'对象',Camera:'摄像机',ImageMobject:'图片',SVGMobject:'矢量图',Brace:'括号',Arc:'圆弧',Point:'点',ValueTracker:'数值控制器',DecimalNumber:'小数',Integer:'整数',Animation:'动画',GrowFromPoint:'从指定点展开',GrowFromCenter:'从中心展开',GrowArrow:'箭头生长',FadeIn:'淡入',FadeOut:'淡出',Write:'书写',ShowCreation:'绘制',Create:'绘制',Transform:'变换',ReplacementTransform:'替换变换',TransformMatchingShapes:'匹配形状变换',TransformMatchingTex:'匹配公式变换',Rotate:'旋转',MoveAlongPath:'沿路径移动',ApplyMethod:'属性变化',AnimationGroup:'组合动画',LaggedStart:'依次播放',Succession:'顺序播放',Wait:'等待',Indicate:'强调',Flash:'闪烁',Uncreate:'擦除',Unwrite:'擦除文字',DrawBorderThenFill:'描边后填充',Restore:'恢复',UpdateFromAlphaFunc:'逐帧更新',UpdateFromFunc:'逐帧更新',ApplyPointwiseFunction:'逐点变换',Homotopy:'连续变形',ShowPassingFlash:'流动高光',Circumscribe:'圈出强调'
};
const VARIABLE_LABELS: Record<string,string> = {sphere:'球体',mesh:'网格',arrows:'箭头组',arrow:'箭头',latitudes:'纬度',longitudes:'经度',latitude:'纬度',longitude:'经度',point:'点',points:'点集',direction:'方向',start:'起点',end:'终点',circle:'圆',square:'正方形',cube:'立方体',title:'标题',subtitle:'副标题',text:'文字',axes:'坐标轴',plane:'平面',graph:'曲线',curve:'曲线',ring:'圆环',dots:'点集',radius:'半径',vector:'向量',vectors:'向量组',label:'标签',labels:'标签组',equator:'赤道',surface:'曲面',camera:'摄像机'};
function sceneTypeLabel(type: string) { return ui(SCENE_LABELS[type] || "") || (/[^\x00-\x7F]/.test(type) ? type : ui('对象')); }
function sceneObjectLabel(name: string, type: string) {
  if (/[^\x00-\x7F]/.test(name)) return name;
  const match=name.match(/^(.*?)(_?\d+)?$/),base=match?.[1] || name;
  return (ui(VARIABLE_LABELS[base.toLowerCase()] || "") || base) + (match?.[2]?.replace('_',' ') || '');
}
function sceneAnimationLabel(name: string) { return ui(SCENE_LABELS[name] || "") || (/[^\x00-\x7F]/.test(name) ? name : ui('动画')); }

type SceneObjectInfo = { name: string; type: string; label?: string; description?:string; line: number; x: number; y: number; amplitude: number; offset: number; codeControlled: boolean; parent?: string; annotationType?: AnnotationKind | "connect" | "character" | "speech"; workPlane?: WorkPlane; members?: string[]; groups?: string[]; geometryGroup?: boolean; ggbSourceLabel?: string; ggbGroup?: string; ggbChild?: boolean; visible?: boolean };
type TimelineClip = { id: string; label: string; target: string; start: number; duration: number; kind: "object" | "camera"; role: "enter" | "action" | "exit"; rateFunc: string; sourceLine: number; callLine?: number; callIndex: number; delay: number; grouped?: boolean; managed?: "exit-block"; blockBase?: number; spanStart?: number; spanEnd?: number; targetOccurrence?: number; editBlockedReason?: string; characterAction?: string; characterExpression?: string };
type CameraView = "front" | "back" | "left" | "right" | "top" | "bottom" | "center";
type InteractionMode = "view" | "select" | "annotate" | "point" | "point_on_object" | "segment" | "line" | "dashed" | "arrow" | "polygon" | "circle" | "polyline" | "square" | "rectangle" | "edge" | "move" | "rotate" | "scale";
type CameraKeyframe = { id: string; time: number; pose: string; rateFunc: string };
type AnimationPreset = { name: string; zh: string; role: "enter" | "action" | "exit"; description: string; compatible: "all" | "vector" | "text" | "arrow" };
type RatePreset = { name: string; zh: string; description: string; curve: string };
type TimelineMenuState = { x: number; y: number; kind: "clip" | "hold" | "object"; clip?: TimelineClip; object?: SceneObjectInfo; time: number } | null;
type ConfigDocState = { name: string; category: "object" | "animation" | "rate" } | null;
type WorkPlane = "xy" | "xz" | "yz";
type AnnotationKind = "point" | "text" | "formula" | "line" | "dashed" | "arrow" | "brace";
type SceneAddKind = AnnotationKind | "polyline" | "label" | "circle" | "square" | "rectangle" | "polygon" | "axes" | "number_plane" | "three_d_axes" | "function_graph" | "parametric_curve" | "polar_graph" | "decimal" | "sphere" | "torus" | "cube" | "surface" | "camera_key" | "light" | "subdivide" | "extend" | "connect" | "character" | "speech";
type CharacterActionKind = "neutral" | "think" | "look" | "point" | "explain" | "surprise" | "dry" | "speak" | "hide_bubble";
type CharacterExpressionKind = "neutral" | "happy" | "angry";
type CharacterTimelineEvent = { id: string; target: string; time: number; kind: 'action' | 'expression'; value: string };

function characterTimelineEvents(source: string): CharacterTimelineEvent[] {
  return [...source.matchAll(/# studio-character-(action|expression):id=([A-Za-z_]\w*) time=([\d.]+) (?:action|expression)=(\w+)/g)].map((match) => ({
    id: `character-${match[1]}:${match[2]}:${match[3]}`, target: match[2], time: Number(match[3]), kind: match[1] as 'action' | 'expression', value: match[4],
  })).sort((a, b) => a.time - b.time);
}

function moveCharacterTimelineEvent(source: string, id: string, time: number) {
  const keys = characterTimelineEvents(source);
  const key = keys.find((item) => item.id === id);
  if (!key) return source;
  const at = Math.max(0, time).toFixed(4);
  if (keys.some((item) => item.id !== id && item.target === key.target && item.kind === key.kind && Math.abs(item.time - Number(at)) < .0001)) return source;
  return source.split('\n').map((line) => {
    const event = characterTimelineEvents(line)[0];
    return event?.id === id ? line.replace(/"time":\s*[\d.]+/, `"time": ${at}`).replace(/(# studio-character-(?:action|expression):id=\w+ time=)[\d.]+/, `$1${at}`) : line;
  }).join('\n');
}
type AnnotationPaletteState = { request: AnnotationRequest; x: number; y: number } | null;
type CreationGhost = { kind: SceneAddKind; fixed: [number, number, number] } | null;
type ConfigDoc = { zh: string; summary: string; parameters: Array<[string, string, string]>; examples: Array<{ title: string; code: string; note: string }> };
type LibraryExample = { id: string; title: string; category: string; summary: string; source: string; code: string; cues: number[] };
type ApiCatalogItem = { name: string; module: string; kind: string; bases: string[]; signature: string; parameters: string[]; methods: string[]; complexity: number };

const LIBRARY_EXAMPLES: LibraryExample[] = [
  {
    id: "enter-exit", title: "对象如何进入和退出", category: "动画基础", summary: "用同一个圆展示 FadeIn、GrowFromCenter、FadeOut 和速度曲线。",
    source: `from manimlib import *\n\nclass LibraryScene(Scene):\n    def construct(self):\n        circle = Circle(radius=1.5, color=BLUE)\n        self.play(FadeIn(circle, scale=0.6), run_time=1)\n        self.play(circle.animate.set_color(TEAL).scale(1.2), run_time=1)\n        self.play(FadeOut(circle, shift=UP * 0.4), run_time=1)`,
    code: `circle = Circle(radius=1.5, color=BLUE)\nself.play(FadeIn(circle, scale=0.6), run_time=1)\nself.play(circle.animate.set_color(TEAL).scale(1.2), run_time=1)\nself.play(FadeOut(circle, shift=UP * 0.4), run_time=1)`, cues: [0, 0, 1, 2],
  },
  {
    id: "text-writing", title: "文字、公式与书写", category: "文字公式", summary: "理解 Text、Tex、Write、TransformMatchingTex 的典型组合。",
    source: `from manimlib import *\n\nclass LibraryScene(Scene):\n    def construct(self):\n        title = Text("数学动画", font="Microsoft YaHei", font_size=54)\n        formula = Tex(R"e^{i\\pi}+1=0", font_size=64).next_to(title, DOWN)\n        self.play(Write(title), run_time=1)\n        self.play(Write(formula), run_time=1.5)\n        self.play(FadeOut(VGroup(title, formula)), run_time=0.8)`,
    code: `title = Text("数学动画", font="Microsoft YaHei", font_size=54)\nformula = Tex(R"e^{i\\pi}+1=0", font_size=64).next_to(title, DOWN)\nself.play(Write(title), run_time=1)\nself.play(Write(formula), run_time=1.5)\nself.play(FadeOut(VGroup(title, formula)), run_time=0.8)`, cues: [0, 0, 0, 1, 2.5],
  },
  {
    id: "axes-graph", title: "坐标系与函数曲线", category: "数学绘图", summary: "从 Axes 创建坐标系，用 get_graph 生成函数，再沿路径绘制。",
    source: `from manimlib import *\n\nclass LibraryScene(Scene):\n    def construct(self):\n        axes = Axes(x_range=[-PI, PI, PI / 2], y_range=[-1.5, 1.5, .5], width=10, height=5)\n        graph = axes.get_graph(lambda x: np.sin(x), x_range=[-PI, PI], color=YELLOW)\n        self.play(ShowCreation(axes), run_time=1)\n        self.play(ShowCreation(graph), run_time=2)\n        self.play(FadeOut(VGroup(axes, graph)), run_time=.8)`,
    code: `axes = Axes(x_range=[-PI, PI, PI / 2], y_range=[-1.5, 1.5, .5], width=10, height=5)\ngraph = axes.get_graph(lambda x: np.sin(x), x_range=[-PI, PI], color=YELLOW)\nself.play(ShowCreation(axes), run_time=1)\nself.play(ShowCreation(graph), run_time=2)\nself.play(FadeOut(VGroup(axes, graph)), run_time=.8)`, cues: [0, 0, 0, 1, 3],
  },
  {
    id: "transform", title: "对象之间如何变换", category: "变换", summary: "Transform 会把一个对象连续变成另一个对象，是推导和几何动画的核心。",
    source: `from manimlib import *\n\nclass LibraryScene(Scene):\n    def construct(self):\n        shape = Square(side_length=2.5, color=BLUE)\n        target = Circle(radius=1.5, color=TEAL)\n        self.play(DrawBorderThenFill(shape), run_time=1)\n        self.play(Transform(shape, target), run_time=1.5)\n        self.play(Rotate(shape, PI), run_time=1)\n        self.play(FadeOut(shape), run_time=.8)`,
    code: `shape = Square(side_length=2.5, color=BLUE)\ntarget = Circle(radius=1.5, color=TEAL)\nself.play(DrawBorderThenFill(shape), run_time=1)\nself.play(Transform(shape, target), run_time=1.5)\nself.play(Rotate(shape, PI), run_time=1)\nself.play(FadeOut(shape), run_time=.8)`, cues: [0, 0, 0, 1, 2.5, 3.5],
  },
  {
    id: "emphasis", title: "强调、闪烁与注意力引导", category: "强调效果", summary: "Indicate、Flash 和 WiggleOutThenIn 用来把观众注意力引向关键对象。",
    source: `from manimlib import *\n\nclass LibraryScene(Scene):\n    def construct(self):\n        dot = Dot(radius=.25, color=YELLOW)\n        label = Text("关键点", font="Microsoft YaHei", font_size=42).next_to(dot, DOWN)\n        self.add(dot, label)\n        self.play(Indicate(dot), run_time=1)\n        self.play(Flash(dot), run_time=1)\n        self.play(WiggleOutThenIn(label), run_time=1)`,
    code: `dot = Dot(radius=.25, color=YELLOW)\nlabel = Text("关键点", font="Microsoft YaHei", font_size=42).next_to(dot, DOWN)\nself.add(dot, label)\nself.play(Indicate(dot), run_time=1)\nself.play(Flash(dot), run_time=1)\nself.play(WiggleOutThenIn(label), run_time=1)`, cues: [0, 0, 0, 0, 1, 2],
  },
  {
    id: "camera", title: "摄像机运镜", category: "镜头", summary: "移动、缩放 camera.frame，建立接近 Blender/达芬奇的关键帧运镜思维。",
    source: `from manimlib import *\n\nclass LibraryScene(InteractiveScene):\n    def construct(self):\n        grid = NumberPlane()\n        circle = Circle(radius=1, color=YELLOW).shift(3 * RIGHT)\n        self.add(grid, circle)\n        self.play(self.camera.frame.animate.scale(.65).move_to(circle), run_time=2)\n        self.play(self.camera.frame.animate.scale(1 / .65).move_to(ORIGIN), run_time=2)`,
    code: `grid = NumberPlane()\ncircle = Circle(radius=1, color=YELLOW).shift(3 * RIGHT)\nself.add(grid, circle)\nself.play(self.camera.frame.animate.scale(.65).move_to(circle), run_time=2)\nself.play(self.camera.frame.animate.scale(1 / .65).move_to(ORIGIN), run_time=2)`, cues: [0, 0, 0, 0, 2],
  },
];

function makeLibraryExample(id: string, title: string, category: string, summary: string, lines: string[], cues: number[]): LibraryExample {
  const code = lines.join("\n");
  const source = `from manimlib import *\n\nclass LibraryScene(InteractiveScene):\n    def construct(self):\n${lines.map((line) => `        ${line}`).join("\n")}`;
  return { id, title, category, summary, source, code, cues };
}

const TEXT_LIBRARY_EXAMPLES: LibraryExample[] = [
  makeLibraryExample("text-basic", "Text：中文标题与字体层级", "Text", "字号、字体、粗细和颜色是标题系统最常用的四个维度。", [
    `title = Text("核心结论", font="Microsoft YaHei", font_size=68, weight=BOLD, color=YELLOW)`, `subtitle = Text("从现象到证明", font="Microsoft YaHei", font_size=30, color=GREY_B).next_to(title, DOWN)`, `self.play(Write(title), run_time=1)`, `self.play(FadeIn(subtitle, UP * .2), run_time=.8)`, `self.wait(.6)`, `self.play(FadeOut(VGroup(title, subtitle)), run_time=.7)`,
  ], [0, 0, 0, 1, 1.8, 2.4]),
  makeLibraryExample("text-color-map", "Text：局部着色与关键词", "Text", "t2c 可以按文字内容上色，适合强调定义、条件和结论。", [
    `text = Text("已知 条件，推出 结论", font="Microsoft YaHei", font_size=52, t2c={"条件": BLUE, "结论": YELLOW})`, `self.play(Write(text), run_time=1.6)`, `self.play(Indicate(text.get_part_by_text("结论")), run_time=1)`, `self.wait(.5)`,
  ], [0, 0, 1.6, 2.6]),
  makeLibraryExample("text-gradient", "Text：渐变、倾斜与字重", "Text", "同一段文字可以组合渐变、斜体和不同字重，形成更丰富的视觉层级。", [
    `text = Text("MANIM STUDIO", font="Cascadia Code", font_size=64, slant=ITALIC, weight=BOLD)`, `text.set_color_by_gradient(BLUE_B, TEAL, GREEN_B)`, `self.play(FadeIn(text, scale=.85), run_time=1)`, `self.play(text.animate.set_color_by_gradient(YELLOW, RED), run_time=1.5)`, `self.wait(.5)`,
  ], [0, 0, 0, 1, 2.5]),
  makeLibraryExample("text-layout", "Text：多行排版与对齐", "Text", "VGroup、arrange 和 aligned_edge 用于构建稳定的标题、正文、注释层级。", [
    `lines = VGroup(*[Text(s, font="Microsoft YaHei", font_size=size) for s, size in [("第一章", 58), ("理解变化", 38), ("从函数到动画", 28)]])`, `lines.arrange(DOWN, aligned_edge=LEFT, buff=.3)`, `lines[0].set_color(BLUE_B)`, `self.play(LaggedStartMap(FadeIn, lines, shift=UP * .15, lag_ratio=.2), run_time=2)`, `self.wait(.7)`,
  ], [0, 0, 0, 0, 2]),
  makeLibraryExample("tex-basic", "Tex：数学公式与局部颜色", "Tex", "Tex 由 LaTeX 排版，适合公式；t2c 用公式片段作为选择器。", [
    `formula = Tex(R"e^{i\\pi}+1=0", font_size=76, t2c={R"\\pi": YELLOW, "i": BLUE})`, `self.play(Write(formula), run_time=1.8)`, `self.play(Indicate(formula.get_part_by_tex(R"\\pi")), run_time=1)`, `self.wait(.5)`,
  ], [0, 0, 1.8, 2.8]),
  makeLibraryExample("tex-transform", "Tex：公式匹配变换", "Tex", "把相同片段 isolate 后，TransformMatchingTex 能让推导关系连续可读。", [
    `start = Tex("x^2", "+", "2x", "+", "1", isolate=["x"])`, `end = Tex("(x+1)^2", isolate=["x"])`, `self.play(Write(start), run_time=1)`, `self.play(TransformMatchingTex(start, end), run_time=1.6)`, `self.wait(.6)`,
  ], [0, 0, 0, 1, 2.6]),
  makeLibraryExample("text-follow-path", "Text：标签跟随对象", "Text", "标签可通过 next_to 和 updater 持续跟随运动对象。", [
    `dot = Dot(LEFT * 4, color=YELLOW)`, `label = Text("运动点", font="Microsoft YaHei", font_size=30)`, `label.add_updater(lambda mob: mob.next_to(dot, UP))`, `self.add(dot, label)`, `self.play(dot.animate.shift(RIGHT * 8), run_time=3, rate_func=there_and_back)`, `label.clear_updaters()`,
  ], [0, 0, 0, 0, 0, 3]),
];

const AXES_LIBRARY_EXAMPLES: LibraryExample[] = [
  LIBRARY_EXAMPLES.find((item) => item.id === "axes-graph")!,
  makeLibraryExample("axes-config", "Axes：范围、尺寸、刻度与箭头", "坐标系", "x_range / y_range 决定数学范围，width / height 决定画面尺寸。", [
    `axes = Axes(x_range=[-4, 4, 1], y_range=[-2, 2, .5], width=10, height=5, axis_config={"include_tip": True, "stroke_width": 2})`, `labels = axes.get_axis_labels("x", "y")`, `self.play(ShowCreation(axes), Write(labels), run_time=1.5)`, `self.wait(.8)`,
  ], [0, 0, 0, 1.5]),
  makeLibraryExample("axes-multi-graph", "Axes：比较多条函数", "函数", "同一坐标系可承载多条曲线，用颜色和图例区分。", [
    `axes = Axes(x_range=[-PI, PI, PI / 2], y_range=[-1.5, 1.5, .5], width=10, height=5)`, `sin_graph = axes.get_graph(lambda x: np.sin(x), color=YELLOW)`, `cos_graph = axes.get_graph(lambda x: np.cos(x), color=BLUE)`, `self.play(ShowCreation(axes), run_time=1)`, `self.play(ShowCreation(sin_graph), ShowCreation(cos_graph), run_time=2)`, `self.wait(.6)`,
  ], [0, 0, 0, 0, 1, 3]),
  makeLibraryExample("number-plane", "NumberPlane：网格与坐标变换", "坐标系", "NumberPlane 适合展示空间变换、向量和复平面。", [
    `plane = NumberPlane(x_range=[-6, 6, 1], y_range=[-4, 4, 1])`, `circle = Circle(radius=2, color=YELLOW)`, `self.play(ShowCreation(plane), ShowCreation(circle), run_time=1.5)`, `self.play(circle.animate.apply_matrix([[1.7, .5, 0], [0, 1, 0], [0, 0, 1]]), run_time=1.5)`, `self.wait(.5)`,
  ], [0, 0, 0, 1.5, 3]),
  makeLibraryExample("axes-tracker", "Axes：ValueTracker 驱动动态图像", "动态函数", "ValueTracker 与 always_redraw 把参数变化直接映射到函数曲线。", [
    `axes = Axes(x_range=[-PI, PI, PI / 2], y_range=[-2.5, 2.5, 1], width=10, height=5)`, `amplitude = ValueTracker(1)`, `graph = always_redraw(lambda: axes.get_graph(lambda x: amplitude.get_value() * np.sin(x), color=YELLOW))`, `self.add(axes, graph)`, `self.play(amplitude.animate.set_value(2), run_time=2)`, `self.play(amplitude.animate.set_value(.5), run_time=1.5)`,
  ], [0, 0, 0, 0, 2, 3.5]),
];

const GEOMETRY_LIBRARY_EXAMPLES: LibraryExample[] = [
  makeLibraryExample("geometry-style", "几何对象：填充、描边与透明度", "几何", "set_fill 与 set_stroke 决定 3Blue1Brown 风格中最基础的视觉层次。", [
    `circle = Circle(radius=1.5).set_fill(BLUE_E, opacity=.65).set_stroke(BLUE_B, width=5)`, `square = Square(side_length=2.5).set_fill(TEAL_E, opacity=.5).set_stroke(TEAL, width=4).shift(RIGHT * 3)`, `self.play(DrawBorderThenFill(circle), DrawBorderThenFill(square), run_time=1.5)`, `self.wait(.7)`,
  ], [0, 0, 0, 1.5]),
  LIBRARY_EXAMPLES.find((item) => item.id === "transform")!,
  makeLibraryExample("geometry-arrange", "几何对象：复制、排列与分组", "VGroup", "VGroup 可以把多个对象当作一个整体排列和动画。", [
    `shapes = VGroup(*[Circle(radius=.45, color=interpolate_color(BLUE, TEAL, a)) for a in np.linspace(0, 1, 7)])`, `shapes.arrange(RIGHT, buff=.25)`, `self.play(LaggedStartMap(GrowFromCenter, shapes, lag_ratio=.12), run_time=2)`, `self.play(shapes.animate.arrange_in_grid(2, 4, buff=.35), run_time=1.5)`,
  ], [0, 0, 0, 2]),
  makeLibraryExample("line-arrow", "Line / Arrow：方向、端点与标注", "线与箭头", "箭头可由两个点定义，并用标签解释向量或映射关系。", [
    `arrow = Arrow(LEFT * 3, RIGHT * 3, buff=0, color=YELLOW)`, `label = Tex(R"\\vec{v}", font_size=48).next_to(arrow, UP)`, `self.play(GrowArrow(arrow), run_time=1.3)`, `self.play(Write(label), run_time=.7)`, `self.play(Rotate(VGroup(arrow, label), PI / 4), run_time=1.2)`,
  ], [0, 0, 0, 1.3, 2]),
];

const CAMERA_LIBRARY_EXAMPLES: LibraryExample[] = [
  LIBRARY_EXAMPLES.find((item) => item.id === "camera")!,
  makeLibraryExample("camera-save-restore", "CameraFrame：推近后恢复全景", "镜头", "save_state / Restore 适合先建立全景，再聚焦细节，最后回到原构图。", [
    `frame = self.camera.frame`, `objects = VGroup(Circle(color=BLUE).shift(LEFT * 3), Square(color=YELLOW), Triangle(color=TEAL).shift(RIGHT * 3))`, `self.add(objects)`, `frame.save_state()`, `self.play(frame.animate.scale(.5).move_to(objects[1]), run_time=1.5)`, `self.wait(.5)`, `self.play(Restore(frame), run_time=1.5)`,
  ], [0, 0, 0, 0, 0, 1.5, 2]),
  makeLibraryExample("camera-follow", "CameraFrame：跟随运动对象", "镜头", "镜头 updater 可以持续跟随目标，适合轨迹、粒子和复杂运镜。", [
    `frame = self.camera.frame`, `dot = Dot(LEFT * 4, color=YELLOW)`, `path = ArcBetweenPoints(LEFT * 4, RIGHT * 4, angle=PI / 2)`, `self.add(path, dot)`, `frame.add_updater(lambda mob: mob.move_to(dot))`, `self.play(MoveAlongPath(dot, path), run_time=3, rate_func=linear)`, `frame.clear_updaters()`,
  ], [0, 0, 0, 0, 0, 0, 3]),
  makeLibraryExample("camera-3d", "CameraFrame：三维视角重定向", "三维镜头", "reorient 同时控制方位角、俯仰角和画面中心。", [
    `axes = ThreeDAxes()`, `sphere = Sphere(radius=1.4, color=BLUE).set_opacity(.65)`, `self.add(axes, sphere)`, `self.play(self.camera.frame.animate.reorient(25, 65, 0), run_time=2)`, `self.play(self.camera.frame.animate.reorient(-35, 70, 0), run_time=2)`,
  ], [0, 0, 0, 0, 2]),
];

function familyForApi(name: string, category: string) {
  if (/^(Text|MarkupText|Tex|TexText|MathTex|StringMobject)$/.test(name)) return "text";
  if (/Axes|NumberPlane|Coordinate|NumberLine|Graph|Curve|Function/.test(name)) return "axes";
  if (/Circle|Arc|Dot|Square|Rectangle|Polygon|Triangle|Line|Arrow|Vector|Shape|Mobject|Group/.test(name)) return "geometry";
  if (/Camera|Frame|Scene/.test(name)) return "camera";
  if (category === "animation") return "animation";
  return "core";
}

function dedicatedExamplesFor(name: string, category: "object" | "animation" | "rate", api?: ApiCatalogItem) {
  const family = familyForApi(name, category);
  let pool = family === "text" ? TEXT_LIBRARY_EXAMPLES : family === "axes" ? AXES_LIBRARY_EXAMPLES : family === "geometry" ? GEOMETRY_LIBRARY_EXAMPLES : family === "camera" ? CAMERA_LIBRARY_EXAMPLES : category === "rate" ? [LIBRARY_EXAMPLES[0], LIBRARY_EXAMPLES[3], LIBRARY_EXAMPLES[4]] : category === "animation" ? LIBRARY_EXAMPLES.filter((item) => ["enter-exit", "transform", "emphasis", "text-writing", "axes-graph"].includes(item.id)) : LIBRARY_EXAMPLES.slice(0, 3);
  if (name === "Tex" || name === "TexText" || name === "MathTex") pool = [...TEXT_LIBRARY_EXAMPLES.filter((item) => item.category === "Tex"), ...TEXT_LIBRARY_EXAMPLES.filter((item) => item.category === "Text")];
  if (name === "Text" || name === "MarkupText") pool = [...TEXT_LIBRARY_EXAMPLES.filter((item) => item.category === "Text"), ...TEXT_LIBRARY_EXAMPLES.filter((item) => item.category === "Tex")];
  const exact = category === "animation" ? exactAnimationExample(name) : category === "rate" ? exactRateExample(name) : exactGeometryExample(name);
  if (exact) pool = [exact, ...pool.filter((item) => item.id !== exact.id)];
  const familyMinimum = family === "text" ? 7 : family === "axes" ? 5 : family === "geometry" ? 4 : family === "camera" ? 3 : category === "animation" ? 3 : 2;
  const desired = Math.max(2, Math.min(pool.length, Math.max(familyMinimum, api?.complexity || 0)));
  return pool.slice(0, desired);
}

const FAMILY_DIFFERENCES: Record<string, string[]> = {
  text: ["Text：系统字体与中文排版，不依赖 LaTeX。", "MarkupText：支持 Pango/HTML 风格标记。", "Tex / TexText：使用 LaTeX，适合数学公式与专业排版。", "相近类共享排版思路，但字符串解析、字体来源和片段选择方式不同。"],
  axes: ["Axes：二维坐标轴。", "NumberPlane：带背景网格的二维平面。", "ThreeDAxes：三维坐标系。", "NumberLine：单独的一维数轴。"],
  geometry: ["基础几何类共享 VMobject 的描边、填充、变换和 updater 能力。", "Circle / Rectangle 等强调形状参数；Line / Arrow 强调端点与方向；VGroup 强调组合和布局。"],
  camera: ["Camera 负责渲染；CameraFrame 是可以动画化的镜头取景框；InteractiveScene 提供鼠标键盘交互。"],
  animation: ["相近动画可能使用相同目标对象，但进入方式、是否移除对象、路径插值和兼容对象不同。"],
  core: ["此类继承 ManimGL 的基础对象能力；下面会优先展示与它最接近的通用操作。"],
};

function exactAnimationExample(name: string): LibraryExample | null {
  const supported = new Set(["FadeIn", "Write", "ShowCreation", "GrowFromCenter", "GrowArrow", "FadeOut", "Uncreate", "Unwrite", "ShrinkToCenter"]);
  if (!supported.has(name)) return null;
  const textTarget = /Write/.test(name);
  const arrowTarget = name === "GrowArrow";
  const targetLine = textTarget ? `object = Text("${name}", font="Cascadia Code", font_size=58, color=YELLOW)` : arrowTarget ? `object = Arrow(LEFT * 3, RIGHT * 3, color=YELLOW)` : `object = Circle(radius=1.5, color=BLUE).set_fill(BLUE_E, opacity=.55)`;
  const isExit = /^(FadeOut|Uncreate|Unwrite|ShrinkToCenter)$/.test(name);
  const lines = [targetLine];
  if (isExit) lines.push(`self.add(object)`, `self.wait(.5)`);
  lines.push(`self.play(${name}(object), run_time=1.5)`, `self.wait(.5)`);
  return makeLibraryExample(`animation-${name.toLowerCase()}`, `${name}：完整效果`, "专属动画", `直接使用 ${name}，观察它对兼容对象的完整进入／动作／退出过程。`, lines, lines.map((_, index) => index < (isExit ? 3 : 1) ? 0 : isExit ? .5 : 0));
}

function exactRateExample(name: string): LibraryExample {
  return makeLibraryExample(`rate-${name}`, `${name}：速度曲线实测`, "速度曲线", `让同一个圆从左向右运动，直接观察 ${name} 对时间进度的映射。`, [
    `dot = Dot(LEFT * 4, radius=.24, color=YELLOW)`, `path = Line(LEFT * 4, RIGHT * 4, color=GREY_B)`, `self.add(path, dot)`, `self.play(dot.animate.shift(RIGHT * 8), run_time=3, rate_func=${name})`, `self.wait(.5)`,
  ], [0, 0, 0, 0, 3]);
}

function exactGeometryExample(name: string): LibraryExample | null {
  const constructors: Record<string, string> = {
    Circle: `Circle(radius=1.5)`, Dot: `Dot(radius=.28)`, Square: `Square(side_length=2.6)`, Rectangle: `Rectangle(width=4, height=2.2)`, Triangle: `Triangle()`, Polygon: `Polygon(LEFT * 2, UP * 1.5, RIGHT * 2, DOWN * 1.2)`, Line: `Line(LEFT * 3, RIGHT * 3)`, Arrow: `Arrow(LEFT * 3, RIGHT * 3)`, Vector: `Vector([3, 2])`, Arc: `Arc(radius=2, angle=1.5 * PI)`, Annulus: `Annulus(inner_radius=.8, outer_radius=1.6)`, Ellipse: `Ellipse(width=4, height=2.2)`,
  };
  const constructor = constructors[name];
  if (!constructor) return null;
  return makeLibraryExample(`object-${name.toLowerCase()}`, `${name}：构造与通用样式`, "专属对象", `先准确创建 ${name}，再展示描边、填充、旋转、缩放等继承自 VMobject 的能力。`, [
    `object = ${constructor}`, `object.set_stroke(BLUE_B, width=5).set_fill(BLUE_E, opacity=.55)`, `self.play(DrawBorderThenFill(object), run_time=1.3)`, `self.play(object.animate.rotate(PI / 2).scale(1.25).set_color(TEAL), run_time=1.5)`, `self.wait(.5)`,
  ], [0, 0, 0, 1.3, 2.8]);
}

const CONFIG_DOCS: Record<string, ConfigDoc> = {
  Axes: { zh: "坐标轴", summary: "创建二维坐标系，可配置范围、尺寸、刻度和箭头。", parameters: [["x_range", "[最小值, 最大值, 步长]", "X 轴数值范围"], ["y_range", "[最小值, 最大值, 步长]", "Y 轴数值范围"], ["width / height", "数字", "坐标轴在画面中的宽高"], ["axis_config", "字典", "刻度、线宽和箭头配置"]], examples: [{ title: "标准坐标轴", code: "axes = Axes(\n    x_range=[-PI, PI, PI / 2],\n    y_range=[-1.5, 1.5, 0.5],\n    width=10, height=5,\n)", note: "适合函数图像和数学推导。" }] },
  FunctionGraph: { zh: "函数曲线", summary: "由函数表达式生成的矢量曲线，通常通过 Axes.get_graph 创建。", parameters: [["lambda x", "函数", "决定曲线形状"], ["x_range", "[起点, 终点]", "函数绘制区间"], ["color", "颜色", "曲线颜色"], ["stroke_width", "数字", "曲线粗细"]], examples: [{ title: "正弦函数", code: "graph = axes.get_graph(\n    lambda x: np.sin(x),\n    x_range=[-PI, PI],\n    color=YELLOW,\n    stroke_width=4,\n)", note: "可以把振幅、频率和偏移提取为可拖动变量。" }] },
  Text: { zh: "文字", summary: "使用系统字体显示普通文字，支持中文、字号、颜色和渐变。", parameters: [["text", "字符串", "显示内容"], ["font", "字体名称", "例如 Microsoft YaHei"], ["font_size", "数字", "文字大小"], ["color", "颜色", "文字颜色"]], examples: [{ title: "中文标题", code: "title = Text(\"正弦函数\", font=\"Microsoft YaHei\", font_size=48)\ntitle.set_color(YELLOW)", note: "中文建议明确指定本机字体。" }] },
  ShowCreation: { zh: "描边绘制", summary: "沿矢量路径逐步显示对象，适合函数曲线、坐标轴和几何图形。", parameters: [["mobject", "矢量对象", "要绘制的对象"], ["time_span", "(开始, 结束)", "在总时间线中的动画区间"], ["rate_func", "速度函数", "控制渐入渐出速度"]], examples: [{ title: "绘制函数", code: "ShowCreation(graph, time_span=(2, 4), rate_func=smooth)", note: "缩短 time_span 会加快绘制速度。" }] },
  FadeIn: { zh: "淡入", summary: "从透明到完全显示，兼容大多数对象。", parameters: [["mobject", "对象", "要显示的对象"], ["shift", "方向向量", "可在淡入时产生位移"], ["scale", "数字", "可从指定缩放比例出现"]], examples: [{ title: "向上淡入", code: "FadeIn(title, shift=UP * 0.3, rate_func=smooth)", note: "适合标题、图片和普通图形。" }] },
  FadeOut: { zh: "淡出", summary: "逐渐降低透明度并从场景中移除对象。", parameters: [["mobject", "对象", "要退出的对象"], ["time_span", "(开始, 结束)", "退场开始与结束时间"], ["rate_func", "速度函数", "控制淡出节奏"]], examples: [{ title: "一秒淡出", code: "FadeOut(graph, time_span=(5, 6), rate_func=smooth)", note: "删除退场片段后，对象会继续保持显示。" }] },
  Write: { zh: "书写", summary: "按笔画或子对象顺序显示文字和公式。", parameters: [["mobject", "文字或公式", "要书写的内容"], ["lag_ratio", "0–1", "字符之间的时间错开程度"], ["rate_func", "速度函数", "控制书写节奏"]], examples: [{ title: "书写标题", code: "Write(title, time_span=(0, 1), rate_func=smooth)", note: "适合 Text、Tex 和 MathTex。" }] },
};

const ANIMATION_PRESETS: AnimationPreset[] = [
  { name: "FadeIn", zh: "淡入", role: "enter", description: "从透明逐渐显示，适用于几乎所有对象。", compatible: "all" },
  { name: "Write", zh: "书写", role: "enter", description: "像书写一样依次显示文字或公式。", compatible: "text" },
  { name: "ShowCreation", zh: "描边绘制", role: "enter", description: "沿路径逐步画出曲线和矢量图形。", compatible: "vector" },
  { name: "GrowFromCenter", zh: "中心生长", role: "enter", description: "对象从中心由小到大出现。", compatible: "all" },
  { name: "GrowArrow", zh: "箭头生长", role: "enter", description: "从箭尾向箭头方向生长。", compatible: "arrow" },
  { name: "FadeOut", zh: "淡出", role: "exit", description: "逐渐变透明并退出画面。", compatible: "all" },
  { name: "Uncreate", zh: "反向擦除", role: "exit", description: "沿绘制路径反向擦除曲线。", compatible: "vector" },
  { name: "Unwrite", zh: "反向书写", role: "exit", description: "以书写的反方向移除文字或公式。", compatible: "text" },
  { name: "ShrinkToCenter", zh: "收缩到中心", role: "exit", description: "对象缩小到中心并消失。", compatible: "all" },
];

const RATE_PRESETS: RatePreset[] = [
  { name: "linear", zh: "线性", description: "全程保持相同速度。", curve: "M0 32 L64 0" },
  { name: "smooth", zh: "平滑缓入缓出", description: "开头和结尾较慢，中间较快。", curve: "M0 32 C12 32 16 0 64 0" },
  { name: "rush_into", zh: "缓入", description: "开始较慢，随后逐渐加速。", curve: "M0 32 C28 32 42 10 64 0" },
  { name: "rush_from", zh: "缓出", description: "开始较快，结束前逐渐减速。", curve: "M0 32 C16 8 40 0 64 0" },
  { name: "double_smooth", zh: "双重平滑", description: "更加柔和的缓入缓出。", curve: "M0 32 C18 32 18 0 32 16 C46 32 46 0 64 0" },
  { name: "there_and_back", zh: "往返", description: "运动到终点后返回起点。", curve: "M0 32 C18 32 20 0 32 0 C44 0 48 32 64 32" },
  { name: "there_and_back_with_pause", zh: "往返并停留", description: "到达终点后短暂停留，再返回。", curve: "M0 32 C12 32 18 0 27 0 L39 0 C48 0 52 32 64 32" },
  { name: "running_start", zh: "蓄力启动", description: "先轻微反向蓄力，再向前运动。", curve: "M0 32 C9 38 15 36 20 30 C35 10 46 2 64 0" },
  { name: "wiggle", zh: "摆动", description: "在运动过程中产生来回摆动。", curve: "M0 32 C8 0 13 0 20 20 C27 40 34 40 41 14 C48 -4 55 0 64 0" },
];

const API_ZH_NAMES: Record<string, string> = {
  Text: "系统文字", MarkupText: "富文本", Tex: "数学公式", TexText: "LaTeX 正文", DecimalNumber: "动态小数", Integer: "整数显示", ValueTracker: "数值追踪器",
  Mobject: "基础对象", VMobject: "矢量对象", VGroup: "矢量对象组", Group: "对象组", Circle: "圆", Dot: "点", Square: "正方形", Rectangle: "矩形", Triangle: "三角形", Polygon: "多边形", Arc: "圆弧", Annulus: "圆环", Ellipse: "椭圆", Line: "线段", Arrow: "箭头", Vector: "向量",
  Axes: "二维坐标轴", NumberPlane: "坐标网格", ThreeDAxes: "三维坐标轴", NumberLine: "数轴", ParametricCurve: "参数曲线", Surface: "参数曲面",
  Camera: "摄像机", CameraFrame: "摄像机画框", Scene: "场景", InteractiveScene: "交互场景",
  Transform: "对象变换", ReplacementTransform: "替换变换", TransformMatchingTex: "公式匹配变换", TransformMatchingShapes: "形状匹配变换", Rotate: "旋转", MoveAlongPath: "沿路径移动", ApplyMethod: "应用方法动画",
  Indicate: "强调指示", Flash: "闪光", ShowPassingFlash: "路径闪光", WiggleOutThenIn: "弹性摆动", FocusOn: "聚焦", Circumscribe: "环绕强调",
  AnimationGroup: "并行动画组", Succession: "连续动画组", LaggedStart: "错峰动画组", LaggedStartMap: "批量错峰动画",
};

const API_ZH_TOKENS: Array<[string, string]> = [
  ["Fade", "淡化"], ["Grow", "生长"], ["Shrink", "收缩"], ["Show", "显示"], ["Creation", "绘制"], ["Create", "创建"], ["Uncreate", "反向擦除"], ["Write", "书写"], ["Unwrite", "反向书写"], ["Transform", "变换"], ["Matching", "匹配"], ["Move", "移动"], ["Rotate", "旋转"], ["Scale", "缩放"], ["Color", "颜色"], ["Flash", "闪光"], ["Indicate", "强调"], ["Draw", "绘制"], ["Border", "边框"], ["Fill", "填充"], ["From", "从"], ["To", "到"], ["Center", "中心"], ["Point", "点"], ["Edge", "边缘"], ["Arrow", "箭头"], ["Line", "线"], ["Curve", "曲线"], ["Surface", "曲面"], ["Graph", "图像"], ["Number", "数字"], ["Plane", "平面"], ["Axes", "坐标轴"], ["Axis", "坐标轴"], ["Text", "文字"], ["Tex", "公式"], ["Group", "组合"], ["Camera", "摄像机"], ["Frame", "画框"], ["Scene", "场景"], ["Animation", "动画"], ["In", "进入"], ["Out", "退出"],
];

function chineseApiName(name: string) {
  if (API_ZH_NAMES[name]) return API_ZH_NAMES[name];
  const words = name.match(/[A-Z]+(?=[A-Z][a-z]|\b)|[A-Z]?[a-z]+|\d+/g) || [name];
  const translated = words.map((word) => API_ZH_TOKENS.find(([token]) => token.toLowerCase() === word.toLowerCase())?.[1] || word).join("");
  return translated === name ? name : translated;
}

function findSceneCalls(source: string) {
  const calls: Array<{ kind: "play" | "wait"; body: string; index: number; open: number; close: number; line: number; tail: string }> = [];
  const pattern = /self\.(play|wait)\s*\(/g;
  for (const match of source.matchAll(pattern)) {
    const open = source.indexOf("(", match.index!);
    let depth = 0;
    let quote = "";
    let escaped = false;
    let comment = false;
    let close = -1;
    for (let index = open; index < source.length; index += 1) {
      const char = source[index];
      if (comment) { if (char === "\n") comment = false; continue; }
      if (quote) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === quote) quote = "";
        continue;
      }
      if (char === "'" || char === '"') { quote = char; continue; }
      if (char === "#") { comment = true; continue; }
      if (char === "(") depth += 1;
      else if (char === ")" && --depth === 0) { close = index; break; }
    }
    if (close > open) {
      const lineEnd = source.indexOf("\n", close);
      calls.push({ kind: match[1] as "play" | "wait", body: source.slice(open + 1, close), index: match.index!, open, close, line: source.slice(0, match.index).split("\n").length, tail: source.slice(close + 1, lineEnd < 0 ? source.length : lineEnd) });
    }
  }
  return calls;
}

const STUDIO_BACKGROUND_COLOR = studioTheme.palette.background;
const STUDIO_POINT_COLOR = studioTheme.palette.point;
const STUDIO_GEOMETRY_COLOR = studioTheme.palette.foreground;
const STUDIO_AUXILIARY_COLOR = studioTheme.palette.secondary;
const STUDIO_ACCENT_COLOR = studioTheme.palette.blue;

function pythonString(value: string) {
  return JSON.stringify(value || "标注").replace(/\\u2028|\\u2029/g, " ");
}

function defaultPointLabel(name: string) {
  const match = /(\d+)$/.exec(name);
  let index = Math.max(0, Number(match?.[1] || 1) - 1);
  let result = "";
  do {
    result = String.fromCharCode(65 + (index % 26)) + result;
    index = Math.floor(index / 26) - 1;
  } while (index >= 0);
  return result;
}

function annotationPoint(request: AnnotationRequest, plane: WorkPlane) {
  // ManimGL already converts the pointer to a scene-space point. Using the
  // camera-frame coordinates here made new objects drift after camera moves.
  const world = request.world.slice(0, 3).map(Number);
  if (world.length === 3 && world.every(Number.isFinite)) return world;
  const x = Number(request.fixed[0] || 0);
  const y = Number(request.fixed[1] || 0);
  if (plane === "yz") return [0, x, y];
  if (plane === "xz") return [x, 0, y];
  return [x, y, 0];
}

function stripDefaultExitBlock(source: string) {
  const pattern = /^[ \t]*# studio-default-exits:start[^\n]*\n[\s\S]*?^[ \t]*# studio-default-exits:end[^\n]*(?:\n|$)/m;
  const block = pattern.exec(source);
  if (!block || block.index === undefined) return source;
  const lines = block[0].replace(/\r\n/g, "\n").split("\n");
  const noExitRows = lines.filter((line) => /# studio-no-exit:/.test(line));
  const preserved = lines
    .filter((line) => !/# studio-default-exits:(?:start|end)|# studio-(?:exit|no-exit):/.test(line))
    .join("\n")
    .replace(/^[ \t]*self\.play\(\s*(?:run_time\s*=\s*[\d.]+\s*,?\s*)?\)[ \t]*(?:#.*)?$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
  const replacement = [preserved, ...noExitRows].filter((value) => value.trim()).join("\n");
  const before = source.slice(0, block.index);
  const after = source.slice(block.index + block[0].length);
  const separator = replacement && after && !replacement.endsWith("\n") && !after.startsWith("\n") ? "\n" : "";
  return `${before}${replacement}${separator}${after}`.replace(/\n{3,}/g, "\n\n");
}

function characterSvgDefinition(name: string, pointCode: string, entryStartTime: number) {
  const start = Math.max(0, entryStartTime).toFixed(4);
  return `import importlib.util as studio_character_import
from pathlib import Path as studio_character_path
studio_${name}_spec = studio_character_import.spec_from_file_location("studio_${name}_rig", str(studio_character_path(".studio/assets/character/daven_rig.py").resolve()))
studio_${name}_rig = studio_character_import.module_from_spec(studio_${name}_spec)
studio_${name}_spec.loader.exec_module(studio_${name}_rig)
${name} = studio_${name}_rig.create_character(${pointCode})
${name}.studio_character = True
${name}.studio_character_rig_version = 1
${name}.studio_character_blink = True
${name}.studio_character_mouth = False
${name}.studio_character_expression = "neutral"
${name}.studio_character_actions = [{"time": ${start}, "action": "neutral", "target": None, "target_name": "", "point": None, "text": ""}]  # studio-character-action:id=${name} time=${start} action=neutral
def studio_${name}_update(mob):
    studio_${name}_rig.update_character(mob, float(getattr(self, "time", 0.0)))
${name}.add_updater(studio_${name}_update)
studio_${name}_update(${name})`;
}

function insertAnnotation(source: string, request: AnnotationRequest, kind: SceneAddKind, content: string, plane: WorkPlane, entryStartTime: number) {
  source = stripDefaultExitBlock(source);
  const prefix = kind === "formula" ? "formula" : kind === "brace" ? "dimension" : kind;
  const requestedName = /^[A-Za-z_]\w*$/.test(String(request.name || "")) ? String(request.name) : "";
  let number = 1;
  while (new RegExp(`\\bannotation_${prefix}_${number}\\b`).test(source)) number += 1;
  const name = requestedName && !new RegExp(`\\b${escapePattern(requestedName)}\\b`).test(source) ? requestedName : `annotation_${prefix}_${number}`;
  const point = annotationPoint(request, plane).map((value) => Number(value.toFixed(4)));
  const pointCode = `np.array([${point.join(", ")}])`;
  const worldPoints = (request.worldPoints || []).filter((entry) => Array.isArray(entry) && entry.length >= 3).map((entry) => entry.slice(0, 3).map((value) => Number(Number(value).toFixed(4))));
  const worldPointsCode = `[${worldPoints.map((entry) => `np.array([${entry.join(", ")}])`).join(", ")}]`;
  const indentation = /^([ \t]*)self\.(?:play|wait|add)\s*\(/m.exec(source)?.[1] || "        ";
  const edgeMember = Math.max(0, Math.floor(Number(request.edgeMember) || 0));
  const edgeIndex = Math.max(0, Math.floor(Number(request.edgeIndex) || 0));
  const edgeAlpha = Math.max(0, Math.min(1, Number.isFinite(Number(request.edgeAlpha)) ? Number(request.edgeAlpha) : 0));
  const connectionTargets = (request.targets || []).filter((target) => /^[A-Za-z_]\w*$/.test(target));
  const connectionStyle = request.connectionStyle || "line";
  const circleNormal = (request.circleNormal || [0, 0, 1]).slice(0, 3).map((value) => Number(Number(value).toFixed(8)));
  while (circleNormal.length < 3) circleNormal.push(circleNormal.length === 2 ? 1 : 0);
  const circleNormalCode = `np.array([${circleNormal.join(", ")}])`;
  const marker = `# studio-annotation:id=${name} type=${kind} plane=${plane} parent=${request.target || "none"}${kind === "point" && request.target ? ` member=${edgeMember} edge=${edgeIndex} alpha=${edgeAlpha.toFixed(6)}` : ""}${kind === "connect" ? ` points=${connectionTargets.join(",")} style=${connectionStyle}${connectionStyle === "circle" ? ` normal=${circleNormal.join(",")}` : ""}` : ""}`;
  let definition = "";
  if (kind === "character") definition = characterSvgDefinition(name, pointCode, entryStartTime);
  else if (kind === "point" && request.target) definition = `${name} = Dot(${pointCode}, radius=0.065).set_fill(${pythonString(STUDIO_POINT_COLOR)}, opacity=1.0).set_stroke(${pythonString(STUDIO_BACKGROUND_COLOR)}, width=1.0).set_z_index(3)\n${name}.studio_edge_binding = {"parent": ${request.target}, "parent_name": ${pythonString(request.target)}, "member_index": ${edgeMember}, "edge_index": ${edgeIndex}, "alpha": ${edgeAlpha.toFixed(6)}}\n${name}.studio_label = {"text": ${pythonString(defaultPointLabel(name))}, "visible": False}\ndef studio_${name}_follow(mob):\n    studio_binding = mob.studio_edge_binding\n    studio_parent = studio_binding.get("parent")\n    studio_members = [member for member in studio_parent.get_family() if isinstance(member, VMobject) and not hasattr(member, "studio_edge_binding")] if studio_parent is not None else []\n    studio_member_index = min(max(0, int(studio_binding.get("member_index", 0))), len(studio_members) - 1) if studio_members else 0\n    studio_anchors = np.asarray(studio_members[studio_member_index].get_anchors()) if studio_members else np.empty((0, 3))\n    if len(studio_anchors) > 1:\n        studio_index = min(max(0, int(studio_binding["edge_index"])), len(studio_anchors) - 2)\n        mob.move_to(interpolate(studio_anchors[studio_index], studio_anchors[studio_index + 1], float(studio_binding["alpha"])))\n${name}.add_updater(studio_${name}_follow)\nstudio_${name}_follow(${name})`;
  else if (kind === "point") definition = `${name} = Dot(${pointCode}, radius=0.065).set_fill(${pythonString(STUDIO_POINT_COLOR)}, opacity=1.0).set_stroke(${pythonString(STUDIO_BACKGROUND_COLOR)}, width=1.0).set_z_index(3)\n${name}.studio_edge_binding = {"parent": None, "parent_name": "", "member_index": 0, "edge_index": 0, "alpha": 0.0}\n${name}.studio_label = {"text": ${pythonString(defaultPointLabel(name))}, "visible": False}`;
  else if (kind === "polyline" && worldPoints.length >= 2) definition = `${name} = VMobject().set_points_as_corners(${worldPointsCode}).set_stroke(${pythonString(STUDIO_GEOMETRY_COLOR)}, width=2.5)`;
  else if (kind === "text") definition = `${name} = Text(${pythonString(content || "文字")}, font_size=32).move_to(${pointCode})`;
  else if (kind === "formula") definition = `${name} = Tex(${pythonString(content || "x")}, font_size=42).move_to(${pointCode})`;
  else if (kind === "label") definition = `${name} = Text(${pythonString(content || request.target || "标签")}, font_size=28).move_to(${pointCode})`;
  else if (kind === "decimal") definition = `${name} = DecimalNumber(0, num_decimal_places=2).move_to(${pointCode})`;
  else if (kind === "circle") definition = `${name} = Circle(radius=1.0, color=${pythonString(STUDIO_GEOMETRY_COLOR)}).move_to(${pointCode})`;
  else if (kind === "square") definition = `${name} = Square(side_length=2.0, color=${pythonString(STUDIO_GEOMETRY_COLOR)}).move_to(${pointCode})`;
  else if (kind === "rectangle") definition = `${name} = Rectangle(width=3.0, height=1.8, color=${pythonString(STUDIO_GEOMETRY_COLOR)}).move_to(${pointCode})`;
  else if (kind === "polygon") definition = `${name} = RegularPolygon(n=5, color=${pythonString(STUDIO_GEOMETRY_COLOR)}).move_to(${pointCode})`;
  else if (kind === "axes") definition = `${name} = Axes(x_range=[-3, 3, 1], y_range=[-2, 2, 1], width=5, height=3).set_color(${pythonString(STUDIO_AUXILIARY_COLOR)}).move_to(${pointCode})`;
  else if (kind === "number_plane") definition = `${name} = NumberPlane(x_range=[-4, 4, 1], y_range=[-3, 3, 1], width=6, height=4).set_color(${pythonString(STUDIO_AUXILIARY_COLOR)}).move_to(${pointCode})`;
  else if (kind === "three_d_axes") definition = `${name} = ThreeDAxes(x_range=[-3, 3, 1], y_range=[-3, 3, 1], z_range=[-2, 2, 1]).set_color(${pythonString(STUDIO_AUXILIARY_COLOR)}).move_to(${pointCode})`;
  else if (kind === "function_graph") definition = `studio_${name}_axes = Axes(x_range=[-PI, PI, PI / 2], y_range=[-1.5, 1.5, 0.5], width=5, height=3).set_color(${pythonString(STUDIO_AUXILIARY_COLOR)}).move_to(${pointCode})\n${name} = VGroup(studio_${name}_axes, studio_${name}_axes.get_graph(lambda x: np.sin(x), x_range=[-PI, PI], color=${pythonString(STUDIO_GEOMETRY_COLOR)}))`;
  else if (kind === "parametric_curve") definition = `${name} = ParametricCurve(lambda t: ${pointCode} + np.array([2 * np.cos(t), np.sin(2 * t), 0]), t_range=[0, TAU, 0.02], color=${pythonString(STUDIO_GEOMETRY_COLOR)})`;
  else if (kind === "polar_graph") definition = `${name} = ParametricCurve(lambda t: ${pointCode} + (1 + 0.35 * np.cos(5 * t)) * np.array([np.cos(t), np.sin(t), 0]), t_range=[0, TAU, 0.02], color=${pythonString(STUDIO_GEOMETRY_COLOR)})`;
  else if (kind === "sphere") definition = `${name} = Sphere(radius=1.0, resolution=(31, 17)).set_color(${pythonString(STUDIO_ACCENT_COLOR)}).move_to(${pointCode})`;
  else if (kind === "torus") definition = `${name} = Torus(r1=1.0, r2=0.32).set_color(${pythonString(STUDIO_ACCENT_COLOR)}).move_to(${pointCode})`;
  else if (kind === "cube") definition = `${name} = Cube(side_length=1.8).set_color(${pythonString(STUDIO_ACCENT_COLOR)}).move_to(${pointCode})`;
  else if (kind === "surface") definition = `${name} = ParametricSurface(lambda u, v: ${pointCode} + np.array([u, v, 0.35 * np.sin(2 * u) * np.cos(2 * v)]), u_range=[-2, 2], v_range=[-1.5, 1.5], resolution=(31, 21)).set_color(${pythonString(STUDIO_ACCENT_COLOR)})`;
  else if (kind === "light") definition = `${name} = GlowDot(${pointCode}, color=${pythonString(STUDIO_POINT_COLOR)}, radius=0.25)\n${name}.add_updater(lambda light: self.camera.light_source.move_to(light.get_center()))\nself.camera.light_source.move_to(${name}.get_center())`;
  else if (kind === "brace" && request.target) definition = `studio_${name}_brace = Brace(${request.target}, DOWN)\nstudio_${name}_label = studio_${name}_brace.get_text(${pythonString(content || "尺寸")})\n${name} = VGroup(studio_${name}_brace, studio_${name}_label)`;
  else if (kind === "connect" && connectionTargets.length >= 2) {
    const points = `[${connectionTargets.join(", ")}]`;
    const firstPoint = `${connectionTargets[0]}.get_center()`;
    const secondPoint = `${connectionTargets[1]}.get_center()`;
    const initialObject = connectionStyle === "dashed"
      ? `DashedLine(${firstPoint}, ${secondPoint}, dash_length=0.12)`
      : connectionStyle === "arrow"
        ? `Arrow(${firstPoint}, ${secondPoint}, buff=0)`
        : connectionStyle === "square"
      ? `Square(side_length=max(0.001, np.linalg.norm(${secondPoint} - ${firstPoint})))`
      : connectionStyle === "rectangle"
        ? `Rectangle(width=max(0.001, np.linalg.norm(${secondPoint} - ${firstPoint})), height=max(0.001, np.linalg.norm(${connectionTargets[3]}.get_center() - ${firstPoint})))`
        : connectionStyle === "circle"
      ? `Circle(radius=max(0.001, np.linalg.norm(${secondPoint} - ${firstPoint}))).move_to(${firstPoint})`
      : connectionStyle === "polygon"
        ? `Polygon(*[point.get_center() for point in ${points}])`
        : `Line(${firstPoint}, ${secondPoint})`;
    definition = `${name} = ${initialObject}.set_z_index(1)\n${name}.studio_connection = {"points": ${points}, "point_names": ${JSON.stringify(connectionTargets)}, "style": ${pythonString(connectionStyle)}, "normal": ${circleNormalCode}}\n${name}._studio_constraint_points = np.array([point.get_center() for point in ${points}], dtype=float) if ${pythonString(connectionStyle)} in {"square", "rectangle"} else None\ndef studio_${name}_follow(mob):\n    studio_points = [np.asarray(point.get_center(), dtype=float) for point in ${points}]\n    if len(studio_points) < 2:\n        return\n    studio_style = mob.studio_connection["style"]\n    studio_normal = np.asarray(mob.studio_connection.get("normal", np.array([0.0, 0.0, 1.0])), dtype=float)\n    if studio_style in {"square", "rectangle"} and len(studio_points) == 4:\n        studio_previous = getattr(mob, "_studio_constraint_points", None)\n        if studio_previous is not None and np.asarray(studio_previous).shape == (4, 3):\n            studio_changed = [i for i in range(4) if np.linalg.norm(studio_points[i] - studio_previous[i]) > 1e-7]\n            if len(studio_changed) == 1:\n                i = studio_changed[0]\n                opposite = (i + 2) % 4\n                next_i = (i + 1) % 4\n                previous_i = (i - 1) % 4\n                moving = studio_points[i]\n                fixed = studio_previous[opposite]\n                diagonal = fixed - moving\n                if studio_style == "square":\n                    unit_normal = studio_normal / max(1e-8, np.linalg.norm(studio_normal))\n                    perpendicular = np.cross(unit_normal, diagonal)\n                    candidate = 0.5 * (diagonal + perpendicular)\n                    alternative = 0.5 * (diagonal - perpendicular)\n                    if np.dot(candidate, studio_previous[next_i] - studio_previous[i]) < np.dot(alternative, studio_previous[next_i] - studio_previous[i]):\n                        candidate, alternative = alternative, candidate\n                    studio_points[next_i] = moving + candidate\n                    studio_points[previous_i] = moving + alternative\n                else:\n                    next_axis = studio_previous[next_i] - studio_previous[i]\n                    previous_axis = studio_previous[previous_i] - studio_previous[i]\n                    next_axis = next_axis / max(1e-8, np.linalg.norm(next_axis))\n                    previous_axis = previous_axis / max(1e-8, np.linalg.norm(previous_axis))\n                    studio_points[next_i] = moving + next_axis * np.dot(diagonal, next_axis)\n                    studio_points[previous_i] = moving + previous_axis * np.dot(diagonal, previous_axis)\n                studio_points[opposite] = fixed\n                for studio_point, studio_value in zip(${points}, studio_points):\n                    studio_point.move_to(studio_value)\n        mob._studio_constraint_points = np.array(studio_points, dtype=float)\n    studio_signature = (studio_style, *studio_normal.tolist(), *np.asarray(studio_points, dtype=float).reshape(-1).tolist())\n    if studio_signature == getattr(mob, "_studio_connection_signature", None):\n        return\n    mob._studio_connection_signature = studio_signature\n    if studio_style == "circle":\n        studio_radius = max(0.001, np.linalg.norm(studio_points[1] - studio_points[0]))\n        studio_normal = studio_normal / max(1e-8, np.linalg.norm(studio_normal))\n        studio_circle = Circle(radius=studio_radius).set_fill(opacity=0).set_stroke(${pythonString(STUDIO_GEOMETRY_COLOR)}, width=2.5)\n        studio_axis = np.cross(np.array([0.0, 0.0, 1.0]), studio_normal)\n        studio_axis_length = np.linalg.norm(studio_axis)\n        studio_cosine = np.clip(np.dot(np.array([0.0, 0.0, 1.0]), studio_normal), -1.0, 1.0)\n        if studio_axis_length > 1e-8:\n            studio_circle.rotate(np.arccos(studio_cosine), axis=studio_axis / studio_axis_length, about_point=ORIGIN)\n        elif studio_cosine < 0:\n            studio_circle.rotate(PI, axis=RIGHT, about_point=ORIGIN)\n        mob.become(studio_circle.move_to(studio_points[0]))\n    elif studio_style in {"square", "rectangle"} and len(studio_points) == 4:\n        studio_horizontal = studio_points[1] - studio_points[0]\n        studio_vertical = studio_points[3] - studio_points[0]\n        studio_width = max(0.001, np.linalg.norm(studio_horizontal))\n        studio_height = max(0.001, np.linalg.norm(studio_vertical))\n        studio_horizontal = studio_horizontal / studio_width\n        studio_normal = studio_normal / max(1e-8, np.linalg.norm(studio_normal))\n        studio_vertical = np.cross(studio_normal, studio_horizontal)\n        if np.dot(studio_vertical, studio_points[3] - studio_points[0]) < 0:\n            studio_vertical = -studio_vertical\n            studio_normal = -studio_normal\n        studio_shape = Square(side_length=studio_width) if studio_style == "square" else Rectangle(width=studio_width, height=studio_height)\n        studio_shape.apply_matrix(np.column_stack([studio_horizontal, studio_vertical, studio_normal]))\n        studio_shape.move_to(np.mean(studio_points, axis=0)).set_fill(${pythonString(STUDIO_GEOMETRY_COLOR)}, opacity=0.04).set_stroke(${pythonString(STUDIO_GEOMETRY_COLOR)}, width=2.5)\n        mob.become(studio_shape)\n    elif studio_style == "polygon" and len(studio_points) >= 3:\n        mob.become(Polygon(*studio_points).set_fill(${pythonString(STUDIO_GEOMETRY_COLOR)}, opacity=0.04).set_stroke(${pythonString(STUDIO_GEOMETRY_COLOR)}, width=2.5))\n    elif studio_style == "infinite_line":\n        studio_direction = studio_points[1] - studio_points[0]\n        studio_length = np.linalg.norm(studio_direction)\n        studio_direction = RIGHT if studio_length <= 1e-8 else studio_direction / studio_length\n        mob.become(Line(studio_points[0] - studio_direction * 20, studio_points[0] + studio_direction * 20, color=${pythonString(STUDIO_GEOMETRY_COLOR)}).set_stroke(width=2.5))\n    else:\n        studio_path = Line(studio_points[0], studio_points[-1]).set_stroke(${pythonString(STUDIO_GEOMETRY_COLOR)}, width=2.5) if len(studio_points) == 2 else VMobject().set_points_as_corners(studio_points).set_stroke(${pythonString(STUDIO_GEOMETRY_COLOR)}, width=2.5)\n        if studio_style == "dashed":\n            mob.become(DashedVMobject(studio_path))\n        elif studio_style == "arrow":\n            mob.become(Arrow(studio_points[0], studio_points[-1], color=${pythonString(STUDIO_GEOMETRY_COLOR)}))\n        elif studio_style == "smooth":\n            mob.become(VMobject().set_points_smoothly(studio_points).set_stroke(${pythonString(STUDIO_GEOMETRY_COLOR)}, width=2.5))\n        else:\n            mob.become(studio_path)\n${name}.add_updater(studio_${name}_follow)\nstudio_${name}_follow(${name})`;
    if (connectionStyle === "dashed") {
      definition = definition.replace(
        `mob.become(DashedVMobject(studio_path))`,
        `mob.become(DashedLine(studio_points[0], studio_points[-1], dash_length=0.12, color=${pythonString(STUDIO_AUXILIARY_COLOR)}).set_stroke(width=2.2))`,
      );
    }
    if (connectionStyle === "square") {
      const squareEdgeConstraint = `            if len(studio_changed) == 2:\n                start_i = studio_changed[0] if (studio_changed[0] + 1) % 4 in studio_changed else studio_changed[1]\n                end_i = (start_i + 1) % 4\n                if end_i in studio_changed:\n                    opposite_end_i = (start_i + 2) % 4\n                    opposite_start_i = (start_i + 3) % 4\n                    edge_direction = studio_previous[end_i] - studio_previous[start_i]\n                    moving_midpoint = 0.5 * (studio_points[start_i] + studio_points[end_i])\n                    fixed_midpoint = 0.5 * (studio_previous[opposite_start_i] + studio_previous[opposite_end_i])\n                    side_length = np.linalg.norm(moving_midpoint - fixed_midpoint)\n                    edge_direction = edge_direction / max(1e-8, np.linalg.norm(edge_direction))\n                    half_edge = 0.5 * side_length * edge_direction\n                    studio_points[start_i] = moving_midpoint - half_edge\n                    studio_points[end_i] = moving_midpoint + half_edge\n                    studio_points[opposite_end_i] = fixed_midpoint + half_edge\n                    studio_points[opposite_start_i] = fixed_midpoint - half_edge\n                    for studio_point, studio_value in zip(${points}, studio_points):\n                        studio_point.move_to(studio_value)\n            elif len(studio_changed) == 1:\n`;
      definition = definition.replace(`            if len(studio_changed) == 1:\n`, squareEdgeConstraint);
    }
  }
  else {
    const delta = plane === "yz" ? "UP * 1.5" : "RIGHT * 1.5";
    const ctor = kind === "arrow" ? "Arrow" : kind === "dashed" ? "DashedLine" : "Line";
    const color = kind === "arrow" ? STUDIO_ACCENT_COLOR : kind === "dashed" ? STUDIO_AUXILIARY_COLOR : STUDIO_GEOMETRY_COLOR;
    definition = `${name} = ${ctor}(${pointCode}, ${pointCode} + ${delta}, color=${pythonString(color)})`;
  }
  const definitionBlock = `${indentation}${marker}\n${indentation}${definition.split("\n").join(`\n${indentation}`)}\n`;

  const targetAttach = request.target && kind !== "connect" && kind !== "point" ? `${request.target}.add(${name})\n${indentation}` : "";
  let withEvent = source;
  if (kind === "point") {
    // A geometry point is a persistent construction object, not an object
    // fading in from opacity zero.  Keeping the familiar entry marker makes it
    // discoverable by the timeline, while the trailing `persistent` prevents
    // the legacy normalizer from converting self.add back into FadeIn.
    if (!request.target) {
      const firstCall = findSceneCalls(source)[0];
      const eventIndex = firstCall ? source.lastIndexOf("\n", firstCall.index) + 1 : source.length;
      const persistentEntry = `${indentation}self.add(${name})  # studio-annotation-entry:${name} persistent\n`;
      withEvent = `${source.slice(0, eventIndex)}${persistentEntry}${source.slice(eventIndex)}`;
    }
  } else {
    const defaultEntryDuration = 1.0;
    let cursor = 0;
    let scheduled = false;
    const calls = findSceneCalls(source);
    for (const call of calls) {
      const duration = Math.max(0.1, call.kind === "wait" ? Number(/^\s*([\d.]+)/.exec(call.body)?.[1] || 1) : (Number(readTopLevelCallArgument(call.body, "run_time")) || 1));
      const callEnd = cursor + duration;
      if (entryStartTime < callEnd - 1e-6) {
        const localStart = Math.max(0, entryStartTime - cursor);
        const localEnd = localStart + defaultEntryDuration;
        const span = `(${localStart.toFixed(4)}, ${localEnd.toFixed(4)})`;
        if (call.kind === "play") {
          const lineStart = source.lastIndexOf("\n", call.index) + 1;
          const lineIndent = source.slice(lineStart, call.index);
          const parentAttach = request.target && kind !== "connect" ? `${lineIndent}${request.target}.add(${name})\n` : "";
          const animation = `\n${lineIndent}    FadeIn(${name}, scale=0.85, time_span=${span}),  # studio-annotation-entry:${name}\n${lineIndent}    `;
          withEvent = `${source.slice(0, lineStart)}${parentAttach}${source.slice(lineStart, call.open + 1)}${animation}${source.slice(call.open + 1)}`;
        } else {
          const replacement = `${targetAttach}self.play(FadeIn(${name}, scale=0.85, time_span=${span}), run_time=${Math.max(duration, localEnd).toFixed(4)})  # studio-annotation-entry:${name}`;
          withEvent = `${source.slice(0, call.index)}${replacement}${source.slice(call.close + 1)}`;
        }
        scheduled = true;
        break;
      }
      cursor = callEnd;
    }
    if (!scheduled) {
      const entryDuration = defaultEntryDuration;
      const gap = Math.max(0, entryStartTime - cursor);
      const eventIndex = calls.length ? (source.indexOf("\n", calls.at(-1)!.close) < 0 ? source.length : source.indexOf("\n", calls.at(-1)!.close) + 1) : source.length;
      const gapCall = gap > 1e-6 ? `${indentation}self.wait(${gap.toFixed(4)})  # studio-annotation-delay:${name}\n` : "";
      const eventBlock = `${gapCall}${indentation}${targetAttach}self.play(FadeIn(${name}, scale=0.85), run_time=${entryDuration.toFixed(4)})  # studio-annotation-entry:${name}\n`;
      withEvent = `${source.slice(0, eventIndex)}${eventIndex > 0 && source[eventIndex - 1] !== "\n" ? "\n" : ""}${eventBlock}${source.slice(eventIndex)}`;
    }
  }
  if (kind === "point" && request.target) {
    const parentMarker = new RegExp(`^\\s*# studio-annotation:id=${escapePattern(request.target)}\\b`, "m").exec(withEvent);
    const parentAssignment = new RegExp(`^\\s*${escapePattern(request.target)}\\s*=`, "m").exec(withEvent);
    const parentStart = parentMarker?.index ?? parentAssignment?.index ?? -1;
    if (parentStart >= 0) {
      const firstParentCall = findSceneCalls(withEvent).find((call) => call.index > parentStart);
      let insertion = firstParentCall ? withEvent.lastIndexOf("\n", firstParentCall.index) + 1 : withEvent.length;
      if (!parentMarker && parentAssignment?.index !== undefined) {
        const assignmentEnd = withEvent.indexOf("\n", parentAssignment.index);
        insertion = assignmentEnd < 0 ? withEvent.length : assignmentEnd + 1;
      }
      const attachedBlock = `${definitionBlock}${indentation}self.add(${name})  # studio-annotation-entry:${name} persistent\n`;
      withEvent = `${withEvent.slice(0, insertion)}${attachedBlock}${withEvent.slice(insertion)}`;
      return ensureDefaultExitBlock(ensureExplicitPlayDurations(withEvent));
    }
  }
  const firstCall = findSceneCalls(withEvent)[0];
  const markerIndex = withEvent.indexOf(`# studio-annotation-entry:${name}`);
  const markerLineStart = Math.max(0, withEvent.lastIndexOf("\n", markerIndex) + 1);
  const firstCallLineStart = firstCall ? withEvent.lastIndexOf("\n", firstCall.index) + 1 : markerLineStart;
  // Attached annotations add themselves to the parent immediately before the
  // play call. That attachment is also a runtime reference, so the definition
  // must be inserted before it—not merely before the play call that follows.
  // Otherwise Python sees parent.add(child) before child has been assigned.
  const attachmentIndex = request.target && kind !== "connect" && kind !== "point" ? withEvent.indexOf(`${request.target}.add(${name})`) : -1;
  const attachmentLineStart = attachmentIndex >= 0 ? withEvent.lastIndexOf("\n", attachmentIndex) + 1 : Number.POSITIVE_INFINITY;
  const definitionIndex = Math.min(firstCallLineStart, markerLineStart, attachmentLineStart);
  withEvent = `${withEvent.slice(0, definitionIndex)}${definitionBlock}${withEvent.slice(definitionIndex)}`;
  return ensureDefaultExitBlock(ensureExplicitPlayDurations(withEvent));
}

function setCharacterBlink(source: string, target: string, enabled: boolean) {
  if (!/^[A-Za-z_]\w*$/.test(target)) return source;
  return source.replace(
    new RegExp(`^(\\s*)${escapePattern(target)}\\.studio_character_blink\\s*=\\s*(?:True|False)`, "m"),
    `$1${target}.studio_character_blink = ${enabled ? "True" : "False"}`,
  );
}

function setCharacterMouth(source: string, target: string, enabled: boolean) {
  if (!/^[A-Za-z_]\w*$/.test(target)) return source;
  return source.replace(
    new RegExp(`^(\\s*)${escapePattern(target)}\\.studio_character_mouth\\s*=\\s*(?:True|False)`, "m"),
    `$1${target}.studio_character_mouth = ${enabled ? "True" : "False"}`,
  );
}

function setCharacterExpression(source: string, target: string, expression: CharacterExpressionKind, time?: number) {
  if (!/^[A-Za-z_]\w*$/.test(target) || !["neutral", "happy", "angry"].includes(expression)) return source;
  if (time !== undefined) {
    const at = Math.max(0, Number(time) || 0).toFixed(4);
    const declaration = new RegExp(`^([ \\t]*)${escapePattern(target)}\\.studio_character_expression\\s*=.*$`, "m").exec(source);
    if (!declaration) return source;
    const indent = declaration[1];
    if (!source.includes(`${target}.studio_character_expression_keys =`)) {
      source = source.replace(declaration[0], `${declaration[0]}\n${indent}${target}.studio_character_expression_keys = []`);
    }
    const definition = new RegExp(`^[ \\t]*def studio_${escapePattern(target)}_update\\(`, "m").exec(source);
    if (!definition) return source;
    const end = source.indexOf(`\n${indent}studio_${target}_update(${target})`, definition.index);
    if (end < 0) return source;
    let updater = source.slice(definition.index, end);
    if (!updater.includes('studio_character_expression_keys')) {
      updater = updater.replace(/^([ \t]*)studio_expression = str\(getattr\(mob, "studio_character_expression", "neutral"\)\)/m,
        '$&\n$1for studio_expression_key in sorted(getattr(mob, "studio_character_expression_keys", []), key=lambda item: item["time"]):\n$1    if studio_expression_key["time"] <= studio_time + 1e-6:\n$1        studio_expression = studio_expression_key["expression"]');
      source = source.slice(0, definition.index) + updater + source.slice(end);
    }
    source = ensureCharacterExpressionRanges(source);
    const prior = parseSceneModel(source).clips.find((clip) => clip.characterExpression && clip.target === target && Math.abs(clip.start - Number(at)) < .0001);
    const until = (Number(at) + (prior?.duration ?? 2)).toFixed(4);
    const row = `${indent}${target}.studio_character_expression_keys.append({"time": ${at}, "end": ${until}, "expression": ${pythonString(expression)}})  # studio-character-expression:id=${target} time=${at} expression=${expression} end=${until}`;
    const existing = new RegExp(`^[ \\t]*${escapePattern(target)}\\.studio_character_expression_keys\\.append\\([^\\n]*# studio-character-expression:id=${escapePattern(target)} time=${at}\\b[^\\n]*$`, "m");
    if (existing.test(source)) return source.replace(existing, row);
    const insertAt = new RegExp(`^[ \\t]*def studio_${escapePattern(target)}_update\\(`, "m").exec(source)!.index;
    return source.slice(0, insertAt) + row + '\n' + source.slice(insertAt);
  }
  return source.replace(
    new RegExp(`^(\\s*)${escapePattern(target)}\\.studio_character_expression\\s*=\\s*["'](?:neutral|happy|angry)["']`, "m"),
    `$1${target}.studio_character_expression = ${pythonString(expression)}`,
  );
}

function characterExpressionAt(source: string, target: string, time: number): CharacterExpressionKind {
  let expression = (new RegExp(`${escapePattern(target)}\\.studio_character_expression\\s*=\\s*["'](neutral|happy|angry)["']`).exec(source)?.[1] || 'neutral') as CharacterExpressionKind;
  const keys = [...source.matchAll(new RegExp(`# studio-character-expression:id=${escapePattern(target)} time=([\\d.]+) expression=(neutral|happy|angry)(?: end=([\\d.]+))?`, 'g'))].sort((a, b) => Number(a[1]) - Number(b[1]));
  for (const key of keys) if (Number(key[1]) <= time && time < (key[3] ? Number(key[3]) : Number(key[1]) + 2)) expression = key[2] as CharacterExpressionKind;
  return expression;
}

function insertSpeechBubble(source: string, character: string, text: string, startTime: number) {
  let number = 1;
  while (new RegExp(`\\bannotation_speech_${number}\\b`).test(source)) number += 1;
  const name = `annotation_speech_${number}`;
  const indentation = /^([ \t]*)self\.(?:play|wait|add)\s*\(/m.exec(source)?.[1] || "        ";
  const clean = text.trim() || "……";
  const marker = `${indentation}# studio-annotation:id=${name} type=speech plane=xy parent=${character}`;
  const block = `${marker}\n${indentation}studio_${name}_text = Text(${pythonString(clean)}, font="Microsoft YaHei", font_size=26, color="#F2F2F2")\n${indentation}studio_${name}_box = RoundedRectangle(width=max(1.35, studio_${name}_text.get_width() + 0.48), height=max(0.72, studio_${name}_text.get_height() + 0.34), corner_radius=0.18).set_fill("#292C2D", opacity=0.96).set_stroke("#4B5052", width=1.4, opacity=0.75)\n${indentation}${name} = VGroup(studio_${name}_box, studio_${name}_text)\n${indentation}${name}.studio_speech = {"parent": ${character}, "parent_name": ${pythonString(character)}, "start": ${Math.max(0, startTime).toFixed(4)}, "end": None}\n${indentation}def studio_${name}_follow(mob):\n${indentation}    studio_parent = mob.studio_speech["parent"]\n${indentation}    studio_time = float(getattr(self, "time", 0.0))\n${indentation}    studio_end = mob.studio_speech.get("end")\n${indentation}    studio_visible = studio_time + 1e-6 >= float(mob.studio_speech["start"]) and (studio_end is None or studio_time < float(studio_end))\n${indentation}    mob.move_to(studio_parent[1].get_top() + np.array([1.35, 0.50, 0.0]))\n${indentation}    mob.set_opacity(1.0 if studio_visible else 0.0)\n${indentation}${name}.add_updater(studio_${name}_follow)\n${indentation}studio_${name}_follow(${name})\n${indentation}self.add(${name})  # studio-annotation-entry:${name} persistent\n`;
  const updateCall = new RegExp(`^[ \\t]*studio_${escapePattern(character)}_update\\(${escapePattern(character)}\\)\\s*$`, "m").exec(source);
  const insertAt = updateCall ? source.indexOf("\n", updateCall.index) + 1 : (findSceneCalls(source)[0]?.index ?? source.length);
  return `${source.slice(0, insertAt)}${block}${source.slice(insertAt)}`;
}

function hideLatestSpeechBubble(source: string, character: string, endTime: number) {
  const matches = [...source.matchAll(new RegExp(`^([ \\t]*)(annotation_speech_\\d+)\\.studio_speech\\s*=\\s*\\{"parent":\\s*${escapePattern(character)},[^\\n]+$`, "gm"))];
  const latest = matches.at(-1);
  if (!latest) return source;
  const line = latest[0];
  const nextLine = line.replace(/"end":\s*(?:None|[\d.]+)/, `"end": ${Math.max(0, endTime).toFixed(4)}`);
  return `${source.slice(0, latest.index!)}${nextLine}${source.slice(latest.index! + line.length)}`;
}

function applyCharacterAction(source: string, character: string, action: CharacterActionKind, time: number, targetName = "", point: number[] | null = null, text = "") {
  if (!/^[A-Za-z_]\w*$/.test(character)) return source;
  source = ensureCharacterActionRanges(source);
  if (action === "speak") source = insertSpeechBubble(source, character, text, time);
  if (action === "hide_bubble") source = hideLatestSpeechBubble(source, character, time);
  const safePoint = point?.slice(0, 3).map((value) => Number(value) || 0);
  const pointCode = safePoint?.length === 3 ? `np.array([${safePoint.map((value) => value.toFixed(4)).join(", ")}])` : "None";
  const indentation = /^([ \t]*)self\.(?:play|wait|add)\s*\(/m.exec(source)?.[1] ?? new RegExp(`^([ \\t]*)${escapePattern(character)}\\.studio_character_actions\\s*=`, "m").exec(source)?.[1] ?? "        ";
  const actionTime = Math.max(0, time);
  const sameTime = new RegExp(`^[ \\t]*${escapePattern(character)}\\.studio_character_actions\\.append\\([^\\n]*# studio-character-action:id=${escapePattern(character)} time=${actionTime.toFixed(4)}\\b[^\\n]*$`, "m");
  const existing = sameTime.exec(source)?.[0];
  const end = Math.max(actionTime + .1, Number(existing?.match(/"end":\s*([\d.]+)/)?.[1] || actionTime + 2));
  if (action === 'speak') source = hideLatestSpeechBubble(source, character, end);
  const row = `${indentation}${character}.studio_character_actions.append({"time": ${actionTime.toFixed(4)}, "end": ${end.toFixed(4)}, "action": ${pythonString(action)}, "target": None, "target_name": ${pythonString(targetName)}, "point": ${pointCode}, "text": ${pythonString(text)}})  # studio-character-action:id=${character} time=${actionTime.toFixed(4)} action=${action} end=${end.toFixed(4)}`;
  if (sameTime.test(source)) return source.replace(sameTime, row);
  const updateDefinition = new RegExp(`^[ \\t]*def studio_${escapePattern(character)}_update\\(`, "m").exec(source);
  if (!updateDefinition) return source;
  return `${source.slice(0, updateDefinition.index)}${row}\n${source.slice(updateDefinition.index)}`;
}

function applyGeometryEdit(source: string, request: GeometryEditRequest) {
  if (request.kind === "cancel-created-points") {
    let next = source;
    for (const target of [...new Set(request.names || [])].filter((value) => /^[A-Za-z_]\w*$/.test(value))) {
      next = removeSceneObject(next, target).source;
    }
    return ensureDefaultExitBlock(ensureExplicitPlayDurations(next));
  }
  const name = String(request.name || "");
  if (!/^[A-Za-z_]\w*$/.test(name)) return source;
  if (request.kind === "object-visibility") {
    const visible = Boolean(request.visible);
    const pythonVisible = visible ? "True" : "False";
    const ggbMarker = new RegExp(`(^[ \\t]*# studio-ggb-object:id=${escapePattern(name)}\\b[^\\n]*)(?: visible=[01])?`, "m");
    if (ggbMarker.test(source)) {
      let next = source.replace(new RegExp(`^([ \\t]*${escapePattern(name)}\\s*=\\s*GGBObject\\([^\\n]*?)(?:,\\s*visible_override=(?:None|True|False))?(\\)\\s*)$`, "m"), `$1, visible_override=${pythonVisible}$2`);
      next = next.replace(ggbMarker, (_line, prefix) => `${String(prefix).replace(/ visible=[01]$/, "")} visible=${visible ? 1 : 0}`);
      return next;
    }
    const visibilityLine = new RegExp(`^[ \\t]*${escapePattern(name)}\\.set_opacity\\([^\\n]*# studio-visibility:${escapePattern(name)}\\b[^\\n]*$`, "m");
    const statement = `${name}.set_opacity(${visible ? "1.0" : "0.0"})  # studio-visibility:${name} visible=${visible ? 1 : 0}`;
    if (visibilityLine.test(source)) return source.replace(visibilityLine, (line) => `${/^[ \t]*/.exec(line)?.[0] || ""}${statement}`);
    return source.replace(new RegExp(`^([ \\t]*)(${escapePattern(name)}\\s*=\\s*[^\\n]+)$`, "m"), `$1$2\n$1${statement}`);
  }
  if (request.kind === "point-binding") {
    const parent = request.parent && /^[A-Za-z_]\w*$/.test(request.parent) ? request.parent : null;
    const edgeMember = Math.max(0, Math.floor(Number(request.edgeMember) || 0));
  const edgeIndex = Math.max(0, Math.floor(Number(request.edgeIndex) || 0));
    const edgeAlpha = Math.max(0, Math.min(1, Number(request.edgeAlpha) || 0));
    const marker = new RegExp(`(# studio-annotation:id=${escapePattern(name)} type=point plane=(?:xy|xz|yz) parent=)([A-Za-z_]\\w*|none)(?: member=\\d+ edge=\\d+ alpha=[\\d.]+)?`);
    let next = source.replace(marker, `$1${parent || "none"}${parent ? ` member=${edgeMember} edge=${edgeIndex} alpha=${edgeAlpha.toFixed(6)}` : ""}`);
    const binding = new RegExp(`^(\\s*)${escapePattern(name)}\\.studio_edge_binding\\s*=.*$`, "m");
    next = next.replace(binding, `$1${name}.studio_edge_binding = {"parent": ${parent || "None"}, "parent_name": ${pythonString(parent || "")}, "member_index": ${edgeMember}, "edge_index": ${edgeIndex}, "alpha": ${edgeAlpha.toFixed(6)}}`);
    next = next.replace(new RegExp(`^\\s*[A-Za-z_]\\w*\\.add\\(${escapePattern(name)}\\)\\s*\\r?\\n`, "m"), "");
    return next;
  }
  if (request.kind === "connection-style" && ["line", "dashed", "arrow", "smooth"].includes(String(request.style))) {
    const style = request.style as "line" | "dashed" | "arrow" | "smooth";
    let next = source.replace(new RegExp(`(# studio-annotation:id=${escapePattern(name)} type=connect[^\\n]* style=)(line|dashed|arrow|smooth)`), `$1${style}`);
    next = next.replace(new RegExp(`^(\\s*)${escapePattern(name)}\\.studio_connection\\s*=\\s*(\\{.*"style"\\s*:\\s*)"(?:line|dashed|arrow|smooth)"(.*)$`, "m"), `$1${name}.studio_connection = $2${pythonString(style)}$3`);
    return next;
  }
  if (request.kind === "point-label") {
    const label = String(request.label || defaultPointLabel(name)).trim() || defaultPointLabel(name);
    const visible = Boolean(request.visible);
    const labelState = `${name}.studio_label = {"text": ${pythonString(label)}, "visible": ${visible ? "True" : "False"}}`;
    let next = source;
    const statePattern = new RegExp(`^(\\s*)${escapePattern(name)}\\.studio_label\\s*=.*$`, "m");
    if (statePattern.test(next)) next = next.replace(statePattern, `$1${labelState}`);
    else {
      const bindingPattern = new RegExp(`^(\\s*)(${escapePattern(name)}\\.studio_edge_binding\\s*=.*)$`, "m");
      next = next.replace(bindingPattern, `$1$2\n$1${labelState}`);
    }
    const managedLabel = new RegExp(`^[ \\t]*# studio-point-label:start id=${escapePattern(name)}\\n[\\s\\S]*?^[ \\t]*# studio-point-label:end id=${escapePattern(name)}\\n?`, "m");
    next = next.replace(managedLabel, "");
    if (!visible) return next;
    const marker = new RegExp(`^([ \\t]*)# studio-annotation:id=${escapePattern(name)} type=point\\b`, "m").exec(next);
    const indentation = marker?.[1] || "        ";
    const labelName = `studio_${name}_label`;
    const labelBlock = `${indentation}# studio-point-label:start id=${name}\n${indentation}${labelName} = Text(${pythonString(label)}, font_size=28, color=${pythonString(STUDIO_GEOMETRY_COLOR)})\n${indentation}${labelName}.fix_in_frame()\n${indentation}def studio_${name}_label_follow(mob):\n${indentation}    studio_fixed = self.camera.frame.to_fixed_frame_point(${name}.get_center())\n${indentation}    mob.move_to(studio_fixed + np.array([0.16, 0.24, 0.0]))\n${indentation}    studio_visible = any(${name} is member for root in self.mobjects for member in root.get_family())\n${indentation}    studio_opacity = float(np.max(np.asarray(${name}.get_opacity(), dtype=float))) if studio_visible else 0.0\n${indentation}    mob.set_opacity(studio_opacity)\n${indentation}${labelName}.add_updater(studio_${name}_label_follow)\n${indentation}studio_${name}_label_follow(${labelName})\n${indentation}self.add(${labelName})\n${indentation}# studio-point-label:end id=${name}\n`;
    const firstCall = new RegExp(`^[ \\t]*self\\.(?:play|wait|add)\\s*\\(`, "m").exec(next);
    const insertAt = firstCall?.index ?? next.length;
    return `${next.slice(0, insertAt)}${labelBlock}${next.slice(insertAt)}`;
  }
  if (request.kind === "circle-plane") {
    const raw = (request.normal || [0, 0, 1]).slice(0, 3).map((value) => Number(value) || 0);
    while (raw.length < 3) raw.push(raw.length === 2 ? 1 : 0);
    const length = Math.hypot(raw[0], raw[1], raw[2]) || 1;
    const normal = raw.map((value) => Number((value / length).toFixed(8)));
    const normalCsv = normal.join(",");
    const normalCode = `np.array([${normal.join(", ")}])`;
    let next = source.replace(new RegExp(`(# studio-annotation:id=${escapePattern(name)} type=connect[^\\n]* style=circle)(?: normal=[^\\s#]+)?`), `$1 normal=${normalCsv}`);
    next = next.replace(new RegExp(`(${escapePattern(name)}\\.studio_connection\\s*=\\s*\\{[^\\n]*"normal"\\s*:\\s*)np\\.array\\(\\[[^\\]]*\\]\\)`), `$1${normalCode}`);
    return next;
  }
  return source;
}

function markInternalConstructionVertices(source: string, names: string[] = []) {
  let next = source;
  for (const name of [...new Set(names)].filter((value) => /^[A-Za-z_]\w*$/.test(value))) {
    if (new RegExp(`^\\s*${escapePattern(name)}\\.studio_internal_vertex\\s*=`, "m").test(next)) continue;
    const definition = new RegExp(`^([ \\t]*)(${escapePattern(name)}\\s*=\\s*Dot\\([^\\n]+)$`, "m");
    next = next.replace(definition, `$1$2\n$1${name}.studio_internal_vertex = True\n$1${name}.set_opacity(0.0)  # studio-internal-vertex:${name}`);
  }
  return next;
}

function readTopLevelCallArgument(body: string, name: string) {
  let depth = 0;
  let quote = "";
  let escaped = false;
  let comment = false;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (comment) { if (char === "\n") comment = false; continue; }
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === "'" || char === '"') { quote = char; continue; }
    if (char === "#") { comment = true; continue; }
    if (char === "(") { depth += 1; continue; }
    if (char === ")") { depth -= 1; continue; }
    if (depth !== 0 || !body.startsWith(name, index) || /[A-Za-z0-9_]/.test(body[index - 1] || "") || /[A-Za-z0-9_]/.test(body[index + name.length] || "")) continue;
    let cursor = index + name.length;
    while (/\s/.test(body[cursor] || "")) cursor += 1;
    if (body[cursor] !== "=") continue;
    cursor += 1;
    while (/\s/.test(body[cursor] || "")) cursor += 1;
    const start = cursor;
    let valueDepth = 0;
    for (; cursor < body.length; cursor += 1) {
      const valueChar = body[cursor];
      if (valueChar === "(" || valueChar === "[" || valueChar === "{") valueDepth += 1;
      else if (valueChar === ")" || valueChar === "]" || valueChar === "}") valueDepth -= 1;
      else if (valueChar === "," && valueDepth === 0) break;
    }
    return body.slice(start, cursor).trim();
  }
  return null;
}

function sceneScopedSource(source: string, sceneName?: string) {
  if (!sceneName) return source;
  const match = new RegExp(`^class\\s+${escapePattern(sceneName)}\\s*\\(`, "m").exec(source);
  if (!match?.index && match?.index !== 0) return source;
  const remainder = source.slice(match.index + match[0].length);
  const next = /^class\s+[A-Za-z_]\w*\s*\(/m.exec(remainder);
  const end = next?.index === undefined ? source.length : match.index + match[0].length + next.index;
  const mask = (value: string) => value.replace(/[^\r\n]/g, " ");
  return `${mask(source.slice(0, match.index))}${source.slice(match.index, end)}${mask(source.slice(end))}`;
}

function parseSceneModel(source: string, sceneName?: string) {
  source = sceneScopedSource(source, sceneName);
  const objects: SceneObjectInfo[] = [];
  const assignment = /^(\s*)([A-Za-z_]\w*)\s*=\s*(?:([A-Z][A-Za-z0-9_]*)|([A-Za-z_]\w*)\.(get_graph|plot))\s*\(/gm;
  for (const match of source.matchAll(assignment)) {
    const name = match[2];
    if (new RegExp(`^\\s*${escapePattern(name)}\\.studio_deleted_anchor\\s*=\\s*True\\b`, "m").test(source)) continue;
    const rawType = match[3] || (match[5] ? "FunctionGraph" : "Object");
    if(rawType === "ValueTracker")continue;
    if (["np", "self"].includes(name) || name.startsWith("studio_")) continue;
    const marker = new RegExp(`# studio-position:${name}\\s+(-?[\\d.]+)\\s+(-?[\\d.]+)`).exec(source);
    const amplitude = new RegExp(`studio_${name}_amplitude\\s*=\\s*(-?[\\d.]+)`).exec(source);
    const offset = new RegExp(`studio_${name}_offset\\s*=\\s*(-?[\\d.]+)`).exec(source);
    const annotation = new RegExp(`# studio-annotation:id=${escapePattern(name)} type=(point|text|formula|line|dashed|arrow|brace|connect|character|speech) plane=(xy|xz|yz) parent=([A-Za-z_]\\w*|none)`).exec(source);
    objects.push({
      name,
      type: rawType,
      line: source.slice(0, match.index).split("\n").length,
      x: marker ? Number(marker[1]) : 0,
      y: marker ? Number(marker[2]) : 0,
      amplitude: amplitude ? Number(amplitude[1]) : 1,
      offset: offset ? Number(offset[1]) : 0,
      codeControlled: !["Circle", "Square", "Rectangle", "Text", "Tex", "MathTex", "Axes", "VGroup", "Group", "FunctionGraph", "Dot", "Line", "VMobject", "DashedLine", "Arrow", "Brace"].includes(rawType),
      annotationType: annotation?.[1] as SceneObjectInfo["annotationType"],
      workPlane: annotation?.[2] as WorkPlane | undefined,
      parent: annotation?.[3] && annotation[3] !== "none" ? annotation[3] : undefined,
      members: annotation?.[1] === "connect" ? (new RegExp(`# studio-annotation:id=${escapePattern(name)} type=connect[^\\n]* points=([^\\s#]+)`).exec(source)?.[1] || "").split(",").filter(Boolean) : undefined,
      geometryGroup: annotation?.[1] === "connect",
    });
  }
  const methodAssignment = /^(\s*)([A-Za-z_]\w*)\s*=\s*([A-Za-z_]\w*)\.([A-Za-z_]\w*)\s*\(/gm;
  for (const match of source.matchAll(methodAssignment)) {
    const name = match[2];
    if (name.startsWith("studio_")) continue;
    if (objects.some((object) => object.name === name)) continue;
    const method = match[4];
    if(["np","numpy","math","random"].includes(match[3]))continue;
    if(!objects.some(object=>object.name===match[3]) && match[3]!=="self")continue;
    if(!/^(copy|deepcopy|get_graph|plot|get_area|get_riemann_rectangles|get_axis_labels|get_number_labels|get_grid|replicate)$/.test(method))continue;
    const rawType = /graph|plot/i.test(method) ? "FunctionGraph" : /label|number/i.test(method) ? "VGroup" : "Object";
    objects.push({ name, type: rawType, line: source.slice(0, match.index).split("\n").length, x: 0, y: 0, amplitude: 1, offset: 0, codeControlled: rawType === "Object" });
  }
  for (const marker of source.matchAll(/# studio-ggb-object:id=([A-Za-z_]\w*) label64=([A-Za-z0-9+/=]*) type=([A-Za-z_]\w*) group=([A-Za-z_]\w*)(?: visible=([01]))?/g)) {
    const object = objects.find((item) => item.name === marker[1]);
    if (!object) continue;
    object.ggbSourceLabel = decodeGgbText(marker[2]) || marker[1];
    object.ggbGroup = marker[4];
    object.ggbChild = true;
    object.parent = marker[4];
    object.type = `GeoGebra ${marker[3]}`;
    object.visible = marker[5] === undefined ? true : marker[5] === "1";
  }
  for (const marker of source.matchAll(/# studio-ggb-import:start\b[^\n]*source64=([A-Za-z0-9+/=]+)[^\n]*group=([A-Za-z_]\w*)/g)) {
    const group = objects.find((item) => item.name === marker[2]);
    if (group) group.ggbSourceLabel = decodeGgbText(marker[1]).replace(/\.ggb$/i, "");
  }
  for (const marker of source.matchAll(/# studio-visibility:([A-Za-z_]\w*) visible=([01])/g)) {
    const object = objects.find((item) => item.name === marker[1]);
    if (object) object.visible = marker[2] === "1";
  }
  const geometryGroups = objects.filter((object) => object.geometryGroup && object.members?.length);
  objects.forEach((object) => {
    const groups = geometryGroups.filter((group) => group.members?.includes(object.name)).map((group) => group.name);
    if (groups.length) object.groups = groups;
  });
  const clips: TimelineClip[] = [];
  const exitBlockPattern = /^\s*# studio-default-exits:start base=([\d.]+)[\s\S]*?^\s*# studio-default-exits:end\s*$/m;
  const exitBlock = exitBlockPattern.exec(source);
  const sourceWithoutExitBlock = exitBlock ? `${source.slice(0, exitBlock.index)}${exitBlock[0].replace(/[^\n]/g, " ")}${source.slice(exitBlock.index + exitBlock[0].length)}` : source;
  let cursor = 0;
  let clipIndex = 0;
  let pendingStudioDelay = 0;
  for (const call of findSceneCalls(sourceWithoutExitBlock)) {
    const kind = call.kind;
    const body = call.body;
    const duration = kind === "wait" ? Number(/^\s*([\d.]+)/.exec(body)?.[1] || 1) : (Number(readTopLevelCallArgument(body, "run_time")) || 1);
    let callDuration = duration;
    const isStudioDelay = kind === "wait" && /# studio-delay:clip-\d+\b/.test(call.tail);
    if (kind === "wait") pendingStudioDelay = isStudioDelay ? duration : 0;
    if (kind === "play") {
      const rateFunc = readTopLevelCallArgument(body, "rate_func") || "smooth";
      const targets = objects.filter((object) => new RegExp(`\\b${object.name}\\b`).test(body));
      const resolvedTargets = targets.length ? targets : [{ name: /frame|camera/.test(body) ? "摄像机" : "代码动画" }];
      const resolvedCalls = resolvedTargets.flatMap((target) => {
        const matches: Array<{ target: { name: string }; targetCall: NonNullable<ReturnType<typeof findTargetAnimationCall>>; occurrence: number }> = [];
        for (let occurrence = 0; ; occurrence += 1) {
          const targetCall = findTargetAnimationCall(body, target.name, occurrence);
          if (!targetCall) break;
          matches.push({ target, targetCall, occurrence });
        }
        return matches;
      });
      const callsToParse = resolvedCalls.length ? resolvedCalls : resolvedTargets.map((target) => ({ target, targetCall: null, occurrence: 0 }));
      callsToParse.forEach(({ target, targetCall, occurrence }) => {
        const label = targetCall?.label || /([A-Z][A-Za-z0-9_]*)\s*\(/.exec(body)?.[1] || "Animation";
        const targetRate = /rate_func\s*=\s*(bezier\(\[[^\]]*\]\)|[A-Za-z_]\w*)/.exec(targetCall?.argumentsText || "")?.[1]?.trim() || rateFunc;
        const targetSpan = /time_span\s*=\s*\(([\d.]+)\s*,\s*([\d.]+)\)/.exec(targetCall?.argumentsText || "");
        const spanStart = targetSpan ? Number(targetSpan[1]) : 0;
        const spanEnd = targetSpan ? Number(targetSpan[2]) : duration;
        callDuration = Math.max(callDuration, spanEnd);
        const role = /^(FadeOut|Uncreate|Unwrite|ShrinkToCenter)$/.test(label) ? "exit" : /^(FadeIn|Write|ShowCreation|Create|DrawBorderThenFill|GrowFromCenter|GrowArrow)$/.test(label) ? "enter" : "action";
        const directArgument = targetCall && splitTopLevelArguments(body).find((item) => item.start <= targetCall.start && item.end >= targetCall.close);
        const editBlockedReason = !targetCall || !directArgument || directArgument.text.trim() !== body.slice(targetCall.start, targetCall.close + 1).trim()
          ? "此片段来自嵌套组合或代码动画，无法可靠地单独修改时序；请在代码中编辑。" : undefined;
        const targetLine = targetCall ? call.line + body.slice(0, targetCall.open).split("\n").length - 1 : call.line;
        clips.push({ id: `clip-${clipIndex}`, label, target: target.name, start: cursor + spanStart, duration: Math.max(.1, spanEnd - spanStart), kind: target.name === "摄像机" ? "camera" : "object", role, rateFunc: targetRate, sourceLine: targetLine, callLine: call.line, callIndex: clipIndex, delay: targetSpan ? spanStart : pendingStudioDelay, grouped: callsToParse.length > 1, spanStart: targetSpan ? spanStart : undefined, spanEnd: targetSpan ? spanEnd : undefined, targetOccurrence: occurrence, editBlockedReason });
        clipIndex += 1;
      });
      pendingStudioDelay = 0;
    }
    cursor += Math.max(0.1, callDuration);
  }
  for (const object of objects) {
    if (clips.some((clip) => clip.target === object.name && clip.role === "enter")) continue;
    const added = new RegExp(String.raw`self\.add\s*\([^)]*\b${escapePattern(object.name)}\b[^)]*\)`, "m").exec(sourceWithoutExitBlock);
    if (!added?.index && added?.index !== 0) continue;
    let addedAt = 0;
    for (const call of findSceneCalls(sourceWithoutExitBlock)) {
      if (call.index >= added.index) break;
      const duration = call.kind === "wait" ? Number(/^\s*([\d.]+)/.exec(call.body)?.[1] || 1) : (Number(readTopLevelCallArgument(call.body, "run_time")) || 1);
      addedAt += Math.max(0.1, duration);
    }
    clips.push({ id: `instant-${object.name}`, label: "立即出现", target: object.name, start: addedAt, duration: 0.1, kind: "object", role: "enter", rateFunc: "linear", sourceLine: source.slice(0, added.index).split("\n").length, callIndex: clipIndex++, delay: 0 });
  }
  let exitEnd = 0;
  if (exitBlock) {
    // The marker is retained for editable metadata, but the actual exit play
    // executes after every preceding play/wait. Use that real runtime cursor so
    // timeline seconds, exact frames and rendered proxy video share one clock.
    const base = cursor;
    const rows = exitBlock[0].split("\n");
    const blockStartLine = source.slice(0, exitBlock.index).split("\n").length;
    rows.forEach((row, rowIndex) => {
      const match = /^\s*([A-Z][A-Za-z0-9_]*)\(\s*([A-Za-z_]\w*)[\s\S]*?time_span\s*=\s*\(([\d.]+)\s*,\s*([\d.]+)\)[\s\S]*?rate_func\s*=\s*(bezier\(\[[^\]]*\]\)|[A-Za-z_]\w*)[\s\S]*?# studio-exit:([A-Za-z_]\w*)/.exec(row);
      if (!match) return;
      const spanStart = Number(match[3]);
      const spanEnd = Number(match[4]);
      clips.push({ id: `exit-${match[6]}`, label: match[1], target: match[2], start: base + spanStart, duration: Math.max(.1, spanEnd - spanStart), kind: "object", role: "exit", rateFunc: match[5], sourceLine: blockStartLine + rowIndex, callIndex: clipIndex++, delay: spanStart, managed: "exit-block", blockBase: base, spanStart, spanEnd });
      exitEnd = Math.max(exitEnd, base + spanEnd);
    });
  }
  let characterEnd = 0;
  for (const marker of source.matchAll(/# studio-character-expression:id=([A-Za-z_]\w*) time=([\d.]+) expression=(\w+)(?: end=([\d.]+))?/g)) {
    const start = Number(marker[2]);
    const duration = Math.max(.1, (marker[4] ? Number(marker[4]) : start + 2) - start);
    const labels: Record<string, string> = { neutral: '自然', happy: '开心', angry: '愤怒' };
    clips.push({ id: `expression-${marker[1]}-${marker[2]}`, characterExpression: marker[3], label: labels[marker[3]] || marker[3], target: marker[1], start, duration, kind: 'object', role: 'action', rateFunc: 'linear', sourceLine: source.slice(0, marker.index).split('\n').length, callIndex: clipIndex++, delay: start });
    characterEnd = Math.max(characterEnd, start + duration);
  }
  const characterLabels: Record<string, string> = { neutral: "默认姿态", think: "思考", look: "看向目标", point: "指向目标", explain: "讲解", surprise: "惊讶", dry: "冷静反应", speak: "说话", hide_bubble: "结束说话" };
  const actionsByCharacter = new Map<string, Array<{ time: number; end?: number; action: string; line: number; initial: boolean }>>();
  for (const marker of source.matchAll(/# studio-character-action:id=([A-Za-z_]\w*) time=([\d.]+) action=([a-z_]+)(?: end=([\d.]+))?/g)) {
    const lineStart = source.lastIndexOf('\n', marker.index) + 1;
    const item = { time: Number(marker[2]), end: marker[4] ? Number(marker[4]) : undefined, action: marker[3], line: source.slice(0, marker.index).split("\n").length, initial: /\.studio_character_actions\s*=/.test(source.slice(lineStart, marker.index)) };
    actionsByCharacter.set(marker[1], [...(actionsByCharacter.get(marker[1]) || []), item]);
  }
  for (const [target, rawActions] of actionsByCharacter) {
    const actions = rawActions.sort((left, right) => left.time - right.time);
    actions.forEach((action, index) => {
      if (action.initial) return;
      const nextTime = actions[index + 1]?.time;
      const duration = Math.max(.1, (action.end ?? nextTime ?? action.time + 2) - action.time);
      clips.push({ id: `character-${target}-${index}`, characterAction: action.action, label: characterLabels[action.action] || action.action, target, start: action.time, duration, kind: "object", role: "action", rateFunc: "linear", sourceLine: action.line, callIndex: clipIndex++, delay: action.time });
      characterEnd = Math.max(characterEnd, action.time + duration);
    });
  }
  for (const speech of source.matchAll(/^\s*(annotation_speech_\d+)\.studio_speech\s*=\s*\{"parent":\s*([A-Za-z_]\w*),[^\n]*"start":\s*([\d.]+),\s*"end":\s*(None|[\d.]+)/gm)) {
    const start = Number(speech[3]);
    const end = speech[4] === "None" ? Math.max(start + .5, cursor, characterEnd) : Number(speech[4]);
    const existing = clips.find((clip) => clip.target === speech[1] && clip.role === "enter");
    if (existing) { existing.start = start; existing.duration = Math.max(.1, end - start); existing.label = "文字气泡"; existing.role = "action"; }
    characterEnd = Math.max(characterEnd, end);
  }
  return { objects: [...new Map(objects.map(object=>[object.name,object])).values()], clips, duration: Math.max(5, cursor, exitEnd, characterEnd) };
}

function decodeGgbText(value: string) {
  try {
    const bytes = Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return value;
  }
}

function escapePattern(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findTargetAnimationCall(line: string, target: string, occurrence = 0) {
  const pattern = new RegExp(`([A-Z][A-Za-z0-9_]*)\\s*\\(\\s*${escapePattern(target)}\\b`, "g");
  let seen = 0;
  for (const match of line.matchAll(pattern)) {
    if (match.index === undefined) continue;
    const matchedText = match[0];
    const open = match.index + matchedText.indexOf("(");
    let depth = 0;
    for (let index = open; index < line.length; index += 1) {
      if (line[index] === "(") depth += 1;
      else if (line[index] === ")") {
        depth -= 1;
        if (depth === 0) {
          if (seen === occurrence) return { label: match[1], start: match.index, open, close: index, argumentsText: line.slice(open + 1, index) };
          seen += 1;
          break;
        }
      }
    }
  }
  return null;
}

function replaceTargetAnimationArguments(line: string, clip: TimelineClip, transform: (argumentsText: string) => string) {
  const call = findTargetAnimationCall(line, clip.target, clip.targetOccurrence || 0);
  if (!call) return line;
  return `${line.slice(0, call.open + 1)}${transform(call.argumentsText)}${line.slice(call.close)}`;
}

function hasIndependentTargetTiming(line: string, clip: TimelineClip) {
  if (clip.spanStart !== undefined) return true;
  return (line.match(/[A-Z][A-Za-z0-9_]*\s*\(/g) || []).length > 1;
}

function setStandardTargetSpan(line: string, clip: TimelineClip, start: number, end: number) {
  return replaceTargetAnimationArguments(line, clip, (argumentsText) => {
    const cleaned = argumentsText.replace(/\s*,?\s*time_span\s*=\s*\([\d.]+\s*,\s*[\d.]+\)/, "");
    return `${cleaned}, time_span=(${Math.max(0, start).toFixed(2)}, ${Math.max(start + .1, end).toFixed(2)})`;
  });
}

function setStandardTargetRate(line: string, clip: TimelineClip, rateFunc: string) {
  return replaceTargetAnimationArguments(line, clip, (argumentsText) => {
    const cleaned = argumentsText.replace(/\s*,?\s*rate_func\s*=\s*(?:[A-Za-z_]\w*|bezier\(\[[^\]]*\]\))/, "");
    return `${cleaned}, rate_func=${rateFunc}`;
  });
}

function scenePlayForClip(source: string, clip: TimelineClip) {
  const callLine = clip.callLine || clip.sourceLine;
  return findSceneCalls(source).find((call) => call.kind === "play" && call.line === callLine && (clip.target === "代码动画" || clip.target === "摄像机" || new RegExp(`\\b${escapePattern(clip.target)}\\b`).test(call.body))) || null;
}

function replaceSceneCallBody(source: string, call: ReturnType<typeof scenePlayForClip>, body: string) {
  if (!call) return source;
  return `${source.slice(0, call.open + 1)}${body}${source.slice(call.close)}`;
}

function setTopLevelCallArgument(body: string, name: string, value: string) {
  let depth = 0;
  let quote = "";
  let escaped = false;
  let comment = false;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (comment) { if (char === "\n") comment = false; continue; }
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === "'" || char === '"') { quote = char; continue; }
    if (char === "#") { comment = true; continue; }
    if (char === "(") { depth += 1; continue; }
    if (char === ")") { depth -= 1; continue; }
    if (depth !== 0 || !body.startsWith(name, index) || /[A-Za-z0-9_]/.test(body[index - 1] || "") || /[A-Za-z0-9_]/.test(body[index + name.length] || "")) continue;
    let equals = index + name.length;
    while (/\s/.test(body[equals] || "")) equals += 1;
    if (body[equals] !== "=") continue;
    let end = equals + 1;
    let valueDepth = 0;
    let valueQuote = "";
    for (; end < body.length; end += 1) {
      const valueChar = body[end];
      if (valueQuote) {
        if (valueChar === valueQuote && body[end - 1] !== "\\") valueQuote = "";
        continue;
      }
      if (valueChar === "'" || valueChar === '"') { valueQuote = valueChar; continue; }
      if (valueChar === "(" || valueChar === "[" || valueChar === "{") valueDepth += 1;
      else if (valueChar === ")" || valueChar === "]" || valueChar === "}") valueDepth -= 1;
      else if (valueChar === "," && valueDepth === 0) break;
    }
    return `${body.slice(0, index)}${name}=${value}${body.slice(end)}`;
  }
  const trailing = body.match(/\s*$/)?.[0] || "";
  const content = body.slice(0, body.length - trailing.length).replace(/\s*,\s*$/, "");
  return `${content}, ${name}=${value}${trailing}`;
}

type SceneCall = ReturnType<typeof findSceneCalls>[number];
type SceneSlot = { call: SceneCall; start: number; end: number; duration: number };

function splitTopLevelArguments(body: string) {
  const items: Array<{ start: number; end: number; text: string }> = [];
  let start = 0;
  let depth = 0;
  let quote = "";
  let escaped = false;
  let comment = false;
  for (let index = 0; index <= body.length; index += 1) {
    const char = body[index] || ",";
    if (comment) {
      if (char === "\n") comment = false;
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === "'" || char === '"') { quote = char; continue; }
    if (char === "#") { comment = true; continue; }
    if (char === "(" || char === "[" || char === "{") { depth += 1; continue; }
    if (char === ")" || char === "]" || char === "}") { depth -= 1; continue; }
    if (char === "," && depth === 0) {
      items.push({ start, end: index, text: body.slice(start, index) });
      start = index + 1;
    }
  }
  return items;
}

function callDuration(call: SceneCall) {
  if (call.kind === "wait") return Math.max(0, Number(/^\s*([\d.]+)/.exec(call.body)?.[1] ?? 1));
  const argumentsList = splitTopLevelArguments(call.body);
  const animations = argumentsList.filter((item) => !/^\s*(run_time|rate_func|lag_ratio)\s*=/.test(item.text) && item.text.replace(/#.*$/gm, "").trim());
  const outerDuration = Number(readTopLevelCallArgument(call.body, "run_time") || (animations.length ? 1 : 0));
  return Math.max(outerDuration, ...animations.map((item) => {
    const match = /time_span\s*=\s*\(\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/.exec(item.text);
    return match ? Number(match[2]) : outerDuration;
  }));
}

function sceneTimelineSlots(source: string) {
  let cursor = 0;
  return findSceneCalls(source).map((call): SceneSlot => {
    const duration = callDuration(call);
    const slot = { call, start: cursor, end: cursor + duration, duration };
    cursor += duration;
    return slot;
  });
}

function playCallForTimelineClip(source: string, clip: TimelineClip) {
  const direct = scenePlayForClip(source, clip);
  if (direct) return direct;
  const sourceOffset = source.split("\n").slice(0, Math.max(0, clip.sourceLine - 1)).join("\n").length;
  return findSceneCalls(source).find((call) => call.kind === "play" && call.index <= sourceOffset && call.close >= sourceOffset) || null;
}

function expressionWithAbsoluteSpan(expression: string, start: number, end: number, inheritedRate: string) {
  const clean = expression.replace(/#.*$/gm, "").trim().replace(/,\s*$/, "");
  const open = clean.indexOf("(");
  if (open > 0 && /^[A-Z][A-Za-z0-9_]*\s*\(/.test(clean)) {
    const close = clean.lastIndexOf(")");
    if (close > open) {
      let argumentsText = clean.slice(open + 1, close)
        .replace(/\s*,?\s*time_span\s*=\s*\(\s*[\d.]+\s*,\s*[\d.]+\s*\)/, "")
        .replace(/,\s*$/, "");
      if (!/(?:^|,)\s*rate_func\s*=/.test(argumentsText)) argumentsText = `${argumentsText}, rate_func=${inheritedRate}`;
      return `${clean.slice(0, open + 1)}${argumentsText}, time_span=(${start.toFixed(2)}, ${end.toFixed(2)})${clean.slice(close)}`;
    }
  }
  return `AnimationGroup(${clean}, rate_func=${inheritedRate}, time_span=(${start.toFixed(2)}, ${end.toFixed(2)}))`;
}

function timelineClipMoveBounds(clips: TimelineClip[], clip: TimelineClip) {
  const related = clips.filter((candidate) => candidate.target === clip.target);
  const entrance = related.filter((candidate) => candidate.role === "enter").sort((left, right) => left.start - right.start)[0];
  const firstAction = related.filter((candidate) => candidate.role === "action").sort((left, right) => left.start - right.start)[0];
  return {
    minStart: clip.role === "action" && entrance ? entrance.start : 0,
    maxStart: clip.role === "enter" && firstAction ? firstAction.start : Number.POSITIVE_INFINITY,
  };
}

function clampTimelineClipMove(clips: TimelineClip[], clip: TimelineClip, delta: number) {
  const bounds = timelineClipMoveBounds(clips, clip);
  const desiredStart = Math.max(bounds.minStart, Math.min(bounds.maxStart, clip.start + delta));
  return desiredStart - clip.start;
}

function moveTimelineClipAbsolute(source: string, clip: TimelineClip, delta: number) {
  if (clip.editBlockedReason) return source;
  if (clip.characterAction || clip.characterExpression) return updateCharacterActionClip(source, clip, Math.max(0, clip.start + delta), clip.duration);
  const boundedDelta = clampTimelineClipMove(parseSceneModel(source).clips, clip, delta);
  const desiredStart = Math.max(0, clip.start + boundedDelta);
  const desiredEnd = desiredStart + clip.duration;
  const slots = sceneTimelineSlots(source);
  const sourceCall = playCallForTimelineClip(source, clip);
  if (!sourceCall || !slots.length) return source;
  const sourceIndex = slots.findIndex((slot) => slot.call.index === sourceCall.index);
  if (sourceIndex < 0) return source;
  const findSlotAt = (time: number) => {
    const found = slots.findIndex((slot, index) => time >= slot.start - .001 && (time < slot.end - .001 || index === slots.length - 1));
    return found < 0 ? slots.length - 1 : found;
  };
  const destinationStartIndex = findSlotAt(desiredStart);
  const destinationEndIndex = findSlotAt(Math.max(desiredStart, desiredEnd - .001));
  const firstIndex = Math.min(sourceIndex, destinationStartIndex, destinationEndIndex);
  const lastIndex = Math.max(sourceIndex, destinationStartIndex, destinationEndIndex);
  const firstSlot = slots[firstIndex];
  const lastSlot = slots[lastIndex];

  if (firstIndex === lastIndex) {
    const localStart = desiredStart - firstSlot.start;
    const localEnd = desiredEnd - firstSlot.start;
    return replaceSceneCallBody(source, sourceCall, setStandardTargetSpan(sourceCall.body, clip, localStart, localEnd));
  }

  // Moving across Python statements would execute later animations before their
  // object setup or side effects. Only merge adjacent, plain play/wait calls.
  const affected = slots.slice(firstIndex, lastIndex + 1);
  for (let index = 0; index < affected.length - 1; index += 1) {
    if (source.slice(affected[index].call.close + 1, affected[index + 1].call.index).replace(/#[^\n]*/g, "").trim()) return source;
  }
  if (affected.some((slot) => slot.call.kind === "play" && /\b(?:AnimationGroup|LaggedStart|Succession)\s*\(/.test(slot.call.body))) return source;
  const sourceTargetCall = findTargetAnimationCall(sourceCall.body, clip.target, clip.targetOccurrence || 0);
  const unionStart = firstSlot.start;
  const unionEnd = Math.max(lastSlot.end, desiredEnd);
  const masterAnimations: string[] = [];
  slots.slice(firstIndex, lastIndex + 1).forEach((slot) => {
    if (slot.call.kind !== "play") return;
    const outerRate = readTopLevelCallArgument(slot.call.body, "rate_func") || "smooth";
    splitTopLevelArguments(slot.call.body).forEach((item) => {
      if (/^\s*(run_time|rate_func|lag_ratio)\s*=/.test(item.text)) return;
      const clean = item.text.replace(/#.*$/gm, "").trim();
      if (!clean) return;
      const span = /time_span\s*=\s*\(\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/.exec(clean);
      const isMoved = slot.call.index === sourceCall.index && sourceTargetCall && item.start <= sourceTargetCall.start && item.end >= sourceTargetCall.close;
      const localStart = isMoved ? desiredStart - unionStart : slot.start - unionStart + (span ? Number(span[1]) : 0);
      const localEnd = isMoved ? desiredEnd - unionStart : slot.start - unionStart + (span ? Number(span[2]) : slot.duration);
      masterAnimations.push(expressionWithAbsoluteSpan(clean, localStart, localEnd, outerRate));
    });
  });
  if (!masterAnimations.length) return source;

  const firstCall = firstSlot.call;
  const indentStart = source.lastIndexOf("\n", firstCall.index - 1) + 1;
  const indent = source.slice(indentStart, firstCall.index).match(/^\s*/)?.[0] || "        ";
  const master = `self.play(\n${masterAnimations.map((animation) => `${indent}    ${animation},`).join("\n")}\n${indent}    run_time=${Math.max(.1, unionEnd - unionStart).toFixed(2)},\n${indent})`;
  const replacements = slots.slice(firstIndex, lastIndex + 1).map((slot, index) => ({
    start: slot.call.index,
    end: slot.call.close + 1,
    text: index === 0 ? master : "",
  })).sort((left, right) => right.start - left.start);
  let next = source;
  replacements.forEach((replacement) => {
    next = `${next.slice(0, replacement.start)}${replacement.text}${next.slice(replacement.end)}`;
  });
  next = next.replace(/^\s*# studio-default-exits:start[^\n]*\n(?:\s*\n)*\s*# studio-default-exits:end\s*\n?/m, "");
  return next;
}

function setTimelineClipDelay(source: string, clip: TimelineClip, delta: number) {
  if (clip.managed === "exit-block") {
    const lines = source.split("\n");
    const index = clip.sourceLine - 1;
    const start = Math.max(0, (clip.spanStart || 0) + delta);
    const end = start + clip.duration;
    if (lines[index]) lines[index] = lines[index].replace(/time_span\s*=\s*\([\d.]+\s*,\s*[\d.]+\)/, `time_span=(${start.toFixed(2)}, ${end.toFixed(2)})`);
    return lines.join("\n");
  }
  const call = scenePlayForClip(source, clip);
  if (!call) return source;
  if (clip.grouped) {
    const start = Math.max(0, (clip.spanStart || 0) + delta);
    return replaceSceneCallBody(source, call, setStandardTargetSpan(call.body, clip, start, start + clip.duration));
  }
  const lines = source.split("\n");
  const marker = `studio-delay:clip-${clip.callIndex}`;
  const markerPattern = /^\s*self\.wait\(([\d.]+)\)\s*# studio-delay:clip-\d+\s*$/;
  const callLine = clip.callLine || clip.sourceLine;
  const previousIndex = callLine - 2;
  const previous = previousIndex >= 0 ? markerPattern.exec(lines[previousIndex]) : null;
  const currentDelay = previous ? Number(previous[1]) : clip.delay;
  const nextDelay = Math.max(0, currentDelay + delta);
  if (previous) {
    if (nextDelay < .05) lines.splice(previousIndex, 1);
    else lines[previousIndex] = `        self.wait(${nextDelay.toFixed(2)})  # ${marker}`;
  } else if (nextDelay >= .05) {
    const indentation = lines[callLine - 1]?.match(/^\s*/)?.[0] || "        ";
    lines.splice(callLine - 1, 0, `${indentation}self.wait(${nextDelay.toFixed(2)})  # ${marker}`);
  }
  return lines.join("\n");
}

function setTimelineClipDuration(source: string, clip: TimelineClip, duration: number) {
  if (clip.editBlockedReason) return source;
  if (clip.characterAction || clip.characterExpression) return updateCharacterActionClip(source, clip, clip.start, Math.max(.1, duration));
  const lines = source.split("\n");
  const index = clip.sourceLine - 1;
  const line = lines[index];
  if (clip.managed === "exit-block") {
    const start = clip.spanStart || 0;
    if (line) lines[index] = line.replace(/time_span\s*=\s*\([\d.]+\s*,\s*[\d.]+\)/, `time_span=(${start.toFixed(2)}, ${(start + Math.max(.1, duration)).toFixed(2)})`);
    return lines.join("\n");
  }
  const call = scenePlayForClip(source, clip);
  if (!call) return source;
  if (clip.grouped || clip.spanStart !== undefined) {
    const start = clip.spanStart || 0;
    return replaceSceneCallBody(source, call, setStandardTargetSpan(call.body, clip, start, start + Math.max(.1, duration)));
  }
  const value = Math.max(.1, duration).toFixed(2);
  return replaceSceneCallBody(source, call, setTopLevelCallArgument(call.body, "run_time", value));
}

function trimTimelineClipStart(source: string, clip: TimelineClip, delta: number) {
  if (clip.editBlockedReason) return source;
  const bounded = Math.max(-clip.delay, Math.min(clip.duration - .1, delta));
  if (clip.characterAction || clip.characterExpression) return updateCharacterActionClip(source, clip, clip.start + bounded, clip.duration - bounded);
  if (clip.managed === "exit-block") {
    const lines = source.split("\n");
    const index = clip.sourceLine - 1;
    const start = Math.max(0, (clip.spanStart || 0) + bounded);
    if (lines[index]) lines[index] = lines[index].replace(/time_span\s*=\s*\([\d.]+\s*,\s*[\d.]+\)/, `time_span=(${start.toFixed(2)}, ${(clip.spanEnd || start + clip.duration).toFixed(2)})`);
    return lines.join("\n");
  }
  const call = scenePlayForClip(source, clip);
  if (call && clip.grouped) {
    const start = Math.max(0, (clip.spanStart || 0) + bounded);
    const end = clip.spanEnd ?? (clip.spanStart || 0) + clip.duration;
    return replaceSceneCallBody(source, call, setStandardTargetSpan(call.body, clip, start, end));
  }
  const withDuration = setTimelineClipDuration(source, clip, clip.duration - bounded);
  return setTimelineClipDelay(withDuration, clip, bounded);
}

function replaceTimelineClipAnimation(source: string, clip: TimelineClip, animationName: string) {
  const lines = source.split("\n");
  const index = clip.sourceLine - 1;
  if (!lines[index]) return source;
  if (clip.managed === "exit-block") {
    lines[index] = lines[index].replace(/^(\s*)([A-Z][A-Za-z0-9_]*)(\s*\()/, `$1${animationName}$3`);
    return lines.join("\n");
  }
  const call = scenePlayForClip(source, clip);
  if (!call) return source;
  const targetPattern = new RegExp(`([A-Z][A-Za-z0-9_]*)(\\s*\\(\\s*${escapePattern(clip.target)}\\b)`);
  return replaceSceneCallBody(source, call, call.body.replace(targetPattern, `${animationName}$2`));
}

function setTimelineClipRate(source: string, clip: TimelineClip, rateFunc: string) {
  const lines = source.split("\n");
  const index = clip.sourceLine - 1;
  const line = lines[index];
  if (clip.managed === "exit-block") {
    if (!line) return source;
    lines[index] = /rate_func\s*=/.test(line)
      ? line.replace(/rate_func\s*=\s*(?:[A-Za-z_]\w*|bezier\(\[[^\]]*\]\))/, `rate_func=${rateFunc}`)
      : line.replace(/\)\s*(#.*)?$/, `, rate_func=${rateFunc})$1`);
    return lines.join("\n");
  }
  const call = scenePlayForClip(source, clip);
  if (!call) return source;
  if (clip.grouped) return replaceSceneCallBody(source, call, setStandardTargetRate(call.body, clip, rateFunc));
  return replaceSceneCallBody(source, call, setTopLevelCallArgument(call.body, "rate_func", rateFunc));
}

function addExitAnimation(source: string, object: SceneObjectInfo, atTime: number) {
  const normalized = ensureDefaultExitBlock(source);
  const block = /^(\s*)# studio-default-exits:start base=([\d.]+)([\s\S]*?)^\s*# studio-default-exits:end\s*$/m.exec(normalized);
  if (!block) return normalized;
  const model = parseSceneModel(normalized);
  const base = Number(block[2]);
  const start = Math.max(0, atTime - base);
  const targets = [object.name];
  if (object.geometryGroup) {
    for (const member of object.members || []) {
      const memberObject = model.objects.find((candidate) => candidate.name === member);
      const otherGroups = (memberObject?.groups || []).filter((group) => group !== object.name);
      const survivesInAnotherGroup = otherGroups.some((group) => {
        const exit = model.clips.find((clip) => clip.target === group && clip.role === "exit");
        return !exit || exit.start > atTime;
      });
      if (!survivesInAnotherGroup) targets.push(member);
    }
  }
  const lines = normalized.split("\n");
  for (const target of [...new Set(targets)]) {
    const row = `${block[1]}    FadeOut(${target}, time_span=(${start.toFixed(2)}, ${(start + 1).toFixed(2)}), rate_func=smooth),  # studio-exit:${target}`;
    const existingRow = lines.findIndex((line) => new RegExp(`# studio-exit:${escapePattern(target)}\\b`).test(line));
    if (existingRow >= 0) {
      lines[existingRow] = row;
      continue;
    }
    const noExitRow = lines.findIndex((line) => new RegExp(`# studio-no-exit:${escapePattern(target)}\\b`).test(line));
    if (noExitRow >= 0) {
      lines[noExitRow] = row;
      continue;
    }
    const endMarker = lines.findIndex((line) => /# studio-default-exits:end/.test(line));
    let closingLine = endMarker - 1;
    while (closingLine >= 0 && !/^\s*\)\s*$/.test(lines[closingLine])) closingLine -= 1;
    lines.splice(Math.max(0, closingLine), 0, row);
  }
  return lines.join("\n");
}
function removeTimelineClip(source: string, clip: TimelineClip) {
  const lines = source.split("\n");
  const index = clip.sourceLine - 1;
  if (index < 0 || index >= lines.length) return source;
  if ((clip.characterAction || clip.characterExpression) && lines[index].includes(`# studio-character-${clip.characterExpression ? "expression" : "action"}:id=${clip.target} `)) {
    lines.splice(index, 1);
    return lines.join('\n');
  }
  if (clip.managed === "exit-block") {
    const indent = lines[index].match(/^\s*/)?.[0] || "            ";
    lines[index] = `${indent}# studio-no-exit:${clip.target} — 对象持续显示到场景结束`;
    return lines.join("\n");
  }
  const call = scenePlayForClip(source, clip);
  if (!call) return source;
  if (clip.grouped) {
    const targetCall = findTargetAnimationCall(call.body, clip.target, clip.targetOccurrence || 0);
    if (!targetCall) return source;
    let start = targetCall.start;
    let end = targetCall.close + 1;
    while (/\s/.test(call.body[end] || "")) end += 1;
    if (call.body[end] === ",") end += 1;
    else {
      let before = start - 1;
      while (before >= 0 && /\s/.test(call.body[before])) before -= 1;
      if (call.body[before] === ",") start = before;
    }
    let next = replaceSceneCallBody(source, call, `${call.body.slice(0, start)}${call.body.slice(end)}`);
    if (clip.role === "exit") {
      const updatedCall = scenePlayForClip(next, clip);
      const insertion = updatedCall?.index ?? call.index;
      const indent = next.slice(next.lastIndexOf("\n", insertion) + 1, insertion).match(/^\s*/)?.[0] || "        ";
      next = `${next.slice(0, insertion)}${indent}# studio-no-exit:${clip.target} — 对象持续显示到场景结束\n${next.slice(insertion)}`;
    }
    return next;
  }
  const lineStart = source.lastIndexOf("\n", call.index - 1) + 1;
  const lineEndCandidate = source.indexOf("\n", call.close);
  const lineEnd = lineEndCandidate < 0 ? source.length : lineEndCandidate + 1;
  const indent = source.slice(lineStart, call.index).match(/^\s*/)?.[0] || "        ";
  const replacement = clip.role === "exit" ? `${indent}# studio-no-exit:${clip.target} — 对象持续显示到场景结束\n` : "";
  let next = `${source.slice(0, lineStart)}${replacement}${source.slice(lineEnd)}`;
  const nextLines = next.split("\n");
  const callLine = clip.callLine || clip.sourceLine;
  const previousIndex = Math.max(0, callLine - 2);
  if (new RegExp(`# studio-delay:clip-${clip.callIndex}\\b`).test(nextLines[previousIndex] || "")) nextLines.splice(previousIndex, 1);
  return nextLines.join("\n");
}

function removeTargetAnimationsFromPlayBody(body: string, targets: Set<string>) {
  const ranges: Array<{ start: number; end: number }> = [];
  targets.forEach((target) => {
    let occurrence = 0;
    while (true) {
      const call = findTargetAnimationCall(body, target, occurrence);
      if (!call) break;
      ranges.push({ start: call.start, end: call.close + 1 });
      occurrence += 1;
    }
  });
  return ranges
    .sort((left, right) => right.start - left.start)
    .reduce((next, range) => `${next.slice(0, range.start)}${next.slice(range.end)}`, body);
}

function cleanPlayBodyAfterObjectRemoval(body: string) {
  return body
    .replace(/^[ \t]*,[ \t]*(?=(?:#.*)?$)/gm, "")
    .replace(/^\s*,\s*/, "")
    .replace(/,\s*,/g, ",");
}

function playBodyHasAnimations(body: string) {
  return splitTopLevelArguments(body).some((item) => {
    const meaningful = item.text.replace(/#.*$/gm, "").replace(/^\s*,|,\s*$/g, "").trim();
    return Boolean(meaningful) && !/^(?:run_time|rate_func|lag_ratio)\s*=/.test(meaningful);
  });
}

function removeTargetMarkedLines(source: string, targetPattern: RegExp) {
  return source.split("\n").flatMap((line) => {
    if (!targetPattern.test(line)) return [line];
    const markerIndex = line.indexOf("#");
    if (markerIndex >= 0) {
      const codeBeforeMarker = line.slice(0, markerIndex).trimEnd();
      // A Studio marker can share the final line of a multiline self.play call,
      // e.g. `run_time=1.0)  # studio-annotation-entry:point`. Removing the
      // whole line also removes the outer `)`, leaving an orphan `self.play(`.
      // If the deleted target only occurs in the comment, retain the Python.
      if (!targetPattern.test(codeBeforeMarker)) return codeBeforeMarker.trim() ? [codeBeforeMarker] : [];
    }
    if (/\.add\s*\(/.test(line)
      || /# studio-(?:annotation|annotation-entry|annotation-delay|exit|no-exit|position):/.test(line)
      || /^\s*studio_[A-Za-z_]\w*\s*=/.test(line)) return [];
    return [line];
  }).join("\n");
}

function pythonStatementRange(text: string, statementIndex: number, scanFrom: number) {
  let start = statementIndex;
  let depth = 0;
  let quote = "";
  let escaped = false;
  let comment = false;
  let end = text.length;
  for (let index = scanFrom; index < text.length; index += 1) {
    const char = text[index];
    if (comment) {
      if (char === "\n") {
        comment = false;
        if (depth === 0) { end = index + 1; break; }
      }
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === "'" || char === '"') { quote = char; continue; }
    if (char === "#") { comment = true; continue; }
    if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") depth = Math.max(0, depth - 1);
    else if (char === "\n" && depth === 0) { end = index + 1; break; }
  }
  return { start, end };
}

function removeManagedAnnotationDefinition(source: string, target: string) {
  const marker = new RegExp(`^([ \\t]*)# studio-annotation:id=${escapePattern(target)}\\b[^\\n]*\\n`, "m").exec(source);
  if (!marker || marker.index === undefined) return source;
  const indent = marker[1];
  const managedLine = new RegExp(`^(?:${escapePattern(target)}\\s*=|${escapePattern(target)}\\.studio_|${escapePattern(target)}\\.add_updater\\b|studio_${escapePattern(target)}_|(?:def|for)\\s+studio_${escapePattern(target)}_)`);
  let end = marker.index + marker[0].length;
  let acceptsIndentedBody = false;
  while (end < source.length) {
    const lineEnd = source.indexOf("\n", end);
    const nextEnd = lineEnd < 0 ? source.length : lineEnd + 1;
    const line = source.slice(end, nextEnd);
    if (!line.trim()) { end = nextEnd; continue; }
    const lineIndent = line.match(/^[ \t]*/)?.[0] || "";
    if (lineIndent.length > indent.length && acceptsIndentedBody) {
      end = nextEnd;
      continue;
    }
    if (lineIndent === indent && managedLine.test(line.slice(indent.length).trimStart())) {
      acceptsIndentedBody = /^(?:def|for)\s+/.test(line.slice(indent.length).trimStart());
      end = pythonStatementRange(source, end, end).end;
      continue;
    }
    break;
  }
  return `${source.slice(0, marker.index)}${source.slice(end)}`;
}
function removeGgbImportObject(source: string, target: string) {
  const groupStart = new RegExp(`^[ \\t]*# studio-ggb-import:start\\b[^\\n]*group=${escapePattern(target)}\\s*$`, "m").exec(source);
  if (groupStart?.index !== undefined) {
    const block = new RegExp(`^[ \\t]*# studio-ggb-import:start\\b[^\\n]*group=${escapePattern(target)}\\s*\\r?\\n[\\s\\S]*?^[ \\t]*# studio-ggb-import:end\\b[^\\n]*\\r?\\n?`, "m");
    const matchedBlock = block.exec(source)?.[0] || "";
    const children = [...matchedBlock.matchAll(/# studio-ggb-object:id=([A-Za-z_]\w*)/g)].map((match) => match[1]);
    let next = source.replace(block, "");
    next = next.replace(new RegExp(`^[ \\t]*[^\\n]*# studio-exit:${escapePattern(target)}\\s*$\\r?\\n?`, "m"), "");
    next = next
      .replace(/^\s*# studio-default-exits:start[^\n]*\n\s*self\.play\(\s*\)\s*\n\s*# studio-default-exits:end\s*\n?/m, "")
      .replace(/^\s*# studio-default-exits:start[^\n]*\n(?:\s*\n)*\s*# studio-default-exits:end\s*\n?/m, "");
    return { source: next.replace(/\n{3,}/g, "\n\n"), targets: [target, ...children] };
  }
  const marker = new RegExp(`^[ \\t]*# studio-ggb-object:id=${escapePattern(target)}\\b[^\\n]*group=([A-Za-z_]\\w*)\\s*\\r?\\n?`, "m").exec(source);
  if (marker?.index === undefined) return null;
  const group = marker[1];
  const assignment = new RegExp(`^[ \\t]*${escapePattern(target)}\\s*=\\s*GGBObject\\([^\\n]*\\)\\s*\\r?\\n`, "m");
  let next = source.replace(assignment, "").replace(new RegExp(`^[ \\t]*# studio-ggb-object:id=${escapePattern(target)}\\b[^\\n]*\\r?\\n?`, "m"), "");
  next = next.replace(new RegExp(`(^[ \\t]*${escapePattern(group)}\\s*=\\s*(?:VGroup|Group)\\()([^\\n]*)(\\)\\s*$)`, "m"), (_line, start, body, end) => {
    const members = String(body).split(",").map((item) => item.trim()).filter((item) => item && item !== target);
    return `${start}${members.join(", ")}${end}`;
  });
  next = next.replace(new RegExp(`(# studio-annotation:id=${escapePattern(group)} type=connect[^\\n]* points=)([^\\s#]*)`), (_line, start, body) => `${start}${String(body).split(",").filter((item) => item && item !== target).join(",")}`);
  return { source: next.replace(/\n{3,}/g, "\n\n"), targets: [target] };
}
function removeSceneObject(source: string, rootTarget: string) {
  const model = parseSceneModel(source);
  const targets = new Set<string>([rootTarget]);
  // Speech is owned by the character: its updater cannot survive without it.
  model.objects.filter((object) => object.parent === rootTarget && object.annotationType === "speech").forEach((object) => targets.add(object.name));
  const connectionDependencies = [...source.matchAll(/^\s*# studio-annotation:id=([A-Za-z_]\w*) type=connect\b[^\n]*\bpoints=([^\s#]+)/gm)]
    .map((match) => ({ name: match[1], points: match[2].split(",").filter(Boolean) }));
  const dependentConnections = connectionDependencies.filter((connection) => connection.points.includes(rootTarget));
  const rootObject = model.objects.find((object) => object.name === rootTarget);
  // A construction survives deletion of one of its defining points. Keep a
  // private, non-selectable anchor for the frozen coordinate, but remove the
  // point from the editor model and timeline. This avoids both cascading
  // deletion and a Python NameError in the live dependency updater.
  if (rootObject?.annotationType === "point" && dependentConnections.length) {
    let next = source.replace(
      new RegExp(`^([ \\t]*)# studio-annotation:id=${escapePattern(rootTarget)}\\b([^\\n]*)$`, "m"),
      `$1# studio-deleted-anchor:id=${rootTarget}$2`,
    );
    if (!new RegExp(`^\\s*${escapePattern(rootTarget)}\\.studio_deleted_anchor\\s*=`, "m").test(next)) {
      next = next.replace(
        new RegExp(`^([ \\t]*)(${escapePattern(rootTarget)}\\s*=\\s*[^\\n]+)$`, "m"),
        `$1$2\n$1${rootTarget}.studio_deleted_anchor = True\n$1${rootTarget}.studio_internal_vertex = True\n$1${rootTarget}.set_opacity(0.0)  # studio-deleted-anchor:${rootTarget}`,
      );
    }
    for (const call of [...findSceneCalls(next)].reverse()) {
      if (call.kind !== "play") continue;
      const body = removeTargetAnimationsFromPlayBody(call.body, new Set([rootTarget]));
      if (body === call.body) continue;
      const cleaned = cleanPlayBodyAfterObjectRemoval(body);
      if (playBodyHasAnimations(cleaned)) next = replaceSceneCallBody(next, call, cleaned);
      else {
        const lineStart = next.lastIndexOf("\n", call.index - 1) + 1;
        const lineEndCandidate = next.indexOf("\n", call.close);
        next = `${next.slice(0, lineStart)}${next.slice(lineEndCandidate < 0 ? next.length : lineEndCandidate + 1)}`;
      }
    }
    next = next.replace(new RegExp(`^\\s*[A-Za-z_]\\w*\\.add\\(${escapePattern(rootTarget)}\\)\\s*(?:#.*)?\\r?\\n`, "gm"), "");
    next = next.replace(new RegExp(`^\\s*self\\.add\\(${escapePattern(rootTarget)}\\)\\s*(?:#.*)?\\r?\\n`, "gm"), "");
    next = next.replace(new RegExp(`^\\s*# studio-point-label:start id=${escapePattern(rootTarget)}\\n[\\s\\S]*?^\\s*# studio-point-label:end id=${escapePattern(rootTarget)}\\n?`, "m"), "");
    return { source: ensureDefaultExitBlock(next.replace(/\n{3,}/g, "\n\n")), targets: [rootTarget] };
  }
  // Children attached to a deleted edge/curve become independent objects.
  let detachedSource = source;
  model.objects.filter((object) => object.parent === rootTarget && !targets.has(object.name)).forEach((object) => {
    detachedSource = applyGeometryEdit(detachedSource, { kind: "point-binding", name: object.name, parent: null });
  });
  source = detachedSource;
  const targetPattern = new RegExp(`\\b(?:${[...targets].map(escapePattern).join("|")})\\b`);
  let next = source;

  [...findSceneCalls(next)].reverse().forEach((call) => {
    if (call.kind !== "play") return;
    const withoutTargets = removeTargetAnimationsFromPlayBody(call.body, targets);
    if (withoutTargets === call.body) return;
    const cleaned = cleanPlayBodyAfterObjectRemoval(withoutTargets);
    if (!playBodyHasAnimations(cleaned)) {
      const lineStart = next.lastIndexOf("\n", call.index - 1) + 1;
      const lineEndCandidate = next.indexOf("\n", call.close);
      const lineEnd = lineEndCandidate < 0 ? next.length : lineEndCandidate + 1;
      next = `${next.slice(0, lineStart)}${next.slice(lineEnd)}`;
    } else {
      next = replaceSceneCallBody(next, call, cleaned);
    }
  });


  function assignmentRange(text: string, name: string) {
    const match = new RegExp(`^([ \\t]*)${escapePattern(name)}\\s*=`, "m").exec(text);
    if (!match || match.index === undefined) return null;
    let start = match.index;
    const markerLine = text.lastIndexOf("\n", start - 1) + 1;
    const previousLineStart = text.lastIndexOf("\n", markerLine - 2) + 1;
    const previousLine = text.slice(previousLineStart, markerLine);
    if (new RegExp(`# studio-annotation:id=${escapePattern(name)}\\b`).test(previousLine)) start = previousLineStart;
    const range = pythonStatementRange(text, match.index, match.index + match[0].length);
    return { start, end: range.end };
  }

  [...targets].reverse().forEach((target) => {
    const withoutManagedDefinition = removeManagedAnnotationDefinition(next, target);
    if (withoutManagedDefinition !== next) {
      next = withoutManagedDefinition;
      return;
    }
    const marker = new RegExp(`^[ \\t]*# studio-annotation:id=${escapePattern(target)}\\b[^\n]*\n`, "m").exec(next);
    if (marker?.index !== undefined) {
      const afterMarker = next.slice(marker.index + marker[0].length);
      const targetAssignment = new RegExp(`^[ \\t]*${escapePattern(target)}\\s*=`, "m").exec(afterMarker);
      if (targetAssignment?.index !== undefined) {
        const range = assignmentRange(next, target);
        if (range) {
          next = `${next.slice(0, marker.index)}${next.slice(range.end)}`;
          return;
        }
      }
    }
    const range = assignmentRange(next, target);
    if (range) next = `${next.slice(0, range.start)}${next.slice(range.end)}`;
  });

  const rootedCallPattern = new RegExp(`^[ \\t]*(?:${[...targets].map(escapePattern).join("|")})\\s*\\.`, "gm");
  const rootedCallRanges: Array<{ start: number; end: number }> = [];
  for (const match of next.matchAll(rootedCallPattern)) {
    if (match.index === undefined) continue;
    rootedCallRanges.push(pythonStatementRange(next, match.index, match.index + match[0].length));
  }
  rootedCallRanges.reverse().forEach((range) => {
    next = `${next.slice(0, range.start)}${next.slice(range.end)}`;
  });

  next = removeTargetMarkedLines(next, targetPattern);
  [...findSceneCalls(next)].reverse().forEach((call) => {
    if (call.kind !== "play") return;
    const cleaned = cleanPlayBodyAfterObjectRemoval(call.body);
    if (playBodyHasAnimations(cleaned)) {
      if (cleaned !== call.body) next = replaceSceneCallBody(next, call, cleaned);
      return;
    }
    const lineStart = next.lastIndexOf("\n", call.index - 1) + 1;
    const lineEndCandidate = next.indexOf("\n", call.close);
    const lineEnd = lineEndCandidate < 0 ? next.length : lineEndCandidate + 1;
    next = `${next.slice(0, lineStart)}${next.slice(lineEnd)}`;
  });
  next = next
    .replace(/^\s*# studio-default-exits:start[^\n]*\n\s*self\.play\(\s*\)\s*\n\s*# studio-default-exits:end\s*\n?/m, "")
    .replace(/^\s*# studio-default-exits:start[^\n]*\n(?:\s*\n)*\s*# studio-default-exits:end\s*\n?/m, "");
  return { source: next.replace(/\n{3,}/g, "\n\n"), targets: [...targets] };
}

function presetCompatible(preset: AnimationPreset, object?: SceneObjectInfo) {
  if (!object || preset.compatible === "all") return true;
  if (preset.compatible === "text") return /Text|Tex/.test(object.type);
  if (preset.compatible === "arrow") return /Arrow|Vector/.test(object.type);
  return !/Image|Surface/.test(object.type);
}

function ensureExplicitPlayDurations(source: string) {
  const managedRanges = [...source.matchAll(/^\s*# studio-default-exits:start[\s\S]*?^\s*# studio-default-exits:end\s*$/gm)].map((match) => [match.index || 0, (match.index || 0) + match[0].length]);
  const insertions: number[] = [];
  for (const call of source.matchAll(/\bself\.play\s*\(/g)) {
    const callStart = call.index || 0;
    if (managedRanges.some(([start, end]) => callStart >= start && callStart <= end)) continue;
    const open = source.indexOf("(", callStart);
    let depth = 0;
    let quote = "";
    let escaped = false;
    let comment = false;
    let close = -1;
    let hasOuterRunTime = false;
    for (let index = open; index < source.length; index += 1) {
      const char = source[index];
      if (comment) {
        if (char === "\n") comment = false;
        continue;
      }
      if (quote) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === quote) quote = "";
        continue;
      }
      if (char === "'" || char === '"') { quote = char; continue; }
      if (char === "#") { comment = true; continue; }
      if (char === "(") { depth += 1; continue; }
      if (char === ")") {
        depth -= 1;
        if (depth === 0) { close = index; break; }
        continue;
      }
      if (depth === 1 && source.startsWith("run_time", index) && /\s*=/.test(source.slice(index + 8, index + 14))) hasOuterRunTime = true;
    }
    if (close >= 0 && !hasOuterRunTime) insertions.push(close);
  }
  let normalized = source;
  [...insertions].reverse().forEach((index) => { normalized = `${normalized.slice(0, index)}, run_time=1.00${normalized.slice(index)}`; });
  return normalized;
}

function ensureCharacterActionRanges(source: string) {
  return ensureCharacterExpressionRanges(source).replace(/^([ \t]*)studio_previous_action = str\(studio_previous\.get\("action", "neutral"\)\)(?!\r?\n[ \t]*studio_action_end)/gm, (line, indent: string) => `${line}
${indent}studio_action_end = float(studio_state.get("end", studio_actions[studio_index + 1]["time"] if studio_index + 1 < len(studio_actions) else float(studio_state.get("time", 0.0)) + 2.0))
${indent}if studio_time < float(studio_state.get("time", 0.0)) or studio_time >= studio_action_end:
${indent}    studio_action = "neutral"
${indent}    studio_previous_action = "neutral"
${indent}elif float(studio_previous.get("end", studio_state.get("time", 0.0))) <= float(studio_state.get("time", 0.0)):
${indent}    studio_previous_action = "neutral"`);
}

function ensureCharacterExpressionRanges(source: string) {
  return source.replace(/if studio_expression_key\["time"\] <= studio_time \+ 1e-6:/g,
    'if studio_expression_key["time"] <= studio_time < float(studio_expression_key.get("end", studio_expression_key["time"] + 2.0)):');
}

function updateCharacterActionClip(source: string, clip: TimelineClip, start: number, duration: number) {
  const lines = source.split('\n');
  const index = clip.sourceLine - 1;
  let line = lines[index];
  const kind = clip.characterExpression ? 'expression' : 'action';
  if (!line?.includes(`# studio-character-${kind}:id=${clip.target} `)) return source;
  const at = Math.max(0, start).toFixed(4);
  const end = (Math.max(0, start) + Math.max(.1, duration)).toFixed(4);
  line = line.replace(/"time":\s*[\d.]+/, `"time": ${at}`);
  if (/"end":/.test(line)) line = line.replace(/"end":\s*[\d.]+/, `"end": ${end}`);
  else line = line.replace(/("time":\s*[\d.]+)/, `$1, "end": ${end}`);
  line = line.replace(/(# studio-character-(?:action|expression):id=\w+ time=)[\d.]+/, `$1${at}`);
  line = / end=[\d.]+/.test(line) ? line.replace(/ end=[\d.]+/, ` end=${end}`) : `${line.trimEnd()} end=${end}`;
  lines[index] = line;
  return ensureCharacterActionRanges(lines.join('\n'));
}

function migrateManagedSceneSource(source: string) {
  // Older point-label blocks forwarded ManimGL's opacity array into
  // Text.set_opacity(), which expects a scalar and crashed reopened projects.
  let next = source.replace(
    /^(\s*)mob\.set_opacity\(([A-Za-z_]\w*)\.get_opacity\(\) if studio_visible else 0\.0\)$/gm,
    (_line, indentation: string, pointName: string) => `${indentation}studio_opacity = float(np.max(np.asarray(${pointName}.get_opacity(), dtype=float))) if studio_visible else 0.0\n${indentation}mob.set_opacity(studio_opacity)`,
  );
  // Older attached-point blocks called a non-exported ``interpolate`` helper
  next = next.replace(/^([ \t]*)studio_signature = \(studio_index, round\(studio_alpha, 4\), round\(studio_height, 5\), studio_blink, studio_from_name, studio_to_name, studio_expression\)$/gm,
    (_line, indent: string) => `${indent}studio_visibility = float(getattr(mob, "studio_character_visibility", 1.0))\n${indent}studio_signature = (studio_index, round(studio_alpha, 4), round(studio_height, 5), studio_blink, studio_from_name, studio_to_name, studio_expression, studio_visibility)`);
  next = next.replace(/^([ \t]*)studio_from_pose.fade\(1.0 - studio_visibility\)\r?\n\1if studio_to_pose is not studio_from_pose:\r?\n[ \t]*studio_to_pose.fade\(1.0 - studio_visibility\)\r?\n/gm, '')
    .replace(/studio_from_pose\.set_opacity\(1\)/g, 'studio_from_pose.set_opacity(studio_visibility)')
    .replace(/studio_from_pose\.set_opacity\(1\.0 - studio_alpha\)/g, 'studio_from_pose.set_opacity((1.0 - studio_alpha) * studio_visibility)')
    .replace(/studio_to_pose\.set_opacity\(studio_alpha\)/g, 'studio_to_pose.set_opacity(studio_alpha * studio_visibility)')
    .replace(/(studio_(?:from|to)_pose\[4\]\.set_opacity)\((\(1\.0 if studio_from_name[^\n]+if mob\.studio_character_mouth else 0)\)/g, '$1(($2) * studio_visibility)');
  // and only understood VMobject anchors. Delegate to the runtime binding
  // method so existing projects and compound 3D edges use one implementation.
  const boundPointNames = [...next.matchAll(/^\s*# studio-annotation:id=([A-Za-z_]\w*) type=point\b[^\n]*\bparent=(?!none\b)[A-Za-z_]\w*/gm)].map((match) => match[1]);
  for (const name of boundPointNames) {
    const follower = new RegExp(`^([ \\t]*)def studio_${escapePattern(name)}_follow\\(mob\\):\\r?\\n[\\s\\S]*?^\\1${escapePattern(name)}\\.add_updater\\(studio_${escapePattern(name)}_follow\\)`, "m");
    next = next.replace(follower, (_block, indentation: string) => `${indentation}def studio_${name}_follow(mob):\n${indentation}    mob.studio_follow_edge_binding()\n${indentation}${name}.add_updater(studio_${name}_follow)`);
  }
  // Character definitions are persisted inside scene.py.  Projects created
  // before the source-image/VTracer character system therefore keep drawing
  // the old RoundedRectangle figure even after the app itself is upgraded.
  // Replace only the managed definition block; timeline action rows following
  // it remain untouched.
  let searchFrom = 0;
  while (searchFrom < next.length) {
    const markerPattern = /^[ \t]*# studio-annotation:id=([A-Za-z_]\w*) type=character\b[^\n]*\r?\n/gm;
    markerPattern.lastIndex = searchFrom;
    const markerMatch = markerPattern.exec(next);
    if (!markerMatch || markerMatch.index === undefined) break;
    const name = markerMatch[1];
    const markerLine = markerMatch[0].replace(/\r?\n$/, "");
    const indentation = /^([ \t]*)/.exec(markerLine)?.[1] || "";
    const definitionStart = markerMatch.index + markerMatch[0].length;
    const updaterEndPattern = new RegExp(`^${escapePattern(indentation)}studio_${escapePattern(name)}_update\\(${escapePattern(name)}\\)\\s*$`, "m");
    const updaterEnd = updaterEndPattern.exec(next.slice(definitionStart));
    if (!updaterEnd || updaterEnd.index === undefined) {
      searchFrom = definitionStart;
      continue;
    }
    const blockEnd = definitionStart + updaterEnd.index + updaterEnd[0].length;
    const block = next.slice(markerMatch.index, blockEnd);
    // Opening/editing an existing character must not replace its artwork.
    if (!block.includes("studio_character_rig_version = 1")) { searchFrom = blockEnd; continue; }
    if (block.includes("studio_character_rig_version = 1")) {
      if (block.includes('mob[2].become(studio_trace_pose)')) {
        // The picking contour is invisible. Swap it inside a stable container;
        // do not resize a VMobject retained by an in-flight Transform.
        const repaired = block.replace(new RegExp(`^(\\s*studio_${escapePattern(name)}_trace = )([^\\n]+)$`, 'm'), '$1Group($2)')
          .replace('mob[2].become(studio_trace_pose)', 'mob[2].set_submobjects([studio_trace_pose])')
          .replace(new RegExp(`^${escapePattern(indentation)}for studio_${escapePattern(name)}_trace_pose in studio_${escapePattern(name)}_trace_poses.values\\(\\):\\r?\\n[^\\n]*align_data_and_family[^\\n]*\\r?\\n`, 'gm'), '');
        next = next.slice(0, markerMatch.index) + repaired + next.slice(blockEnd);
        searchFrom = markerMatch.index + repaired.length;
        continue;
      }
      searchFrom = blockEnd;
      continue;
    }
    const pointMatch = new RegExp(`${escapePattern(name)}\\s*=.*?\\.move_to\\((np\\.array\\(\\[[^\\]]+\\]\\))\\)`, "s").exec(block)
      || /studio_[A-Za-z_]\w*_pose\.move_to\((np\.array\(\[[^\]]+\]\))\)/s.exec(block)
      || /studio_[A-Za-z_]\w*_display\s*=.*?\.move_to\((np\.array\(\[[^\]]+\]\))\)/s.exec(block);
    const pointCode = pointMatch?.[1] || "np.array([0, 0, 0])";
    const timeMatch = new RegExp(`studio-character-action:id=${escapePattern(name)}\\s+time=([\\d.]+)`).exec(block);
    const startTime = Math.max(0, Number(timeMatch?.[1] || 0));
    const blinkEnabled = !new RegExp(`${escapePattern(name)}\\.studio_character_blink\\s*=\\s*False`).test(block);
    const mouthEnabled = new RegExp(`${escapePattern(name)}\\.studio_character_mouth\\s*=\\s*True`).test(block);
    const expressionMatch = new RegExp(`${escapePattern(name)}\\.studio_character_expression\\s*=\\s*["'](neutral|happy|angry)["']`).exec(block);
    const expression = (expressionMatch?.[1] || "neutral") as CharacterExpressionKind;
    let definition = characterSvgDefinition(name, pointCode, startTime);
    if (!blinkEnabled) definition = definition.replace(`${name}.studio_character_blink = True`, `${name}.studio_character_blink = False`);
    if (mouthEnabled) definition = definition.replace(`${name}.studio_character_mouth = False`, `${name}.studio_character_mouth = True`);
    if (expression !== "neutral") definition = definition.replace(`${name}.studio_character_expression = "neutral"`, `${name}.studio_character_expression = ${pythonString(expression)}`);
    const replacement = `${markerLine}\n${indentation}${definition.split("\n").join(`\n${indentation}`)}`;
    next = `${next.slice(0, markerMatch.index)}${replacement}${next.slice(blockEnd)}`;
    searchFrom = markerMatch.index + replacement.length;
  }
  return ensureCharacterActionRanges(next);
}

function ensureDefaultExitBlock(source: string) {
  // Text-only object discovery cannot safely hoist helper-local objects into
  // construct. Leave helper-based scenes intact until scope-aware insertion.
  const constructIndent = /^(\s*)def construct\(/m.exec(source)?.[1].replace(/\n/g, '').length;
  if (constructIndent !== undefined && [...source.matchAll(/^([ \t]+)(?:async )?def \w+\(/gm)].some(match => match[1].length > constructIndent)) return source;
  const stripped = stripDefaultExitBlock(source);
  if (stripped !== source) return ensureDefaultExitBlock(stripped);
  const model = parseSceneModel(source);
  const exitCandidates = model.objects.filter((object) =>
    model.clips.some((clip) => clip.target === object.name && clip.role !== "exit")
    && !model.clips.some((clip) => clip.target === object.name && clip.role === "exit")
    && !new RegExp(`# studio-no-exit:${object.name}\\b`).test(source)
  );
  const exitingNames = new Set(exitCandidates.map((object) => object.name));
  // Attached points are already submobjects of their parent. Fading both the
  // parent and child concurrently animates the same family twice and can make
  // middle-frame reconstruction incomplete or hang the exact-frame renderer.
  const objects = exitCandidates.filter((object) => !object.parent || !exitingNames.has(object.parent));
  if (!objects.length) return source;
  const existingBlock = /^(\s*)# studio-default-exits:start base=([\d.]+)([\s\S]*?)^\s*# studio-default-exits:end\s*$/m.exec(source);
  if (existingBlock) {
    const lines = source.split("\n");
    const startMarker = lines.findIndex((line) => /# studio-default-exits:start/.test(line));
    const actualBase = model.clips.find((clip) => clip.managed === "exit-block")?.blockBase;
    if (startMarker >= 0 && actualBase !== undefined) {
      lines[startMarker] = lines[startMarker].replace(/base=[\d.]+/, `base=${actualBase.toFixed(2)}`);
    }
    const endMarker = lines.findIndex((line) => /# studio-default-exits:end/.test(line));
    let closingLine = endMarker - 1;
    while (closingLine >= 0 && !/^\s*\)\s*$/.test(lines[closingLine])) closingLine -= 1;
    const existingEnd = Math.max(1, ...model.clips.filter((clip) => clip.role === "exit").map((clip) => clip.spanEnd || 0));
    const rows = objects.map((object) => `${existingBlock[1]}    FadeOut(${object.name}, time_span=(${Math.max(0, existingEnd - 1).toFixed(2)}, ${existingEnd.toFixed(2)}), rate_func=smooth),  # studio-exit:${object.name}`);
    lines.splice(Math.max(0, closingLine), 0, ...rows);
    return lines.join("\n");
  }
  const callMatches = [...source.matchAll(/self\.(play|wait)\(([^\n]*)/g)];
  const playMatches = callMatches.filter((match) => match[1] === "play");
  if (!playMatches.length) return source;
  const lastPlay = callMatches.at(-1)!;
  const lastPlayLine = source.slice(0, lastPlay.index).split("\n").length;
  const openParen = source.indexOf("(", lastPlay.index!);
  let closeParen = -1;
  let depth = 0;
  let quote = "";
  let escaped = false;
  let comment = false;
  for (let index = openParen; index < source.length; index += 1) {
    const char = source[index];
    if (comment) { if (char === "\n") comment = false; continue; }
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === "'" || char === '"') { quote = char; continue; }
    if (char === "#") { comment = true; continue; }
    if (char === "(") depth += 1;
    else if (char === ")" && --depth === 0) { closeParen = index; break; }
  }
  if (closeParen < 0) return source;
  const lastPlayEndLine = source.slice(0, closeParen).split("\n").length;
  // Character actions/updaters have their own timestamps, but do not advance
  // Python's scene clock. Offset the exit from real play/wait execution time.
  const runtimeBase = findSceneCalls(source).reduce((cursor, call) => {
    const duration = call.kind === "wait" ? Number(/^\s*([\d.]+)/.exec(call.body)?.[1] || 1) : (Number(readTopLevelCallArgument(call.body, "run_time")) || 1);
    const spans = [...call.body.matchAll(/time_span\s*=\s*\([\d.]+\s*,\s*([\d.]+)\)/g)].map((match) => Number(match[1]));
    return cursor + Math.max(duration, ...spans);
  }, 0);
  const entryEnd = Math.max(runtimeBase, ...model.clips.filter((clip) => clip.role !== "exit").map((clip) => clip.start + clip.duration));
  const exitEnd = Math.max(model.duration, entryEnd + 1);
  const exitStart = Math.max(entryEnd, exitEnd - 1);
  const spanStart = exitStart - runtimeBase;
  const spanEnd = exitEnd - runtimeBase;
  const lines = source.split("\n");
  const indent = lines[lastPlayLine - 1]?.match(/^\s*/)?.[0] || "        ";
  const block = [
    `${indent}# studio-default-exits:start base=${runtimeBase.toFixed(2)}`,
    `${indent}self.play(`,
    ...objects.map((object) => `${indent}    FadeOut(${object.name}, time_span=(${spanStart.toFixed(2)}, ${spanEnd.toFixed(2)}), rate_func=smooth),  # studio-exit:${object.name}`),
    `${indent})`,
    `${indent}# studio-default-exits:end`,
  ];
  lines.splice(lastPlayEndLine, 0, ...block);
  return lines.join("\n");
}

function setFunctionSemantic(source: string, object: SceneObjectInfo, key: "amplitude" | "offset", value: number) {
  let next = source;
  (["amplitude", "offset"] as const).forEach((parameter, parameterIndex) => {
    const variable = `studio_${object.name}_${parameter}`;
    const markerPattern = new RegExp(`^\\s*${variable}\\s*=\\s*[^#\\n]+# studio-function:${object.name}:${parameter}[^\\n]*$`, "m");
    const nextValue = parameter === key ? value : object[parameter];
    const markerLine = `        ${variable} = ${nextValue.toFixed(2)}  # studio-function:${object.name}:${parameter}`;
    if (markerPattern.test(next)) next = next.replace(markerPattern, markerLine);
    else {
      const lines = next.split("\n");
      lines.splice(Math.max(0, object.line - 1 + parameterIndex), 0, markerLine);
      next = lines.join("\n");
    }
  });
  const amplitudeName = `studio_${object.name}_amplitude`;
  const offsetName = `studio_${object.name}_offset`;
  if (!next.includes(`${amplitudeName} * (`)) {
    const graphCall = new RegExp(`(${object.name}\\s*=\\s*[\\s\\S]{0,300}?get_graph\\(\\s*lambda\\s+x\\s*:\\s*)([^,\\n]+)`);
    next = next.replace(graphCall, `$1${amplitudeName} * ($2) + ${offsetName}`);
  }
  return next;
}

const CAMERA_BLOCK_PATTERN = /^\s*# studio-camera:start[\s\S]*?^\s*# studio-camera:end\s*$/m;

function parseCameraKeyframes(source: string): CameraKeyframe[] {
  const keys: CameraKeyframe[] = [];
  for (const match of source.matchAll(/^\s*# studio-camera-key id=([^\s]+) time=([\d.]+) rate_func=([^\s]+) pose=(reorient\([^\n]+\))\s*$/gm)) {
    keys.push({ id: match[1], time: Number(match[2]), rateFunc: match[3], pose: match[4] });
  }
  return keys.sort((left, right) => left.time - right.time);
}

function writeCameraAnimation(source: string, keyframes: CameraKeyframe[]) {
  const keys = [...keyframes].sort((left, right) => left.time - right.time);
  const withoutBlock = source.replace(CAMERA_BLOCK_PATTERN, "").replace(/\n{3,}/g, "\n\n");
  if (!keys.length) return withoutBlock;
  const firstCall = findSceneCalls(withoutBlock)[0];
  if (!firstCall) return withoutBlock;
  const lineStart = withoutBlock.lastIndexOf("\n", firstCall.index - 1) + 1;
  const indent = withoutBlock.slice(lineStart, firstCall.index).match(/^\s*/)?.[0] || "        ";
  const args = (pose: string) => pose.slice("reorient(".length, -1);
  const rows = [
    `${indent}# studio-camera:start`,
    ...keys.map((key) => `${indent}# studio-camera-key id=${key.id} time=${key.time.toFixed(2)} rate_func=${key.rateFunc} pose=${key.pose.replace(/\s+/g, " ")}`),
    `${indent}studio_camera_frames = []`,
  ];
  keys.forEach((key, index) => {
    rows.push(`${indent}studio_camera_pose_${index} = self.camera.frame.copy()`);
    rows.push(`${indent}studio_camera_pose_${index}.reorient(${args(key.pose)})`);
    rows.push(`${indent}studio_camera_frames.append(studio_camera_pose_${index})`);
  });
  rows.push(`${indent}def studio_camera_update(frame):`);
  rows.push(`${indent}    if getattr(self, "_studio_camera_editing", False):`);
  rows.push(`${indent}        return`);
  rows.push(`${indent}    studio_t = self.time`);
  rows.push(`${indent}    if studio_t <= ${keys[0].time.toFixed(2)}:`);
  rows.push(`${indent}        frame.interpolate(studio_camera_frames[0], studio_camera_frames[0], 0)`);
  rows.push(`${indent}        return`);
  for (let index = 1; index < keys.length; index += 1) {
    const previous = keys[index - 1];
    const key = keys[index];
    const duration = Math.max(.001, key.time - previous.time);
    rows.push(`${indent}    if studio_t < ${key.time.toFixed(2)}:`);
    rows.push(`${indent}        studio_alpha = np.clip((studio_t - ${previous.time.toFixed(2)}) / ${duration.toFixed(3)}, 0, 1)`);
    rows.push(`${indent}        frame.interpolate(studio_camera_frames[${index - 1}], studio_camera_frames[${index}], ${key.rateFunc}(studio_alpha))`);
    rows.push(`${indent}        return`);
  }
  rows.push(`${indent}    frame.interpolate(studio_camera_frames[-1], studio_camera_frames[-1], 1)`);
  rows.push(`${indent}self.camera.frame.add_updater(studio_camera_update)`);
  rows.push(`${indent}# studio-camera:end`);
  const block = `${rows.join("\n")}\n`;
  return `${withoutBlock.slice(0, lineStart)}${block}${withoutBlock.slice(lineStart)}`;
}

function App() {
  const initialLayout = useMemo(() => {
    try { return JSON.parse(localStorage.getItem("manim-studio-layout") || "{}"); }
    catch { return {}; }
  }, []) as Partial<{ sidebarWidth: number; codePanelWidth: number; timelineHeight: number; consoleHeight: number; layoutWidth:number;sidebarVisible:boolean;codeVisible:boolean;timelineVisible:boolean;consoleVisible:boolean }>;
  const [view, setView] = useState<"projects" | "studio">("projects");
  useEffect(()=>{
    const refresh=()=>void window.studioLanguage?.select().then(({language,choice})=>{
      if(document.documentElement.lang!==language){
        applyLanguage(language);
        setConfig(previous=>({...previous,language:choice}));
      }
    }).catch(console.error);
    window.addEventListener('focus',refresh);
    return ()=>window.removeEventListener('focus',refresh);
  },[]);
  const [config, setConfig] = useState<StudioConfig>(DEFAULT_CONFIG);
  useEffect(()=>{let style=document.getElementById('studio-selected-font');if(!style){style=document.createElement('style');style.id='studio-selected-font';document.head.appendChild(style)}style.textContent=config.uiFontCss || '';},[config.uiFontCss]);
  useEffect(() => { const refresh = () => { void window.studio.getConfig().then(setConfig).catch(() => {}); }; window.addEventListener('studio-runtime-ready', refresh); return () => window.removeEventListener('studio-runtime-ready', refresh); }, []);
  const { projectList, projectListReady, projectListError, refreshProjects } = useProjectList(view === "projects");
  useEffect(()=>{const imported=(event:Event)=>{void refreshProjects((event as CustomEvent).detail)};window.addEventListener("studio-imported",imported);return()=>window.removeEventListener("studio-imported",imported)},[refreshProjects]);
  const [projectSort, setProjectSort] = useState<ProjectSort>("default");
  const projectHome = useRef<HTMLElement>(null);
  const projectScroll = useRef(0);
  React.useLayoutEffect(() => {
    if (view !== "projects" || !projectHome.current) return;
    const home = projectHome.current;
    home.scrollTop = projectScroll.current;
    return () => { projectScroll.current = home.scrollTop; };
  }, [view]);
  const [projectTab, setProjectTab] = useState<ProjectTab>("active");
  const [projectFolder, setProjectFolder] = useState<string | null>(null);
  const [projectSearch, setProjectSearch] = useState("");
  const [projectBusy, setProjectBusy] = useState(false);
  const [blenderImportOpen, setBlenderImportOpen] = useState(false);
  const [projectDialog, setProjectDialog] = useState<ProjectDialogState>(null);
  const [import3b1bOpen, setImport3b1bOpen] = useState(false);
  const [runtimeDependencyStop, setRuntimeDependencyStop] = useState<ImportedDependency[] | null>(null);
  const [pendingTrash, setPendingTrash] = useState<{name:string;kind?:'folder';count?:number} | null>(null);
  const [toast, setToast] = useState<{ tone: "info" | "error" | "success"; message: string } | null>(null);
  useEffect(() => {
    const importStatus=(event:Event)=>{
      const result=(event as CustomEvent).detail;
      setProjectBusy(result.busy);
      if (result.busy || result.canceled) return;
      if (!result.ok) setToast({tone:"error",message:result.message || ui("导入失败")});
      else if (result.imported !== undefined) setToast({tone:"success",message:
        uiMessage("已导入 {count} 个项目",{count:result.imported})+" · "+uiMessage("跳过 {count} 个已有副本",{count:result.skipped})});
      else setToast({tone:"success",message:uiMessage("已导入项目“{name}”",{name:result.name})});
    };
    window.addEventListener("studio-import-status",importStatus);
    return ()=>window.removeEventListener("studio-import-status",importStatus);
  },[]);
  const [code, setCode] = useState("");
  const community = useMemo(()=>isCommunityScene(code), [code]);
  const projectNameRef = useRef(config.projectName);
  projectNameRef.current = config.projectName;
  const previewRequest = useRef(0);
  const proxySourceRef = useRef<string | null>(null);
  const activeEngineRef = useRef<{project: string; community: boolean} | null>(null);
  const [savedCode, setSavedCode] = useState("");
  const [scenes, setScenes] = useState<string[]>(["MainScene"]);
  const [sceneInsights, setSceneInsights] = useState<ThreeBlueOneBrownSceneInsight[]>([]);
  const [selectedScene, setSelectedScene] = useState("MainScene");
  const [aiQuestion,setAiQuestion]=useState<string|null>(null);
  const [aiConversation,setAiConversation]=useState<string[]>([]);
  const [connectionNotice,setConnectionNotice]=useState(true);
  const [quality, setQuality] = useState<PreviewQuality>("medium");
  const [qualityChanging,setQualityChanging] = useState(false);
  const qualityChangingRef=useRef(false);
  const [logs, setLogs] = useState<string[]>(["Manim Studio 已就绪"]);
  const [prompt, setPrompt] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiProgress, setAiProgress] = useState<AIProgress | null>(null);
  const [aiElapsed, setAiElapsed] = useState(0);
  const [proposal, setProposal] = useState<AIProposal | null>(null);
  const [diffChoices, setDiffChoices] = useState<Record<number, DiffChoice>>({});
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewMessage, setReviewMessage] = useState("");
  const [sceneRunning, setSceneRunning] = useState(false);
  const [scenePaused, setScenePaused] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [previewEmbedded, setPreviewEmbedded] = useState(false);
  const [filmActivity,setFilmActivity] = useState(false);
  const [lightRendering,setLightRendering] = useState(false);
  const [lightPending,setLightPending] = useState(false);
  const [storageWarning, setStorageWarning] = useState("");
  const [starterId,setStarterId] = useState("");
  const sampleId = useMemo(()=>sampleForSource(starterId,code),[starterId,code]);
  const [sampleOpen,setSampleOpen] = useState(false);
  const [previewMessage, setPreviewMessage] = useState("尚未运行场景");
  const [previewHostMoving, setPreviewHostMoving] = useState(false);
  const [previewMode, setPreviewMode] = useState<"timeline" | "interactive">("interactive");
  const [hybridSeeking, setHybridSeeking] = useState(false);
  const [timelineScrubbing, setTimelineScrubbing] = useState(false);
  const [proxyUrl, setProxyUrl] = useState<string | null>(null);
  const [proxyStatus, setProxyStatus] = useState("");
  const [proxyRendering, setProxyRendering] = useState(false);
  const [videoDuration, setVideoDuration] = useState(0);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [replaySession,setReplaySession]=useState(false);
  const playbackHandlerRef=useRef<()=>Promise<void>>(async()=>{});
  useEffect(()=>window.studio.onReplayRequest?.(()=>{void playbackHandlerRef.current();}),[]);
  const [exactFrameUrl, setExactFrameUrl] = useState<string | null>(null);
  const [, setExactFrameBackUrl] = useState<string | null>(null);
  const [exactFrameStatus, setExactFrameStatus] = useState("等待 ManimGL 精确帧");
  const [exactFrameRendering, setExactFrameRendering] = useState(false);
  const [exactFrameMs, setExactFrameMs] = useState(0);
  const [exactFrameMode, setExactFrameMode] = useState<"draft" | "exact">("exact");
  const [lastFrame, setLastFrame] = useState<string | null>(null);
  const [exportProgress, setExportProgress] = useState<({ active: boolean } & ExportRecord) | null>(null);
  const [exportHistory, setExportHistory] = useState<ExportRecord[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [assistantSettings, setAssistantSettings] = useState(false);
  function openAssistantSettings() { setAssistantSettings(true); setSettingsOpen(true); }
  const [hintsOpen, setHintsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [shortcuts, setShortcuts] = useState<Record<StudioCommandId, string>>(() => {
    const defaults = Object.fromEntries(STUDIO_COMMANDS.map((item) => [item.id, item.defaultKey])) as Record<StudioCommandId, string>;
    try { return { ...defaults, ...JSON.parse(localStorage.getItem(SHORTCUT_STORAGE_KEY) || "{}") }; }
    catch { return defaults; }
  });
  const [exportResult, setExportResult] = useState<ExportRecord | null>(null);
  const lastExportOptions = useRef<StudioExportOptions>(DEFAULT_EXPORT_OPTIONS);
  const exportStarting = useRef(false);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const dockRef=useRef<DockHandle>(null);
  // Opening a CE project from a cold start may mount the dock well after
  // the project data arrives. Wait for the portal host, not a fixed delay.
  React.useLayoutEffect(() => {
    if (view === "studio" && community) dockRef.current?.open("exports");
  }, [view, config.projectName, community]);
  const [dockPreviewVisible,setDockPreviewVisible]=useState(true);
  useEffect(()=>{if(proposal)dockRef.current?.open('code');},[proposal]);
  const [sidebarView, setSidebarView] = useState<"explorer" | "ai" | "exports">("ai");
  const [previewFocus, setPreviewFocus] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(true);
  const [timelineMenu, setTimelineMenu] = useState<TimelineMenuState>(null);
  const [animationCatalogOpen, setAnimationCatalogOpen] = useState(false);
  const [animationCatalog, setAnimationCatalog] = useState<Array<{ name: string; module: string }>>([]);
  const [apiCatalog, setApiCatalog] = useState<ApiCatalogItem[]>([]);
  const [configDoc, setConfigDoc] = useState<ConfigDocState>(null);
  const [annotationPalette, setAnnotationPalette] = useState<AnnotationPaletteState>(null);
  const [creationGhost, setCreationGhost] = useState<CreationGhost>(null);
  const [workPlane, setWorkPlane] = useState<WorkPlane>("xy");
  const [selectedObjectName, setSelectedObjectName] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [cameraKeyframes, setCameraKeyframes] = useState<CameraKeyframe[]>([]);
  const [objectKeyframes, setObjectKeyframes] = useState<Record<string, ObjectTransformKeyframe[]>>({});
  const [interactionMode, setInteractionModeState] = useState<InteractionMode>("view");
  const [sidebarWidth, setSidebarWidth] = useState(initialLayout.sidebarWidth || 250);
  const [codePanelWidth, setCodePanelWidth] = useState(initialLayout.codePanelWidth || 500);
  const [timelineHeight, setTimelineHeight] = useState(initialLayout.timelineHeight || 280);
  const [consoleHeight, setConsoleHeight] = useState(initialLayout.consoleHeight || 150);
  const [sidebarVisible,setSidebarVisible]=useState(initialLayout.sidebarVisible??true);
  const [codeVisible,setCodeVisible]=useState(initialLayout.codeVisible??true);
  const [timelineVisible,setTimelineVisible]=useState(initialLayout.timelineVisible??true);
  const [consoleVisible,setConsoleVisible]=useState(initialLayout.consoleVisible??true);
  const [layoutDragging,setLayoutDragging]=useState(false);
  const [layoutWidth,setLayoutWidth]=useState(initialLayout.layoutWidth||window.innerWidth);
  const [codeFontSize,setCodeFontSize]=useState(()=>Number(localStorage.getItem('manim-code-font-size'))||14);
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
  const consoleRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<any>(null);
  const codeHighlightRef = useRef<any>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const lastViewportPointerRef = useRef<AnnotationRequest>({ world: [0, 0, 0], fixed: [0, 0, 0], target: null, targetType: null });
  const proxyVideoRef = useRef<HTMLVideoElement>(null);
  const playheadRef = useRef(0);
  const previewModeRef = useRef<"timeline" | "interactive">("interactive");
  const sceneRunningRef = useRef(false);
  const scenePausedRef = useRef(false);
  const timelineDurationRef = useRef(0);
  const videoPlayingRef = useRef(false);
  const exactFrameUrlRef = useRef<string | null>(null);
  const pendingProxyPlaybackRef = useRef(false);
  const proxyPlaybackRequestRef = useRef(0);
  const latestExactRequestRef = useRef(0);
  const liveTimeFloorRef = useRef(0);
  const liveSeekPendingRef = useRef(false);
  const liveSeekRequestRef = useRef(0);
  const liveSeekTargetRef = useRef<{ requestId: number; time: number } | null>(null);
  const liveSeekDesiredPausedRef = useRef(true);
  const timelineDragActiveRef = useRef(false);
  const scrubPausedIntentRef = useRef<boolean | null>(null);
  const scrubPreviewTimeRef = useRef(0);
  const playPauseBusyRef = useRef(false);
  const liveTransformUndoDepthRef = useRef(0);
  const scrubPreviewTimerRef = useRef<number | null>(null);
  const settledPreviewTimerRef = useRef<number | null>(null);
  const timelineEditRequestRef = useRef(0);
  const appUndoRef = useRef<StudioSnapshot[]>([]);
  const appRedoRef = useRef<StudioSnapshot[]>([]);
  const codeRef = useRef("");
  const liveSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const cameraKeyframesRef = useRef<CameraKeyframe[]>([]);
  const objectKeyframesRef = useRef<Record<string, ObjectTransformKeyframe[]>>({});
  const baseTransformsRef = useRef<Record<string, number[]>>({});
  const selectedObjectNameRef = useRef<string | null>(null);
  const selectedSceneRef = useRef("MainScene");
  const selectedSceneButtonRef = useRef<HTMLButtonElement | null>(null);
  const qualityRef = useRef<PreviewQuality>("medium");
  const workPlaneRef = useRef<WorkPlane>("xy");

  useEffect(() => {
    localStorage.setItem("manim-studio-layout", JSON.stringify({ sidebarWidth, codePanelWidth, timelineHeight, consoleHeight, layoutWidth,sidebarVisible,codeVisible,timelineVisible,consoleVisible }));
  }, [sidebarWidth, codePanelWidth, timelineHeight, consoleHeight,layoutWidth,sidebarVisible,codeVisible,timelineVisible,consoleVisible]);

  useEffect(() => {
    const updateWindowWidth = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", updateWindowWidth);
    return () => window.removeEventListener("resize", updateWindowWidth);
  }, []);

  useEffect(() => {
    localStorage.setItem(SHORTCUT_STORAGE_KEY, JSON.stringify(shortcuts));
    const interactionShortcuts = {
      view: shortcuts.toolView,
      select: shortcuts.toolSelect,
      move: shortcuts.toolMove,
      rotate: shortcuts.toolRotate,
      scale: shortcuts.toolScale,
    };
    void window.studio.setInteractionShortcuts(interactionShortcuts);
  }, [shortcuts]);

  const diffHunks = useMemo(
    () => proposal ? buildDiffHunks(proposal.baseContent, proposal.proposedContent) : [],
    [proposal],
  );
  useEffect(()=>{setAiQuestion(null);setAiConversation([]);},[config.projectName]);
  useEffect(()=>{setConnectionNotice(true);if(!config.runtimeReady)return;const timer=setTimeout(()=>setConnectionNotice(false),3000);return()=>clearTimeout(timer);},[config.runtimeReady]);
  const parsedSceneModel = useMemo(() => parseSceneModel(code, selectedScene), [code, selectedScene]);
  const [observedDuration, setObservedDuration] = useState(0);
  const [analyzedDuration, setAnalyzedDuration] = useState<{source:string;scene:string;value:number|null;objects?:Array<{name:string;type:string;line:number;label?:string;description?:string}>;appearances?:Record<string,number>} | null>(null);
  useEffect(() => {
    let canceled=false;
    const timer=window.setTimeout(()=>{void window.studio.getSceneDuration?.(code,selectedScene).then(result=>{
      if (!canceled) setAnalyzedDuration({source:code,scene:selectedScene,value:result.duration,appearances:result.appearances,objects:result.objects});
    }).catch(()=>{});},100);
    return ()=>{canceled=true;window.clearTimeout(timer);};
  },[code,selectedScene]);
  useEffect(() => { setObservedDuration(0); }, [code, selectedScene, config.projectName]);
  const sceneModel = useMemo(() => {
    if(analyzedDuration?.source!==code || analyzedDuration.scene!==selectedScene || !analyzedDuration.objects) return parsedSceneModel;
    const objects=analyzedDuration.objects.map(item=>({...{x:0,y:0,amplitude:1,offset:0,codeControlled:true},...parsedSceneModel.objects.find(o=>o.name===item.name),...item}));
    return {...parsedSceneModel,objects};
  },[parsedSceneModel,analyzedDuration,code,selectedScene]);
  const [objectQuery,setObjectQuery]=useState('');
  const [objectRename,setObjectRename]=useState<{name:string;value:string}|null>(null);
  useEffect(()=>{setObjectQuery('');setObjectRename(null);},[config.projectName,selectedScene]);
  function objectTitle(object:SceneObjectInfo){return object.label || object.ggbSourceLabel || sceneObjectLabel(object.name,object.type);}
  async function renameObjectLabel(object:SceneObjectInfo,value:string){
    const label=value.replace(/[\r\n]/g,' ').trim().slice(0,100);
    setObjectRename(null);
    const lines=codeRef.current.split('\n');
    const scope=sceneScopedSource(codeRef.current,selectedSceneRef.current).split('\n');
    const marker='# studio-name:'+object.name+' ';
    const storedLabel=label+(object.description?" | "+object.description:"");
    const index=scope.findIndex(line=>line.trimStart().startsWith(marker));
    if(index>=0){if(label)lines[index]=lines[index].match(/^\s*/)![0]+marker+storedLabel;else lines.splice(index,1);}
    else if(label){const at=Math.max(0,object.line-1);lines.splice(at,0,(lines[at].match(/^\s*/)![0])+marker+label);}
    const next=lines.join('\n');if(next===codeRef.current)return;
    pushAppSnapshot();codeRef.current=next;setCode(next);
    const saved=await window.studio.saveScene(next);
    if(saved.ok){setSavedCode(saved.content||next);}else setToast({tone:'error',message:saved.message});
  }
  const timelineDuration = Math.max(analyzedDuration?.source===code && analyzedDuration.scene===selectedScene && analyzedDuration.value!==null ? analyzedDuration.value : Number.isFinite(sceneModel.duration) ? sceneModel.duration : 5, observedDuration, ...cameraKeyframes.map((key) => key.time + .25), ...Object.values(objectKeyframes).flat().map((key) => key.time + .25));
  playheadRef.current = playhead;
  codeRef.current = code;
  cameraKeyframesRef.current = cameraKeyframes;
  objectKeyframesRef.current = objectKeyframes;
  selectedObjectNameRef.current = selectedObjectName;
  selectedSceneRef.current = selectedScene;

  useEffect(() => {
    if (sidebarView !== "explorer") return;
    window.requestAnimationFrame(() => selectedSceneButtonRef.current?.scrollIntoView({ block: "nearest" }));
  }, [selectedScene, sidebarView]);
  qualityRef.current = quality;
  workPlaneRef.current = workPlane;
  previewModeRef.current = previewMode;
  sceneRunningRef.current = sceneRunning;
  scenePausedRef.current = scenePaused;
  timelineDurationRef.current = timelineDuration;
  videoPlayingRef.current = videoPlaying;
  const selectedObject = sceneModel.objects.find((object) => object.name === selectedObjectName) || null;
  const selectedCubeSize = selectedObject?.type === "Cube" ? readCubeSize(sceneScopedSource(code, selectedScene), selectedObject.name) : null;
  useEffect(() => {
    if (typeof window.studio.onFloatingMenuAction !== "function") return;
    return window.studio.onFloatingMenuAction((payload) => {
      const target = String(payload.target || "");
      if (!target || !new RegExp(`# studio-annotation:id=${escapePattern(target)} type=character\\b`).test(codeRef.current)) return;
      if (payload.action === "character-blink") {
        const next = setCharacterBlink(codeRef.current, target, payload.enabled !== false);
        if (next !== codeRef.current) void commitTimelineEdit(next, playheadRef.current, payload.enabled === false ? "已关闭角色自动眨眼" : "已开启角色自动眨眼");
        return;
      }
      if (payload.action === "character-mouth") {
        const next = setCharacterMouth(codeRef.current, target, payload.enabled === true);
        if (next !== codeRef.current) void commitTimelineEdit(next, playheadRef.current, payload.enabled === true ? "已显示角色小嘴" : "已隐藏角色小嘴");
        return;
      }
      if (payload.action === "character-expression") {
        const expression = String(payload.expression || "neutral") as CharacterExpressionKind;
        if (!["neutral", "happy", "angry"].includes(expression)) return;
        const time = Math.max(0, payload.time ?? playheadRef.current);
        const next = setCharacterExpression(codeRef.current, target, expression, time);
        const label = expression === "happy" ? "开心" : expression === "angry" ? "愤怒" : "自然";
        if (next !== codeRef.current) void commitTimelineEdit(next, time, `${time.toFixed(2)} 秒起角色表情为${label}`);
        return;
      }
      if (payload.action !== "character-action") return;
      const action = String(payload.characterAction || "neutral") as CharacterActionKind;
      const valid: CharacterActionKind[] = ["neutral", "think", "look", "point", "explain", "surprise", "dry", "speak", "hide_bubble"];
      if (!valid.includes(action)) return;
      if (action === "look" || action === "point") {
        void window.studio.beginCharacterTarget({ character: target, action, time: payload.time ?? playheadRef.current }).then((result) => setToast({ tone: result.ok ? "info" : "error", message: result.message }));
        return;
      }
      const targetObject = selectedObjectNameRef.current && selectedObjectNameRef.current !== target ? selectedObjectNameRef.current : "";
      const next = applyCharacterAction(codeRef.current, target, action, payload.time ?? playheadRef.current, targetObject, null, String(payload.text || ""));
      if (next !== codeRef.current) void commitTimelineEdit(next, payload.time ?? playheadRef.current, action === "speak" ? "角色气泡已添加到时间线" : action === "hide_bubble" ? "角色气泡已在当前时间结束" : "角色动作已添加到时间线");
    });
  }, []);
  useEffect(() => {
    if (typeof window.studio.onCharacterTarget !== "function") return;
    return window.studio.onCharacterTarget((payload) => {
      if (payload.canceled) {
        setToast({ tone: "info", message: "已取消选择角色目标" });
        return;
      }
      const next = applyCharacterAction(codeRef.current, payload.character, payload.action, payload.time, String(payload.target || ""), payload.point, "");
      if (next !== codeRef.current) void commitTimelineEdit(next, payload.time, payload.action === "point" ? "角色已从当前时间指向目标" : "角色已从当前时间看向目标");
    });
  }, []);
  function persistLiveMutation(next: string, successMessage: string) {
    next = migrateManagedSceneSource(next);
    codeRef.current = next;
    setCode(next);
    const operation = liveSaveQueueRef.current.then(async () => {
      const saved = await window.studio.saveScene(next);
      if (!saved.ok) {
        setToast({ tone: "error", message: saved.message });
        return;
      }
      const normalized = saved.content || next;
      if (codeRef.current === next) {
        codeRef.current = normalized;
        setCode(normalized);
        setSavedCode(normalized);
        setToast({ tone: "success", message: successMessage });
      }
    });
    liveSaveQueueRef.current = operation.catch(() => undefined);
    return operation;
  }
  const responsivePanelWidths = useMemo(() => {
    const available=Math.max(180,windowWidth-58);
    const scale=available/Math.max(180,layoutWidth-58);
    let sidebar=sidebarVisible?Math.max(90,sidebarWidth*scale):0;
    let editor=codeVisible?Math.max(140,codePanelWidth*scale):0;
    const limit=Math.max(0,available-140);
    if(sidebar+editor>limit){const ratio=limit/(sidebar+editor);sidebar*=ratio;editor*=ratio;}
    return {sidebar:Math.round(sidebar),editor:Math.round(editor)};
  },[windowWidth,layoutWidth,sidebarWidth,codePanelWidth,sidebarVisible,codeVisible]);

  function currentSnapshot(): StudioSnapshot {
    return { code: codeRef.current, cameraKeyframes: cameraKeyframesRef.current.map((key) => ({ ...key })), objectKeyframes: structuredClone(objectKeyframesRef.current), baseTransforms: structuredClone(baseTransformsRef.current), playhead: playheadRef.current, selectedObjectName: selectedObjectNameRef.current };
  }

  function pushAppSnapshot(provided?: StudioSnapshot) {
    const snapshot = provided || currentSnapshot();
    const previous = appUndoRef.current.at(-1);
    if (!previous || previous.code !== snapshot.code || JSON.stringify(previous.cameraKeyframes) !== JSON.stringify(snapshot.cameraKeyframes) || JSON.stringify(previous.objectKeyframes) !== JSON.stringify(snapshot.objectKeyframes) || JSON.stringify(previous.baseTransforms) !== JSON.stringify(snapshot.baseTransforms) || previous.playhead !== snapshot.playhead) {
      appUndoRef.current.push(snapshot);
      appUndoRef.current = appUndoRef.current.slice(-100);
    }
    appRedoRef.current = [];
  }

  function setCodeWithHistory(next: string) {
    if (next === codeRef.current) return false;
    pushAppSnapshot();
    setCode(next);
    return true;
  }

  async function restoreSnapshot(snapshot: StudioSnapshot) {
    ++timelineEditRequestRef.current;
    codeRef.current = snapshot.code;
    selectedObjectNameRef.current = snapshot.selectedObjectName || null;
    setSelectedObjectName(snapshot.selectedObjectName || null);
    setCode(snapshot.code);
    setCameraKeyframes(snapshot.cameraKeyframes);
    setObjectKeyframes(snapshot.objectKeyframes || {});
    baseTransformsRef.current = structuredClone(snapshot.baseTransforms || {});
    await window.studio.saveObjectKeyframes({ version: 1, objects: snapshot.objectKeyframes || {} });
    await window.studio.saveBaseTransforms({ version: 1, objects: snapshot.baseTransforms || {} });
    setPlayhead(snapshot.playhead);
    const previewLive = !isCommunityScene(snapshot.code) && !storageWarning;
    setHybridSeeking(previewLive);
    if (previewLive) window.studio.seekExactFrame(selectedScene, snapshot.playhead, snapshot.code);
    const saved = await window.studio.saveScene(snapshot.code);
    if (!saved.ok) {
      setHybridSeeking(false);
      return setToast({ tone: "error", message: saved.message });
    }
    setSavedCode(saved.content || snapshot.code);
    if (!previewLive) return;
    const live = sceneRunning
      ? await window.studio.seekLiveScene(snapshot.playhead, { sceneName: selectedScene, quality, startPaused: true, timelineDuration: timelineDurationRef.current })
      : await window.studio.runScene({ sceneName: selectedScene, quality, startTime: snapshot.playhead, startPaused: true, timelineDuration: timelineDurationRef.current });
    if (!live.ok) setHybridSeeking(false);
  }

  async function undoUnified(editorFocused = false) {
    if (editorFocused && editorRef.current) {
      editorRef.current.trigger("manim-studio", "undo", null);
      return;
    }
    const snapshot = appUndoRef.current.pop();
    if (snapshot) {
      appRedoRef.current.push(currentSnapshot());
      void restoreSnapshot(snapshot);
      setToast({ tone: "info", message: "已撤销上一步操作" });
      return;
    }
    if (liveTransformUndoDepthRef.current > 0) {
      const result = await window.studio.undoLiveTransform();
      if (result.ok) {
        setToast({ tone: "info", message: "已撤销上一次视口变换" });
        return;
      }
      liveTransformUndoDepthRef.current = 0;
    }
    await undo();
  }

  async function redoUnified(editorFocused = false) {
    if (editorFocused && editorRef.current) {
      editorRef.current.trigger("manim-studio", "redo", null);
      return;
    }
    const snapshot = appRedoRef.current.pop();
    if (snapshot) {
      appUndoRef.current.push(currentSnapshot());
      void restoreSnapshot(snapshot);
      setToast({ tone: "info", message: "已重做上一步操作" });
      return;
    }
    const result = await window.studio.redoLiveTransform();
    setToast({ tone: result.ok ? "info" : "error", message: result.message || "没有可以重做的操作" });
  }

  function revealCode(line: number, target?: string) {
    dockRef.current?.open('code');
    const editor = editorRef.current;
    const model = editor?.getModel?.();
    if (!editor || !model) return;
    const safeLine = Math.max(1, Math.min(model.getLineCount(), line));
    const text = model.getLineContent(safeLine);
    const targetStart = target ? text.indexOf(target) : -1;
    const startColumn = targetStart >= 0 ? targetStart + 1 : 1;
    const endColumn = targetStart >= 0 ? startColumn + target!.length : model.getLineMaxColumn(safeLine);
    editor.revealLineInCenter(safeLine, 0);
    editor.setSelection({ startLineNumber: safeLine, startColumn, endLineNumber: safeLine, endColumn });
    codeHighlightRef.current?.set?.([
      { range: { startLineNumber: safeLine, startColumn: 1, endLineNumber: safeLine, endColumn: model.getLineMaxColumn(safeLine) }, options: { isWholeLine: true, className: "timeline-code-highlight" } },
      { range: { startLineNumber: safeLine, startColumn, endLineNumber: safeLine, endColumn }, options: { inlineClassName: "timeline-code-highlight-inline" } },
    ]);
  }

  async function selectAndRevealObject(object: SceneObjectInfo) {
    setSelectedObjectName(object.name);
    if(objectQuery && ![objectTitle(object),object.description,object.name,object.type,sceneTypeLabel(object.type)].join(" ").toLowerCase().includes(objectQuery.trim().toLowerCase()))setObjectQuery("");
    requestAnimationFrame(()=>document.querySelector<HTMLElement>(`.object-section [data-object-name="${object.name}"]`)?.scrollIntoView({block:"nearest"}));
    revealCode(object.line, object.name);
    if (community || (storageWarning && !sceneRunning)) return;
    const current = await window.studio.focusObject(object.name,playhead,true);
    if(selectedObjectNameRef.current!==object.name)return;
    if(current.visible===true)return;
    if(current.visible===undefined){setToast({tone:'error',message:current.message||'暂时无法读取对象状态'});return;}
    const entry=sceneModel.clips.filter(c=>c.target===object.name && c.role==='enter').sort((a,b)=>a.start-b.start)[0];
    const known=analyzedDuration?.source===code && analyzedDuration.scene===selectedScene ? analyzedDuration.appearances?.[object.name] : undefined;
    const time=known ?? (entry ? entry.start+Math.min(.5,entry.duration*.5) : playhead);
    scrubPausedIntentRef.current=true;
    await seekTimeline(time);
    if(selectedObjectNameRef.current===object.name)await window.studio.focusObject(object.name,time);
  }

  async function startProxyPlayback() {
    const video = proxyVideoRef.current;
    if (!video) return;
    const requestId = ++proxyPlaybackRequestRef.current;
    const waitFor = (eventName: "loadedmetadata" | "seeked") => new Promise<void>((resolve) => {
      let timeout = 0;
      const done = () => { window.clearTimeout(timeout); video.removeEventListener(eventName, done); resolve(); };
      video.addEventListener(eventName, done, { once: true });
      timeout = window.setTimeout(done, 3000);
    });
    video.pause();
    if (video.readyState < 1 || !Number.isFinite(video.duration)) await waitFor("loadedmetadata");
    if (requestId !== proxyPlaybackRequestRef.current) return;
    const mediaDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : timelineDuration;
    const timelineStart = playheadRef.current >= timelineDuration - .02 ? 0 : playheadRef.current;
    const mediaStart = Math.max(0, Math.min(mediaDuration - .01, timelineStart));
    if (Math.abs(video.currentTime - mediaStart) > .025) {
      const seeked = waitFor("seeked");
      video.currentTime = mediaStart;
      await seeked;
    }
    if (requestId !== proxyPlaybackRequestRef.current) return;
    await video.play();
    if (requestId === proxyPlaybackRequestRef.current) setVideoPlaying(true);
  }

  function beginHorizontalResize(event: React.PointerEvent, panel: "sidebar" | "code") {
    event.preventDefault();
    const originX = event.clientX;
    setLayoutDragging(true);
    setSidebarWidth(responsivePanelWidths.sidebar);setCodePanelWidth(responsivePanelWidths.editor);setLayoutWidth(window.innerWidth);
    const start = panel === "sidebar" ? responsivePanelWidths.sidebar : responsivePanelWidths.editor;
    const move = (pointerEvent: PointerEvent) => {
      const next = start + pointerEvent.clientX - originX;
      if(panel==='sidebar'){setSidebarVisible(next>55);setSidebarWidth(Math.max(90,Math.min(window.innerWidth*.6,next)));}
      else {setCodeVisible(next>70);setCodePanelWidth(Math.max(140,Math.min(window.innerWidth-responsivePanelWidths.sidebar-200,next)));}
    };
    const finish = () => { setLayoutDragging(false);window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", finish); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish, { once: true });
  }

  function beginVerticalResize(event: React.PointerEvent, panel: "timeline" | "console") {
    event.preventDefault();
    setLayoutDragging(true);
    const originY = event.clientY;
    const start = panel === "timeline" ? timelineHeight : consoleHeight;
    const move = (pointerEvent: PointerEvent) => {
      const next = start + originY - pointerEvent.clientY;
      if(panel==='timeline'){setTimelineVisible(next>45);setTimelineHeight(Math.max(80,Math.min(window.innerHeight*.7,next)));}
      else {setConsoleVisible(next>35);setConsoleHeight(Math.max(65,Math.min(window.innerHeight*.6,next)));}
    };
    const finish = () => { setLayoutDragging(false);window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", finish); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish, { once: true });
  }


  const positionEditRef=useRef<any>(null);
  const [positionDraft,setPositionDraft]=useState<{target:string;x:number;y:number}|null>(null);
  const positionFrameRef=useRef(0);
  function positionPayload(edit:any){return {target:edit.target,gesture:edit.gesture,x:edit.x,y:edit.y,originX:edit.originX,originY:edit.originY};}
  function beginPositionEdit(){
    if(positionEditRef.current||!selectedObject||selectedObject.codeControlled)return;
    const edit={target:selectedObject.name,source:codeRef.current,originX:selectedObject.x,originY:selectedObject.y,x:selectedObject.x,y:selectedObject.y,gesture:crypto.randomUUID(),ready:Promise.resolve(false)};
    positionEditRef.current=edit;
    edit.ready=(async()=>{
      const plan=await window.studio.planObjectPosition({source:edit.source,target:edit.target,scene:selectedSceneRef.current,x:edit.originX,y:edit.originY});
      if(!plan.ok||!plan.source)throw Error(plan.message||"无法安全修改坐标");
      if(!sceneRunningRef.current){
        if(codeRef.current!==edit.source)throw Error("代码已变化，请重新拖动");
        const saved=await window.studio.saveScene(edit.source);if(!saved.ok)throw Error(saved.message);
        edit.source=saved.content||edit.source;codeRef.current=edit.source;setCode(edit.source);setSavedCode(edit.source);
        const started=await window.studio.runScene({sceneName:selectedSceneRef.current,quality:qualityRef.current,startTime:playheadRef.current,startPaused:true,timelineDuration:timelineDurationRef.current});
        if(!started.ok)throw Error(started.message);sceneRunningRef.current=true;
      }
      const paused=await window.studio.setPaused(true);if(!paused.ok)throw Error(paused.message);
      const captured=await window.studio.captureObjectTransform(edit.target);if(!captured.ok)throw Error(captured.message);
      setReplaySession(false);proxyVideoRef.current?.pause();setVideoPlaying(false);setHybridSeeking(false);setScenePaused(true);return true;
    })().catch(error=>{setToast({tone:'error',message:error.message});return false});
  }
  function moveSelectedObject(x:number,y:number){
    if(!Number.isFinite(x)||!Number.isFinite(y))return;beginPositionEdit();const edit=positionEditRef.current;if(!edit)return;
    edit.x=x;edit.y=y;setPositionDraft({target:edit.target,x,y});cancelAnimationFrame(positionFrameRef.current);
    positionFrameRef.current=requestAnimationFrame(()=>{void edit.ready.then((ready:boolean)=>{if(ready&&positionEditRef.current===edit)void window.studio.previewObjectPosition(positionPayload(edit));});});
  }
  async function finishPositionEdit(cancel=false){
    const edit=positionEditRef.current;if(!edit||edit.finishing)return;edit.finishing=true;cancelAnimationFrame(positionFrameRef.current);
    if(!await edit.ready){positionEditRef.current=null;setPositionDraft(null);return;}
    const rollback=()=>window.studio.previewObjectPosition({...positionPayload(edit),x:edit.originX,y:edit.originY});
    try{
      if(cancel){await rollback();return;}
      if(codeRef.current!==edit.source)throw Error("代码已变化，坐标修改未保存，请重新拖动");
      const plan=await window.studio.planObjectPosition({source:edit.source,target:edit.target,scene:selectedSceneRef.current,x:edit.x,y:edit.y});
      if(!plan.ok||!plan.source)throw Error(plan.message||"坐标修改检查失败");
      if(codeRef.current!==edit.source)throw Error("代码已变化，坐标修改未保存");
      const preview=await window.studio.previewObjectPosition(positionPayload(edit));if(!preview.ok)throw Error(preview.message);
      pushAppSnapshot();const saved=await window.studio.saveScene(plan.source);if(!saved.ok)throw Error(saved.message);
      codeRef.current=saved.content||plan.source;setCode(codeRef.current);setSavedCode(codeRef.current);
    }catch(error){await rollback();setToast({tone:'error',message:error instanceof Error?error.message:String(error)});}
    finally{positionEditRef.current=null;setPositionDraft(null);}
  }

  const localRunRef=useRef<()=>void>(()=>{});
  const [localRunning,setLocalRunning]=useState(false);
  const localSessionRef=useRef(false);
  function requireManimGL() {
    if (!isCommunityScene(codeRef.current)) return true;
    setToast({tone:"info",message:ui("此工具只适用于 ManimGL 工程。")});
    return false;
  }
  async function runSelectedAnimation(){
    if (!requireManimGL()) return;
    if(localRunning||proposal)return;
    const editor=editorRef.current, selection=editor?.getSelection();
    if(!editor||!selection||selection.isEmpty())return setToast({tone:'error',message:'请选中完整的 self.play / self.wait 动画语句'});
    const source=codeRef.current;
    localSessionRef.current=true;setLocalRunning(true);proxyVideoRef.current?.pause();setReplaySession(false);setVideoPlaying(false);setHybridSeeking(false);
    try{
      const result=await window.studio.workbenchExecute({action:'block',source,scene:selectedSceneRef.current,quality:qualityRef.current,start:selection.startLineNumber,end:selection.endColumn===1?selection.endLineNumber-1:selection.endLineNumber});
      if(!result.ok)throw Error(result.message);
      localSessionRef.current=true;
    }catch(error){setToast({tone:'error',message:error instanceof Error?error.message:String(error)});}
    finally{setLocalRunning(false);}
  }
  localRunRef.current=()=>void runSelectedAnimation();
  async function startParameterEditing(){
    if(localSessionRef.current){await window.studio.stopScene();localSessionRef.current=false;sceneRunningRef.current=false;}
    if(!sceneRunningRef.current){
      const saved=await window.studio.saveScene(codeRef.current);if(!saved.ok)throw Error(saved.message);setSavedCode(saved.content||codeRef.current);
      const result=await window.studio.runScene({sceneName:selectedSceneRef.current,quality:qualityRef.current,startTime:playheadRef.current,startPaused:true,timelineDuration:timelineDurationRef.current});if(!result.ok)throw Error(result.message);
      sceneRunningRef.current=true;
      // Capture requests are served only once construction reaches the live frame.
      const ready=await window.studio.captureCamera();if(!ready.ok)throw Error(ready.message);
    }
    const paused=await window.studio.setPaused(true);if(!paused.ok)throw Error(paused.message);
    proxyVideoRef.current?.pause();setVideoPlaying(false);setReplaySession(false);setHybridSeeking(false);
  }
  async function commitParameter(before:string,after:string){
    if(codeRef.current!==before)throw Error('代码已变化，参数修改未保存');
    pushAppSnapshot();const saved=await window.studio.saveScene(after);if(!saved.ok)throw Error(saved.message);
    codeRef.current=saved.content||after;setCode(codeRef.current);setSavedCode(codeRef.current);
  }

  function changeFunctionParameter(key: "amplitude" | "offset", value: number) {
    if (!selectedObject || selectedObject.type !== "FunctionGraph") return;
    setCode((current) => setFunctionSemantic(current, selectedObject, key, value));
  }

  async function recordCameraKeyframe() {
    if (!requireManimGL()) return;
    const result = await window.studio.captureCamera();
    if (!result.ok || !result.pose) return setToast({ tone: "error", message: result.message });
    pushAppSnapshot();
    const time = playheadRef.current;
    const existing = cameraKeyframesRef.current.find((key) => Math.abs(key.time - time) <= .04);
    const next = [...cameraKeyframesRef.current.filter((key) => key !== existing), { id: existing?.id || `camera-${Date.now()}`, time, pose: result.pose.replace(/\s+/g, " "), rateFunc: existing?.rateFunc || "smooth" }].sort((left, right) => left.time - right.time);
    await persistCameraTrack(next, uiMessage("已记录 {time} 秒的摄影机关键帧；可以继续拖动到下一个机位",{time:time.toFixed(1)}));
  }

  async function recordObjectKeyframe() {
    if (!requireManimGL()) return;
    if (selectedObjectNameRef.current === "摄像机") return recordCameraKeyframe();
    const result = await window.studio.captureObjectTransform(selectedObjectNameRef.current || undefined);
    if (!result.ok || !result.name || !Array.isArray(result.matrix) || result.matrix.length !== 16) {
      return setToast({ tone: "error", message: result.message || "请先在实时画面中选中对象。" });
    }
    pushAppSnapshot();
    const target = result.name;
    const current = objectKeyframesRef.current[target] || [];
    const existing = current.find((key) => Math.abs(key.time - playheadRef.current) <= .04);
    const key: ObjectTransformKeyframe = {
      id: existing?.id || `${target}-${Date.now()}`,
      time: playheadRef.current,
      matrix: result.matrix.map(Number),
      rateFunc: existing?.rateFunc || "smooth",
      motionPath: existing?.motionPath || "linear",
      edgeDirection: existing?.edgeDirection || "shortest",
      transition: existing?.transition || "smooth",
      edgeBinding: result.edgeBinding || existing?.edgeBinding,
    };
    const nextKeys = [...current.filter((item) => item !== existing), key].sort((left, right) => left.time - right.time);
    const next = { ...objectKeyframesRef.current, [target]: nextKeys };
    setSelectedObjectName(target);
    setObjectKeyframes(next);
    const saved = await window.studio.saveObjectKeyframes({ version: 1, objects: next });
    if (!saved.ok) return setToast({ tone: "error", message: saved.message });
    const time = playheadRef.current;
    setToast({ tone: "success", message: uiMessage("已在 {time} 秒为 {name} 插入全部变换关键帧",{time:time.toFixed(2),name:target}) });
  }

  async function persistObjectKeyframes(next: Record<string, ObjectTransformKeyframe[]>, _targetTime: number, message: string) {
    // Event handlers and an open segment menu must see the new option before
    // React's next render. Otherwise the button stays on the old path until a
    // later playback update happens to refresh the menu.
    objectKeyframesRef.current = next;
    setObjectKeyframes(next);
    const saved = await window.studio.saveObjectKeyframes({ version: 1, objects: next });
    if (!saved.ok) return setToast({ tone: "error", message: saved.message });
    setToast({ tone: "success", message });
  }

  function moveObjectKeyframe(target: string, id: string, time: number) {
    pushAppSnapshot();
    const next = { ...objectKeyframesRef.current, [target]: (objectKeyframesRef.current[target] || []).map((key) => key.id === id ? { ...key, time: Math.max(0, time) } : key).sort((left, right) => left.time - right.time) };
    setPlayhead(Math.max(0, time));
    void persistObjectKeyframes(next, Math.max(0, time), uiMessage("关键帧已移动到 {time} 秒",{time:Math.max(0, time).toFixed(2)}));
  }

  function deleteObjectKeyframe(target: string, id: string) {
    pushAppSnapshot();
    const remaining = (objectKeyframesRef.current[target] || []).filter((key) => key.id !== id);
    const next = { ...objectKeyframesRef.current };
    if (remaining.length) next[target] = remaining;
    else delete next[target];
    void persistObjectKeyframes(next, playheadRef.current, "对象关键帧已删除");
  }

  function changeObjectKeyframeOptions(target: string, id: string, patch: Partial<Pick<ObjectTransformKeyframe, "motionPath" | "edgeDirection" | "transition">>) {
    pushAppSnapshot();
    const next = {
      ...objectKeyframesRef.current,
      [target]: (objectKeyframesRef.current[target] || []).map((key) => key.id === id ? { ...key, ...patch } : key),
    };
    void persistObjectKeyframes(next, playheadRef.current, "关键帧移动方式已更新");
  }

  function applyCameraAnimation() {
    if (!requireManimGL()) return;
    if (cameraKeyframes.length < 2) return setToast({ tone: "info", message: "至少需要两个摄像机关键帧。" });
    pushAppSnapshot();
    void syncCameraTrack(cameraKeyframes, playhead, "运镜已根据摄影机轨道重新生成");
  }

  async function syncCameraTrack(keys: CameraKeyframe[], target: number, message: string) {
    const nextCode = writeCameraAnimation(codeRef.current, keys);
    setCameraKeyframes(keys);
    setCode(nextCode);
    setHybridSeeking(true);
    window.studio.seekExactFrame(selectedScene, target, nextCode, "exact");
    const saved = await window.studio.saveScene(nextCode);
    if (!saved.ok) {
      setHybridSeeking(false);
      return setToast({ tone: "error", message: saved.message });
    }
    const content = saved.content || nextCode;
    setCode(content);
    setSavedCode(content);
    const live = sceneRunning
      ? await window.studio.seekLiveScene(target, { sceneName: selectedScene, quality, startPaused: true, timelineDuration: timelineDurationRef.current })
      : await window.studio.runScene({ sceneName: selectedScene, quality, startTime: target, startPaused: true, timelineDuration: timelineDurationRef.current });
    if (!live.ok) setHybridSeeking(false);
    setToast({ tone: live.ok ? "success" : "error", message: live.ok ? message : live.message });
  }

  async function persistCameraTrack(keys: CameraKeyframe[], message: string) {
    const nextCode = writeCameraAnimation(codeRef.current, keys);
    setCameraKeyframes(keys);
    setCode(nextCode);
    const saved = await window.studio.saveScene(nextCode);
    if (!saved.ok) return setToast({ tone: "error", message: saved.message });
    const content = saved.content || nextCode;
    setCode(content);
    setSavedCode(content);
    setProxyUrl(null);
    setToast({ tone: "success", message });
  }

  function moveCameraKeyframe(id: string, time: number) {
    pushAppSnapshot();
    const next = cameraKeyframes.map((key) => key.id === id ? { ...key, time: Math.max(0, time) } : key).sort((left, right) => left.time - right.time);
    setPlayhead(Math.max(0, time));
    void persistCameraTrack(next, uiMessage("摄影机关键帧已移动到 {time} 秒",{time:Math.max(0, time).toFixed(2)}));
  }

  function deleteCameraKeyframe(id: string) {
    pushAppSnapshot();
    const next = cameraKeyframes.filter((key) => key.id !== id);
    void persistCameraTrack(next, "摄影机关键帧已删除");
  }

  function changeCameraKeyframeRate(id: string, rateFunc: string) {
    pushAppSnapshot();
    const next = cameraKeyframes.map((key) => key.id === id ? { ...key, rateFunc } : key);
    void persistCameraTrack(next, `摄影机缓动已改为 ${RATE_PRESETS.find((rate) => rate.name === rateFunc)?.zh || rateFunc}`);
  }

  useEffect(() => {
    window.studio.getConfig().then(setConfig).catch((error) => setToast({ tone: "error", message: `启动数据读取失败：${error instanceof Error ? error.message : String(error)}` }));
    const offLog = window.studio.onLog((line) => setLogs((items) => [...items.slice(-249), line]));
    const offAIProgress = window.studio.onAIProgress((progress) => {
      setAiProgress(progress);
      setAiElapsed(progress.elapsedMs);

    });
    const offStatus = window.studio.onSceneStatus(setSceneRunning);
    const offPreview = window.studio.onPreviewStatus((status) => {
      setPreviewEmbedded(status.embedded);
      setPreviewMessage(status.message);
      if (status.embedded) setStorageWarning("");
      if (status.interrupted) {
        liveSeekPendingRef.current = false;
        liveSeekTargetRef.current = null;
        setHybridSeeking(false);
        setToast({tone:"error",message:ui(status.message)});
      }
      if (/失败/.test(status.message)) { setSceneRunning(false); sceneRunningRef.current=false; setPreviewEmbedded(false); setHybridSeeking(false); setExactFrameRendering(false); setConsoleOpen(true); }
      // Docking only means the native surface is in the right rectangle.  The
      // new scene can still be reconstructing from zero, so keep the exact
      // timeline image visible until onLiveTime confirms the requested frame.
      if (status.embedded && !liveSeekTargetRef.current && !timelineDragActiveRef.current) setHybridSeeking(false);
    });
    const offPreviewMotion = window.studio.onPreviewMotion(setPreviewHostMoving);
    const offAnnotationRequest = typeof window.studio.onAnnotationRequest === "function" ? window.studio.onAnnotationRequest((request) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      const rawX = rect ? rect.left + rect.width * (0.5 + Number(request.fixed[0] || 0) / 14.22) : window.innerWidth / 2;
      const rawY = rect ? rect.top + rect.height * (0.5 - Number(request.fixed[1] || 0) / 8) : window.innerHeight / 2;
      setAnnotationPalette({ request, x: Math.max(180, Math.min(window.innerWidth - 180, rawX)), y: Math.max(150, Math.min(window.innerHeight - 170, rawY)) });
    }) : () => {};
    const offAddObjectRequest = typeof window.studio.onAddObjectRequest === "function" ? window.studio.onAddObjectRequest((request) => {
      void createSceneObjectFromMenu(request);
    }) : () => {};
    const offGeometryEdit = typeof window.studio.onGeometryEdit === "function" ? window.studio.onGeometryEdit((request) => {
      if (request.kind === "object-visibility" || request.kind === "object-delete") {
        void applyCanvasObjectOperation(request);
        return;
      }
      const next = applyGeometryEdit(codeRef.current, request);
      if (next === codeRef.current) return;
      pushAppSnapshot();
      const message = request.kind === "cancel-created-points" ? "未完成的几何创建已全部取消" : request.kind === "point-binding" ? "点位置与约束已保存" : request.kind === "circle-plane" ? "圆平面方向已保存" : "连线样式已保存";
      void persistLiveMutation(next, message);
    }) : () => {};
    const offPointLabelPrompt = typeof window.studio.onPointLabelPrompt === "function" ? window.studio.onPointLabelPrompt((request) => {
      const value = window.prompt("输入点标签", request.label || "A");
      if (value === null || !value.trim()) return;
      void window.studio.setPointLabel({ name: request.name, text: value.trim(), visible: true });
    }) : () => {};
    const offProxy = window.studio.onProxyStatus((status) => {
      if (!pendingProxyPlaybackRef.current ||
          (status.project && projectNameRef.current !== status.project) ||
          (status.scene && selectedSceneRef.current !== status.scene)) return;
      setProxyStatus(status.message);
      setProxyRendering(status.status === "rendering");
      if (status.url) setProxyUrl(status.url);
      if (status.status === "failed") {
        setReplaySession(false);
        pendingProxyPlaybackRef.current = false;
        setToast({ tone: "error", message: ui(status.message) });
      }
    });
    let exactImageSequence = 0;
    const offExactFrame = window.studio.onExactFrame((status) => {
      if (status.requestId < latestExactRequestRef.current) return;
      const imageSequence = ++exactImageSequence;
      setExactFrameStatus(status.message);
      setExactFrameRendering(status.status === "rendering");
      if (status.status === "rendering") latestExactRequestRef.current = Math.max(latestExactRequestRef.current, status.requestId);
      if (status.clear) {
        exactFrameUrlRef.current = null;
        setExactFrameUrl(null);
        setExactFrameBackUrl(null);
        setHybridSeeking(false);
      }
      if (status.status === "ready" && status.url) {
        if (!videoPlayingRef.current && status.requestId !== latestExactRequestRef.current) return;
        if (Math.abs(status.time - playheadRef.current) > .28) return;
        const nextImage = new Image();
        const commit = () => {
          if (imageSequence !== exactImageSequence || status.requestId !== latestExactRequestRef.current || Math.abs(status.time - playheadRef.current) > .28) return;
          if (exactFrameUrlRef.current && exactFrameUrlRef.current !== status.url) setExactFrameBackUrl(exactFrameUrlRef.current);
          exactFrameUrlRef.current = status.url;
          setExactFrameUrl(status.url);
          if (timelineDragActiveRef.current || liveSeekPendingRef.current) setHybridSeeking(true);
          setExactFrameMs(status.renderMs);
          setExactFrameMode(status.mode === "draft" ? "draft" : "exact");
          setExactFrameRendering(Boolean(status.approximate));
          if (!status.approximate) setTimelineScrubbing(false);
          setCreationGhost(null);
        };
        nextImage.onload = () => { nextImage.decode?.().then(commit).catch(commit); };
        nextImage.src = status.url;
      }
      if (status.status === "failed") {
        setExactFrameRendering(false);
        setHybridSeeking(false);
        if (status.code === "DEPENDENCIES_MISSING") setRuntimeDependencyStop(status.missing || []);
        else setToast({ tone: "error", message: ui(status.message) });
      }
    });
    const offLastFrame = window.studio.onLastFrame(setLastFrame);
    const offPlayback = window.studio.onPlaybackState((state) => {
      playbackCompletedRef.current = Boolean(state.completed);
      if (state.completed && typeof state.time === "number") {
        if (Number.isFinite(state.time)) setObservedDuration(current => Math.max(current, state.time!));
        playheadRef.current = state.time;
        setPlayhead(state.time);
        liveSeekPendingRef.current = false;
        liveSeekTargetRef.current = null;
        setHybridSeeking(false);
      }
      sceneRunningRef.current = state.running;
      scenePausedRef.current = state.paused;
      setSceneRunning(state.running);
      setScenePaused(state.paused);
      setExporting(state.exporting);
    });
    const offLiveTime = window.studio.onLiveTime((status) => {
      if (timelineDragActiveRef.current) return;
      const time = typeof status === "number" ? status : status.time;
      const target = liveSeekTargetRef.current;
      if (target) {
        // A reused renderer retains its original startTime. Its actual time
        // reaching the requested frame must also complete the seek.
        const matchingStart = Math.abs(time - target.time) <= .04 || typeof status === "number" || typeof status.startTime !== "number" || Math.abs(status.startTime - target.time) <= .04;
        if (matchingStart && time + .04 >= target.time) {
          liveSeekPendingRef.current = false;
          liveSeekTargetRef.current = null;
          liveTimeFloorRef.current = 0;
          setHybridSeeking(false);
          if (!liveSeekDesiredPausedRef.current) void window.studio.setPaused(false, true);
        }
        return;
      }
      if (liveSeekPendingRef.current) return;
      if (time + .04 < liveTimeFloorRef.current) return;
      liveTimeFloorRef.current = 0;
      if (previewModeRef.current === "interactive" && !scenePausedRef.current && Number.isFinite(time)) {
        setObservedDuration(current => Math.max(current, Math.ceil(time)));
        setPlayhead(Math.max(0, time));
      }
    });
    const offInteractionMode = window.studio.onInteractionMode(setInteractionModeState);
    const offTransformHistory = window.studio.onTransformHistory((depth) => {
      liveTransformUndoDepthRef.current = Math.max(0, Number(depth) || 0);
    });
    const offBaseTransforms = window.studio.onBaseTransformsChanged((change) => {
      const snapshot = currentSnapshot();
      snapshot.baseTransforms = structuredClone(change.before || {});
      pushAppSnapshot(snapshot);
      baseTransformsRef.current = structuredClone(change.after || {});
    });
    const offInsertKeyframe = window.studio.onInsertKeyframe(() => { void recordObjectKeyframe(); });
    const offUndoCommand = window.studio.onUndoCommand(() => { void undoUnified(false); });
    const offRedoCommand = window.studio.onRedoCommand(() => { void redoUnified(false); });
    const offProgress = window.studio.onExportProgress((progress) => {
      setExportProgress(progress);
      if (progress.active) setExportResult(null);
      else if (progress.status === "failed" || progress.status === "completed") setExportResult(progress);
    });
    const offHistory = window.studio.onExportHistory(setExportHistory);
    return () => {
      offLog();
      offAIProgress();
      offStatus();
      offPreview();
      offPreviewMotion();
      offAnnotationRequest();
      offAddObjectRequest();
      offGeometryEdit();
      offPointLabelPrompt();
      offProxy();
      offExactFrame();
      offLastFrame();
      offPlayback();
      offLiveTime();
      
      offInteractionMode();
      offTransformHistory();
      offBaseTransforms();
      offInsertKeyframe();
      offUndoCommand();
      offRedoCommand();
      offProgress();
      offHistory();
    };
  }, []);

  useEffect(() => {
    if (!aiBusy || !aiProgress?.startedAt) return;
    const update = () => setAiElapsed(Date.now() - aiProgress.startedAt);
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [aiBusy, aiProgress?.startedAt]);

  useEffect(() => {
    if (!proxyUrl || !pendingProxyPlaybackRef.current) return;
    const video = proxyVideoRef.current;
    if (!video) return;
    pendingProxyPlaybackRef.current = false;
    startProxyPlayback().catch((error) => setToast({ tone: "error", message: `代理播放失败：${error instanceof Error ? error.message : String(error)}` }));
  }, [proxyUrl, timelineDuration]);

  useEffect(() => {
    if (!videoPlaying || !proxyUrl) return;
    const sync = () => {
      const video = proxyVideoRef.current;
      if (video) {
        const next = Math.min(timelineDuration, video.currentTime);
        // Updating the top-level playhead rerenders the editor and every
        // timeline row. 20 Hz is visually continuous for the playhead while
        // avoiding a full React tree render on every display refresh.
        setPlayhead((current) => Math.abs(current - next) < .01 ? current : next);
      }
    };
    sync();
    const timer = window.setInterval(sync, 50);
    return () => window.clearInterval(timer);
  }, [proxyUrl, videoPlaying, timelineDuration]);

  const modalOpen = sampleOpen || blenderImportOpen || settingsOpen || hintsOpen || historyOpen || exportDialogOpen || shortcutsOpen || animationCatalogOpen || Boolean(configDoc) || Boolean(timelineMenu) || Boolean(projectDialog) || import3b1bOpen || Boolean(runtimeDependencyStop) || Boolean(pendingTrash);

  useEffect(() => {
    if (!previewFocus) return;
    const leaveFocusMode = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !modalOpen) setPreviewFocus(false);
    };
    window.addEventListener("keydown", leaveFocusMode);
    return () => window.removeEventListener("keydown", leaveFocusMode);
  }, [modalOpen, previewFocus]);

  useEffect(() => {
    consoleRef.current?.scrollTo({ top: consoleRef.current.scrollHeight, behavior: "smooth" });
  }, [logs]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(null), 3600);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  useEffect(() => {
    if (!configDoc || apiCatalog.length) return;
    window.studio.listApiCatalog().then(setApiCatalog).catch(() => {});
  }, [apiCatalog.length, configDoc]);

  useEffect(() => {
    const applyZoom = async (next: number) => {
      const uiZoom = await window.studio.setUiZoom(next);
      setConfig((current) => ({ ...current, uiZoom }));
      setToast({ tone: "info", message: `界面缩放 ${Math.round(uiZoom * 100)}%` });
    };
    const onWheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement | null)?.closest?.(".timeline-workbench, .monaco-editor")) return;
      if (!(IS_MAC ? event.metaKey : event.ctrlKey)) return;
      event.preventDefault();
      applyZoom(config.uiZoom + (event.deltaY < 0 ? 0.1 : -0.1));
    };
    const onKey = (event: KeyboardEvent) => {
      if (!(IS_MAC ? event.metaKey : event.ctrlKey)) return;
      if (event.key === "0") { event.preventDefault(); applyZoom(1); }
      else if (event.key === "+" || event.key === "=") { event.preventDefault(); applyZoom(config.uiZoom + 0.1); }
      else if (event.key === "-") { event.preventDefault(); applyZoom(config.uiZoom - 0.1); }
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("wheel", onWheel); window.removeEventListener("keydown", onKey); };
  }, [config.uiZoom]);

  useEffect(()=>{
    const wheel=(event:WheelEvent)=>{if(!(IS_MAC ? event.metaKey : event.ctrlKey) || !(event.target as HTMLElement)?.closest?.('.editor-wrap'))return;event.preventDefault();event.stopPropagation();setCodeFontSize(size=>{const next=Math.max(8,Math.min(48,size+(event.deltaY<0?2:-2)));localStorage.setItem('manim-code-font-size',String(next));return next;});};
    document.addEventListener('wheel',wheel,{capture:true,passive:false});return()=>document.removeEventListener('wheel',wheel,true);
  },[]);
  const dirty = code !== savedCode;
  useEffect(() => {
    window.studioDocument.update({ dirty: view === "studio" && dirty, busy: exporting || aiBusy || filmActivity || reviewBusy || projectBusy, name: view === "studio" ? config.projectName : "" });
  }, [dirty, view, exporting, aiBusy, filmActivity, reviewBusy, projectBusy, config.projectName]);
  useEffect(() => window.studioDocument.onCloseSave(async () => {
    const source = codeRef.current;
    const result = await save(false);
    return { ok: result.ok && (codeRef.current === source || codeRef.current === result.content) };
  }), [selectedScene, playhead, code, savedCode]);
  const studioScrub = useScrubPreview(React, {project: config.projectName, scene: selectedScene, source: code, dirty, paused: scenePaused, enabled: view === "studio" && !exporting && !community, hybrid: hybridSeeking, keys: objectKeyframes, font: config.videoFont, onPreview: setHybridSeeking});
  const macLive = useMacPreview(config.projectName, selectedScene, IS_MAC && view === "studio" && sceneRunning && !exporting && !community);
  const replacementFrameReady = Boolean(exactFrameUrl) || studioScrub.hasFrame;
  useEffect(() => {
    // A seek request alone must never hide the only displayable surface.
    const visible = !community && view === "studio" && dockPreviewVisible && !(hybridSeeking && replacementFrameReady) && !replaySession && !layoutDragging && !modalOpen && !exporting;
    let cancelled = false;
    void window.studio.setPreviewVisible(visible).then(() => {
      if (!cancelled && visible && !hybridSeeking) studioScrub.releaseFrame();
    });
    return () => { cancelled = true; };
  }, [exporting, hybridSeeking, replacementFrameReady, replaySession, layoutDragging, modalOpen, view, dockPreviewVisible, community]);


  async function openProject(name: string) {
    if (exporting || filmActivity || aiBusy || reviewBusy) return;
    if (view === "studio" && codeRef.current !== savedCode) {
      const saved = await window.studio.saveScene(codeRef.current);
      if (!saved.ok) { setToast({ tone: "error", message: saved.message }); return; }
      setSavedCode(saved.content ?? codeRef.current);
    }
    setReplaySession(false);
    proxyVideoRef.current?.pause();setVideoPlaying(false);
    setProjectBusy(true);
    try {
      const result = await window.studio.selectProject(name);
      if (result.ok) {
        const [storedObjectKeys, storedBaseTransforms] = await Promise.all([window.studio.getObjectKeyframes(), window.studio.getBaseTransforms()]);
        const normalizedContent = result.content;
        const ce = isCommunityScene(normalizedContent);
        ++previewRequest.current;
        setProxyUrl(null); setProxyStatus(""); setProxyRendering(false);
        pendingProxyPlaybackRef.current = false;
        setConfig(result.config);
        setCode(normalizedContent);
        setSavedCode(normalizedContent);
        setLastFrame(result.lastFrame);
        setStorageWarning(result.storageIssue || "");
        setLightRendering(!!result.lightRendering);
        setStarterId(result.starter && starterKeys.includes(result.starter) ? result.starter : "");
        setSampleOpen(false);
        setSelectedObjectName(null);
        setObjectQuery("");
        setObjectRename(null);
        setScenes(result.scenes);
        setSceneInsights(result.sceneAnalysis?.scenes || []);
        const firstScene = result.scenes.includes(result.defaultScene) ? result.defaultScene : result.scenes[0] || "MainScene";
        setSelectedScene(firstScene);
        setExportHistory(result.exports);
        lastExportOptions.current = DEFAULT_EXPORT_OPTIONS;
        setExportResult(null);
        setExportProgress(null);
        setPreviewMessage(result.lastFrame ? "上一次预览" : "尚未运行场景");
        setCameraKeyframes(parseCameraKeyframes(normalizedContent));
        setObjectKeyframes(storedObjectKeys.objects || {});
        baseTransformsRef.current = structuredClone(storedBaseTransforms.objects || {});
        appUndoRef.current = [];
        appRedoRef.current = [];
        const openedDuration = Math.max(parseSceneModel(normalizedContent, firstScene).duration, ...parseCameraKeyframes(normalizedContent).map((key) => key.time + .25), ...Object.values(storedObjectKeys.objects || {}).flat().map((key) => key.time + .25));
        setPreviewMode("interactive");
        setHybridSeeking(!ce && !result.storageIssue);
        setTimelineScrubbing(false);
        setPlayhead(0);
        setExactFrameUrl(null);
        setExactFrameBackUrl(null);
        exactFrameUrlRef.current = null;
        // launch_live owns first-frame delivery. Starting a separate exact
        // worker here would immediately cancel its cold start.
        setLogs([`✓ 已打开项目：${name}`]);
        const openingRequest = ++liveSeekRequestRef.current;
        if (ce || result.storageIssue) {
          if (ce) setPreviewMessage("");
          liveSeekPendingRef.current = false;
          liveSeekTargetRef.current = null;
          sceneRunningRef.current = false;
          setSceneRunning(false);
          setPreviewEmbedded(false);
          setView("studio");
          return;
        }
        liveSeekTargetRef.current = { requestId: openingRequest, time: 0 };
        liveSeekPendingRef.current = true;
        liveSeekDesiredPausedRef.current = true;
        setView("studio");
        window.setTimeout(() => {
          if (openingRequest !== liveSeekRequestRef.current) return;
          const startPaused = liveSeekDesiredPausedRef.current;
          window.studio.runScene({ sceneName: firstScene, quality, startTime: 0, startPaused, timelineDuration: openedDuration }).then((started) => {
            if (openingRequest !== liveSeekRequestRef.current) return;
            if (started.ok && startPaused !== liveSeekDesiredPausedRef.current) void window.studio.setPaused(liveSeekDesiredPausedRef.current);
            if (!started.ok) { liveSeekPendingRef.current = false; liveSeekTargetRef.current = null; setHybridSeeking(false); if (started.code==="LOW_STORAGE") setStorageWarning(started.message); }
            if (!started.ok && started.code === "DEPENDENCIES_MISSING") setRuntimeDependencyStop(started.missing || []);
            else if (!started.ok) setToast({ tone: "error", message: started.message });
          });
        }, 0);
      } else {
        setLogs((items) => [...items, `提示：${result.message}`]);
        setToast({ tone: "error", message: result.message });
      }
    } catch (error) {
      setHybridSeeking(false);
      setToast({tone:"error", message:error instanceof Error ? error.message : "打开项目失败，请重试。"});
    } finally { setProjectBusy(false); }
  }

  async function importBlender(fps: number) {
    if (!requireManimGL()) return;
    if (projectBusy) return;
    setProjectBusy(true);
    const scene = selectedSceneRef.current;
    const source = codeRef.current;
    try {
      const result = await window.studio.importBlender({ source, scene, fps, projectName: config.projectName });
      if (result.canceled) return;
      if (!result.ok || result.content === undefined) throw new Error(result.message || "Blender 动画导入失败。");
      const next = result.content;
      pushAppSnapshot();
      codeRef.current = next;
      setCode(next);
      setSavedCode(next);
      setBlenderImportOpen(false);
      ++proxyPlaybackRequestRef.current;
      pendingProxyPlaybackRef.current = false;
      proxyVideoRef.current?.pause();
      setVideoPlaying(false);
      setReplaySession(false);
      setProxyUrl(null);
      setPreviewMode("interactive");
      setHybridSeeking(true);
      setTimelineScrubbing(false);
      const model = parseSceneModel(next, scene);
      const importedCall = findSceneCalls(sceneScopedSource(next, scene)).at(-1);
      const importedClip = model.clips.find(clip => clip.callLine === importedCall?.line);
      // The timeline has a minimum display length. Use the actual clip start
      // instead, just inside the first frame, so even a short clip is editable.
      const previewTime = (importedClip?.start ?? 0) + .5 / fps;
      playheadRef.current = previewTime;
      setPlayhead(previewTime);
      scenePausedRef.current = true;
      setScenePaused(true);
      const requestId = ++liveSeekRequestRef.current;
      liveSeekTargetRef.current = { requestId, time: previewTime };
      liveSeekPendingRef.current = true;
      liveSeekDesiredPausedRef.current = true;
      window.studio.seekExactFrame(scene, previewTime, next);
      setToast({ tone: "success", message: result.message });
      try {
        const started = await window.studio.runScene({
          sceneName: scene, quality, startTime: previewTime, startPaused: true,
          timelineDuration: model.duration,
        });
        if (!started.ok) throw new Error(started.message);
      } catch (error) {
        if (requestId !== liveSeekRequestRef.current) return;
        liveSeekTargetRef.current = null;
        liveSeekPendingRef.current = false;
        setHybridSeeking(false);
        const detail = error instanceof Error ? error.message : String(error);
        setToast({ tone: "error", message: `已导入，实时预览启动失败：${detail}` });
      }
    } catch (error) {
      setToast({ tone: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      setProjectBusy(false);
    }
  }

  async function importGgb() {
    if (!requireManimGL()) return;
    if (projectBusy) return;
    setProjectBusy(true);
    try {
      // The GeoGebra importer works against the on-disk scene. Never
      // replace pending Monaco edits with a merge based on an older copy.
      if (codeRef.current !== savedCode && !(await save(false)).ok) return;
      const result = await window.studio.importGgb(selectedScene);
      if (result.canceled) return;
      if (!result.ok || !result.content) {
        setToast({ tone: "error", message: result.message || "GGB 导入失败。" });
        return;
      }
      const normalized = ensureDefaultExitBlock(ensureExplicitPlayDurations(migrateManagedSceneSource(result.content)));
      if (normalized !== result.content) {
        const saved = await window.studio.saveScene(normalized);
        if (!saved.ok) throw new Error(saved.message);
      }
      const nextScenes = result.scenes?.length ? result.scenes : scenes;
      const nextScene = nextScenes.includes(selectedScene) ? selectedScene : nextScenes[0] || "MainScene";
      const nextDuration = Math.max(parseSceneModel(normalized).duration, ...parseCameraKeyframes(normalized).map((key) => key.time + .25));
      setCode(normalized);
      setSavedCode(normalized);
      setScenes(nextScenes);
      setSelectedScene(nextScene);
      setCameraKeyframes(parseCameraKeyframes(normalized));
      setSelectedObjectName(null);
      setPreviewMode("interactive");
      setHybridSeeking(true);
      setPlayhead(0);
      setProxyUrl(null);
      setExactFrameUrl(null);
      setExactFrameBackUrl(null);
      exactFrameUrlRef.current = null;
      window.studio.seekExactFrame(nextScene, 0, normalized);
      const summary = result.summary;
      const detail = summary ? `${summary.objectCount} 个对象、${summary.commandCount} 条动态依赖` : "完整构造";
      setLogs((items) => [...items, `✓ GGB 已作为一个总组导入：${detail}`]);
      setToast({ tone: "success", message: `GGB 导入完成：${detail}；展开总轨道可编辑子对象` });
      window.setTimeout(() => {
        window.studio.runScene({ sceneName: nextScene, quality, startTime: 0, startPaused: true, timelineDuration: nextDuration }).then((started) => {
          if (!started.ok) {
            setHybridSeeking(false);
            setToast({ tone: "error", message: started.message });
          }
        });
      }, 350);
    } catch (error) {
      setHybridSeeking(false);
      setToast({ tone: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      setProjectBusy(false);
    }
  }
  async function submitProjectName(name: string, starter = "blank") {
    if (!projectDialog) return { ok: false, message: "项目窗口已经关闭。" };
    setProjectBusy(true);
    try {
      if (projectDialog.mode === "folder") {
        const result = await window.studio.createProjectFolder(name);
        if (result.ok) { await refreshProjects(result.data); setProjectFolder(result.name || name); setProjectTab("active"); setProjectSearch(""); setProjectDialog(null); }
        return result;
      }
      if(projectDialog.mode === "renameFolder") {
        const result=await window.studio.renameProjectFolder(projectDialog.folder!,name);
        if(result.ok){await refreshProjects(result.data);if(projectFolder===projectDialog.folder)setProjectFolder(name);setProjectDialog(null);}
        return result;
      }
      if (projectDialog.mode === "create") {
        const result = await window.studio.createProject(name, starter);
        if (!result.ok) return result;
        if (projectFolder && projectTab === "active" && result.name) {
          const grouped = await window.studio.setProjectFolder(result.name, projectFolder);
          if (!grouped.ok) { await refreshProjects(); return grouped; }
          await refreshProjects(grouped.data);
        } else {
          await refreshProjects(result.data);
          setProjectFolder(null);
        }
        setProjectTab("active");
        setProjectSearch("");
        setProjectDialog(null);
        setToast({ tone: "success", message: uiMessage("已创建项目“{name}”",{name:result.name}) });
        if (result.name) await openProject(result.name);
        return result;
      }
      const project = projectDialog.project;
      if (!project) return { ok: false, message: "找不到要重命名的项目。" };
      const result = await window.studio.renameProject(project.name, name);
      if (!result.ok) return result;
      await refreshProjects(result.data);
      setProjectDialog(null);
      setToast({ tone: "success", message: uiMessage("项目已重命名为“{name}”",{name:result.name}) });
      return result;
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    } finally {
      setProjectBusy(false);
    }
  }

  async function returnToProjects() {
    if (exporting || filmActivity || aiBusy || reviewBusy || projectBusy) return false;
    if (codeRef.current !== savedCode && !(await save(false)).ok) return false;
    pendingProxyPlaybackRef.current=false;++proxyPlaybackRequestRef.current;proxyVideoRef.current?.pause();setVideoPlaying(false);setReplaySession(false);
    ++previewRequest.current;
    await window.studio.stopScene();
    setProxyRendering(false);setProxyUrl(null);
    ++liveSeekRequestRef.current;
    liveSeekPendingRef.current=false;
    liveSeekTargetRef.current=null;
    setSampleOpen(false);
    setView("projects");
    setExportResult(null);
    setPreviewEmbedded(false);
    return true;
  }

  async function moveProjectToTrash() {
    if (!pendingTrash) return;
    setProjectBusy(true);
    try {
      const result = pendingTrash.kind==='folder' ? await window.studio.trashProjectFolder(pendingTrash.name) : await window.studio.trashProject(pendingTrash.name);
      if (result.ok) {
        await refreshProjects(result.data);
        setToast({ tone: "success", message: uiMessage("“{name}”已移入回收站",{name:pendingTrash.name}) });
        setPendingTrash(null);
      } else setToast({ tone: "error", message: result.message });
    } finally {
      setProjectBusy(false);
    }
  }

  async function save(refreshProxy = true) {
    const source = codeRef.current;
    const normalizedCode = isCommunityScene(source) ? source : migrateManagedSceneSource(source);
    const result = await window.studio.saveScene(normalizedCode);
    if (result.ok) {
      const saved = result.content ?? normalizedCode;
      if (codeRef.current === source) setCode(saved);
      setSavedCode(saved);
      if (saved !== code) setToast({ tone: "success", message: result.message });
      if (result.scenes?.length) {
        setScenes(result.scenes);
        if (!result.scenes.includes(selectedScene)) setSelectedScene(result.scenes[0]);
      }
      if (refreshProxy && !storageWarning && !isCommunityScene(saved)) {
        window.studio.seekExactFrame(selectedScene, playhead, saved);
        setProxyUrl(null);
        // Saving is an editing operation, not a request to render the entire
        // movie. Proxy playback builds it on demand in toggleTimelinePlayback.
      }
    } else setToast({ tone: "error", message: result.message });
    return result;
  }

  async function undo() {
    const result = await window.studio.undoScene();
    if (result.ok && result.content) {
      codeRef.current = result.content;
      setCode(result.content);
      setSavedCode(result.content);
      setCameraKeyframes(parseCameraKeyframes(result.content));
      if (result.scenes) setScenes(result.scenes);
    } else {
      setLogs((items) => [...items, `提示：${result.message}`]);
      setToast({ tone: "info", message: result.message });
    }
  }

  async function handleExportAction(item: ExportRecord) {
    if (item.file) {
      const found = await window.studio.openExport(item.file).catch(() => false);
      if (!found) {
        setExportResult(null);
        setToast({ tone: "error", message: "找不到成片，文件可能已移动或删除。" });
      }
      return;
    }
    if (item.sceneName !== selectedScene || exporting || exportStarting.current) return;
    lastExportOptions.current = {
      format: EXPORT_FORMATS.find(f => f.id === item.format)?.id ?? "mp4",
      width: item.width ?? 1920, height: item.height ?? 1080,
      fps: item.fps ?? 30, transparent: Boolean(item.transparent),
    };
    setHistoryOpen(false);
    setExportResult(null);
    setExportDialogOpen(true);
  }

  function exportHistoryRow(item: ExportRecord) {
    const retry = item.status === "failed" || item.status === "cancelled";
    const canRetry = retry && !exporting && item.sceneName === selectedScene;
    const label = item.file ? "定位成片" : retry ? canRetry ? "重新导出" : "请先选择对应场景" : "导出中";
    const meta = formatDate(item.createdAt) + " · " + formatExportMeta(item);
    const detail = item.status === "failed" && item.error ? item.error : meta;
    return <button key={item.id} className="export-history-row" disabled={!item.file && !canRetry}
      title={[item.sceneName, meta, item.error, label].filter(Boolean).join("\n")}
      onClick={() => void handleExportAction(item)}>
      <FileVideo size={16} /><div><strong>{item.sceneName}</strong><span>{detail}</span></div>
      <em className={item.status}>{item.status === "completed" ? ui("已完成") : item.status === "rendering" ? formatExportProgress(item) : item.status === "cancelled" ? ui("已取消") : ui("失败")}{canRetry && " " + ui("· 重试")}</em>
    </button>;
  }

  async function startExport(options: StudioExportOptions) {
    if (exportStarting.current || projectBusy || exporting || filmActivity) return;
    setExportDialogOpen(false);
    setExportResult(null);
    setToast(null);
    lastExportOptions.current = options;
    exportStarting.current = true;
    setProjectBusy(true);
    try { await run(true, options); }
    catch (error) { setToast({ tone: "error", message: error instanceof Error ? error.message : "导出未启动，请重试。" }); }
    finally { exportStarting.current = false; setProjectBusy(false); }
  }

  async function startLightRendering() {
    if(lightPending || exporting || projectBusy) return;
    setLightPending(true);
    setProjectBusy(true);
    try {
      const result = await window.studio.enableLightRendering();
      if(!result.ok) return setToast({tone:"error",message:result.message});
      setLightRendering(true);
      setStorageWarning("");
      setHybridSeeking(false);
      if (!community) await run(false, undefined, true);
    } catch(error) {
      setToast({tone:"error",message:error instanceof Error ? error.message : "轻量渲染未能启动"});
    } finally {
      setProjectBusy(false);
      setLightPending(false);
    }
  }

  // Invalidate the rendered movie on every save path (editor, timeline,
  // parameter, undo and accepted proposal), including a change of engine.
  React.useLayoutEffect(() => {
    const prior = activeEngineRef.current;
    activeEngineRef.current = view === "studio" ? {project: config.projectName, community} : null;
    if (!prior || view !== "studio" || prior.project !== config.projectName) {
      proxySourceRef.current = null;
      return;
    }
    const changedEngine = prior.community !== community;
    const staleMovie = proxySourceRef.current !== null && proxySourceRef.current !== savedCode;
    if (changedEngine || staleMovie) {
      proxySourceRef.current = null;
      setProxyUrl(null);
      setHybridSeeking(false);
      void stopCommunityPreview();
      if (changedEngine) {
        setTimelineMenu(null);
        setBlenderImportOpen(false);
        setExactFrameUrl(null);
        setExactFrameBackUrl(null);
        localSessionRef.current = false;
      }
    }
  }, [view, config.projectName, community, savedCode]);

  async function stopCommunityPreview() {
    ++previewRequest.current;
    pendingProxyPlaybackRef.current = false;
    ++proxyPlaybackRequestRef.current;
    proxyVideoRef.current?.pause();
    setVideoPlaying(false);setReplaySession(false);
    setProxyRendering(false);setProxyStatus("");
    if (!exporting && !filmActivity && (proxyRendering || sceneRunningRef.current)) await window.studio.stopScene();
  }

  function seekCommunity(value:number) {
    const video=proxyVideoRef.current;
    if (video && Number.isFinite(video.duration)) video.currentTime=Math.min(value,video.duration);
    setPlayhead(value);setTimelineScrubbing(false);
  }

  async function playCommunity() {
    if (exporting || filmActivity || projectBusy || playPauseBusyRef.current) return;
    if (proxyRendering) { await stopCommunityPreview();return; }
    const video=proxyVideoRef.current;
    if (video && !video.paused) {video.pause(); setVideoPlaying(false);return;}
    if (!dirty && proxyUrl && video && video.readyState>0) {
      try {setReplaySession(true);await startProxyPlayback();}
      catch (err) {setToast({tone:"error",message:String(err)});}
      return;
    }
    const request=++previewRequest.current;
    proxySourceRef.current=codeRef.current;
    playPauseBusyRef.current=true;
    try {
      const saved = dirty ? await save(false) : null;
      if (request!==previewRequest.current || (saved && !saved.ok) || codeRef.current!==proxySourceRef.current) return;
      if (saved?.scenes?.length && !saved.scenes.includes(selectedScene)) {
        setSelectedScene(saved.scenes[0]);
        setToast({tone:"info",message:ui("场景类已更新，请重新播放。")});
        return;
      }
      if (sceneRunningRef.current) await window.studio.stopScene();
      if (request!==previewRequest.current) return;
      pendingProxyPlaybackRef.current=true;
      setProxyRendering(true);setProxyStatus("");setProxyUrl(null);
      setReplaySession(true);setHybridSeeking(false);
      const done=await window.studio.generateProxy(selectedScene,quality);
      if (!done.ok) throw new Error(done.message);
    } catch(error) {
      if (request===previewRequest.current) {
        setProxyRendering(false);setReplaySession(false);pendingProxyPlaybackRef.current=false;
        setToast({tone:"error",message:error instanceof Error ? error.message : String(error)});
      }
    } finally {playPauseBusyRef.current=false;}
  }

  async function run(exportVideo = false, exportOptions?: StudioExportOptions, startPaused = false) {
    if (filmActivity) return;
    if (isCommunityScene(codeRef.current)) {
      if (!exportVideo) return playCommunity();
      await stopCommunityPreview();
    }
    const saved = await save(false);
    if (!saved.ok) return;
    if (exportVideo && sceneRunning) await window.studio.stopScene();
    liveTimeFloorRef.current = exportVideo ? 0 : playhead;
    if (!exportVideo) sceneRunningRef.current = true;
    const result = await window.studio.runScene({ exportVideo, sceneName: selectedScene, quality, exportOptions, startPaused, startTime: exportVideo ? 0 : playhead, timelineDuration: timelineDurationRef.current });
    if (result.ok) setStorageWarning("");
    // The playback-state event owns the busy flag. A fast launch failure can
    // finish before the IPC response arrives, so never restore it here.
    if (!result.ok) {
      if (result.code === "LOW_STORAGE") { setStorageWarning(result.message); setHybridSeeking(false); }
      if (result.code === "EXPORT_START_FAILED") return;
      if (!exportVideo) sceneRunningRef.current = false;
      setLogs((items) => [...items, `提示：${result.message}`]);
      if (result.code === "DEPENDENCIES_MISSING") setRuntimeDependencyStop(result.missing || []);
      else setToast({ tone: "error", message: result.message });
    }
  }

  function openTimelineCharacterMenu(target: string, time: number, x?: number, y?: number) {
    setTimelineMenu(null);
    setSelectedObjectName(target);
    void window.studio.openFloatingMenu({
      kind: 'character', target, time, x, y,
      expression: characterExpressionAt(codeRef.current, target, time),
      blink: !new RegExp(`${escapePattern(target)}\\.studio_character_blink\\s*=\\s*False`).test(codeRef.current),
      mouth: new RegExp(`${escapePattern(target)}\\.studio_character_mouth\\s*=\\s*True`).test(codeRef.current),
    });
  }

  function previewUnifiedScrub(value: number) {
    if (community) {seekCommunity(value);return;}
    if (storageWarning && !sceneRunningRef.current) { setPlayhead(value); return; }
    if (scrubPausedIntentRef.current === null) scrubPausedIntentRef.current = liveSeekPendingRef.current ? liveSeekDesiredPausedRef.current : scenePausedRef.current;
    if (studioScrub.scrub(value)) { setTimelineScrubbing(true); setPlayhead(value); scrubPreviewTimeRef.current = value; return; }
    setTimelineScrubbing(true);
    setPlayhead(value);
    scrubPreviewTimeRef.current = value;
    // Throttle to the newest position instead of postponing every request:
    // continuous dragging should receive previews before the pointer stops.
    if (scrubPreviewTimerRef.current !== null) return;
    scrubPreviewTimerRef.current = window.setTimeout(async () => {
      scrubPreviewTimerRef.current = null;
      const target = scrubPreviewTimeRef.current;
      try {
        const result = await window.studio.seekLiveScene(target, { sceneName: selectedScene, quality, startPaused: true, timelineDuration: timelineDurationRef.current, reuseOnly: true });
        if (scrubPreviewTimeRef.current !== target || !timelineDragActiveRef.current) return;
        if (result.ok && result.reused) { setHybridSeeking(false); return; }
      } catch { /* Fall back to the exact renderer without restarting the live scene. */ }
      if (scrubPreviewTimeRef.current !== target || !timelineDragActiveRef.current) return;
      window.studio.seekExactFrame(selectedScene, target, codeRef.current, "draft");
    }, 33);
  }

  async function seekTimeline(value: number) {
    if (community) {seekCommunity(value);return;}
    const resumePaused = scrubPausedIntentRef.current ?? true;
    scrubPausedIntentRef.current = null;
    if (storageWarning && !sceneRunningRef.current) {
      setPlayhead(value);
      setTimelineScrubbing(false);
      setHybridSeeking(false);
      return;
    }
    const previewCached = studioScrub.finish(value);
    setReplaySession(false);
    setTimelineScrubbing(false);
    const requestId = ++liveSeekRequestRef.current;
    liveSeekPendingRef.current = true;
    liveSeekTargetRef.current = { requestId, time: value };
    liveSeekDesiredPausedRef.current = resumePaused;
    scenePausedRef.current = resumePaused;
    setScenePaused(resumePaused);
    if (scrubPreviewTimerRef.current !== null) {
      window.clearTimeout(scrubPreviewTimerRef.current);
      scrubPreviewTimerRef.current = null;
    }
    ++proxyPlaybackRequestRef.current;
    pendingProxyPlaybackRef.current = false;
    proxyVideoRef.current?.pause();
    if (videoPlayingRef.current) setVideoPlaying(false);
    setPlayhead(value);
    if (exporting) return;
    // Do not hide the native surface before a replacement frame exists.
    setHybridSeeking(previewCached || Boolean(exactFrameUrlRef.current));
    const saved = dirty ? await save(false) : { ok: true, content: codeRef.current } as CommandResult;
    if (!saved.ok) {
      if (requestId === liveSeekRequestRef.current) liveSeekPendingRef.current = false;
      return setHybridSeeking(false);
    }
    if (requestId !== liveSeekRequestRef.current) return;
    setPreviewMessage(`正在恢复 ${value.toFixed(2)} 秒的可交互场景…`);
    const launchPaused = true;
    const result = await (sceneRunningRef.current
      ? window.studio.seekLiveScene(value, { sceneName: selectedScene, quality, startPaused: launchPaused, timelineDuration: timelineDurationRef.current, ...{previewCached} })
      : window.studio.runScene({ sceneName: selectedScene, quality, startTime: value, startPaused: launchPaused, timelineDuration: timelineDurationRef.current }))
      .catch((error: unknown) => ({ok: false, message: error instanceof Error ? error.message : '定位失败，请重试'}));
    if (requestId !== liveSeekRequestRef.current) return;
    if (result.ok && liveSeekDesiredPausedRef.current !== launchPaused && liveSeekTargetRef.current === null) {
      await window.studio.setPaused(liveSeekDesiredPausedRef.current);
    }
    if (!result.ok) {
      if (requestId === liveSeekRequestRef.current) {
        liveSeekPendingRef.current = false;
        liveSeekTargetRef.current = null;
      }
      setHybridSeeking(false);
      setToast({ tone: "error", message: result.message });
    }
  }

  async function changeSelectedScene(sceneName: string) {
    if (exporting || filmActivity || exportStarting.current || sceneName === selectedScene) return;
    if (community) {
      await stopCommunityPreview();setSelectedScene(sceneName);setExportResult(null);setPlayhead(0);setProxyUrl(null);
      return;
    }
    if (sceneRunningRef.current) await window.studio.stopScene();
    setSelectedScene(sceneName);
    setExportResult(null);
    setPlayhead(0);
    setProxyUrl(null);
    setVideoPlaying(false);
    setHybridSeeking(true);
    setTimelineScrubbing(false);
    setExactFrameUrl(null);
    setExactFrameBackUrl(null);
    exactFrameUrlRef.current = null;
    window.studio.seekExactFrame(sceneName, 0, codeRef.current, "draft");
    // Playback builds a movie on demand. Switching a scene needs only a frame.
  }


  useEffect(() => {
    window.studioMenu.update({ studio: view === "studio", blocked: modalOpen || exporting || filmActivity || projectBusy, shortcuts });
  }, [view, modalOpen, exporting, filmActivity, projectBusy, shortcuts]);

  useEffect(() => {
    const executeCommand = (command: string, editorFocused = false) => {
      if (modalOpen || exporting || filmActivity || projectBusy) return;
      if (["zoomIn", "zoomOut", "resetZoom"].includes(command)) {
        const next = command === "resetZoom" ? 1 : config.uiZoom + (command === "zoomIn" ? 0.1 : -0.1);
        void window.studio.setUiZoom(next).then(uiZoom => setConfig(current => ({ ...current, uiZoom })));
        return;
      }
      if (command === "settings") return setSettingsOpen(true);
      if (command === "newProject" && !projectBusy) {
        if (view === "studio") { void returnToProjects().then(ok => { if (ok) setProjectDialog({ mode: "create" }); }); }
        else setProjectDialog({ mode: "create" });
        return;
      }
      if (command === "openProjects" && view === "projects") return;
      if (command === "importGgb" && view === "studio") { void importGgb(); return; }
      if (command === "openFolder" && view === "studio") { void window.studio.openProject(); return; }
      if (command === "openShortcuts") return setShortcutsOpen(true);
      if (view !== "studio") return;
      if (command === "showNativePreview") {
        if (sceneRunning) void window.studio.showNativePreview();
        else void run(false);
        return;
      }
      if (command === "undo") void undoUnified(editorFocused);
      else if (command === "redo") void redoUnified(editorFocused);
      else if (command === "save") void save();
      else if (command === "playPause") {
        void handlePlayPause();
      } else if (command === "startPreview") {
        if (community) {void playCommunity();return;}
        setPreviewMode("interactive");
        if (sceneRunning) void window.studio.seekLiveScene(playhead, { sceneName: selectedScene, quality, startPaused: false, timelineDuration: timelineDurationRef.current });
        else void run(false);
      } else if (command === "stopPreview") {
        if (community) {void stopCommunityPreview();return;}
        pendingProxyPlaybackRef.current=false;++proxyPlaybackRequestRef.current;proxyVideoRef.current?.pause();setVideoPlaying(false);setReplaySession(false);
        if (sceneRunning) void window.studio.stopScene();
      } else if (command === "export") setExportDialogOpen(true);
      else if (command === "insertKeyframe") void recordObjectKeyframe();
      else if (command === "toggleTimeline") {dockRef.current?.toggle("timeline");}
      else if (command === "toggleConsole") {dockRef.current?.toggle("log");}
      else if (command === "focusPreview") setPreviewFocus((value) => !value);
      else if (command === "openProjects") void returnToProjects();
      else if (command === "toolView") void setViewportInteractionMode("view");
      else if (command === "toolSelect") void setViewportInteractionMode("select");
      else if (command === "toolMove") void startKeyboardTransform("move");
      else if (command === "toolRotate") void startKeyboardTransform("rotate");
      else if (command === "toolScale") void startKeyboardTransform("scale");
      else if (command === "resetPosition") void window.studio.resetSelectedPosition();
    };
    const onCommandShortcut = (event: KeyboardEvent) => {
      if (event.repeat || shortcutsOpen) return;
      // Preview playback deliberately accepts only a bare Space press.  In
      // particular, Windows+Space is reserved for the system input method.
      if (event.code === "Space" && (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey)) return;
      if (event.metaKey && !IS_MAC) return;
      const target = event.target instanceof Element ? event.target : null;
      const editorFocused = Boolean(target?.closest(".monaco-editor"));
      const editingField = Boolean(target?.closest("input, textarea, select, [contenteditable='true']"));
      const timelineFocused = Boolean(target?.closest(".timeline-panel"));
      // Mac controls keep native keyboard activation and Tab navigation.
      if (IS_MAC && target?.closest("button, [role='button']") &&
          ["Space", "Enter"].includes(event.code) && !event.ctrlKey && !event.altKey && !event.metaKey) return;
      // Text entry belongs to the focused editor, including Space and its own undo.
      if (editorFocused && !event.ctrlKey && !event.altKey && !event.metaKey) return;
      if (view === "studio" && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && event.code === "KeyA" && !editingField && !editorFocused && !modalOpen) {
        event.preventDefault();
        event.stopPropagation();
        void window.studio.openAddMenu(lastViewportPointerRef.current);
        return;
      }
      if (!IS_MAC && view === "studio" && event.code === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey && !editingField && !editorFocused && !modalOpen) {
        event.preventDefault();
        event.stopPropagation();
        void setViewportInteractionMode(interactionMode === "annotate" ? "select" : "annotate");
        return;
      }
      const standardView: CameraView | null = event.code === "Numpad1" ? (event.ctrlKey ? "back" : "front") : event.code === "Numpad3" ? (event.ctrlKey ? "left" : "right") : event.code === "Numpad7" ? (event.ctrlKey ? "bottom" : "top") : event.code === "Home" && !timelineFocused ? "center" : null;
      if (standardView && view === "studio" && !editingField && !editorFocused) {
        event.preventDefault();
        event.stopPropagation();
        void setStandardCameraView(standardView);
        return;
      }
      const chord = shortcutFromEvent(event);
      const command = STUDIO_COMMANDS.find((item) => shortcuts[item.id] === chord);
      if (!command) return;
      if (editorFocused && command.id === "startPreview") return;
      if (command.id.startsWith("tool") && (editorFocused || editingField || modalOpen || view !== "studio")) return;
      if (editingField && !editorFocused && !["save", "openShortcuts"].includes(command.id)) return;
      if (modalOpen && command.id !== "openShortcuts") return;
      event.preventDefault();
      event.stopPropagation();
      executeCommand(command.id, editorFocused);
    };
    const unsubscribe = window.studioMenu.subscribe(command => {
      const target = document.activeElement;
      const editorFocused = Boolean(target?.closest(".monaco-editor"));
      const textField = Boolean(target?.closest("input, textarea, [contenteditable='true']"));
      if ((command === "undo" || command === "redo") && textField && !editorFocused) {
        document.execCommand(command);
        return;
      }
      executeCommand(command, editorFocused);
    });
    window.addEventListener("keydown", onCommandShortcut, true);
    return () => { unsubscribe(); window.removeEventListener("keydown", onCommandShortcut, true); };
  }, [shortcuts, shortcutsOpen, modalOpen, view, previewMode, sceneRunning, scenePaused, playhead, selectedScene, quality, videoPlaying, dirty, proxyUrl, proxyRendering, code, interactionMode, exporting, projectBusy, filmActivity, config.uiZoom]);

  useEffect(() => {
    if (view !== "studio" || previewMode !== "timeline" || !code || community || storageWarning) return;
    const timer = window.setTimeout(() => window.studio.seekExactFrame(selectedScene, playhead, code), 80);
    return () => window.clearTimeout(timer);
  }, [code, previewMode, selectedScene, view, community, storageWarning]);

  useEffect(() => {
    if (!videoPlaying || previewMode !== "timeline" || proxyUrl) return;
    const startedAt = performance.now();
    const startedTime = playhead >= timelineDuration - .02 ? 0 : playhead;
    if (startedTime === 0) setPlayhead(0);
    const timer = window.setInterval(() => {
      const next = startedTime + (performance.now() - startedAt) / 1000;
      if (next >= timelineDuration) {
        seekTimeline(timelineDuration);
        setVideoPlaying(false);
      } else seekTimeline(next);
    }, 80);
    return () => window.clearInterval(timer);
  }, [videoPlaying, previewMode, timelineDuration]);

  useEffect(()=>{void window.studio.setPreviewQuality(quality)},[quality]);
  async function changePreviewQuality(next: PreviewQuality) {
    if (community) {
      if(next!==quality){await stopCommunityPreview();setQuality(next);setProxyUrl(null);}
      return;
    }
    setReplaySession(false);
    proxyVideoRef.current?.pause();setVideoPlaying(false);
    if(qualityChangingRef.current || next===qualityRef.current)return;
    const previous=qualityRef.current;
    await window.studio.setPreviewQuality(next);
    if(!sceneRunningRef.current){qualityRef.current=next;setQuality(next);setHybridSeeking(true);await window.studio.seekExactFrame(selectedSceneRef.current,playheadRef.current,codeRef.current,"exact");return;}
    qualityChangingRef.current=true;setQualityChanging(true);
    try {
      const saved=await save(false);if(!saved.ok)return;
      const result=await window.studio.restartScene({sceneName:selectedSceneRef.current,quality:next,startTime:playheadRef.current,startPaused:scenePaused,timelineDuration:timelineDurationRef.current});
      if(!result.ok)throw new Error(result.message || '预览画质切换失败');
      qualityRef.current=next;setQuality(next);
    } catch(error) {
      await window.studio.setPreviewQuality(previous);qualityRef.current=previous;setQuality(previous);
      setToast({tone:'error',message:error instanceof Error?error.message:'预览画质切换失败'});
    } finally {qualityChangingRef.current=false;setQualityChanging(false);}
  }

  async function restart() {
    if (community) {
      if (proxyRendering) return;
      proxyVideoRef.current?.pause();seekCommunity(0);playheadRef.current=0;
      await playCommunity();return;
    }
    setReplaySession(false);
    proxyVideoRef.current?.pause();setVideoPlaying(false);
    const saved = await save(false);
    if (!saved.ok) return;
    const result = await window.studio.restartScene({ sceneName: selectedScene, quality, startTime: playhead, startPaused: scenePaused, timelineDuration: timelineDurationRef.current });
    if (!result.ok) {
      setLogs((items) => [...items, `提示：${result.message}`]);
      setToast({ tone: "error", message: result.message });
    }
  }

  async function commitTimelineEdit(nextCode: string, previewTime: number, message: string, preserveTiming = false) {
    if (nextCode === codeRef.current) {
      setToast({ tone: "info", message: "代码未改动：此操作可能超出可视化编辑支持范围，请在代码中调整组合动画或跨语句时序。" });
      return;
    }
    const requestId = ++timelineEditRequestRef.current;
    pushAppSnapshot();
    const editingCE = isCommunityScene(nextCode);
    const previewLive = !editingCE && !storageWarning;
    const normalized = preserveTiming || editingCE ? nextCode : ensureDefaultExitBlock(ensureExplicitPlayDurations(nextCode));
    codeRef.current = normalized;
    const sceneName = selectedSceneRef.current;
    const target = Math.max(0, previewTime);
    setCode(normalized);
    setPlayhead(target);
    setHybridSeeking(previewLive);
    if (previewLive) window.studio.seekExactFrame(sceneName, target, normalized, "exact");
    const saved = await window.studio.saveScene(normalized);
    if (requestId !== timelineEditRequestRef.current) return;
    if (!saved.ok) {
      setHybridSeeking(false);
      setToast({ tone: "error", message: saved.message });
      return;
    }
    const content = saved.content || normalized;
    codeRef.current = content;
    setCode(content);
    setSavedCode(content);
    if (saved.scenes?.length) setScenes(saved.scenes);
    if (!previewLive) return setToast({tone:"info",message:editingCE && !storageWarning
      ? ui("已保存修改。点击预览视频查看新画面。") : ui("修改已保存。")});
    const live = sceneRunningRef.current
      ? await window.studio.seekLiveScene(target, { sceneName, quality: qualityRef.current, startPaused: true, timelineDuration: timelineDurationRef.current })
      : await window.studio.runScene({ sceneName, quality: qualityRef.current, startTime: target, startPaused: true, timelineDuration: timelineDurationRef.current });
    if (requestId !== timelineEditRequestRef.current) return;
    if (!live.ok) setHybridSeeking(false);
    setToast({ tone: live.ok ? "info" : "error", message: live.ok ? message : live.message });
  }

  // CE controls a complete self.play with run_time. A per-object time_span
  // would be interpreted differently by the two renderers.
  async function editCommunityTiming(clip: TimelineClip, mode: "move" | "resize" | "trim-start", seconds: number) {
    const source = codeRef.current, scene = selectedSceneRef.current, project = projectNameRef.current;
    const id = ++timelineEditRequestRef.current;
    try {
      const plan = await window.studio.workbenchPlan({action:"community-timing", source, scene, mode, seconds,
        line:clip.callLine || clip.sourceLine, clipIndex:clip.callIndex});
      if (project !== projectNameRef.current || scene !== selectedSceneRef.current || id !== timelineEditRequestRef.current) return;
      if (!plan.ok || !plan.source) throw Error(plan.message || ui("请在代码中修改这段动画的时长。"));
      if (source !== codeRef.current) throw Error(ui("代码已变化，请重新调整。"));
      if (plan.source === source) return;
      await commitTimelineEdit(plan.source, clip.start + seconds, "", true);
    } catch (error) {
      setToast({tone:"error",message:ui(error instanceof Error ? error.message : String(error))});
    }
  }

  function moveTimelineClip(clip: TimelineClip, delta: number) {
    if (community) return void editCommunityTiming(clip, "move", Math.max(-clip.delay, delta));
    const boundedDelta = clampTimelineClipMove(sceneModel.clips, clip, delta);
    const next = moveTimelineClipAbsolute(code, clip, boundedDelta);
    void commitTimelineEdit(next, clip.start + boundedDelta, "片段位置、代码和实时画面已同步");
  }

  function resizeTimelineClip(clip: TimelineClip, duration: number) {
    if (community) return void editCommunityTiming(clip, "resize", duration);
    const next = setTimelineClipDuration(code, clip, duration);
    void commitTimelineEdit(next, clip.start + duration, "片段时长、代码和实时画面已同步");
  }

  function previewTimelineClip(clip: TimelineClip, mode: "move" | "resize", delta: number) {
    if (community || storageWarning) return;
    const boundedDelta = mode === "move" ? clampTimelineClipMove(sceneModel.clips, clip, delta) : delta;
    const previewCode = mode === "move"
      ? moveTimelineClipAbsolute(code, clip, boundedDelta)
      : setTimelineClipDuration(code, clip, clip.duration + delta);
    const previewTime = mode === "move" ? clip.start + boundedDelta : clip.start + clip.duration + delta;
    window.studio.seekExactFrame(selectedScene, Math.max(0, previewTime), previewCode, "draft");
  }

  function trimTimelineClip(clip: TimelineClip, delta: number) {
    if (community) return void editCommunityTiming(clip, "trim-start", delta);
    const next = trimTimelineClipStart(code, clip, delta);
    void commitTimelineEdit(next, clip.start + delta, "动画起点、速度和实时画面已同步");
  }

  function previewTimelineTrim(clip: TimelineClip, delta: number) {
    if (community || storageWarning) return;
    const next = trimTimelineClipStart(code, clip, delta);
    window.studio.seekExactFrame(selectedScene, Math.max(0, clip.start + delta), next, "draft");
  }

  function chooseAnimation(preset: AnimationPreset) {
    if (!timelineMenu?.clip) return;
    const next = replaceTimelineClipAnimation(code, timelineMenu.clip, preset.name);
    setTimelineMenu(null);
    void commitTimelineEdit(next, playhead, `动画已改为 ${ui(preset.zh)}，实时画面已同步`);
  }

  function chooseRate(rate: RatePreset) {
    if (!timelineMenu?.clip) return;
    const next = setTimelineClipRate(code, timelineMenu.clip, rate.name);
    setTimelineMenu(null);
    void commitTimelineEdit(next, playhead, `缓动已改为 ${ui(rate.zh)}，实时画面已同步`);
  }

  function chooseCustomRate(expression: string) {
    if (!timelineMenu?.clip) return;
    const next = setTimelineClipRate(code, timelineMenu.clip, expression);
    setTimelineMenu(null);
    void commitTimelineEdit(next, playhead, "自定义缓动和实时画面已同步");
  }

  function deleteTimelineAnimation() {
    if (!timelineMenu?.clip) return;
    const next = removeTimelineClip(code, timelineMenu.clip);
    setTimelineMenu(null);
    void commitTimelineEdit(next, playhead, timelineMenu.clip.role === "exit" ? "退场动画已移除，对象将持续显示" : "动画片段已移除，可使用撤销恢复");
  }

  async function toggleObjectVisibility(object: SceneObjectInfo, visible = object.visible === false) {
    setTimelineMenu(null);
    await applyCanvasObjectOperation({ kind: "object-visibility", name: object.name, visible });
  }

  async function applyCanvasObjectOperation(request: GeometryEditRequest) {
    if (!requireManimGL()) return;
    const target = String(request.name || "");
    if (!target) return;
    const keys = objectKeyframesRef.current[target] || [];
    const hasTimeline = keys.length > 0;
    if (hasTimeline) {
      const capture = await window.studio.captureObjectTransform(target);
      const fallback = keys.length ? keys.reduce((best, key) => Math.abs(key.time - playheadRef.current) < Math.abs(best.time - playheadRef.current) ? key : best).matrix : null;
      const matrix = capture.ok && capture.name === target && capture.matrix?.length === 16 ? capture.matrix.map(Number) : fallback;
      if (!matrix) return setToast({ tone: "error", message: `无法读取 ${target} 当前状态。` });
      pushAppSnapshot();
      const deleting = request.kind === "object-delete";
      const visible = deleting ? false : Boolean(request.visible);
      const retained = deleting ? keys.filter((key) => key.time < playheadRef.current - .04) : keys.filter((key) => Math.abs(key.time - playheadRef.current) > .04);
      const key: ObjectTransformKeyframe = {
        id: `${target}-visibility-${Date.now()}`,
        time: playheadRef.current,
        matrix,
        rateFunc: "linear",
        visible,
      };
      const nextKeys = [...retained, key].sort((left, right) => left.time - right.time);
      const next = { ...objectKeyframesRef.current, [target]: nextKeys };
      setObjectKeyframes(next);
      const saved = await window.studio.saveObjectKeyframes({ version: 1, objects: next });
      if (!saved.ok) return setToast({ tone: "error", message: saved.message });
      await seekTimeline(playheadRef.current);
      setToast({ tone: "success", message: deleting ? `已从 ${playheadRef.current.toFixed(2)} 秒删除 ${target}，此前内容已保留` : `${target} 已在 ${playheadRef.current.toFixed(2)} 秒${visible ? "显示" : "隐藏"}` });
      return;
    }
    if (request.kind === "object-delete") {
      await deleteTimelineObject(target);
      return;
    }
    const visible = Boolean(request.visible);
    const before = codeRef.current;
    let next: string;
    if (new RegExp(`# studio-ggb-object:id=${escapePattern(target)}\\b`).test(before)) next = applyGeometryEdit(before, { kind: "object-visibility", name: target, visible });
    else {
      const planned = await window.studio.workbenchPlan({ action: 'visibility', source: before, scene: selectedSceneRef.current, target, visible });
      if (!planned.ok || !planned.source) return setToast({ tone: 'error', message: planned.message || '无法安全修改对象显隐' });
      if (codeRef.current !== before) return setToast({ tone: 'error', message: '代码已变化，请重新修改对象显隐' });
      next = planned.source;
    }
    if (next === codeRef.current) return setToast({ tone: "error", message: `无法保存 ${target} 的显隐状态。` });
    pushAppSnapshot();
    const live = await window.studio.setObjectVisibility({ name: target, visible });
    if (!live.ok) return setToast({ tone: "error", message: live.message });
    await persistLiveMutation(next, visible ? `已全局显示 ${target}` : `已在整个时间线上隐藏 ${target}`);
  }
  async function deleteTimelineObject(target: string) {
    if (!target || target === "摄像机") return;
    const original = codeRef.current;
    const removed = await window.studio.planObjectDeletion(original,target,selectedSceneRef.current);
    if (!removed.ok || !removed.source || !removed.targets) return setToast({tone:"error",message:removed.message || "无法安全删除该对象"});
    const dependents = removed.targets.filter(name => name !== target && !name.startsWith("studio_annotation_"));
    if (dependents.length && !window.confirm(`这个对象有依赖，删除它会把以下内容也删除：\n${dependents.map(name => sceneObjectLabel(name,sceneModel.objects.find(item=>item.name===name)?.type || "Object")).join("、")}\n确定要继续吗？`)) return;
    if (codeRef.current !== original) return setToast({tone:"info",message:"代码已变化，请重新执行删除"});
    setTimelineMenu(null);
    if (removed.source === codeRef.current) return setToast({ tone: "error", message: `没有找到 ${target} 对应的可删除代码。` });
    pushAppSnapshot();
    const nextObjectKeys = { ...objectKeyframesRef.current };
    removed.targets.forEach((name) => delete nextObjectKeys[name]);
    setObjectKeyframes(nextObjectKeys);
    const keyResult = await window.studio.saveObjectKeyframes({ version: 1, objects: nextObjectKeys });
    if (!keyResult.ok) return setToast({ tone: "error", message: keyResult.message });
    setSelectedObjectName(null);
    await commitTimelineEdit(removed.source, playheadRef.current, `已删除 ${target}${removed.targets.length > 1 ? ` 及 ${removed.targets.length - 1} 个附属对象` : ""}，${displayShortcut(shortcuts.undo)} 可以恢复`);
  }

  function insertExitFromMenu() {
    if (!timelineMenu?.object) return;
    const alreadyHasExit = sceneModel.clips.some((clip) => clip.target === timelineMenu.object!.name && clip.role === "exit");
    if (alreadyHasExit) {
      setToast({ tone: "info", message: "这个对象已经有退场动画，可以直接拖动或右键修改它。" });
      setTimelineMenu(null);
      return;
    }
    const next = addExitAnimation(code, timelineMenu.object, timelineMenu.time);
    setTimelineMenu(null);
    void commitTimelineEdit(next, timelineMenu.time, uiMessage("已在 {time} 秒添加 1 秒淡出",{time:timelineMenu.time.toFixed(2)}));
  }

  async function openAnimationCatalog() {
    setAnimationCatalogOpen(true);
    if (!animationCatalog.length || !apiCatalog.length) {
      const [animations, apis] = await Promise.all([window.studio.listAnimationCatalog(), window.studio.listApiCatalog()]);
      setAnimationCatalog(animations);
      setApiCatalog(apis);
    }
  }

  async function applyLibraryExample(example: LibraryExample) {
    setAnimationCatalogOpen(false);
    if (aiBusy) return;
    setAiBusy(true);
    const targetHint = selectedObjectName ? `优先应用到当前选中的对象 ${selectedObjectName}` : "根据当前场景选择合适对象";
    const request = `请把中文案例库中的“${example.title}”安全地应用到当前项目，${targetHint}。保留我已有的代码和时间线，只生成待审阅修改。案例代码：\n${example.code}`;
    setLogs((items) => [...items, `案例库：正在生成“${example.title}”的待审阅修改…`]);
    const saved = await save(false);
    if (!saved.ok) { setAiBusy(false); return; }
    const result = await window.studio.requestAI(request);
    if (result.ok && result.proposal) {
      setProposal(result.proposal);
      const hunks = buildDiffHunks(result.proposal.baseContent, result.proposal.proposedContent);
      setDiffChoices(Object.fromEntries(hunks.map((hunk) => [hunk.id, "ai"])));
      setReviewMessage("");
    } else setToast({ tone: "error", message: result.message });
    setAiBusy(false);
  }

  async function togglePause() {
    const result = await window.studio.togglePause();
    if (!result.ok) setToast({ tone: "error", message: result.message });
  }

  const playbackCompletedRef = useRef(false);
  playbackHandlerRef.current=handlePlayPause;
  async function handlePlayPause() {
    if (filmActivity) return;
    if (isCommunityScene(codeRef.current)) {await playCommunity();return;}
    studioScrub.cancel();
    if(localSessionRef.current){await window.studio.stopScene();localSessionRef.current=false;sceneRunningRef.current=false;const saved=await window.studio.saveScene(codeRef.current);if(!saved.ok)return setToast({tone:"error",message:saved.message});setSavedCode(saved.content||codeRef.current);}
    // One physical click/Space press represents one intent. Queuing another
    // toggle while a live seek is still replacing the native scene can apply
    // the inverse intent a moment later and look like an automatic pause.
    if (playPauseBusyRef.current) return;
    playPauseBusyRef.current = true;
    try {
      const duration = timelineDurationRef.current;
      const atTimelineEnd = playbackCompletedRef.current || (duration > 0 && playheadRef.current >= duration - Math.max(.04, 1 / 30));
      const seekStillSettling = liveSeekPendingRef.current || liveSeekTargetRef.current !== null;

      // Timeline reconstruction is already building the requested frame. Keep
      // that one process and update its explicit pause intent, including when
      // the click arrives while the old process is still being replaced.
      if (seekStillSettling) {
        const nextPaused = !liveSeekDesiredPausedRef.current;
        liveSeekDesiredPausedRef.current = nextPaused;
        scenePausedRef.current = nextPaused;
        setScenePaused(nextPaused);
        if (!nextPaused) setPreviewMessage(`正在从 ${playheadRef.current.toFixed(2)} 秒继续播放…`);
        const result = await window.studio.setPaused(nextPaused, true);
        if (!result.ok && !liveSeekPendingRef.current) setToast({ tone: "error", message: result.message });
        return;
      }

      // A warm scene with no seek in flight can toggle without reconstruction.
      if (sceneRunningRef.current && !atTimelineEnd) {
        const nextPaused = !scenePausedRef.current;
        liveSeekDesiredPausedRef.current = nextPaused;
        const result = await window.studio.setPaused(nextPaused, true);
        if (!result.ok) setToast({ tone: "error", message: result.message });
        return;
      }

      // A pending scrub owns an older "start paused" launch. Supersede that
      // whole launch with one explicit play intent; merely toggling its current
      // process races with reconstruction and can pause again on arrival.
      const target = atTimelineEnd ? 0 : Math.max(0, playheadRef.current);
      const requestId = ++liveSeekRequestRef.current;
      liveSeekPendingRef.current = true;
      liveSeekTargetRef.current = { requestId, time: target };
      liveSeekDesiredPausedRef.current = false;
      playheadRef.current = target;
      liveTimeFloorRef.current = target;
      scenePausedRef.current = false;
      setPlayhead(target);
      setScenePaused(false);
      setHybridSeeking(Boolean(exactFrameUrlRef.current));
      setPreviewMessage(atTimelineEnd ? "正在回到开头并继续播放…" : `正在从 ${target.toFixed(2)} 秒继续播放…`);

      const saved = dirty ? await save(false) : { ok: true, content: codeRef.current } as CommandResult;
      if (!saved.ok) {
        liveSeekPendingRef.current = false;
        liveSeekTargetRef.current = null;
        setHybridSeeking(false);
        return;
      }
      const result = await window.studio.seekLiveScene(target, {
        sceneName: selectedScene,
        quality,
        startPaused: false,
        timelineDuration: timelineDurationRef.current,
      }).catch(error => ({ ok: false, message: error instanceof Error ? error.message : "播放失败，请重试" }));
      sceneRunningRef.current = result.ok;
      if (!result.ok) {
        liveSeekPendingRef.current = false;
        liveSeekTargetRef.current = null;
        setHybridSeeking(false);
        setToast({ tone: "error", message: result.message });
      }
    } finally {
      playPauseBusyRef.current = false;
    }
  }

  async function startKeyboardTransform(mode: "move" | "rotate" | "scale") {
    setReplaySession(false);
    proxyVideoRef.current?.pause();setVideoPlaying(false);
    // Keyboard G/R/S are modal viewport operations, so they must always run on
    // the live OpenGL frame. Restore that frame automatically when playback or
    // an exact-frame timeline overlay has temporarily replaced it.
    ++proxyPlaybackRequestRef.current;
    pendingProxyPlaybackRef.current = false;
    proxyVideoRef.current?.pause();
    if (videoPlayingRef.current) setVideoPlaying(false);
    setPreviewMode("interactive");
    setHybridSeeking(false);

    if (!sceneRunningRef.current) {
      const saved = dirty ? await save(false) : { ok: true, content: codeRef.current } as CommandResult;
      if (!saved.ok) return;
      sceneRunningRef.current = true;
      const started = await window.studio.runScene({
        sceneName: selectedScene,
        quality,
        startTime: playheadRef.current,
        startPaused: true,
        timelineDuration: timelineDurationRef.current,
      });
      if (!started.ok) {
        sceneRunningRef.current = false;
        setToast({ tone: "error", message: started.message });
        return;
      }
    } else if (!scenePausedRef.current) {
      const paused = await window.studio.togglePause();
      if (!paused.ok) {
        setToast({ tone: "error", message: paused.message });
        return;
      }
    }

    const result = await window.studio.startModalTransform(mode);
    if (!result.ok) setToast({ tone: "error", message: result.message });
  }

  async function setStandardCameraView(view: CameraView) {
    if (view === "left" || view === "right") setWorkPlane("yz");
    if (view === "front" || view === "back") setWorkPlane("xz");
    if (view === "top" || view === "bottom") setWorkPlane("xy");
    const result = await window.studio.setCameraView(view);
    if (!result.ok) setToast({ tone: "error", message: result.message });
    else setToast({ tone: "success", message: result.message });
  }

  async function setViewportInteractionMode(mode: InteractionMode) {
    if(replaySession)await seekTimeline(playheadRef.current);
    setInteractionModeState(mode);
    const result = await window.studio.setInteractionMode(mode);
    if (!result.ok) setToast({ tone: "error", message: result.message });
  }

  const restoringCanvasInteractionRef = useRef(false);
  async function restoreCanvasInteraction() {
    if ((!replaySession && sceneRunningRef.current) || restoringCanvasInteractionRef.current || liveSeekPendingRef.current || exporting) return;
    restoringCanvasInteractionRef.current = true;
    try {
      // Cached videos and the last frame of a stopped scene are presentation
      // surfaces, not editable objects. Restore either at the current time.
      await seekTimeline(playheadRef.current);
    } catch (error) {
      setToast({ tone: 'error', message: error instanceof Error ? error.message : '恢复交互失败' });
    } finally {
      restoringCanvasInteractionRef.current = false;
    }
  }


  async function commitSceneObject(request: AnnotationRequest, kind: SceneAddKind, content = "") {
    if (!requireManimGL()) return;
    pushAppSnapshot();
    const requestedTime = playheadRef.current;
    const plane = workPlaneRef.current;
    const previousNames = new Set(parseSceneModel(codeRef.current, selectedSceneRef.current).objects.map((object) => object.name));
    let next = insertAnnotation(codeRef.current, request, kind, content, plane, requestedTime);
    next = markInternalConstructionVertices(next, request.internalVertices || []);
    const createdObject = parseSceneModel(next, selectedSceneRef.current).objects.find((object) => !previousNames.has(object.name));
    if (createdObject) {
      selectedObjectNameRef.current = createdObject.name;
      setSelectedObjectName(createdObject.name);
    }

    if (request.liveCommitted) {
      await persistLiveMutation(next, kind === "point" ? "点已创建" : kind === "polyline" ? "线已创建" : "对象已创建");
      return;
    }

    const fixed = request.fixed.slice(0, 3).map(Number);
    setCreationGhost({
      kind,
      fixed: [
        Number.isFinite(fixed[0]) ? fixed[0] : 0,
        Number.isFinite(fixed[1]) ? fixed[1] : 0,
        Number.isFinite(fixed[2]) ? fixed[2] : 0,
      ],
    });
    setHybridSeeking(true);
    const displayTime = requestedTime + 1.0;
    codeRef.current = next;
    setCode(next);
    const saved = await window.studio.saveScene(next);
    if (codeRef.current !== next) return;
    if (!saved.ok) {
      setCreationGhost(null);
      setHybridSeeking(false);
      return setToast({ tone: "error", message: saved.message });
    }
    const normalized = saved.content || next;
    codeRef.current = normalized;
    setCode(normalized);
    setSavedCode(normalized);
    setPlayhead(displayTime);
    window.studio.seekExactFrame(selectedSceneRef.current, displayTime, normalized);
    setToast({ tone: "success", message: `${request.target ? `已添加到 ${request.target}` : `已创建在 ${plane.toUpperCase()} 工作平面`} · 时间 ${requestedTime.toFixed(2)} 秒` });
    const live = sceneRunningRef.current
      ? await window.studio.seekLiveScene(displayTime, { sceneName: selectedSceneRef.current, quality: qualityRef.current, startPaused: true, timelineDuration: timelineDurationRef.current })
      : await window.studio.runScene({ sceneName: selectedSceneRef.current, quality: qualityRef.current, startTime: displayTime, startPaused: true, timelineDuration: timelineDurationRef.current });
    if (codeRef.current !== normalized) return;
    if (!live.ok) {
      setCreationGhost(null);
      setHybridSeeking(false);
      setToast({ tone: "error", message: live.message });
    }
  }
  async function createSceneObjectFromMenu(payload: AnnotationRequest & { kind: string }) {
    if (payload.kind === "compound" && Array.isArray(payload.parts) && payload.parts.length) {
      pushAppSnapshot();
      const requestedTime = playheadRef.current;
      const plane = workPlaneRef.current;
      let next = codeRef.current;
      for (const part of payload.parts) {
        const kind = part.kind as SceneAddKind;
        next = insertAnnotation(next, part, kind, "", plane, requestedTime);
      }
      next = markInternalConstructionVertices(next, payload.internalVertices || []);
      await persistLiveMutation(next, payload.shape === "square" ? "正方形已创建" : "长方形已创建");
      return;
    }
    const requestedKind = payload.kind as SceneAddKind;
    if (requestedKind === "camera_key") return void recordCameraKeyframe();
    if (requestedKind === "character") {
      const assets = await window.studio.ensureCharacterAssets();
      if (!assets.ok) return setToast({ tone: "error", message: assets.message });
    }
    const mappedKind: SceneAddKind = requestedKind === "subdivide" ? "point" : requestedKind === "extend" ? "line" : requestedKind;
    const content = typeof payload.content === "string" ? payload.content : mappedKind === "text" ? "文字" : mappedKind === "formula" ? "x^2" : mappedKind === "brace" ? "尺寸" : mappedKind === "label" ? (payload.target || "标签") : "";
    await commitSceneObject(payload, mappedKind, content);
  }

  async function createAnnotation(kind: AnnotationKind, content: string) {
    if (!annotationPalette) return;
    const request = annotationPalette.request;
    setAnnotationPalette(null);
    await commitSceneObject(request, kind, content);
  }

  async function askAI() {
    const request = prompt.trim();
    if (!request || aiBusy || proposal) return;
    if (window.studioStore && !config.apiKeyConfigured) { openAssistantSettings(); return; }
    setPrompt("");
    setAiBusy(true);
    setAiElapsed(0);
    setAiProgress({ active: true, phase: "connecting", message: "正在连接动画助手…", startedAt: Date.now(), elapsedMs: 0 });
    setLogs((items) => [...items, ...(window.studioStore ? [] : [`你：${request}`]), "AI 正在生成可审阅的代码提案…"]);
    try {
      const saved = await save();
      if (!saved.ok) { setPrompt(request); setAiProgress(current => ({...current!, active:false, phase:"failed", message:saved.message})); return; }
      const combined=[...aiConversation,`用户：${request}`].join("\n");
      const result = await window.studio.requestAI(combined);
      if(result.ok && result.question){setAiQuestion(result.question);setAiConversation([...aiConversation,`用户：${request}`,`助手：${result.question}`]);setAiProgress(null);return;}
      if (result.ok && result.proposal) {
        setAiQuestion(null);setAiConversation([]);
        setProposal(result.proposal);
        const hunks = buildDiffHunks(result.proposal.baseContent, result.proposal.proposedContent);
        setDiffChoices(Object.fromEntries(hunks.map((hunk) => [hunk.id, "ai"])));
        setReviewMessage("");
      } else {
        setAiProgress(current=>({...current!,active:false,phase:"failed",message:result.message}));
        setPrompt(request);
        setLogs((items) => [...items, `AI：${result.message}`]);
        setToast({ tone: "error", message: result.message });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setLogs((items) => [...items, `AI：${message}`]);
      setAiProgress(current=>({...current!,active:false,phase:"failed",message}));
      setPrompt(request);
      setToast({ tone: "error", message: `AI 请求中断：${message}` });
    } finally {
      setAiBusy(false);
    }
  }

  async function cancelAI() {
    if (!aiBusy) return;
    setAiProgress((current) => current ? { ...current, phase: "cancelling", message: "正在取消…" } : current);
    const result = await window.studio.cancelAI();
    if (!result.ok) setToast({ tone: "error", message: result.message });
  }

  async function applyReview() {
    if (!proposal) return;
    if (diffHunks.some((hunk) => diffChoices[hunk.id] === "pending")) {
      setReviewMessage("请先处理每一处修改：接受 AI 建议或保留你的版本。");
      return;
    }
    if (codeRef.current !== proposal.baseContent) {
      setReviewMessage("生成提案后代码已被修改，请保留当前编辑并重新请求 AI。");
      return;
    }
    const before = currentSnapshot();
    setReviewBusy(true);
    try {
    const merged = mergeHunks(proposal.baseContent, diffHunks, diffChoices);
    const result = await window.studio.applyAIProposal(proposal.id, merged);
    if (result.ok && result.content) {
      pushAppSnapshot(before);
      codeRef.current = result.content;
      setCameraKeyframes(parseCameraKeyframes(result.content));
      setCode(result.content);
      setSavedCode(result.content);
      if (result.scenes) {
        setScenes(result.scenes);
        setSelectedScene(result.scenes.includes(selectedSceneRef.current) ? selectedSceneRef.current : result.scenes[0]);
      }
      setProposal(null);
      setReviewMessage("");
    } else if (result.conflict) {
      setReviewMessage(result.message || "检测到项目冲突，已停止应用。请基于当前编辑重新请求 AI。");
      if (result.currentContent) {
        setCode(result.currentContent);
        setSavedCode(result.currentContent);
      }
    } else setReviewMessage(result.message);
    } catch (error) {
      setReviewMessage(`应用修改失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setReviewBusy(false);
    }
  }

  async function rejectReview() {
    if (proposal) await window.studio.rejectAIProposal(proposal.id);
    setProposal(null);
    setReviewMessage("");
  }

  const currentFolder = projectList.projects.find(p => p.name === config.projectName)?.folder;
  const folderScenes = useMemo(() => currentFolder ? projectList.projects.filter(p => p.folder === currentFolder && !p.archived).sort(chapterOrder) : [], [currentFolder, projectList]);
  const { cards, trash, folderNames, searching } = useMemo(
    () => projectBrowser(projectList, projectTab, projectFolder, projectSearch, projectSort),
    [projectList, projectTab, projectFolder, projectSearch, projectSort]
  );
  const listStatus = !projectListReady ? (projectListError ? "无法读取项目列表" : "正在读取项目…") : "";
  const emptyText = listStatus || (searching ? "没有匹配的项目" : projectTab === "trash" ? "回收站是空的" : projectFolder ? "这个文件夹里还没有项目" : projectTab === "archived" ? "还没有归档项目" : "创建你的第一个动画项目");
  function changeFolder(name: string | null) {
    setProjectFolder(name);
    setProjectSearch("");
    if (projectHome.current) projectHome.current.scrollTop = 0;
  }
  async function restoreFromTrash(item: TrashInfo) {
    if (projectBusy) return;
    setProjectBusy(true);
    try {
      const result = await window.studio.restoreProject(item.id);
      if (!result.ok) return setToast({ tone: "error", message: result.message });
      await refreshProjects(result.data);
      setToast({ tone: "success", message: uiMessage("已恢复“{name}”",{name:result.name || item.name}) });
    } catch (error) {
      setToast({ tone: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      setProjectBusy(false);
    }
  }
  async function assignFolder(name: string, folder: string) {
    const result = await window.studio.setProjectFolder(name, folder || null);
    if (result.ok) await refreshProjects(result.data);
    else setToast({ tone: "error", message: result.message });
  }
  async function updateFolder(name:string,changes:{pinned?:boolean;archived?:boolean}) {
    const result=await window.studio.updateProjectFolder(name,changes);
    if(result.ok)await refreshProjects(result.data);
    else setToast({tone:"error",message:result.message});
  }

  return (
    <div className={`app-shell ${previewFocus ? "preview-focus-mode" : ""}`}>
      <StudioTooltips />
      <UpdateNotice isBlocked={() => codeRef.current !== savedCode || Boolean(proposal) || modalOpen || projectBusy || aiBusy || reviewBusy || exporting || sceneRunning || proxyRendering || timelineDragActiveRef.current} />
      <header className="titlebar" data-tauri-drag-region="deep"><div className="brand"><img draggable={false} className="brand-mark" src="./manim-v2.png" alt="" /><span>Manim Studio</span>{IS_MAC && <span className="light-indicator" title={lightRendering?"当前空间不足 16 GiB，本次使用轻量渲染。低于 4 GiB 时暂停渲染。":undefined}>{lightRendering?ui("轻量渲染"):""}</span>}{!IS_MAC && <span className="version">1.0.20</span>}</div><div className="titlebar-actions">
          {view === "studio" && <button className="icon-button" title={ui("返回项目")} disabled={exporting || filmActivity || aiBusy || reviewBusy || projectBusy} onClick={returnToProjects}><ArrowLeft size={17} /></button>}
          {view === "studio" && <button className="icon-button" title={ui(community ? "此工具只适用于 ManimGL 工程。" : "导入 GeoGebra 文件（.ggb）")} aria-label={ui("导入 GeoGebra 文件（.ggb）")} disabled={community || projectBusy || exporting || aiBusy || reviewBusy || Boolean(proposal)} onClick={importGgb}><FileUp size={17} /></button>}
          {view === "studio" && <button className="icon-button" title={ui(community ? "此工具只适用于 ManimGL 工程。" : "导入 Blender 动画")} aria-label={ui("导入 Blender 动画")} disabled={community || projectBusy || exporting || aiBusy || reviewBusy || Boolean(proposal)} onClick={() => setBlenderImportOpen(true)}><FileVideo size={17} /></button>}
          {view === "studio" && <button className="icon-button" title={ui("打开项目文件夹")} onClick={() => window.studio.openProject()}><FolderOpen size={17} /></button>}
          <button className="icon-button" title={ui("快捷键设置")} onClick={() => setShortcutsOpen(true)}><Keyboard size={17} /></button>
          <button className="icon-button" title={ui("设置")} onClick={() => setSettingsOpen(true)}><Settings size={17} /></button>
        </div></header>

      {view === "projects" ? (
        <main className="project-home" ref={projectHome}>
          <section className="project-hero">
            <div>
              
              <h1 title={projectFolder || undefined}>{projectFolder || ui("我的项目")}</h1>
              
            </div>
            <div className="project-hero-actions">
              <button className="cancel-button" disabled={projectBusy} onClick={() => setProjectDialog({ mode: "folder" })}><FolderPlus size={18} />{ui("新建文件夹")}</button>
              <button className="primary-action" disabled={projectBusy} onClick={() => setProjectDialog({ mode: "create" })}><Plus size={18} />{ui("新建项目")}</button>
            </div>
          </section>
          <section className="project-browser panel">
            <ProjectToolbar tab={projectTab} folder={projectFolder} query={projectSearch} sort={projectSort}
              count={projectTab === "trash" ? trash.length : cards.length} trashCount={projectList.trash.length}
              mac={IS_MAC} blocked={projectBusy || modalOpen} onSearch={setProjectSearch} onSort={setProjectSort}
              error={projectListError} onRetry={() => void refreshProjects()}
              onTab={tab => { setProjectTab(tab); setProjectFolder(null); }} />
            {projectFolder && <div className="project-folder-breadcrumb"><button onClick={() => changeFolder(null)}><ArrowLeft size={15}/>{projectTab === "archived" ? ui("已归档") : ui("全部项目")}</button><FolderOpen size={15}/><strong title={projectFolder}>{projectFolder}</strong></div>}
            {projectTab === "trash" ? (
              <div className="trash-list">
                {!trash.length && <EmptyProjects text={ui(emptyText)} searching={searching && projectListReady} />}
                {trash.map(item => (
                  <div className="trash-row" key={item.id}>
                    <div><Trash2 size={16} /><span title={item.name}>{item.name}</span>{item.kind === "folder" && <small>{ui("文件夹 ·") + " "}{item.count ?? 0} {" " + ui("项")}</small>}</div>
                    <button disabled={projectBusy} aria-label={ui("恢复") + " " + item.name} onClick={() => void restoreFromTrash(item)}>{ui("恢复")}</button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="project-grid" onKeyDown={navigateProjectGrid}>
                {!cards.length && <EmptyProjects text={ui(emptyText)} searching={searching && projectListReady} />}
                {cards.map((card, order) => {
                  if (card.kind === "folder") {
                    const { scenes, flags, label: folder } = card;
                    const cover = scenes.find(p=>p.thumbnail)?.thumbnail;
                    const open = () => { if (!projectBusy) changeFolder(folder); };
                    return <article style={{order}} className={"project-card project-folder-card"+(flags.pinned?" is-pinned":"")} key={card.key} role="button" aria-label={`${ui("打开文件夹") + " "}${folder}`} tabIndex={0} onClick={open}>
                      <ProjectThumbnail thumbnail={cover} kind={flags.pinned?ui("置顶 · 文件夹"):ui("文件夹 · MANIMGL")} />
                      <div className="project-card-body"><div><strong title={folder}>{folder}</strong><span>{scenes.length} {scenes.length===1 && document.documentElement.lang==="en"?"scene":ui("个场景")}</span></div>
                        <div className="project-actions">
                          <button title={flags.pinned?ui("取消置顶"):ui("置顶")} aria-pressed={!!flags.pinned} disabled={projectBusy} onClick={e=>{e.stopPropagation();void updateFolder(folder,{pinned:!flags.pinned});}}><Pin size={14}/></button>
                          <button title={ui("重命名")} disabled={projectBusy} onClick={e=>{e.stopPropagation();setProjectDialog({mode:"renameFolder",folder});}}><MoreHorizontal size={15}/></button>
                          <button title={flags.archived?ui("取消归档"):ui("归档")} disabled={projectBusy} onClick={e=>{e.stopPropagation();void updateFolder(folder,{archived:!flags.archived});}}><Archive size={14}/></button>
                          <button className="danger" title={ui("删除整个文件夹")} disabled={projectBusy} onClick={e=>{e.stopPropagation();setPendingTrash({name:folder,kind:'folder',count:projectList.projects.filter(p=>p.folder===folder).length});}}><Trash2 size={14}/></button>
                        </div>
                      </div>
                    </article>;
                  }
                  const { project } = card;
                  const location = project.folder && !projectFolder ? project.folder + " · " : "";
                  return <article style={{order}} className={"project-card" + (project.pinned ? " is-pinned" : "")} key={card.key} role="button" tabIndex={0} aria-label={`${ui("打开项目") + " "}${projectLabel(project)}`} onClick={() => !projectBusy && openProject(project.name)}>
                    <ProjectThumbnail thumbnail={project.thumbnail} kind={project.pinned ? ui("置顶 · MANIMGL") : "MANIMGL"} error={project.thumbnailError} />
                    <div className="project-card-body">
                      <div><strong title={projectLabel(project)}>{projectLabel(project)}</strong><span title={project.folder || undefined}>{location}{formatDate(project.updatedAt)} {" " + ui("更新")}</span></div>
                      <div className="project-actions">
                        <button title={project.pinned ? ui("取消置顶") : ui("置顶")} aria-pressed={Boolean(project.pinned)} disabled={projectBusy} onClick={async (event) => { event.stopPropagation(); const result = await window.studio.pinProject(project.name, !project.pinned); if (result.ok) { await refreshProjects(result.data); setToast({ tone: "success", message: project.pinned ? "已取消置顶" : "项目已置顶" }); } else setToast({ tone: "error", message: result.message }); }}><Pin size={14} /></button>
                        <select aria-label={ui("移动到文件夹：") + project.name} title={ui("移动到文件夹")} value={project.folder || ""} onClick={e=>e.stopPropagation()} onChange={e=>void assignFolder(project.name,e.target.value)}><option value="">{ui("未分组")}</option>{folderNames.map(folder=><option key={folder} value={folder}>{folder}</option>)}</select>
                        <button title={ui("复制")} onClick={async (event) => { event.stopPropagation(); const result = await window.studio.duplicateProject(project.name); if (result.ok) { await refreshProjects(result.data); setToast({ tone: "success", message: uiMessage("已复制为“{name}”",{name:result.name}) }); } else setToast({ tone: "error", message: result.message }); }}><Copy size={14} /></button>
                        <button title={ui("重命名")} onClick={(event) => { event.stopPropagation(); setProjectDialog({ mode: "rename", project }); }}><MoreHorizontal size={15} /></button>
                        <button title={project.archived ? ui("取消归档") : ui("归档")} onClick={async (event) => { event.stopPropagation(); const result = await window.studio.archiveProject(project.name, !project.archived); if (result.ok) { await refreshProjects(result.data); setToast({ tone: "success", message: project.archived ? "已取消归档" : "项目已归档" }); } else setToast({ tone: "error", message: result.message }); }}><Archive size={14} /></button>
                        <button className="danger" title={ui("移入回收站")} onClick={(event) => { event.stopPropagation(); setPendingTrash(project); }}><Trash2 size={14} /></button>
                      </div>
                    </div>
                  </article>;
                })}
              </div>
            )}
          </section>
        </main>
      ) : (
        <>
          <DockWorkspace ref={dockRef} onBusy={setLayoutDragging} onPreviewVisible={setDockPreviewVisible} focus={previewFocus} panels={{
explorer:<aside className="workspace-sidebar panel scene-explorer">
                <div className="panel-heading"><div><Files size={15} /><span>{ui("资源管理器")}</span></div></div>
                <div className="explorer-section scene-files">
                  <div className="explorer-caption"><ChevronDown size={14} /><strong>{currentFolder || config.projectName}</strong></div>
                  {folderScenes.length ? folderScenes.map(p=><button key={p.name} title={p.name + "/scene.py"} disabled={projectBusy || exporting || aiBusy || reviewBusy} className={"file-row " + (p.name===config.projectName ? "active" : "")} onClick={()=>{if(p.name!==config.projectName) void openProject(p.name);}}><Code2 size={15}/><span>{projectLabel(p)}</span>{p.name===config.projectName && dirty && <i>●</i>}</button>) : <button className="file-row active"><Code2 size={15}/><span>scene.py</span>{dirty && <i>●</i>}</button>}
                </div>
                <div className="explorer-divider" role="separator" aria-label="调整章节列表与参数区高度" aria-orientation="horizontal" tabIndex={0} onKeyDown={e=>{if(!['ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();const list=e.currentTarget.previousElementSibling as HTMLElement;list.style.height=Math.max(70,list.offsetHeight+(e.key==='ArrowDown'?20:-20))+'px';}} onPointerDown={e=>{e.preventDefault();const list=e.currentTarget.previousElementSibling as HTMLElement;const parent=e.currentTarget.parentElement!;const start=e.clientY,base=list.offsetHeight;const scale=list.getBoundingClientRect().height/Math.max(1,base);e.currentTarget.setPointerCapture(e.pointerId);const move=(event:PointerEvent)=>{list.style.height=Math.max(70,Math.min(parent.clientHeight-150,base+(event.clientY-start)/scale))+'px';};const end=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end);};window.addEventListener('pointermove',move);window.addEventListener('pointerup',end);window.addEventListener('pointercancel',end);}} />
                <div className="explorer-details">
                <div className="explorer-section outline-section">
                  <div className="explorer-caption"><ChevronDown size={14} /><strong>{ui("场景大纲")}</strong></div>
                  {scenes.map((scene) => {
                    const insight = sceneInsights.find((item) => item.name === scene);
                    return <button ref={selectedScene === scene ? selectedSceneButtonRef : undefined} className={`symbol-row ${selectedScene === scene ? "selected" : ""} ${insight ? "described" : ""}`} key={scene} title={insight?.summary || scene} onClick={() => void changeSelectedScene(scene)}><Box size={14} /><div><span>{insight?.title || scene}</span>{insight && <small>{scene}</small>}</div>{insight && <em>{insight.categoryLabel}</em>}</button>;
                  })}
                </div>
                <div className="explorer-section object-section">
                  <div className="explorer-caption"><ChevronDown size={14} /><strong>{ui("数学对象")}</strong><span className="object-count">{sceneModel.objects.length}</span></div>
                  <input className="object-search" aria-label={ui("搜索对象")} placeholder={ui("搜索名称、变量或类型")} value={objectQuery} onChange={e=>setObjectQuery(e.target.value)} />
                  {objectRename && <input className="object-search" aria-label={ui("重命名对象")} autoFocus value={objectRename.value} onChange={e=>setObjectRename({...objectRename,value:e.target.value})} onKeyDown={e=>{if(e.key==='Escape')setObjectRename(null);if(e.key==='Enter'){const obj=sceneModel.objects.find(o=>o.name===objectRename.name);if(obj)void renameObjectLabel(obj,objectRename.value);}}} />}
                  {sceneModel.objects.length === 0 && <div className="object-empty">{ui("当前代码没有可安全识别的对象")}</div>}
                  {objectQuery && !sceneModel.objects.some(o=>[objectTitle(o),o.description,o.name,o.type,sceneTypeLabel(o.type)].join(" ").toLowerCase().includes(objectQuery.trim().toLowerCase())) && <div className="object-empty">{ui("没有匹配的对象")}</div>}
                  {sceneModel.objects.filter(object=>[objectTitle(object),object.description,object.name,object.type,sceneTypeLabel(object.type)].join(" ").toLowerCase().includes(objectQuery.trim().toLowerCase())).map((object) => <button className={`symbol-row ${selectedObjectName === object.name ? "selected" : ""}`} key={`${object.name}-${object.line}`} data-object-name={object.name} onClick={() => selectAndRevealObject(object)} onKeyDown={e=>{if(e.key==="F2"){e.preventDefault();setObjectRename({name:object.name,value:objectTitle(object)});}}} onContextMenu={(event) => { event.preventDefault(); setConfigDoc({ name: object.type, category: "object" }); }} title={`${object.description || objectTitle(object)}\n${object.name} · 第 ${object.line} 行 · F2 改名`}><Box size={13} /><span className="object-label"><strong>{objectTitle(object)}</strong>{selectedObjectName===object.name && object.description && <small>{object.description}</small>}</span></button>)}
                </div>
                <LiveParameters offline={community || (!!storageWarning && !sceneRunning)} source={code} scene={selectedScene} owner={selectedObject?.name||null} objects={sceneModel.objects.map(o=>({name:o.name,label:objectTitle(o)}))} start={startParameterEditing} commit={commitParameter} error={message=>setToast({tone:"error",message})}/>
                {selectedObject && <div className="object-inspector">
                  <div className="inspector-title"><SlidersHorizontal size={14} /><strong>{objectTitle(selectedObject)}</strong><span>{sceneTypeLabel(selectedObject.type)}</span></div>
                  <label className="object-name-field"><span>{ui("名称")}</span><input aria-label={ui("对象名称")} key={selectedObject.name+objectTitle(selectedObject)} defaultValue={objectTitle(selectedObject)} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){e.currentTarget.value=objectTitle(selectedObject);e.currentTarget.blur();}}} onBlur={e=>{if(e.target.value!==objectTitle(selectedObject))void renameObjectLabel(selectedObject,e.target.value);}} /></label>
                  <small className="object-code-name">{selectedObject.name} · 第 {selectedObject.line} {" " + ui("行")}</small>
                  {selectedCubeSize ? <CubeDimensions key={selectedObject.name + selectedCubeSize.values.join(",")} values={selectedCubeSize.values} onApply={async values => {
                    const current = readCubeSize(sceneScopedSource(codeRef.current, selectedSceneRef.current), selectedObject.name);
                    if (current) await commitTimelineEdit(writeCubeSize(codeRef.current, selectedObject.name, current, values), playheadRef.current, "长方体尺寸已保存，关键帧保留", true);
                  }} /> : community || selectedObject.codeControlled ? <div className="code-controlled">{ui("复杂对象由代码控制，Studio 不会强行改写。")}</div> : <PositionGuard source={code} scene={selectedScene} target={selectedObject.name} x={selectedObject.x} y={selectedObject.y}>
                    <p className="parameter-note">{ui("位置偏移：X 向右，Y 向上；相对代码中的原始位置。")}</p>
                    <div className="position-pad" tabIndex={0} aria-label={ui("位置偏移：横向 X，纵向 Y")} onKeyDown={event=>{if(event.key==='Escape')void finishPositionEdit(true);}} onPointerDown={event=>{event.currentTarget.focus();event.currentTarget.setPointerCapture(event.pointerId);beginPositionEdit();}} onPointerMove={event=>{if(!event.currentTarget.hasPointerCapture(event.pointerId))return;const rect=event.currentTarget.getBoundingClientRect();moveSelectedObject(Math.max(-7,Math.min(7,((event.clientX-rect.left)/rect.width-.5)*14)),Math.max(-4,Math.min(4,(.5-(event.clientY-rect.top)/rect.height)*8)));}} onPointerUp={()=>void finishPositionEdit()} onPointerCancel={()=>void finishPositionEdit(true)}>
                      <span className="pad-x"/><span className="pad-y"/><i style={{left:`${((positionDraft?.target===selectedObject.name?positionDraft.x:selectedObject.x)/14+.5)*100}%`,top:`${(.5-(positionDraft?.target===selectedObject.name?positionDraft.y:selectedObject.y)/8)*100}%`}}/>
                    </div>
                    <div className="coordinate-fields">{(['x','y'] as const).map(axis=><label key={axis}>{axis==='x'?ui("水平偏移 X"):ui("垂直偏移 Y")}<input type="number" step="0.1" value={positionDraft?.target===selectedObject.name?positionDraft[axis]:selectedObject[axis]} onFocus={beginPositionEdit} onChange={event=>{const value=event.target.valueAsNumber;if(Number.isFinite(value))moveSelectedObject(axis==='x'?value:(positionDraft?.x??selectedObject.x),axis==='y'?value:(positionDraft?.y??selectedObject.y));}} onBlur={()=>void finishPositionEdit()} onKeyDown={event=>{if(event.key==='Enter')event.currentTarget.blur();if(event.key==='Escape'){event.preventDefault();void finishPositionEdit(true);}}}/></label>)}</div>
                    <span className="inspector-hint"></span>
                  </PositionGuard>}
                </div>}
                </div>
    </aside>,
ai:<aside className={`workspace-sidebar panel ai-panel ${aiBusy?'ai-active':''}`}>
                <div className="panel-heading"><div><WandSparkles size={16} /><span>{ui("动画助手")}</span></div></div>
                {aiQuestion && <div className="ai-question"><p>{aiQuestion}</p><button onClick={()=>{setAiQuestion(null);setAiConversation([]);}}>{ui("取消本次需求")}</button></div>}
                {window.studioStore && <div className="store-guide">
                  <strong>{storeService(config.baseUrl).name} · {config.apiKeyConfigured?ui("本次已配置"):ui("待配置")}</strong>
                  <p>{ui("发送前确认接收方和场景源码，生成后可先审阅再应用。")}</p>
                  <button className="cancel-button" onClick={openAssistantSettings}>{config.apiKeyConfigured?ui("管理 API"):ui("配置 API")}</button>
                </div>}
                <div className="ai-spacer" />
                <div className="prompt-box">
                  <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); askAI(); }
                  }} placeholder={aiQuestion ? ui("回答后继续…") : ui("描述要制作的动画…")} />
                  {aiBusy && <div className="ai-task-pulse compact" aria-hidden="true"/>}
                  <div className="prompt-footer">
                    <span title={aiBusy ? aiProgress?.message || ui("正在生成可审阅提案") : ui("Enter 发送 · Shift+Enter 换行")}>{aiBusy ? `${aiProgress?.message || "正在生成可审阅提案"} · ${Math.floor(aiElapsed / 60000) > 0 ? `${Math.floor(aiElapsed / 60000)}分` : ""}${String(Math.floor((aiElapsed % 60000) / 1000)).padStart(2, "0")}${ui("秒")}` : ui("Enter 发送")}</span>
                    {aiBusy
                      ? <button className="ai-cancel-button" title={ui("取消这次生成")} onClick={cancelAI}><X size={15} /></button>
                      : <button title={ui("发送 · Enter（Shift+Enter 换行）")} aria-label={ui("发送需求")} disabled={!prompt.trim() || Boolean(proposal)} onClick={askAI}><Send size={15} /></button>}
                  </div>
                </div>
</aside>,
exports:<aside className="workspace-sidebar panel export-sidebar">
                <div className="panel-heading"><div><Video size={15} /><span>{ui("导出")}</span></div>
                  <button className="mini-icon" title={ui("导出当前场景")} aria-label={ui("导出当前场景")} disabled={exporting || filmActivity || projectBusy} onClick={() => setExportDialogOpen(true)}><Download size={15} /></button>
                </div>
                <div className="sidebar-export-list">
                  {exportHistory.length === 0 ? <div className="sidebar-empty"><FileVideo size={28} /><span>{ui("还没有导出记录")}</span></div> : exportHistory.map(exportHistoryRow)}
                </div>
                {!window.studioStore && <CeFilmPanel
                  scenes={scenes}
                  projectName={config.projectName}
                  disabled={aiBusy || exporting}
                  source={code}
                  beforeRender={async()=>{
                    await stopCommunityPreview();
                    return !dirty||(await save(false)).ok;
                  }}
                  onActivity={setFilmActivity}
                  onProgress={(message) => setLogs((items) => [...items.slice(-249), `[CE 成片] ${message}`])}
                />}
</aside>,
code:<section className="code-panel panel">
              <div className="panel-heading code-heading">
                <div><Code2 size={16} /><span>scene.py</span>{dirty && <span className="dirty-dot" />}</div>
                <div className="heading-actions"><button className="text-button" title={ui("撤销")} onClick={() => undoUnified(false)}><Undo2 size={14} /><span>{ui("撤销")}</span></button><button className="text-button" title={ui("保存")} onClick={() => save()}><Save size={14} /><span>{ui("保存")}</span></button><button title={ui("关闭代码面板")} onClick={()=>setCodeVisible(false)}><X size={14}/></button></div>
              </div>
              {proposal && <div className="inline-review-bar"><span>{diffHunks.length} {" " + ui("处更改 · 待确认")}</span><button disabled={reviewBusy} onClick={rejectReview}>{ui("放弃")}</button><button className="save-button" disabled={reviewBusy} onClick={applyReview}>{reviewBusy ? ui("应用中…") : ui("确认")}</button></div>}
              {proposal && reviewMessage && <div className="review-warning" role="alert">{reviewMessage}</div>}
              <div className="editor-wrap">{proposal ? <DiffEditor keepCurrentOriginalModel keepCurrentModifiedModel onMount={editor=>{const model=editor.getModel();editor.onDidDispose(()=>queueMicrotask(()=>{model?.original.dispose();model?.modified.dispose();}));}} height="100%" language="python" original={proposal.baseContent} modified={proposal.proposedContent} beforeMount={monaco=>monaco.editor.defineTheme("inline-review",{base:"vs-dark",inherit:true,rules:[],colors:{"diffEditor.insertedTextBackground":"#3b665033","diffEditor.removedTextBackground":"#75454a33","diffEditor.insertedLineBackground":"#28433755","diffEditor.removedLineBackground":"#4d2f3355"}})} theme="inline-review" options={{mouseWheelZoom:false,readOnly:true,renderSideBySide:false,renderOverviewRuler:false,scrollbar:{verticalScrollbarSize:6,horizontalScrollbarSize:6},minimap:{enabled:false},fontSize:codeFontSize,lineHeight:Math.round(codeFontSize*1.55),scrollBeyondLastLine:false,automaticLayout:true}} /> : <Editor height="100%" defaultLanguage="python" value={code} onChange={(value) => setCode(value ?? "")} onMount={(editor,monaco) => { editor.addAction({id:"studio.run-selection",label:"运行选中动画",keybindings:[monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],contextMenuGroupId:"navigation",contextMenuOrder:1,run:()=>localRunRef.current()}); editorRef.current = editor;
                // A hidden or reparented WKWebView may defer ResizeObserver.
                const resizeEditor = () => {
                  const root = editor.getDomNode()?.parentElement;
                  if (root && root.clientWidth > 5 && root.clientHeight > 5) editor.layout({width:root.clientWidth,height:root.clientHeight});
                };
                const layoutTimers=[0,120,450].map(delay=>window.setTimeout(resizeEditor,delay));
                window.addEventListener("resize", resizeEditor);
                editor.onDidDispose(()=>{layoutTimers.forEach(t=>clearTimeout(t));window.removeEventListener("resize",resizeEditor)});
                codeHighlightRef.current = editor.createDecorationsCollection([]); }} theme="vs-dark" options={{
                mouseWheelZoom: false, readOnly: blenderImportOpen,
                scrollbar: { verticalScrollbarSize: 6, horizontalScrollbarSize: 6 }, overviewRulerLanes: 0, minimap: { enabled: false }, fontSize: codeFontSize, fontFamily: IS_MAC ? "SF Mono, Menlo, Monaco, monospace" : "Cascadia Code, Consolas, monospace", fontLigatures: true, lineHeight: Math.round(codeFontSize*1.55),
                padding: { top: 15 }, scrollBeyondLastLine: false, smoothScrolling: true, renderLineHighlight: "gutter", overviewRulerBorder: false, hideCursorInOverviewRuler: true,
                automaticLayout: true, bracketPairColorization: { enabled: true }, guides: { bracketPairs: true, indentation: true }, stickyScroll: { enabled: true }, renderWhitespace: "selection",
              }} />}</div>
</section>,
preview:<section className={community ? "preview-panel panel community-preview" : "preview-panel panel"}>
              <div className="panel-heading preview-heading">
                <div><Box size={16} /><span>{community ? "Manim CE" : ui("实时画面")}</span></div>
                <div className="preview-tools">
                  {community && <button className="ce-preview-toggle mini-icon" title={proxyRendering ? ui("停止预览") : ui("播放 / 暂停")} aria-label={proxyRendering ? ui("停止预览") : ui("播放 / 暂停")} disabled={exporting || filmActivity} onClick={()=>void playCommunity()}>{proxyRendering ? <X size={14}/> : videoPlaying ? <Pause size={14}/> : <Play size={14}/>}</button>}
                  <div className="viewport-tool-switch" role="toolbar" aria-label={ui("几何与视图工具")}>
                    <button className={interactionMode === "view" ? "active" : ""} title={`${ui("镜头控制 ·") + " "}${shortcuts.toolView}`} aria-label={ui("查看")} aria-pressed={interactionMode === "view"} onClick={() => void setViewportInteractionMode("view")}><Hand size={14} /></button>
                    <button className={interactionMode === "select" ? "active" : ""} title={`${ui("选择/移动对象 ·") + " "}${shortcuts.toolSelect}`} aria-label={ui("选择/移动")} aria-pressed={interactionMode === "select"} onClick={() => void setViewportInteractionMode("select")}><MousePointer2 size={14} /></button>
                    <div className="edit-toolbox">
                      <button className={`edit-tool-trigger ${interactionMode === "annotate" ? "active" : ""}`} aria-pressed={interactionMode === "annotate"} title={ui("添加对象")} aria-label={ui("添加对象")} onClick={async () => {
                        if (!sceneRunningRef.current) {
                          const saved = await save(false);
                          if (!saved.ok) return;
                          const started = await window.studio.runScene({ sceneName: selectedSceneRef.current, quality: qualityRef.current, startTime: playheadRef.current, startPaused: true, timelineDuration: timelineDurationRef.current });
                          if (!started.ok) { setToast({ tone: "error", message: started.message }); return; }
                        }
                        if (sceneRunningRef.current) {
                          const paused = await window.studio.setPaused(true);
                          if (!paused.ok) { setToast({tone:"error",message:paused.message}); return; }
                          setScenePaused(true);
                        }
                        await setViewportInteractionMode("annotate");
                      }}><PenTool size={14} /></button>
                    </div>
                    <button className={interactionMode === "edge" ? "active" : ""} title={ui("边编辑 · 悬停预览，单击选中并拖动")} aria-label={ui("边编辑")} aria-pressed={interactionMode === "edge"} onClick={() => void setViewportInteractionMode("edge")}><BetweenHorizontalStart size={14} /></button>
                    {([["move", `移动选中对象 · ${shortcuts.toolMove}`, Move3d], ["rotate", `旋转选中对象 · ${shortcuts.toolRotate}`, Rotate3d], ["scale", `缩放选中对象 · ${shortcuts.toolScale}`, Scale3d]] as Array<[InteractionMode, string, typeof Hand]>).map(([mode, title, Icon]) => <button key={mode} className={interactionMode === mode ? "active" : ""} title={title} aria-label={title} aria-pressed={interactionMode === mode} onClick={() => void setViewportInteractionMode(mode)}><Icon size={14} /></button>)}
                  </div>
                  <span role="status" aria-live="polite" className={`hybrid-preview-status ${hybridSeeking ? "seeking" : previewEmbedded ? "ready" : "loading"}`}>{/失败/.test(previewMessage) ? ui("场景运行失败") : timelineScrubbing ? ui("拖动预览") : hybridSeeking ? ui("正在补算当前帧") : previewEmbedded ? (IS_MAC ? ui("实时交互") : ui("可直接交互")) : IS_MAC && sceneRunning && /独立/.test(previewMessage) ? ui("独立窗口预览") : sceneRunning ? ui("正在准备画面") : ui("预览已停止")}</span>
                  {scenes.length > 1 && <select title={sceneRunning ? ui("场景：停止预览后可切换") : ui("选择要预览的场景")} aria-label={ui("预览场景")} value={selectedScene} disabled={sceneRunning} onChange={(event) => void changeSelectedScene(event.target.value)}>{scenes.map((scene) => <option key={scene} value={scene}>{ui("场景 ·") + " "}{scene}</option>)}</select>}
                  <button className="preview-quality" aria-label={ui("预览画质")} aria-haspopup="listbox" title={ui("预览画质")} disabled={qualityChanging} onClick={async event=>{const r=event.currentTarget.getBoundingClientRect();const next=await window.studio.showQualityMenu({x:r.x,y:r.y,width:r.width,height:r.height},quality);if(next)void changePreviewQuality(next);}}>{qualityChanging ? ui("切换中…") : ({low:"480p",medium:"720p",high:"1080p",ultra:"4K"})[quality]}<ChevronDown size={12}/></button>
                  <button className="mini-icon preview-help" title={ui("交互说明")} onClick={() => setHintsOpen(true)}><CircleHelp size={15} /></button>
                  <button className="mini-icon preview-history" title={ui("导出历史")} onClick={() => setHistoryOpen(true)}><History size={15} /></button>
                  <button className="mini-icon focus-preview-button" title={previewFocus ? ui("退出专注预览") : ui("专注预览")} onClick={() => setPreviewFocus((value) => !value)}>{previewFocus ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>
                </div>
              </div>
              <div className={`viewport-slot ${annotationPalette ? "creating-object" : ""}`}>
                {annotationPalette && <AnnotationPalette state={annotationPalette} plane={workPlane} onClose={() => setAnnotationPalette(null)} onCreate={createAnnotation} />}
                <div
                  className={`viewport ${previewEmbedded && !hybridSeeking ? "native-active" : ""} ${previewHostMoving ? "host-moving" : ""} ${hybridSeeking ? "hybrid-seeking" : ""}`}
                  tabIndex={0}
                  role="region"
                  aria-label={ui("动画预览。滚轮缩放，按住中键或 Option 拖动旋转，加 Shift 拖动平移。")}
                  onKeyUp={macLive.keyUp}
                  onPointerEnter={() => { if (replaySession && !videoPlaying) void restoreCanvasInteraction(); }}
                  onPointerDown={event=>{if(community)return;event.currentTarget.focus();if (!(event.target as Element).closest('button')) void restoreCanvasInteraction();}}
                  onKeyDown={event=>{
                    if (community) return;
                    macLive.keyDown(event);
                    if (event.target === event.currentTarget && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') event.currentTarget.dataset.pasteKind = event.shiftKey ? 'formula' : 'text';
                  }}
                  onBlur={event=>{delete event.currentTarget.dataset.pasteKind;macLive.reset();}}
                  onPaste={event=>{
                    if (community || event.target !== event.currentTarget || document.activeElement !== event.currentTarget) return;
                    event.preventDefault(); event.stopPropagation();
                    const content = event.clipboardData.getData('text/plain');
                    const kind = event.currentTarget.dataset.pasteKind === 'formula' ? 'formula' : 'text';
                    delete event.currentTarget.dataset.pasteKind;
                    if (content.trim()) void commitSceneObject({...lastViewportPointerRef.current}, kind, content);
                  }}
                  ref={viewportRef}
                  onPointerMove={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    if (!rect.width || !rect.height) return;
                    const x = ((event.clientX - rect.left) / rect.width - 0.5) * 14.22;
                    const y = (0.5 - (event.clientY - rect.top) / rect.height) * 8;
                    lastViewportPointerRef.current = { world: [x, y, 0], fixed: [x, y, 0], target: null, targetType: null };
                  }}
                >
                  
                  {community && !storageWarning && (proxyUrl ?
                    <video ref={proxyVideoRef} className="ce-preview-video" key={proxyUrl} src={proxyUrl} muted playsInline preload="auto"
                      onLoadedMetadata={e=>{const length=e.currentTarget.duration;if(Number.isFinite(length))setObservedDuration(length);}}
                      onPlay={()=>{setVideoPlaying(true);setReplaySession(true);}}
                      onPause={()=>setVideoPlaying(false)}
                      onEnded={e=>{setVideoPlaying(false);setPlayhead(e.currentTarget.duration);}}
                      onError={()=>{pendingProxyPlaybackRef.current=false;setProxyUrl(null);setReplaySession(false);setVideoPlaying(false);setToast({tone:"error",message:ui("视频预览加载失败。")});}}/>
                    : <div className="ce-preview-prompt">
                      <button className="cancel-button" disabled={exporting || filmActivity} onClick={()=>void playCommunity()}>
                        {proxyRendering ? <X size={14}/> : <Play size={14}/>}
                        {proxyRendering ? ui("停止预览") : ui("预览视频")}
                      </button>
                      <span role="status" title={proxyStatus}>{proxyRendering ? ui("正在生成视频预览…") : ui("Manim CE · 在导出面板中添加旁白")}</span>
                    </div>)}
                  <div className="mac-live-surface" hidden={!macLive.ready || hybridSeeking || replaySession}>{macLive.element}</div>
                  {IS_MAC && <MacCameraGizmo hidden={!macLive.ready || hybridSeeking || Boolean(replaySession) || exporting} onView={view => void setStandardCameraView(view)} />}
                  {studioScrub.element}
                  {storageWarning && !sceneRunning && !exporting && <div className="storage-rest" onPointerDown={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()}>
                    <div>
                      {starterId ? <img src={"./starters/"+sampleId+".png"} alt={ui("原始模板封面")} /> : lastFrame && <img src={lastFrame} alt="上一次预览" />}
                      <strong>{sampleId ? starterTitle(sampleId)+" " + ui("· 模板封面") : ui("可继续编辑和保存")}</strong>
                      <span role="status">{storageWarning}</span>
                      <div className="storage-actions">
                        {starterId && <button className="cancel-button" onClick={()=>setSampleOpen(true)}>{ui("查看模板样片")}</button>}
                        {!lightRendering && <button type="button" className="cancel-button light-start" disabled={lightPending || projectBusy} title="仅本次启动有效。单任务内存上限 1.25 GiB，合计 1.75 GiB。交换内存增量超过 256 MiB 或磁盘剩余低于 4 GiB 时停止。" onClick={()=>void startLightRendering()}>{lightPending?ui("正在启动…"):ui("启用轻量渲染")}</button>}
                        <button className="cancel-button" disabled={lightPending} onClick={()=>void run(false)}>{ui("重试实时预览")}</button>
                      </div>
                    </div>
                  </div>}
                  {!community && IS_MAC && !storageWarning && !macLive.ready && lastFrame && !hybridSeeking && !replaySession && <img className="last-frame" src={lastFrame} alt={ui("上次渲染的场景画面")} draggable={false} />}
                  {!community && IS_MAC && !storageWarning && !macLive.ready && !hybridSeeking && !replaySession && !exporting && !/失败|错误/.test(previewMessage) && <div className={lastFrame ? "mac-preview-caption" : "viewport-message mac-preview-message"}>
                    {lastFrame ? <span>{ui("上次渲染 · 启动后可直接交互")}</span> : <>
                      <div className="preview-glyph"><Video size={22} /></div>
                      <strong>{sceneModel.objects.length ? ui("交互预览") : ui("从第一个对象开始")}</strong>
                      <span>{sceneModel.objects.length ? ui("在这里旋转、平移和编辑场景，或拖动时间轴查看对应帧。") : ui("编写动画代码，或从工具栏添加对象，再打开交互预览。")}</span>
                    </>}
                    <button className="cancel-button" disabled={sceneRunning} onClick={() => void run(false)}>{sceneRunning ? ui("正在连接实时预览…") : ui("启动实时预览")}<Play size={14} /></button>
                  </div>}

                  {hybridSeeking && exactFrameUrl && <img className="exact-frame front" src={exactFrameUrl} alt="" draggable={false} />}
                  {creationGhost && <div
                    className={`creation-ghost ${creationGhost.kind}`}
                    style={{
                      left: `${50 + creationGhost.fixed[0] / 14.22 * 100}%`,
                      top: `${50 - creationGhost.fixed[1] / 8 * 100}%`,
                    }}
                    aria-label={ui("正在创建对象")}
                  />}
                  {!replaySession && hybridSeeking && !exactFrameUrl && /失败|错误/.test(exactFrameStatus) && <div className="viewport-message"><div className={`preview-glyph ${exactFrameRendering ? "loading" : ""}`}><Clock3 size={18} /></div><strong>{ui("正在定位到") + " "}{playhead.toFixed(2)} {" " + ui("秒")}</strong><span>{exactFrameStatus}</span></div>}
                  {!replaySession && hybridSeeking && exactFrameUrl && /失败|错误/.test(exactFrameStatus) && <div className={`exact-frame-status ${exactFrameRendering ? "rendering" : ""}`}>{exactFrameStatus}</div>}
                  {!replaySession && !hybridSeeking && !previewEmbedded && /失败|错误/.test(previewMessage) && <div className="viewport-message"><div className={`preview-glyph ${sceneRunning ? "loading" : ""}`}><Play size={18} /></div><strong>{exporting ? ui("正在导出视频") : sceneRunning || /失败/.test(previewMessage) ? previewMessage : lastFrame ? "上一次预览" : config.runtimeReady ? ui("正在准备实时画面") : ui("运行环境尚未就绪")}</strong><span>{exporting ? ui("导出在后台进行，可在下方查看进度") : sceneRunning ? ui("完成后可直接用鼠标交互") : ui("拖动时间轴或点击下方按钮即可恢复交互画面")}</span></div>}
                  {!config.runtimeReady && <button className="setup-button" onClick={() => window.studio.openRuntimeSetup()}>{ui("查看环境设置") + " "}<ExternalLink size={14} /></button>}
                </div>
              </div>
              {exportProgress?.active && <div className="export-progress"><div><span>{ui("正在导出") + " "}{exportProgress.sceneName}</span><strong>{formatExportProgress(exportProgress)}</strong></div><div className="progress-track"><span style={{ width: `${Math.max(2, exportProgress.progress)}%` }} /></div></div>}
</section>,
timeline:<TimelinePanel community={community} audioProject={config.projectName} audioScene={selectedScene} characterEvents={characterTimelineEvents(code)} onMoveCharacterEvent={(id, time) => { const next = moveCharacterTimelineEvent(codeRef.current, id, time); if (next !== codeRef.current) void commitTimelineEdit(next, time, "角色表情／动作关键帧已移动"); }} onCharacterMenu={openTimelineCharacterMenu} onDragActiveChange={(active) => { if (active && scrubPausedIntentRef.current === null) scrubPausedIntentRef.current = liveSeekPendingRef.current ? liveSeekDesiredPausedRef.current : scenePausedRef.current; if (!active) queueMicrotask(() => { scrubPausedIntentRef.current = null; }); timelineDragActiveRef.current = active; if (active) { ++liveSeekRequestRef.current; liveSeekTargetRef.current = null; liveSeekPendingRef.current = false; } }} open={true} height={timelineHeight} onResizeStart={(event) => beginVerticalResize(event, "timeline")} onToggle={() => setTimelineVisible(false)} objects={sceneModel.objects} clips={sceneModel.clips} duration={timelineDuration} playhead={playhead} setPlayhead={seekTimeline} setVisualPlayhead={previewUnifiedScrub} selected={selectedObjectName} onSelect={name=>{const object=sceneModel.objects.find(o=>o.name===name);if(object)void selectAndRevealObject(object);else setSelectedObjectName(name);}} onDeleteTrack={deleteTimelineObject} onRevealCode={revealCode} cameraKeys={community ? [] : cameraKeyframes} objectKeys={community ? {} : objectKeyframes} onRecordCamera={recordCameraKeyframe} onApplyCamera={applyCameraAnimation} onMoveCameraKey={moveCameraKeyframe} onDeleteCameraKey={deleteCameraKeyframe} onChangeCameraRate={changeCameraKeyframeRate} onMoveObjectKey={moveObjectKeyframe} onDeleteObjectKey={deleteObjectKeyframe} onChangeObjectKey={changeObjectKeyframeOptions} onOpenCatalog={openAnimationCatalog} onOpenDoc={setConfigDoc} onPreviewClip={previewTimelineClip} onPreviewTrim={previewTimelineTrim} onMoveClip={moveTimelineClip} onTrimClip={trimTimelineClip} onResizeClip={resizeTimelineClip} onContextRequest={(state) => { if (community || !state) { setTimelineMenu(null); return; } const object = state.object || sceneModel.objects.find((item) => item.name === state.clip?.target); if (state.kind !== "object" && object?.annotationType === "character") openTimelineCharacterMenu(object.name, state.time, state.x, state.y); else setTimelineMenu(state); }} isPlaying={replaySession ? videoPlaying : sceneRunning && !scenePaused} isRunning={sceneRunning || (community && (proxyRendering || !!proxyUrl))} exporting={exporting} onPlayPause={handlePlayPause} onRestart={restart} onStop={() => {if (exporting) { void window.studio.stopScene(); return; } if (community) {void stopCommunityPreview();seekCommunity(0);return;} pendingProxyPlaybackRef.current=false;++proxyPlaybackRequestRef.current;proxyVideoRef.current?.pause();setVideoPlaying(false);setReplaySession(false);void seekTimeline(0);}} onExport={() => !filmActivity && setExportDialogOpen(true)} />,
log:<section className="console open"><div className="console-output" ref={consoleRef}>{logs.map((line, index) => <div key={`${index}-${line}`}>{line}</div>)}</div>
</section>
}} />
          <footer className="statusbar"><span style={{visibility:config.runtimeReady && !connectionNotice?"hidden":undefined}}><span className={`status-dot ${config.runtimeReady ? "online" : ""}`} />{config.runtimeReady ? ui("ManimGL 已连接") : ui("ManimGL 待设置")}</span><span className="project-path">{config.projectName} · {config.projectPath}</span><span>{selectedScene} · {quality === "low" ? "480p" : quality === "high" ? "1080p" : quality === "ultra" ? "4K" : "720p"}</span></footer>
        </>
      )}

      {settingsOpen && <SettingsDialog assistant={assistantSettings} config={config} onClose={() => {setSettingsOpen(false);setAssistantSettings(false);}} onSaved={setConfig} />}
      {timelineMenu && <TimelineContextMenu state={timelineMenu} objects={sceneModel.objects} onClose={() => setTimelineMenu(null)} onToggleVisibility={toggleObjectVisibility} onOpenDoc={(doc) => { setTimelineMenu(null); setConfigDoc(doc); }} onChooseAnimation={chooseAnimation} onChooseRate={chooseRate} onChooseCustomRate={chooseCustomRate} onDelete={deleteTimelineAnimation} onAddExit={insertExitFromMenu} onDeleteObject={(object)=>void deleteTimelineObject(object.name)} />}
      {animationCatalogOpen && <AnimationLibraryDialog catalog={animationCatalog} apis={apiCatalog} onClose={() => setAnimationCatalogOpen(false)} onOpenDoc={(item) => { setAnimationCatalogOpen(false); setConfigDoc({ name: item.name, category: item.kind === "动画" ? "animation" : "object" }); }} onApply={applyLibraryExample} />}
      {configDoc && <ConfigDocumentationDialog state={configDoc} api={apiCatalog.find((item) => item.name === configDoc.name)} related={configDoc.category === "rate" ? [] : apiCatalog.filter((item) => familyForApi(item.name, item.kind === "动画" ? "animation" : "object") === familyForApi(configDoc.name, configDoc.category)).slice(0, 18)} onNavigate={(item) => setConfigDoc({ name: item.name, category: item.kind === "动画" ? "animation" : "object" })} onClose={() => setConfigDoc(null)} onApply={applyLibraryExample} />}
      {blenderImportOpen && <BlenderImportDialog busy={projectBusy} onClose={() => setBlenderImportOpen(false)} onImport={importBlender} />}
      {sampleOpen && starterId && <InfoDialog title={starterTitle(sampleId)+" " + ui("· 模板样片")} onClose={()=>setSampleOpen(false)}>
        <video aria-label={ui("模板样片")} controls autoPlay muted loop playsInline src={"./starters/"+sampleId+".mp4"} style={{width:"100%", maxHeight:"60vh",display:"block"}}/>
      </InfoDialog>}
      {(projectDialog || import3b1bOpen) && <ProjectNameDialog state={projectDialog || { mode: "create" }} busy={projectBusy} onClose={() => { setProjectDialog(null); setImport3b1bOpen(false); }} onSubmit={submitProjectName} onImported={async (name, data) => { await refreshProjects(data); setProjectDialog(null); setImport3b1bOpen(false); await openProject(name); }} onProjectsChanged={refreshProjects} />}
      {runtimeDependencyStop && <DependencyStopDialog
        projectName={config.projectName}
        missing={runtimeDependencyStop}
        onClose={() => setRuntimeDependencyStop(null)}
        onReady={async () => {
          setRuntimeDependencyStop(null);
          setToast({ tone: "success", message: "依赖已就绪，正在重新启动预览" });
          await run(false);
        }}
        onMissing={setRuntimeDependencyStop}
      />}
      {pendingTrash && <ConfirmDialog title={pendingTrash.kind==='folder'?ui("删除整个文件夹？"):ui("移入回收站？")} message={pendingTrash.kind==='folder'?uiMessage("“{name}”及其中全部 {count} 个项目（含已归档项目）会一起移入回收站，可以整组恢复。",{name:pendingTrash.name,count:pendingTrash.count}):uiMessage("项目“{name}”会移入本机回收区，之后可以恢复。",{name:pendingTrash.name})} busy={projectBusy} onClose={() => setPendingTrash(null)} onConfirm={moveProjectToTrash} />}
      
      {hintsOpen && <InfoDialog title={ui("ManimGL 交互操作")} onClose={() => setHintsOpen(false)}><div className="shortcut-grid"><span>{IS_MAC ? ui("Option + 拖动 / 中键拖动") : ui("鼠标中键拖动")}</span><strong>{ui("旋转 3D 摄像机")}</strong><span>{IS_MAC ? ui("Shift + Option + 拖动") : ui("Shift + 中键")}</span><strong>{ui("平移摄像机")}</strong><span>{ui("滚轮")}</span><strong>{ui("缩放画面")}</strong><span>{ui("暂停时操作")}</span><strong>{ui("动画不动，但仍可自由观察 3D 画面")}</strong><span>{IS_MAC ? ui("Fn + ← / 坐标轴居中按钮") : ui("Home / 坐标轴居中按钮")}</span><strong>{ui("对准场景中心")}</strong><span>{displayShortcut(shortcuts.undo)}</span><strong>{ui("撤销最近一次代码或时间轴修改")}</strong><span>{displayShortcut(IS_MAC ? "Cmd+V" : "Ctrl+V")}{ui("（画面内）")}</span><strong>{ui("在鼠标位置粘贴文字")}</strong><span>{displayShortcut(IS_MAC ? "Cmd+Shift+V" : "Ctrl+Shift+V")}{ui("（画面内）")}</span><strong>{ui("在鼠标位置粘贴公式")}</strong><span>{displayShortcut(IS_MAC ? "Cmd+Enter" : "Ctrl+Enter")}{ui("（代码内）")}</span><strong>{ui("运行选中的完整动画语句")}</strong><span>{displayShortcut(shortcuts.focusPreview)}</span><strong>{ui("进入或退出专注预览")}</strong></div></InfoDialog>}
      {historyOpen && <InfoDialog title={ui("导出历史")} onClose={() => setHistoryOpen(false)}><div className="export-list">{exportHistory.length === 0 ? <p className="empty-note">{ui("还没有导出记录。")}</p> : exportHistory.map(exportHistoryRow)}</div></InfoDialog>}
      {exportDialogOpen && <ExportDialog sceneName={selectedScene} initial={lastExportOptions.current} onClose={() => setExportDialogOpen(false)} onExport={startExport} />}
      {shortcutsOpen && <ShortcutsDialog shortcuts={shortcuts} onChange={setShortcuts} onClose={() => setShortcutsOpen(false)} />}
      {exportResult && !modalOpen && <div className={`export-complete-toast ${exportResult.status}`} role={exportResult.error ? "alert" : "status"}>
        <FileVideo size={20} />
        <div><strong>{exportResult.file ? ui("导出完成") : ui("导出失败")}</strong>
          <span title={exportResult.error ? ui(exportResult.error) : exportResult.file || undefined}>{(exportResult.error && ui(exportResult.error)) || `${exportResult.sceneName} · ${formatExportMeta(exportResult)}`}</span></div>
        <button onClick={() => void handleExportAction(exportResult)}>{exportResult.file ? ui("打开文件夹") : ui("重新导出")}</button>
        <button aria-label={ui("关闭导出提示")} className="icon-button small" onClick={() => setExportResult(null)}><X size={14} /></button>
      </div>}
      {toast?.tone === "error" && !proposal && <div role={toast.tone === "error" ? "alert" : "status"} className={`toast ${toast.tone}`}><span>{ui(toast.message)}</span><button onClick={() => setToast(null)}><X size={14} /></button></div>}
    </div>
  );
}

function AnnotationPalette({ state, plane, onClose, onCreate }: { state: NonNullable<AnnotationPaletteState>; plane: WorkPlane; onClose: () => void; onCreate: (kind: AnnotationKind, content: string) => void }) {
  const [kind, setKind] = useState<AnnotationKind>(state.request.target ? "point" : "text");
  const [content, setContent] = useState("");
  const choices: Array<{ kind: AnnotationKind; label: string; hint: string }> = [
    { kind: "point", label: "点", hint: "可作为连线端点" },
    { kind: "text", label: "文字", hint: "中文或普通文本" },
    { kind: "formula", label: "公式", hint: "LaTeX 数学公式" },
    { kind: "line", label: "直线", hint: "创建可编辑线段" },
    { kind: "dashed", label: "虚线", hint: "辅助线或投影线" },
    { kind: "arrow", label: "箭头", hint: "方向与向量标注" },
    { kind: "brace", label: "括号尺寸", hint: "贴住对象并显示标签" },
  ];
  const needsText = kind === "text" || kind === "formula" || kind === "brace";
  return <section className="annotation-palette" onPointerDown={(event) => event.stopPropagation()}>
      <header><div><WandSparkles size={15} /><strong>{ui("在画面中创建")}</strong></div><button aria-label={ui("关闭对话框")} onClick={onClose}><X size={14} /></button></header>
      <div className="annotation-context"><span>{state.request.target ? `${ui("跟随对象：")}${state.request.target}` : `${ui("独立对象 ·") + " "}${plane.toUpperCase()} 工作平面`}</span><em>{state.request.target ? ui("自动继承父对象的移动与退场") : ui("仅用当前平面确定初始位置，不吸附")}</em></div>
      <div className="annotation-kind-grid">{choices.map((choice) => <button key={choice.kind} className={kind === choice.kind ? "selected" : ""} disabled={choice.kind === "brace" && !state.request.target} onClick={() => setKind(choice.kind)}><strong>{ui(choice.label)}</strong><span>{choice.hint}</span></button>)}</div>
      {needsText && <label className="annotation-input"><span>{kind === "formula" ? ui("公式内容") : kind === "brace" ? ui("尺寸文字") : ui("文字内容")}</span><input autoFocus value={content} placeholder={kind === "formula" ? ui("例如：x^2+y^2") : kind === "brace" ? ui("例如：边长 a") : ui("输入文字")} onChange={(event) => setContent(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void onCreate(kind, content); }} /></label>}
      <footer><button className="cancel-button" onClick={onClose}>{ui("取消")}</button><button className="save-button" onClick={() => void onCreate(kind, content)}>{ui("创建并加入时间线")}</button></footer>
  </section>;
}

function StudioTooltips() {
  const [tip,setTip]=useState<{text:string;x:number;y:number;above:boolean}|null>(null);
  useEffect(()=>{
    let target:HTMLElement|null=null;let original="";let timer:ReturnType<typeof setTimeout>;
    const clear=()=>{window.studio.showTooltip?.(null);clearTimeout(timer);if(target && !target.getAttribute("title"))target.setAttribute("title",original);target=null;setTip(null)};
    const over=(event:PointerEvent)=>{const next=(event.target as Element).closest<HTMLElement>("[title]");if(!next || next===target)return;clear();original=next.getAttribute("title")||"";if(!original)return;target=next;next.removeAttribute("title");const r=next.getBoundingClientRect();timer=setTimeout(()=>{const tip={text:original,x:Math.max(8,Math.min(r.left,innerWidth-340)),y:r.bottom+7,above:false};if(window.studio.showTooltip)window.studio.showTooltip(tip);else setTip(tip)},450)};
    const out=(event:PointerEvent)=>{if(target && !target.contains(event.relatedTarget as Node))clear()};
    document.addEventListener("pointerover",over);document.addEventListener("pointerout",out);document.addEventListener("pointerdown",clear);document.addEventListener("keydown",clear);window.addEventListener("blur",clear);
    return()=>{clear();document.removeEventListener("pointerover",over);document.removeEventListener("pointerout",out);document.removeEventListener("pointerdown",clear);document.removeEventListener("keydown",clear);window.removeEventListener("blur",clear)};
  },[]);
  return tip?createPortal(<div className="studio-tooltip" role="tooltip" style={{left:tip.x,top:tip.y,transform:tip.above?"translateY(-100%)":undefined}}>{tip.text}</div>,document.querySelector("dialog[open]")||document.body):null;
}

function ShortcutsDialog({ shortcuts, onChange, onClose }: { shortcuts: Record<StudioCommandId, string>; onChange: React.Dispatch<React.SetStateAction<Record<StudioCommandId, string>>>; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const [recording, setRecording] = useState<StudioCommandId | null>(null);
  const filtered = STUDIO_COMMANDS.filter((item) => `${ui(item.label)} ${ui(item.group)} ${shortcuts[item.id]}`.toLowerCase().includes(search.trim().toLowerCase()));
  useEffect(() => {
    if (!recording) return;
    const capture = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") return setRecording(null);
      const chord = shortcutFromEvent(event);
      if (!chord) return;
      onChange((current) => ({ ...current, [recording]: chord }));
      setRecording(null);
    };
    window.addEventListener("keydown", capture, true);
    return () => window.removeEventListener("keydown", capture, true);
  }, [recording, onChange]);
  const conflicts = new Map<string, number>();
  Object.values(shortcuts).forEach((key) => conflicts.set(key, (conflicts.get(key) || 0) + 1));
  const modalRef = useModalFocus(onClose, false);
  return <div ref={modalRef} className="modal-backdrop" onMouseDown={onClose}><section className="shortcuts-dialog" onMouseDown={(event) => event.stopPropagation()}>
    <header><div><Keyboard size={18} /><div><strong>{ui("键盘快捷方式")}</strong><span>{ui("搜索命令，双击快捷键修改")}</span></div></div><button className="icon-button" aria-label={ui("关闭对话框")} onClick={onClose}><X size={17} /></button></header>
    <div className="shortcut-search"><Search size={15} /><input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder={ui("搜索命令或快捷键")} /><button onClick={() => onChange(Object.fromEntries(STUDIO_COMMANDS.map((item) => [item.id, item.defaultKey])) as Record<StudioCommandId, string>)}>{ui("恢复默认")}</button></div>
    <div className="shortcut-table"><div className="shortcut-table-head"><span>{ui("命令")}</span><span>{ui("分类")}</span><span>{ui("快捷键")}</span></div>{filtered.map((item) => {
      const conflict = (conflicts.get(shortcuts[item.id]) || 0) > 1;
      return <div className="shortcut-row" key={item.id}><strong>{ui(item.label)}</strong><span>{ui(item.group)}</span><button className={`${recording === item.id ? "recording" : ""} ${conflict ? "conflict" : ""}`} title={ui("双击重新绑定")} onDoubleClick={() => setRecording(item.id)} onClick={() => recording === item.id && setRecording(null)}>{recording === item.id ? ui("请按下新快捷键…") : displayShortcut(shortcuts[item.id])}{conflict && recording !== item.id ? <em>{ui("冲突")}</em> : null}</button></div>;
    })}</div>
    <footer><span>{ui("双击快捷键即可录入；Esc 取消。设置保存在本机，适用于所有项目。")}</span><button className="primary-action" onClick={onClose}>{ui("完成")}</button></footer>
  </section></div>;
}

function BlenderImportDialog({ busy, onClose, onImport }: { busy: boolean; onClose: () => void; onImport: (fps: number) => void }) {
  const [fps, setFps] = useState(30);
  const close = () => { if (!busy) onClose(); };
  const modalRef = useModalFocus(close, busy);
  const valid = Number.isFinite(fps) && fps >= 1 && fps <= 240;
  return <div ref={modalRef} className="modal-backdrop" onMouseDown={close}><section className="export-dialog" onMouseDown={event => event.stopPropagation()}>
    <div className="dialog-heading"><div><FileVideo size={18} /><span>{ui("导入 Blender 动画")}</span></div><button className="icon-button" aria-label={ui("关闭对话框")} disabled={busy} onClick={close}><X size={17} /></button></div>
    <div className="export-dialog-body">
      <div className="export-field"><small>{ui("请选择一段 PNG 序列。动画将添加到当前场景末尾，透明背景会保留。")}</small></div>
      <NumericSlider label={ui("源帧率（fps）")} value={fps} min={1} max={240} step={.001} disabled={busy} onChange={setFps} />
      <div className="export-choice-row">{[24, 25, 30, 60].map(value => <button type="button" key={value} disabled={busy} className={fps === value ? "active" : ""} onClick={() => setFps(value)}>{value} fps</button>)}</div>
    </div>
    <div className="dialog-actions"><button disabled={busy} onClick={close}>{ui("取消")}</button><button className="primary-action" disabled={busy || !valid} onClick={() => onImport(fps)}><FolderOpen size={15} />{busy ? ui("正在导入…") : ui("选择文件夹并导入")}</button></div>
  </section></div>;
}

function ExportDialog({ sceneName, initial, onClose, onExport }: { sceneName: string; initial: StudioExportOptions; onClose: () => void; onExport: (options: StudioExportOptions) => void }) {
  const [options, setOptions] = useState<StudioExportOptions>(initial);
  const [resolution, setResolution] = useState<string>(() =>
    RESOLUTION_PRESETS.find(preset => preset.width === initial.width && preset.height === initial.height)?.id || "custom");
  const validSize = (value: number) => Number.isInteger(value) && value >= 64 && value <= 7680 && value % 2 === 0;
  const invalid = !validSize(options.width) || !validSize(options.height);
  const format = EXPORT_FORMATS.find((item) => item.id === options.format)!;
  const chooseResolution = (id: string) => {
    setResolution(id);
    const preset = RESOLUTION_PRESETS.find((item) => item.id === id);
    if (preset) setOptions((value) => ({ ...value, width: preset.width, height: preset.height }));
  };
  const modalRef = useModalFocus(onClose, false);
  return <div ref={modalRef} className="modal-backdrop" onMouseDown={onClose}><section className="export-dialog studio-export" onMouseDown={(event) => event.stopPropagation()}>
    <div className="dialog-heading"><div><Video size={18} /><span title={sceneName}>{ui("导出") + " "}{sceneName}</span></div><button className="icon-button" aria-label={ui("关闭对话框")} onClick={onClose}><X size={17} /></button></div>
    <div className="export-dialog-body">
      <label className="export-field"><span>{ui("格式")}</span><select value={options.format} onChange={(event) => {
        const next = event.target.value as StudioExportOptions["format"];
        const supports = EXPORT_FORMATS.find((item) => item.id === next)?.supportsTransparency;
        setOptions((value) => ({ ...value, format: next, transparent: supports ? value.transparent : false }));
      }}>{EXPORT_FORMATS.map((item) => <option key={item.id} value={item.id}>{ui(item.label)}</option>)}</select><small>{ui(format.detail)}</small></label>
      <label className="export-field"><span>{ui("画面尺寸")}</span><select value={resolution} onChange={(event) => chooseResolution(event.target.value)}>{RESOLUTION_PRESETS.map((item) => <option key={item.id} value={item.id}>{ui(item.label)} · {item.width}×{item.height}</option>)}<option value="custom">{ui("自定义")}</option></select></label>
      <div className="export-size-row"><label><span>{ui("宽度")}</span><input type="number" min="64" max="7680" step="2" aria-invalid={!validSize(options.width)} aria-describedby="export-size-hint" value={options.width || ""} onChange={(event) => { setResolution("custom"); setOptions((value) => ({ ...value, width: Number(event.target.value) })); }} /></label><span>×</span><label><span>{ui("高度")}</span><input type="number" min="64" max="7680" step="2" aria-invalid={!validSize(options.height)} aria-describedby="export-size-hint" value={options.height || ""} onChange={(event) => { setResolution("custom"); setOptions((value) => ({ ...value, height: Number(event.target.value) })); }} /></label></div>
      <div className="export-size-hint" id="export-size-hint" role="status" data-invalid={invalid}>{invalid ? ui("宽高须为 64 至 7680 的偶数") : ui("宽高单位为像素")}</div>
      <label className="export-field"><span>{ui("帧率")}</span><div className="export-choice-row">{[24, 30, 60].map((fps) => <button type="button" className={options.fps === fps ? "active" : ""} key={fps} onClick={() => setOptions((value) => ({ ...value, fps }))}>{fps} FPS</button>)}</div></label>
      <label className={`export-transparent ${!format.supportsTransparency ? "disabled" : ""}`}><input type="checkbox" disabled={!format.supportsTransparency} checked={options.transparent} onChange={(event) => setOptions((value) => ({ ...value, transparent: event.target.checked }))} /><span><strong>{ui("透明背景")}</strong><small>{format.supportsTransparency ? ui("保留 Alpha 通道，方便在剪辑软件或 Blender 中合成") : ui("此格式不支持透明通道")}</small></span></label>
    </div>
    <div className="dialog-actions"><button onClick={onClose}>{ui("取消")}</button><button className="primary-action" disabled={invalid} onClick={() => onExport(options)}><Video size={15} />{ui("开始导出")}</button></div>
  </section></div>;
}

function TimelineContextMenu({ state, objects, onClose, onToggleVisibility, onOpenDoc, onChooseAnimation, onChooseRate, onChooseCustomRate, onDelete, onAddExit, onDeleteObject }: {
  state: NonNullable<TimelineMenuState>;
  objects: SceneObjectInfo[];
  onClose: () => void;
  onToggleVisibility: (object: SceneObjectInfo, visible?: boolean) => void;
  onOpenDoc: (state: NonNullable<ConfigDocState>) => void;
  onChooseAnimation: (preset: AnimationPreset) => void;
  onChooseRate: (preset: RatePreset) => void;
  onChooseCustomRate: (expression: string) => void;
  onDelete: () => void;
  onAddExit: () => void;
  onDeleteObject: (object: SceneObjectInfo) => void;
}) {
  const [control1, setControl1] = useState(.15);
  const [control2, setControl2] = useState(.85);
  const clip = state.clip;
  const object = state.object || objects.find((item) => item.name === clip?.target);
  const effects = clip ? ANIMATION_PRESETS.filter((preset) => preset.role === clip.role) : [];
  if (state.kind === "object" && object) return <div className="timeline-menu-backdrop" onPointerDown={onClose} onContextMenu={event=>event.preventDefault()}>
    <div className="object-context-menu" role="menu" aria-label={ui("对象操作")} style={{left:Math.max(4,Math.min(state.x,window.innerWidth-172)),top:Math.max(4,Math.min(state.y,window.innerHeight-76))}} onPointerDown={event=>event.stopPropagation()}>
      <button role="menuitem" onClick={()=>{onClose();onToggleVisibility(object,object.visible===false);}}>{object.visible===false?<Eye size={14}/>:<EyeOff size={14}/>} {object.visible===false?ui("显示对象"):ui("隐藏对象")}</button>
      <button role="menuitem" onClick={()=>{onClose();onDeleteObject(object);}}><Trash2 size={14}/> {" " + ui("删除对象")}</button>
    </div>
  </div>;
  const left = Math.max(8, Math.min(state.x, window.innerWidth - 650));
  const top = Math.max(44, Math.min(state.y, window.innerHeight - 520));
  return <div className="timeline-menu-backdrop" onPointerDown={onClose} onContextMenu={(event) => event.preventDefault()}>
    <section className="timeline-context-menu" style={{ left, top }} onPointerDown={(event) => event.stopPropagation()}>
      {state.kind === "object" ? <>
        <header><div><strong>{object?.ggbSourceLabel || object?.name || ui("对象")}</strong><span>{object?.type}</span></div><button aria-label={ui("关闭对话框")} onClick={onClose}><X size={14} /></button></header>
        <p>{object?.visible === false ? ui("这个对象当前隐藏，但完整结构仍保留在时间轴中。") : ui("隐藏后画面中无法点到它，可随时从时间轴重新显示。")}</p>
        {object && <button className="context-primary" onClick={() => onToggleVisibility(object, object.visible === false)}>{object.visible === false ? <Eye size={15} /> : <EyeOff size={15} />}<span><strong>{object.visible === false ? ui("显示对象") : ui("隐藏对象")}</strong><small>{ui("不删除对象、依赖或关键帧")}</small></span></button>}
      </> : state.kind === "hold" ? <>
        <header><div><strong>{ui("对象保持显示")}</strong><span>{object?.name} · {state.time.toFixed(2)} {" " + ui("秒")}</span></div><button aria-label={ui("关闭对话框")} onClick={onClose}><X size={14} /></button></header>
        <p>{ui("对象在这里已经完成进场，并持续留在画面中。")}</p>
        {object && <button className="context-doc-button" onClick={() => onOpenDoc({ name: object.type, category: "object" })}><BookOpen size={14} />{ui("打开") + " "}{object.type} · {ui("配置文档与案例")}</button>}
        <button className="context-primary" onClick={onAddExit}><Sparkles size={15} /><span><strong>{ui("添加退场动画")}</strong><small>{uiMessage("从 {time} 秒开始，默认使用 1 秒 FadeOut",{time:state.time.toFixed(2)})}</small></span></button>
      </> : <>
        <header><div><strong>{clip?.label}</strong><span>{object?.name || clip?.target} · {clip?.duration.toFixed(2)} {" " + ui("秒")}</span></div><button aria-label={ui("关闭对话框")} onClick={onClose}><X size={14} /></button></header>
        <div className="context-columns">
          <div className="context-section">
            <h4>{ui("动画效果")}</h4>
            {effects.length ? <div className="effect-options">{effects.map((preset) => {
              const compatible = presetCompatible(preset, object);
              return <button key={preset.name} className={clip?.label === preset.name ? "selected" : ""} disabled={!compatible} title={`${compatible ? ui(preset.description) : `不适用于 ${object?.type || "当前对象"}`} · 右键查看文档`} onClick={() => onChooseAnimation(preset)} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); onOpenDoc({ name: preset.name, category: "animation" }); }}>
                <span className={`effect-demo ${preset.role}`}><i /></span><span><strong>{ui(preset.zh)}</strong><small>{preset.name}</small><em>{compatible ? ui(preset.description) : `与 ${object?.type} 不兼容`}</em></span>
              </button>;
            })}</div> : <div className="context-empty">{ui("这个普通动作暂时不能直接替换为进场或退场效果。")}</div>}
          </div>
          <div className="context-section rate-section">
            <h4>{ui("速度曲线")}</h4>
            {clip && <button className="context-doc-button" onClick={() => onOpenDoc({ name: clip.label, category: "animation" })}><BookOpen size={13} />{ui("打开") + " "}{clip.label} · {ui("配置文档")}</button>}
            <div className="rate-options">{RATE_PRESETS.map((rate) => <button key={rate.name} className={clip?.rateFunc === rate.name ? "selected" : ""} title={`${ui(rate.description)}`} onClick={() => onChooseRate(rate)} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); onOpenDoc({ name: rate.name, category: "rate" }); }}><svg viewBox="0 0 64 32"><path d={rate.curve} /></svg><span><strong>{ui(rate.zh)}</strong><small>{rate.name}</small></span></button>)}</div>
            <div className="custom-rate">
              <div><strong>{ui("自定义贝塞尔曲线")}</strong><span>{ui("拖动两个控制参数")}</span></div>
              <svg viewBox="0 0 64 32"><path d={`M0 32 C21 ${32 - control1 * 32} 43 ${32 - control2 * 32} 64 0`} /></svg>
              <label>{ui("起步")}<input type="range" min="-1" max="2" step="0.05" value={control1} onChange={(event) => setControl1(Number(event.target.value))} /><em>{control1.toFixed(2)}</em></label>
              <label>{ui("收尾")}<input type="range" min="-1" max="2" step="0.05" value={control2} onChange={(event) => setControl2(Number(event.target.value))} /><em>{control2.toFixed(2)}</em></label>
              <button onClick={() => onChooseCustomRate(`bezier([0.0, ${control1.toFixed(2)}, ${control2.toFixed(2)}, 1.0])`)}>{ui("应用自定义曲线")}</button>
            </div>
            <button className="delete-animation-button" onClick={onDelete}><Trash2 size={13} />{clip?.role === "exit" ? ui("删除退场并持续显示") : ui("删除这个动画片段")}</button>
          </div>
        </div>
      </>}
    </section>
  </div>;
}

function LiveLibraryExample({ example, onApply }: { example: LibraryExample; onApply: (example: LibraryExample) => void }) {
  const cardRef = useRef<HTMLElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [status, setStatus] = useState("等待进入可视区域");
  const [activeLine, setActiveLine] = useState(0);
  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    let cancelled = false;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) {
        videoRef.current?.pause();
        if (url) { setUrl(null); setStatus("已释放播放器 · 再次滚入时从会话缓存载入"); }
        return;
      }
      if (url) {
        videoRef.current?.play().catch(() => {});
        return;
      }
      setStatus("正在用本机 ManimGL 生成…");
      window.studio.renderLibraryExample(example.id, example.source).then((result) => {
        if (cancelled) return;
        if (result.ok && result.url) { setUrl(result.url); setStatus("实时案例 · 静音循环"); }
        else setStatus(result.message || "案例生成失败");
      });
    }, { threshold: .22 });
    observer.observe(card);
    return () => { cancelled = true; observer.disconnect(); };
  }, [example.id, example.source, url]);
  const lines = example.code.split("\n");
  const updateActiveLine = () => {
    const time = videoRef.current?.currentTime || 0;
    let index = 0;
    example.cues.forEach((cue, cueIndex) => { if (cue <= time + .03) index = cueIndex; });
    setActiveLine(index);
  };
  const seekFromCode = (index: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = example.cues[index] || 0;
    setActiveLine(index);
    video.play().catch(() => {});
  };
  return <article className="live-doc-example" ref={cardRef}>
    <header><div><span>{example.category}</span><h3>{example.title}</h3><p>{example.summary}</p></div><button onClick={() => onApply(example)}>{ui("应用到当前项目")}</button></header>
    <div className="live-example-grid">
      <div className="live-example-video">{url ? <video ref={videoRef} src={url} autoPlay muted loop playsInline controls onTimeUpdate={updateActiveLine} /> : <div className="live-example-loading"><span className="preview-glyph loading"><Play size={17} /></span><strong>{ui(status)}</strong><small>{ui("案例按顺序生成，不占用项目渲染目录")}</small></div>}<em>{ui(status)}</em></div>
      <pre className="live-example-code">{lines.map((line, index) => <button key={`${index}-${line}`} className={activeLine === index ? "active" : ""} onClick={() => seekFromCode(index)}><i>{index + 1}</i><code>{line || " "}</code></button>)}</pre>
    </div>
    <footer><span>{ui("点击代码行跳转画面 · 拖动视频自动高亮代码")}</span><button onClick={() => navigator.clipboard.writeText(example.code)}><Copy size={13} />{ui("复制案例")}</button></footer>
  </article>;
}

function AnimationLibraryDialog({ catalog, apis, onClose, onOpenDoc, onApply }: { catalog: Array<{ name: string; module: string }>; apis: ApiCatalogItem[]; onClose: () => void; onOpenDoc: (item: ApiCatalogItem) => void; onApply: (example: LibraryExample) => void }) {
  const [search, setSearch] = useState("");
  const sourceItems = apis.length ? apis : catalog.map((item) => ({ ...item, kind: "动画", bases: [], signature: "", parameters: [], methods: [], complexity: 1 }));
  const filtered = sourceItems.filter((item) => {
    const known = ANIMATION_PRESETS.find((preset) => preset.name === item.name);
    return `${item.name} ${item.module} ${item.kind} ${ui(known?.zh || chineseApiName(item.name))}`.toLowerCase().includes(search.trim().toLowerCase());
  });
  const modalRef = useModalFocus(onClose, false);
  return <div ref={modalRef} className="modal-backdrop" onMouseDown={onClose}><section className="animation-library-dialog live-doc-library" onMouseDown={(event) => event.stopPropagation()}>
    <header><div><BookOpen size={17} /><div><strong>{ui("ManimGL 中文活文档")}</strong><span>{ui("滚动阅读 · 案例进入画面后自动生成并循环播放")}</span></div></div><button aria-label={ui("关闭对话框")} onClick={onClose}><X size={15} /></button></header>
    <label className="animation-library-search"><Search size={15} /><input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder={ui("搜索中文名称、类名或模块…")} /></label>
    <div className="animation-library-summary"><span>{ui("按类建立专属案例森林 ·")} {sourceItems.length} {ui("个本机源码类")}</span><em>{ui("案例数量根据源码复杂度动态分配；视频退出软件时自动清除。")}</em></div>
    <div className="live-doc-body">
      {!search.trim() && <><section className="live-doc-intro"><small>{ui("MANIMGL 中文指南")}</small><h1>{ui("从画面理解代码")}</h1><p>{ui("这不是预先录好的视频。每个案例都由你电脑里的 ManimGL 现场生成，因此画面与实际项目使用的版本保持一致。")}</p></section>{LIBRARY_EXAMPLES.map((example) => <LiveLibraryExample key={example.id} example={example} onApply={onApply} />)}</>}
      <section className="native-api-index"><header><div><small>{ui("完整索引")}</small><h2>{ui("对象、动画、摄像机与场景源码类")}</h2></div><span>{filtered.length} / {sourceItems.length}</span></header><div className="animation-library-list">{filtered.map((item) => {
      const known = ANIMATION_PRESETS.find((preset) => preset.name === item.name);
      return <article key={`${item.kind}-${item.name}`} title={ui("双击或右键打开专属案例森林")} onDoubleClick={() => onOpenDoc(item)} onContextMenu={(event) => { event.preventDefault(); onOpenDoc(item); }}><span className={`effect-demo ${known?.role || "action"}`}><i /></span><div><strong>{ui(known?.zh || chineseApiName(item.name))}</strong><small>{item.name} · {ui(item.kind)}</small><p>{known?.description ? ui(known.description) : `${ui("源码复杂度")} ${item.complexity}/10`}</p></div><em>{item.module}</em></article>;
    })}</div></section></div>
  </section></div>;
}

function ConfigDocumentationDialog({ state, api, related, onNavigate, onClose, onApply }: { state: NonNullable<ConfigDocState>; api?: ApiCatalogItem; related: ApiCatalogItem[]; onNavigate: (item: ApiCatalogItem) => void; onClose: () => void; onApply: (example: LibraryExample) => void }) {
  const preset = ANIMATION_PRESETS.find((item) => item.name === state.name);
  const ratePreset = RATE_PRESETS.find((item) => item.name === state.name);
  const doc = CONFIG_DOCS[state.name] || {
    zh: preset?.zh || ratePreset?.zh || chineseApiName(state.name),
    summary: preset?.description || ratePreset?.description || `${state.name} 是当前 ManimGL 环境中的原生${state.category === "object" ? "对象" : state.category === "rate" ? "速度曲线" : "动画"}。详细中文参数和经过验证的素材案例将在本地资料库中持续补充。`,
    parameters: state.category === "animation" ? [["mobject", "Manim 对象", "动画作用的目标"], ["run_time", "秒", "动画持续时间"], ["rate_func", "速度函数", "控制动画节奏"]] : state.category === "rate" ? [["alpha", "0 到 1", "当前动画完成进度；曲线把它映射为视觉进度"]] : [],
    examples: [{ title: "基础用法", code: state.category === "animation" ? `self.play(${state.name}(object), run_time=1.0, rate_func=smooth)` : state.category === "rate" ? `self.play(FadeIn(object), run_time=1.0, rate_func=${state.name})` : `${state.name.toLowerCase()} = ${state.name}()`, note: state.category === "rate" ? "同一个动画只更换 rate_func，就能改变起步和收尾节奏。" : "这是自动生成的基础案例，请根据对象类型补充参数。" }],
  } satisfies ConfigDoc;
  const family = familyForApi(state.name, state.category);
  const liveExamples = dedicatedExamplesFor(state.name, state.category, api);
  const sourceParameters: Array<[string, string, string]> = api?.parameters.map((parameter) => [parameter, "源码参数", `来自 ${api.name}.__init__ 的构造参数`]) || [];
  const shownParameters = doc.parameters.length ? doc.parameters : sourceParameters;
  const modalRef = useModalFocus(onClose, false);
  return <div ref={modalRef} className="modal-backdrop" onMouseDown={onClose}><section className="config-doc-dialog" onMouseDown={(event) => event.stopPropagation()}>
    <header><div><BookOpen size={18} /><div><strong>{ui(doc.zh)}</strong><span>{state.name} · {state.category === "object" ? ui("对象配置") : state.category === "animation" ? ui("动画配置") : ui("速度曲线")}</span></div></div><button aria-label={ui("关闭对话框")} onClick={onClose}><X size={15} /></button></header>
    <div className="config-doc-body">
      <section className="doc-intro"><h3>{ui(doc.zh)} <small>{state.name}</small></h3><p>{doc.summary}</p><div className="doc-tags"><span>{ui("本机 ManimGL")}</span><span>{api ? `${api.module}${ui(".py 源码")}` : ui("中文解析")}</span><span>{liveExamples.length} {ui("个专属案例")}</span>{api && <span>{ui("复杂度")} {api.complexity}/10</span>}</div></section>
      {related.length > 1 && <nav className="doc-family-tabs" aria-label={ui("相近类型")}>{related.map((item) => <button key={`${item.kind}-${item.name}`} className={item.name === state.name ? "active" : ""} onClick={() => onNavigate(item)}><strong>{ui(chineseApiName(item.name))}</strong><small>{item.name}</small></button>)}</nav>}
      <section className="doc-family-differences"><h4>{ui("相近类型与区别")}</h4><ul>{(FAMILY_DIFFERENCES[family] || FAMILY_DIFFERENCES.core).map((difference) => <li key={difference}>{difference}</li>)}</ul></section>
      {api && <section className="doc-source-capabilities"><h4>{ui("源码能力概览")}</h4><div><span>{ui("继承")}</span><code>{api.bases.join(" → ") || "object"}</code></div><div><span>{ui("构造签名")}</span><code>{api.signature || ui("使用父类构造参数")}</code></div><div><span>{ui("公开方法")}</span><p>{api.methods.length ? api.methods.join(" · ") : ui("主要能力来自父类继承")}</p></div></section>}
      <section><h4>{ui("参数说明")}</h4>{shownParameters.length ? <div className="doc-parameter-table"><header><span>{ui("参数")}</span><span>{ui("类型／格式")}</span><span>{ui("作用")}</span></header>{shownParameters.map(([name, type, description]) => <div key={name}><code>{name}</code><span>{type}</span><p>{description}</p></div>)}</div> : <p className="doc-placeholder">{ui("此类主要使用父类参数，请结合源码能力和下方案例理解。")}</p>}</section>
      <section><h4>{ui("素材与代码案例")}</h4><div className="doc-examples">{doc.examples.map((example) => <article key={example.title}><header><strong>{example.title}</strong><button onClick={() => navigator.clipboard.writeText(example.code)}><Copy size={13} />{ui("复制代码")}</button></header><pre>{example.code}</pre><p>{example.note}</p></article>)}</div></section>
      <section className="config-live-examples"><h4>{state.name} {ui("专属案例森林")}</h4><p className="doc-placeholder">{ui("案例数量根据源码复杂度和所属家族决定。滚动到案例后自动生成；点击代码跳转画面，拖动视频会高亮对应代码。")}</p>{liveExamples.map((example) => <LiveLibraryExample key={`${state.name}-${example.id}`} example={example} onApply={(item) => { onClose(); onApply(item); }} />)}</section>
    </div>
  </section></div>;
}

function TimelineTimeInput({ value, duration, disabled, onCommit }: { value: number; duration: number; disabled: boolean; onCommit: (time: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const edited = useRef(false);
  function commit() {
    const pending = edited.current;
    edited.current = false;
    const time = draft === null || !draft.trim() ? NaN : Number(draft);
    setDraft(null);
    if (pending && Number.isFinite(time)) {
      const bounded = Math.max(0, Math.min(duration, time));
      if (Math.abs(bounded - value) > 1e-7) onCommit(bounded);
    }
  }
  return <input type="number" aria-label={ui("当前时间（秒）")} min="0" max={duration} step="0.05" disabled={disabled} value={draft ?? value.toFixed(2)} onFocus={() => { edited.current = false; setDraft(value.toFixed(2)); }} onChange={(event) => { edited.current = true; setDraft(event.target.value); }} onBlur={commit} onKeyDown={(event) => {
    if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); commit(); event.currentTarget.blur(); }
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); edited.current = false; setDraft(null); event.currentTarget.blur(); }
  }} />;
}

function TimelinePanel({ community, audioProject, audioScene, characterEvents = [], onMoveCharacterEvent, onCharacterMenu, onDragActiveChange, open, height, onResizeStart, onToggle, objects, clips, duration, playhead, setPlayhead, setVisualPlayhead, selected, onSelect, onDeleteTrack, onRevealCode, cameraKeys, objectKeys, onRecordCamera, onApplyCamera, onMoveCameraKey, onDeleteCameraKey, onChangeCameraRate, onMoveObjectKey, onDeleteObjectKey, onChangeObjectKey, onOpenCatalog, onOpenDoc, onPreviewClip, onPreviewTrim, onMoveClip, onTrimClip, onResizeClip, onContextRequest, isPlaying, isRunning, exporting, onPlayPause, onRestart, onStop, onExport }: {
  community: boolean; audioProject: string; audioScene: string;
  open: boolean;
  height: number;
  onResizeStart: (event: React.PointerEvent) => void;
  onToggle: () => void;
  objects: SceneObjectInfo[];
  clips: TimelineClip[];
  duration: number;
  playhead: number;
  setPlayhead: (value: number) => void;
  setVisualPlayhead: (value: number) => void;
  selected: string | null;
  onSelect: (name: string) => void;
  onDeleteTrack: (name: string) => void;
  onRevealCode: (line: number, target?: string) => void;
  cameraKeys: CameraKeyframe[];
  objectKeys: Record<string, ObjectTransformKeyframe[]>;
  onRecordCamera: () => void;
  onApplyCamera: () => void;
  onMoveCameraKey: (id: string, time: number) => void;
  onDeleteCameraKey: (id: string) => void;
  onChangeCameraRate: (id: string, rateFunc: string) => void;
  onMoveObjectKey: (target: string, id: string, time: number) => void;
  onDeleteObjectKey: (target: string, id: string) => void;
  onChangeObjectKey: (target: string, id: string, patch: Partial<Pick<ObjectTransformKeyframe, "motionPath" | "edgeDirection" | "transition">>) => void;
  onOpenCatalog: () => void;
  onOpenDoc: (state: NonNullable<ConfigDocState>) => void;
  onPreviewClip: (clip: TimelineClip, mode: "move" | "resize", delta: number) => void;
  onPreviewTrim: (clip: TimelineClip, delta: number) => void;
  onMoveClip: (clip: TimelineClip, delta: number) => void;
  onTrimClip: (clip: TimelineClip, delta: number) => void;
  onResizeClip: (clip: TimelineClip, duration: number) => void;
  onContextRequest: (state: TimelineMenuState) => void;
  isPlaying: boolean;
  isRunning: boolean;
  exporting: boolean;
  onPlayPause: () => void;
  onRestart: () => void;
  onStop: () => void;
  characterEvents?: CharacterTimelineEvent[];
  onMoveCharacterEvent?: (id: string, time: number) => void;
  onCharacterMenu?: (target: string, time: number, x?: number, y?: number) => void;
  onDragActiveChange?: (active: boolean) => void;
  onExport: () => void;
}) {
  const [clipGesture, setClipGesture] = useState<{ id: string; mode: "move" | "resize" | "trim-start"; delta: number } | null>(null);
  const [cameraGesture, setCameraGesture] = useState<{ id: string; time: number } | null>(null);
  const [objectKeyGesture, setObjectKeyGesture] = useState<{ target: string; id: string; time: number } | null>(null);
  const [expandedTracks, setExpandedTracks] = useState<Set<string>>(() => new Set());
  const [timelineZoom, setTimelineZoom] = useState(1);
  const playheadElementRef = useRef<HTMLDivElement | null>(null);
  const playbackAnchorRef = useRef({ time: playhead, at: performance.now() });
  useEffect(() => { playbackAnchorRef.current = { time: playhead, at: performance.now() }; }, [playhead, isPlaying]);
  useEffect(() => {
    if (!isPlaying) return;
    let frame = 0;
    const paint = (now: number) => {
      const anchor = playbackAnchorRef.current;
      // Interpolate between engine reports without rerendering Monaco and
      // every timeline row. Stop extrapolating if the engine stops reporting.
      const value = Math.min(duration, anchor.time + Math.min(.1, Math.max(0, now-anchor.at)/1000));
      playheadElementRef.current?.style.setProperty('--playhead-progress', String(duration > 0 ? value/duration : 0));
    };
    let lastFrame = performance.now();
    const animate = (now: number) => {
      lastFrame = now;
      paint(now);
      frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    // An embedded native window can suspend Chromium's animation callbacks.
    // Keep only this indicator moving while the native renderer owns focus.
    const fallback = window.setInterval(() => { const now = performance.now(); if (now-lastFrame > 32) paint(now); }, 16);
    return () => { cancelAnimationFrame(frame); window.clearInterval(fallback); playheadElementRef.current?.style.removeProperty('--playhead-progress'); };
  }, [isPlaying, duration]);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const [rulerWidth, setRulerWidth] = useState(1);
  useEffect(() => {
    const lane = timelineScrollRef.current?.querySelector('.ruler-lane');
    if (!lane) return;
    const observer = new ResizeObserver(() => setRulerWidth(lane.clientWidth));
    observer.observe(lane);
    setRulerWidth(lane.clientWidth);
    return () => observer.disconnect();
  }, [open]);
  const rulerTicks = useMemo(() => timelineTicks(duration, rulerWidth), [duration, rulerWidth]);
  useEffect(() => {
    const scroll = timelineScrollRef.current;
    if (!scroll || !isPlaying || clipGesture || cameraGesture || objectKeyGesture) return;
    scroll.scrollLeft = timelineFollowScroll(playhead, duration, rulerWidth, scroll.clientWidth, scroll.scrollLeft);
  }, [playhead, duration, rulerWidth, isPlaying, clipGesture, cameraGesture, objectKeyGesture]);
  const previewTimerRef = useRef<number | null>(null);
  const pendingPreviewRef = useRef<(() => void) | null>(null);
  const activeDragRef = useRef<(() => void) | null>(null);
  const suppressClipClickRef = useRef(false);
  useEffect(() => () => { activeDragRef.current?.(); }, []);
  useEffect(()=>{if(selected)requestAnimationFrame(()=>document.querySelector<HTMLElement>(`.track-label[data-object-name="${selected}"]`)?.scrollIntoView({block:"nearest",inline:"nearest"}));},[selected]);
  const tracks = [
    { name: "摄像机", type: "Camera", parent: undefined as string | undefined, annotationType: undefined as AnnotationKind | undefined, ggbSourceLabel: undefined as string | undefined, label: undefined as string | undefined, visible: true },
    ...objects.filter((object) => !object.ggbChild && !(object.annotationType === "point" && object.groups?.length && !(objectKeys[object.name]?.length))).map((object) => ({ name: object.name, type: object.type, parent: object.parent, annotationType: object.annotationType, members: object.members, geometryGroup: object.geometryGroup, ggbSourceLabel: object.ggbSourceLabel, label: object.label, visible: object.visible })),
  ];
  useEffect(() => {
    if (typeof window.studio.onFloatingMenuAction !== "function") return;
    return window.studio.onFloatingMenuAction((payload) => {
      if (!payload.id) return;
      if (payload.action === "object-option" && payload.target && payload.patch) onChangeObjectKey(payload.target, payload.id, payload.patch);
      else if (payload.action === "object-delete" && payload.target) onDeleteObjectKey(payload.target, payload.id);
      else if (payload.action === "camera-rate" && payload.rateFunc) onChangeCameraRate(payload.id, payload.rateFunc);
      else if (payload.action === "camera-delete") onDeleteCameraKey(payload.id);
    });
  }, [onChangeObjectKey, onDeleteObjectKey, onChangeCameraRate, onDeleteCameraKey]);
  function captureDrag(element: Element, pointerId: number, move: (event: PointerEvent) => void, finish: (event: PointerEvent) => void, cancel: () => void) {
    onDragActiveChange?.(true);
    return captureTimelinePointer(element, pointerId, move, (event) => {
      onDragActiveChange?.(false);
      finish(event);
    }, () => {
      onDragActiveChange?.(false);
      cancel();
    });
  }
  function scheduleDragPreview(task: () => void) {
    pendingPreviewRef.current = task;
    if (previewTimerRef.current !== null) return;
    previewTimerRef.current = window.setTimeout(() => {
      previewTimerRef.current = null;
      const pending = pendingPreviewRef.current;
      pendingPreviewRef.current = null;
      pending?.();
    }, 90);
  }
  function beginClipGesture(event: React.PointerEvent, clip: TimelineClip, mode: "move" | "resize" | "trim-start") {
    if (event.button !== 0) return;
    activeDragRef.current?.();
    suppressClipClickRef.current = false;
    event.preventDefault();
    event.stopPropagation();
    const lane = event.currentTarget.closest(".track-lane") as HTMLElement | null;
    if (!lane) return;
    const originX = event.clientX;
    const laneWidth = Math.max(1, lane.getBoundingClientRect().width);
    const update = (pointerEvent: PointerEvent) => {
      if (Math.abs(pointerEvent.clientX - originX) >= 4) suppressClipClickRef.current = true;
      const rawDelta = ((pointerEvent.clientX - originX) / laneWidth) * duration;
      const delta = Math.round(rawDelta / .05) * .05;
      const bounded = mode === "move" ? (community ? Math.max(-clip.delay, delta) : clampTimelineClipMove(clips, clip, delta)) : mode === "resize" ? Math.max(.1 - clip.duration, delta) : Math.max(-clip.delay, Math.min(clip.duration - .1, delta));
      setClipGesture({ id: clip.id, mode, delta: bounded });
      setVisualPlayhead(mode === "resize" ? clip.start + clip.duration + bounded : clip.start + bounded);
      scheduleDragPreview(() => {
        if (mode === "trim-start") onPreviewTrim(clip, bounded);
        else onPreviewClip(clip, mode, bounded);
      });
    };
    const finish = (pointerEvent: PointerEvent) => {
      if (previewTimerRef.current !== null) window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
      pendingPreviewRef.current = null;
      const rawDelta = ((pointerEvent.clientX - originX) / laneWidth) * duration;
      const delta = Math.round(rawDelta / .05) * .05;
      if (!suppressClipClickRef.current) { setClipGesture(null); return; }
      if (mode === "move") onMoveClip(clip, community ? Math.max(-clip.delay, delta) : clampTimelineClipMove(clips, clip, delta));
      else if (mode === "trim-start") onTrimClip(clip, Math.max(-clip.delay, Math.min(clip.duration - .1, delta)));
      else onResizeClip(clip, Math.max(.1, clip.duration + delta));
      setClipGesture(null);
    };
    setClipGesture({ id: clip.id, mode, delta: 0 });
    activeDragRef.current = captureDrag(event.currentTarget, event.pointerId, update, finish, () => {
      if (previewTimerRef.current !== null) window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
      pendingPreviewRef.current = null;
      setClipGesture(null);
    });
  }
  function beginCameraGesture(event: React.PointerEvent, key: CameraKeyframe) {
    if (event.button !== 0) return;
    activeDragRef.current?.();
    event.preventDefault();
    event.stopPropagation();
    void window.studio.closeFloatingMenu();
    const lane = event.currentTarget.closest(".track-lane") as HTMLElement | null;
    if (!lane) return;
    const rect = lane.getBoundingClientRect();
    const startX = event.clientX;
    let dragged = false;
    const timeAt = (clientX: number) => Math.round(Math.max(0, Math.min(duration, ((clientX - rect.left) / Math.max(1, rect.width)) * duration)) / .05) * .05;
    const update = (pointerEvent: PointerEvent) => {
      if (!dragged && Math.abs(pointerEvent.clientX - startX) < 4) return;
      dragged = true;
      const time = timeAt(pointerEvent.clientX);
      setCameraGesture({ id: key.id, time });
      setVisualPlayhead(time);
    };
    const finish = (pointerEvent: PointerEvent) => {
      setCameraGesture(null);
      if (dragged) onMoveCameraKey(key.id, timeAt(pointerEvent.clientX));
      else setPlayhead(key.time);
    };
    setCameraGesture({ id: key.id, time: key.time });
    activeDragRef.current = captureDrag(event.currentTarget, event.pointerId, update, finish, () => setCameraGesture(null));
  }
  function beginObjectKeyGesture(event: React.PointerEvent, target: string, key: ObjectTransformKeyframe) {
    if (event.button !== 0) return;
    activeDragRef.current?.();
    event.preventDefault();
    event.stopPropagation();
    void window.studio.closeFloatingMenu();
    const lane = event.currentTarget.closest(".track-lane") as HTMLElement | null;
    if (!lane) return;
    const rect = lane.getBoundingClientRect();
    const startX = event.clientX;
    let dragged = false;
    const timeAt = (clientX: number) => Math.round(Math.max(0, Math.min(duration, ((clientX - rect.left) / Math.max(1, rect.width)) * duration)) / .05) * .05;
    const update = (pointerEvent: PointerEvent) => {
      if (!dragged && Math.abs(pointerEvent.clientX - startX) < 4) return;
      dragged = true;
      const time = timeAt(pointerEvent.clientX);
      setObjectKeyGesture({ target, id: key.id, time });
      setVisualPlayhead(time);
    };
    const finish = (pointerEvent: PointerEvent) => {
      setObjectKeyGesture(null);
      if (dragged) { if (key.id.startsWith("character-")) onMoveCharacterEvent?.(key.id, timeAt(pointerEvent.clientX)); else onMoveObjectKey(target, key.id, timeAt(pointerEvent.clientX)); }
      else setPlayhead(key.time);
    };
    setObjectKeyGesture({ target, id: key.id, time: key.time });
    activeDragRef.current = captureDrag(event.currentTarget, event.pointerId, update, finish, () => setObjectKeyGesture(null));
  }
  function toggleTrack(name: string) {
    setExpandedTracks((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  }
  function objectLifetime(name: string) {
    const objectClips = clips.filter((clip) => clip.target === name).sort((left, right) => left.start - right.start);
    if (!objectClips.length) return null;
    const entrance = objectClips.find((clip) => clip.role === "enter") || objectClips[0];
    const exit = objectClips.find((clip) => clip.role === "exit" && clip.start >= entrance.start);
    return { start: entrance.label === "立即出现" ? entrance.start : entrance.start + entrance.duration, end: exit ? exit.start : duration, hasExit: Boolean(exit) };
  }
  function beginTimelineScrub(event: React.PointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    activeDragRef.current?.();
    event.preventDefault();
    event.stopPropagation();
    const workbench = event.currentTarget.closest(".timeline-workbench");
    const lane = workbench?.querySelector(".ruler-lane") as HTMLElement | null;
    if (!lane) return;
    const rect = lane.getBoundingClientRect();
    const valueAt = (clientX: number) => Math.max(0, Math.min(duration, ((clientX - rect.left) / Math.max(1, rect.width)) * duration));
    const move = (pointerEvent: PointerEvent) => setVisualPlayhead(valueAt(pointerEvent.clientX));
    const finish = (pointerEvent: PointerEvent) => {
      setPlayhead(valueAt(pointerEvent.clientX));
    };
    setVisualPlayhead(valueAt(event.clientX));
    activeDragRef.current = captureDrag(event.currentTarget, event.pointerId, move, finish, () => {});
  }
  function zoomTimeline(event: React.WheelEvent<HTMLElement>) {
    if (!(IS_MAC ? event.metaKey : event.ctrlKey)) return;
    event.preventDefault();
    event.stopPropagation();
    const scroll = timelineScrollRef.current;
    if (!scroll) return;
    const oldZoom = timelineZoom;
    const nextZoom = Math.max(1, Math.min(16, oldZoom * Math.exp(-event.deltaY * .0018)));
    if (Math.abs(nextZoom - oldZoom) < .001) return;
    const rect = scroll.getBoundingClientRect();
    const pointerX = Math.max(150, event.clientX - rect.left);
    const oldContentWidth = Math.max(scroll.clientWidth, scroll.clientWidth * oldZoom);
    const oldLaneWidth = Math.max(1, oldContentWidth - 150);
    const pointedTimeRatio = Math.max(0, Math.min(1, (scroll.scrollLeft + pointerX - 150) / oldLaneWidth));
    setTimelineZoom(nextZoom);
    window.requestAnimationFrame(() => {
      const newContentWidth = Math.max(scroll.clientWidth, scroll.clientWidth * nextZoom);
      const newPointX = 150 + pointedTimeRatio * Math.max(1, newContentWidth - 150);
      scroll.scrollLeft = Math.max(0, newPointX - pointerX);
    });
  }
  function renderTimelineClip(clip: TimelineClip) {
    const gesture = clipGesture && (clipGesture.id === clip.id ||
      (community && !!clip.callLine && clips.find(item=>item.id === clipGesture.id)?.callLine === clip.callLine))
      ? clipGesture : null;
    const actionHint = community ? ui("拖动时会调整同一条 self.play 中的全部动画") : ui("· 点击定位代码");
    const shownStart = clip.start + (gesture?.mode === "move" || gesture?.mode === "trim-start" ? gesture.delta : 0);
    const shownDuration = Math.max(.1, clip.duration + (gesture?.mode === "resize" ? gesture.delta : gesture?.mode === "trim-start" ? -gesture.delta : 0));
    const roleLabel = clip.role === "enter" ? "入场" : clip.role === "exit" ? "退场" : "动作";
    return <button draggable={false} onDragStart={(event) => event.preventDefault()} className={`timeline-clip ${clip.kind} ${clip.role} ${gesture ? "dragging" : ""}`} key={clip.id} style={{ left: `${(shownStart / duration) * 100}%`, width: `${Math.max(3, (shownDuration / duration) * 100)}%` }} title={`${roleLabel}：${clip.label} · ${shownDuration.toFixed(2)}s · ${clip.rateFunc}${" " + actionHint}`} onClick={(event) => { event.stopPropagation(); if (suppressClipClickRef.current) { suppressClipClickRef.current = false; return; } onSelect(clip.target); onRevealCode(clip.sourceLine, clip.target); }} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); onContextRequest({ x: event.clientX, y: event.clientY, kind: "clip", clip, object: objects.find((item) => item.name === clip.target), time: clip.start }); }}><i className="clip-trim-start" title={ui("拖动左边缘：改变开始位置与持续时间")} onPointerDown={(event) => beginClipGesture(event, clip, "trim-start")} /><span className="clip-drag-body" title={ui("拖动整个片段（保持时长不变）")} onPointerDown={(event) => beginClipGesture(event, clip, "move")}><b>{roleLabel}</b><em> · {sceneAnimationLabel(clip.label)}</em></span><i className="clip-resize" title={ui("拖动右边缘：改变结束位置与持续时间")} onPointerDown={(event) => beginClipGesture(event, clip, "resize")} /></button>;
  }
  function renderObjectSegments(target: string, keys: ObjectTransformKeyframe[]) {
    const ordered = [...keys].sort((left, right) => left.time - right.time);
    return ordered.slice(1).map((key, index) => {
      const previous = ordered[index];
      const start = Math.min(previous.time, key.time);
      const end = Math.max(previous.time, key.time);
      const path = key.motionPath || "linear";
      const canUseEdge = Boolean(previous.edgeBinding && key.edgeBinding);
      const open = (event: React.MouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
        event.stopPropagation();
        void window.studio.openFloatingMenu({ kind: "object-segment", x: event.clientX, y: event.clientY, target, id: key.id, fromTime: previous.time, time: key.time, motionPath: key.motionPath || "linear", edgeDirection: key.edgeDirection || "shortest", transition: key.transition || "smooth", canUseEdge });
      };
      return <button key={`segment-${target}-${previous.id}-${key.id}`} className={`transform-segment ${path}`} style={{ left: `${(start / duration) * 100}%`, width: `${Math.max(.2, ((end - start) / duration) * 100)}%` }} title={`${previous.time.toFixed(2)} → ${key.time.toFixed(2)}${" " + ui("秒 ·") + " "}${path === "edge" ? "沿边缘" : "直线移动"} · 点击设置这段运动`} aria-label={`${target} 从 ${previous.time.toFixed(2)} 到 ${key.time.toFixed(2)} 秒的运动区段`} onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); }} onClick={open} onContextMenu={open} />;
    });
  }
  function openCameraKeyMenu(event: React.MouseEvent, key: CameraKeyframe) {
    event.preventDefault();
    event.stopPropagation();
    void window.studio.openFloatingMenu({ kind: "camera-key", x: event.clientX, y: event.clientY, id: key.id, time: key.time, rateFunc: key.rateFunc, rates: RATE_PRESETS.slice(0, 6).map(({ name, zh }) => ({ name, zh })) });
  }
  function openObjectKeyMenu(event: React.MouseEvent, target: string, key: ObjectTransformKeyframe) {
    event.preventDefault();
    event.stopPropagation();
    if (objects.find((object) => object.name === target)?.annotationType === "character" && onCharacterMenu) { onCharacterMenu(target, key.time, event.clientX, event.clientY); return; }
    void window.studio.openFloatingMenu({ kind: "object-key", x: event.clientX, y: event.clientY, target, id: key.id, time: key.time });
  }
  const frameStep = 1 / 60;
  return <section className={`timeline-panel ${open ? "open" : ""}`} style={open ? { height } : undefined} onKeyDown={(event) => {
    if ((event.key !== "Delete" && event.key !== "Backspace") || !selected || selected === "摄像机") return;
    if ((event.target as HTMLElement | null)?.closest("input, textarea, .camera-key, .transform-key")) return;
    event.preventDefault();
    event.stopPropagation();
    onDeleteTrack(selected);
  }}>
    {open && <div className="panel-resize-handle" title={ui("拖动调整时间线高度")} onPointerDown={onResizeStart} />}
    {!open && <button className="timeline-bar" onClick={onToggle}><span><Clock3 size={14} />{ui("时间线")}</span><span>{playhead.toFixed(1)}s / {duration.toFixed(1)}s</span><ChevronDown size={15} /></button>}
    {open && <div className="timeline-workbench blender-timeline" onWheel={zoomTimeline}>
      <div className="timeline-toolbar blender-timeline-header">
        <div className="timeline-header-left">
        {!community && objects.some((object) => object.name === selected && object.annotationType === "character") && <button className="record-camera compact" onClick={() => selected && onCharacterMenu?.(selected, playhead)}>表情与动作 · {playhead.toFixed(2)}s</button>}
          <button className="timeline-editor-type" title={ui("收起时间线")} onClick={onToggle}><Clock3 size={14} /><span>{ui("时间线")}</span><ChevronDown size={12} /></button>
          {!community && <><button className="animation-library-button compact" title={ui("ManimGL 中文案例库")} onClick={onOpenCatalog}><BookOpen size={14} /><span>{ui("中文库")}</span></button>
          <button className="record-camera compact" title={ui("在播放头位置添加摄影机关键帧")} onClick={onRecordCamera}><KeyRound size={14} /><span>{ui("添加机位")}</span></button>
          <button className="apply-camera compact" title={ui("根据摄影机关键帧重新生成运镜")} disabled={cameraKeys.length < 2} onClick={onApplyCamera}>{ui("生成运镜")}</button></>}
        </div>
        <div className="timeline-playback" aria-label={ui("播放控制")}>
          <button title={ui("跳到开始")} disabled={exporting} onClick={() => setPlayhead(0)}><ChevronsLeft size={15} /></button>
          <button title={ui("后退一帧")} disabled={exporting} onClick={() => setPlayhead(Math.max(0, playhead - frameStep))}><ChevronLeft size={16} /></button>
          <button className={`timeline-play-toggle ${isPlaying ? "active" : ""}`} title={isPlaying ? ui("暂停 · 空格") : ui("播放 · 空格")} disabled={exporting} onClick={onPlayPause}>{isPlaying ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}</button>
          <button title={ui("前进一帧")} disabled={exporting} onClick={() => setPlayhead(Math.min(duration, playhead + frameStep))}><ChevronRight size={16} /></button>
          <button title={ui("跳到结束")} disabled={exporting} onClick={() => setPlayhead(duration)}><ChevronsRight size={15} /></button>
        </div>
        <div className="timeline-header-right">
          <label className="timeline-time-field" title={ui("当前时间（秒）")}><span>{ui("时间")}</span><TimelineTimeInput value={playhead} duration={duration} disabled={exporting} onCommit={setPlayhead} /></label>
          <span className="timeline-range-field"><i>{ui("起始")}</i><b>0.00</b></span>
          <span className="timeline-range-field"><i>{ui("结束")}</i><b>{duration.toFixed(2)}</b></span>
          <button className="timeline-fit" title={`${ui("显示整段时间轴；")}${IS_MAC ? "⌘" : "Ctrl"}${" " + ui("+ 滚轮以鼠标位置放大")}`} onClick={()=>{setTimelineZoom(1);if(timelineScrollRef.current)timelineScrollRef.current.scrollLeft=0;}}>{ui("全览 ·") + " "}{Math.round(timelineZoom * 100)}%</button>
          <button title={ui("从当前时间重新生成预览")} disabled={!isRunning || exporting} onClick={onRestart}><RefreshCw size={14} /></button>
          <button className="timeline-stop" disabled={!isRunning && !exporting} title={exporting ? ui("停止导出") : ui("停止预览")} onClick={onStop}><CircleStop size={15} /></button>
          <button className="timeline-export" disabled={exporting} title={`${ui("导出视频 ·") + " "}${displayShortcut(IS_MAC ? "Cmd+Shift+E" : "Ctrl+Shift+E")}`} onClick={onExport}><Video size={15} /><span>{ui("导出")}</span></button>
        </div>
      </div>
      <div className="timeline-scroll" ref={timelineScrollRef}>
        <div className="timeline-scroll-content" style={{ width: `${timelineZoom * 100}%` }}>
          <div className="timeline-ruler"><span className="track-spacer" /><div className="ruler-lane" onPointerDown={beginTimelineScrub}>{rulerTicks.map(value => <i key={value} style={{ left: `${(value / duration) * 100}%`, transform: value === duration ? 'translateX(-100%)' : undefined }}>{value}s</i>)}</div></div>
          <div className="timeline-tracks">
        {tracks.map((track) => {
          const trackClips = clips.filter((clip) => clip.target === track.name);
          const baseClips = trackClips.filter((clip) => clip.role !== "action");
          const actionClips = trackClips.filter((clip) => clip.role === "action" && !clip.characterAction && !clip.characterExpression).sort((left, right) => left.start - right.start);
          const transformKeys = objectKeys[track.name] || [];
          const expanded = expandedTracks.has(track.name);
          const ggbChildren = objects.filter((object) => object.ggbGroup === track.name);
          return <div className={`timeline-track-group ${selected === track.name ? "selected" : ""}`} key={track.name}>
            <div className={`timeline-track timeline-base-track ${selected === track.name ? "selected" : ""}`}>
              <button data-object-name={track.name} className={`track-label ${expanded ? "expanded" : ""} ${track.parent ? "attached-track" : ""}`} onClick={() => { onSelect(track.name); if (track.name !== "摄像机") { const object = objects.find((item) => item.name === track.name); if (object) onRevealCode(object.line, object.name); } }} onContextMenu={(event) => { if (track.name === "摄像机") return; event.preventDefault(); event.stopPropagation(); const object = objects.find((item) => item.name === track.name); if (object) onContextRequest({ x: event.clientX, y: event.clientY, kind: "object", object, time: playhead }); }} title={track.name === "摄像机" ? ui("摄像机轨道；按 I 记录当前机位") : track.parent ? `${ui("跟随") + " "}${track.parent}；点击定位代码；Delete 删除整条对象轨道` : ui("点击选中；按 I 记录全部变换；Delete 删除整个对象")}><span className="track-disclosure-hit" onClick={(event) => { event.stopPropagation(); toggleTrack(track.name); }}><ChevronRight className="track-disclosure" size={10} /></span>{track.visible === false ? <EyeOff size={12} /> : <Box size={12} />}<span title={`${track.name} · ${track.type}`}>{track.name==="摄像机"?ui("摄像机"):track.label || track.ggbSourceLabel || sceneObjectLabel(track.name,track.type)}</span><em>{track.parent ? `↳ ${sceneObjectLabel(track.parent,"Object")}` : sceneTypeLabel(track.type)}</em></button>
              <div className="track-lane" onPointerDown={beginTimelineScrub} onContextMenu={(event) => {
                if (track.name === "摄像机") return;
                event.preventDefault();
                const ruler = event.currentTarget.closest(".timeline-workbench")?.querySelector(".ruler-lane") as HTMLElement | null;
                const object = objects.find((item) => item.name === track.name);
                if (!ruler || !object) return;
                const rect = ruler.getBoundingClientRect();
                const time = Math.max(0, Math.min(duration, ((event.clientX - rect.left) / Math.max(1, rect.width)) * duration));
                const entrance = trackClips.find((clip) => clip.role === "enter") || trackClips[0];
                const exit = trackClips.find((clip) => clip.role === "exit");
                if (!entrance || time < entrance.start + entrance.duration || (exit && time >= exit.start)) return;
                onContextRequest({ x: event.clientX, y: event.clientY, kind: "hold", object, time });
              }}>
                {track.name !== "摄像机" && (() => {
                  const lifetime = objectLifetime(track.name);
                  return lifetime && lifetime.end > lifetime.start && <div className={`object-hold ${lifetime.hasExit ? "closed" : "infinite"}`} style={{ left: `${(lifetime.start / duration) * 100}%`, width: `${Math.max(1, ((lifetime.end - lifetime.start) / duration) * 100)}%` }} title={lifetime.hasExit ? ui("对象保持显示；长度由进场结束和退场开始自动决定") : ui("没有退场动画，对象将持续显示")}><span>{ui("存在")}</span>{!lifetime.hasExit && <em>{ui("持续显示")}</em>}</div>;
                })()}
                {baseClips.map(renderTimelineClip)}
                {track.name === "摄像机" && cameraKeys.map((key) => {
                  const shownTime = cameraGesture?.id === key.id ? cameraGesture.time : key.time;
                  return <button className={`camera-key ${cameraGesture?.id === key.id ? "dragging" : ""}`} key={key.id} style={{ left: `${(shownTime / duration) * 100}%` }} title={`${shownTime.toFixed(2)}${" " + ui("秒 ·") + " "}${RATE_PRESETS.find((rate) => rate.name === key.rateFunc)?.zh || key.rateFunc}`} aria-label={`${shownTime.toFixed(2)} 秒摄影机关键帧`} onPointerDown={(event) => beginCameraGesture(event, key)} onKeyDown={(event) => { if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); onDeleteCameraKey(key.id); } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); onMoveCameraKey(key.id, key.time + (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? .5 : .05)); } }} onContextMenu={(event) => openCameraKeyMenu(event, key)} />;
                })}
                {track.name !== "摄像机" && renderObjectSegments(track.name, transformKeys)}
                {track.name !== "摄像机" && transformKeys.map((key) => {
                  const shownTime = objectKeyGesture?.target === track.name && objectKeyGesture.id === key.id ? objectKeyGesture.time : key.time;
                  return <button className={`transform-key summary ${objectKeyGesture?.id === key.id ? "dragging" : ""}`} key={key.id} style={{ left: `${(shownTime / duration) * 100}%` }} title={`${shownTime.toFixed(2)} 秒 · 全部变换（位置、旋转、缩放）`} aria-label={`${shownTime.toFixed(2)}${" " + ui("秒") + " "}${track.name}${" " + ui("全部变换关键帧")}`} onPointerDown={(event) => beginObjectKeyGesture(event, track.name, key)} onKeyDown={(event) => { if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); onDeleteObjectKey(track.name, key.id); } }} onContextMenu={(event) => openObjectKeyMenu(event, track.name, key)} />;
                })}
              </div>
            </div>
            {expanded && ggbChildren.map((child) => {
              const childKeys = objectKeys[child.name] || [];
              return <div className={`timeline-track timeline-transform-track ${selected === child.name ? "selected" : ""}`} key={`ggb-child-${child.name}`}>
                <button className="track-label transform-track-label" title={`${child.ggbSourceLabel || child.name} · ${child.type} · 点击选择；右键切换显隐；Delete 仅删除这个子对象`} onClick={() => { onSelect(child.name); onRevealCode(child.line, child.name); }} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); onContextRequest({ x: event.clientX, y: event.clientY, kind: "object", object: child, time: playhead }); }}><span className="action-branch">↳</span>{child.visible === false ? <EyeOff size={13} /> : <Dot size={13} />}<span>{child.ggbSourceLabel || child.name}</span><em>{child.type.replace(/^GeoGebra\s+/, "")}</em></button>
                <div className="track-lane transform-lane" onPointerDown={beginTimelineScrub}>{renderObjectSegments(child.name, childKeys)}{childKeys.map((key) => {
                  const shownTime = objectKeyGesture?.target === child.name && objectKeyGesture.id === key.id ? objectKeyGesture.time : key.time;
                  return <button className={`transform-key summary ${objectKeyGesture?.target === child.name && objectKeyGesture.id === key.id ? "dragging" : ""}`} key={`${child.name}-${key.id}`} style={{ left: `${(shownTime / duration) * 100}%` }} title={`${shownTime.toFixed(2)}${" " + ui("秒 ·") + " "}${child.ggbSourceLabel || child.name}${" " + ui("全部变换")}`} onPointerDown={(event) => beginObjectKeyGesture(event, child.name, key)} onContextMenu={(event) => openObjectKeyMenu(event, child.name, key)} />;
                })}</div>
              </div>;
            })}            {track.name !== "摄像机" && expanded && (["位置", "旋转", "缩放"] as const).map((channel) => <div className="timeline-track timeline-transform-track" key={`${track.name}-${channel}`}>
              <button className="track-label transform-track-label" onClick={() => onSelect(track.name)}><span className="action-branch">↳</span><span>{channel}</span><em>{channel === "位置" ? "Location" : channel === "旋转" ? "Rotation" : "Scale"}</em></button>
              <div className="track-lane transform-lane" onPointerDown={beginTimelineScrub}>{transformKeys.map((key) => {
                const shownTime = objectKeyGesture?.target === track.name && objectKeyGesture.id === key.id ? objectKeyGesture.time : key.time;
                return <button className={`transform-key channel ${objectKeyGesture?.id === key.id ? "dragging" : ""}`} key={`${channel}-${key.id}`} style={{ left: `${(shownTime / duration) * 100}%` }} title={`${shownTime.toFixed(2)}${" " + ui("秒 ·") + " "}${channel}`} onPointerDown={(event) => beginObjectKeyGesture(event, track.name, key)} onContextMenu={(event) => openObjectKeyMenu(event, track.name, key)} />;
              })}</div>
            </div>)}
            {track.annotationType === "character" && <div className="timeline-track timeline-action-track character-expression-track">
              <div className="track-label action-track-label"><span className="action-branch">↳</span><span>{ui("表情")}</span></div>
              <div className="track-lane action-lane" onPointerDown={beginTimelineScrub} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); const rect = event.currentTarget.getBoundingClientRect(); onCharacterMenu?.(track.name, Math.max(0, Math.min(duration, (event.clientX - rect.left) / rect.width * duration)), event.clientX, event.clientY); }}>
                {trackClips.filter((clip) => clip.characterExpression).map(renderTimelineClip)}
              </div>
            </div>}
            {track.annotationType === "character" && <div className="timeline-track timeline-action-track character-action-track">
              <div className="track-label action-track-label"><span className="action-branch">↳</span><span>{ui("角色动作")}</span></div>
              <div className="track-lane action-lane" onPointerDown={beginTimelineScrub} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); const rect = event.currentTarget.getBoundingClientRect(); onCharacterMenu?.(track.name, Math.max(0, Math.min(duration, (event.clientX - rect.left) / rect.width * duration)), event.clientX, event.clientY); }}>
                {trackClips.filter((clip) => clip.characterAction).map(renderTimelineClip)}
              </div>
            </div>}
            {actionClips.map((clip, index) => <div className={`timeline-track timeline-action-track ${selected === track.name ? "selected" : ""}`} key={`action-row-${clip.id}`}>
              <button className="track-label action-track-label" title={`${ui("动作层") + " "}${index + 1}：${clip.label}${" " + ui("· 点击定位代码")}`} onClick={() => { onSelect(track.name); onRevealCode(clip.sourceLine, clip.target); }}><span className="action-branch">↳</span><span title={clip.label}>{sceneAnimationLabel(clip.label)}</span><em>{ui("动作") + " "}{index + 1}</em></button>
              <div className="track-lane action-lane" onPointerDown={beginTimelineScrub}>{renderTimelineClip(clip)}</div>
            </div>)}
          </div>;
        })}
        <AudioTrack project={audioProject} scene={audioScene} time={playhead} duration={duration} playing={isPlaying} disabled={exporting} />
        <div ref={playheadElementRef} className="timeline-playhead" role="slider" aria-label={ui("时间线播放头")} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); const object = objects.find((item) => item.name === selected); if (object?.annotationType === "character") onCharacterMenu?.(object.name, playhead, event.clientX, event.clientY); else if (object) onContextRequest({ x: event.clientX, y: event.clientY, kind: "object", object, time: playhead }); }} aria-valuemin={0} aria-valuemax={duration} aria-valuenow={playhead} tabIndex={0} style={{ left: `calc(150px + (100% - 150px) * var(--playhead-progress, ${Math.min(1, playhead / duration)}))` }} onPointerDown={beginTimelineScrub} onKeyDown={(event) => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); setPlayhead(Math.max(0, Math.min(duration, playhead + (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? .5 : .05)))); } else if (event.key === "Home") { event.preventDefault(); setPlayhead(0); } else if (event.key === "End") { event.preventDefault(); setPlayhead(duration); } }} />
          </div>
        </div>
      </div>
    </div>}
  </section>;
}

function ProjectSourceMenu({value, disabled, onChange, label="项目来源", options=[{value:"blank",label:"本地项目"},{value:"3b1b",label:"3Blue1Brown"}]}: {value:string; disabled:boolean; onChange:(value:string)=>void; label?:string; options?:{value:string;label:string}[]}) {
  const [open,setOpen]=useState(false);
  const root=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const menu=useRef<HTMLDivElement>(null);
  const [position,setPosition]=useState({left:0,top:0,width:0,maxHeight:240});
  const toggle=()=>{if(open){setOpen(false);return;}const rect=trigger.current!.getBoundingClientRect();const below=innerHeight-rect.bottom-12;const height=Math.min(240,options.length*30+8);const above=below<height && rect.top>below;setPosition({left:rect.left,top:above?Math.max(8,rect.top-height-3):rect.bottom+3,width:rect.width,maxHeight:above?Math.min(240,rect.top-12):Math.min(240,below)});setOpen(true);};
  useEffect(()=>{
    if(!open)return;
    menu.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({preventScroll:true});
    const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node) && !menu.current?.contains(event.target as Node))setOpen(false)};
    const reposition=()=>setOpen(false);
    const scroll=(event:Event)=>{if(!menu.current?.contains(event.target as Node))setOpen(false)};
    document.addEventListener("pointerdown",outside);window.addEventListener("resize",reposition);document.addEventListener("scroll",scroll,true);
    return()=>{document.removeEventListener("pointerdown",outside);window.removeEventListener("resize",reposition);document.removeEventListener("scroll",scroll,true);};
  },[open,value]);
  return <div className="project-source-menu" ref={root} onKeyDown={event=>{
    if(event.key==="Escape" && open){event.preventDefault();event.stopPropagation();setOpen(false);trigger.current?.focus();}
    if(event.key==="Tab")setOpen(false);
    if(open && ["ArrowDown","ArrowUp","Home","End"].includes(event.key)){
      event.preventDefault();const buttons=Array.from(menu.current!.querySelectorAll<HTMLButtonElement>('[role="option"]'));const index=buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[event.key==="Home"?0:event.key==="End"?buttons.length-1:(index+(event.key==="ArrowDown"?1:-1)+buttons.length)%buttons.length]?.focus();
    }
  }}>
    <button ref={trigger} type="button" className="project-source-trigger" aria-label={ui(label)} aria-haspopup="listbox" aria-expanded={open} disabled={disabled} onClick={toggle} onKeyDown={event=>{if(!open && ["ArrowDown","ArrowUp"].includes(event.key)){event.preventDefault();toggle()}}}>{options.find(option=>option.value===value)?.label}<ChevronDown size={12}/></button>
    {open && createPortal(<div ref={menu} className="project-source-options" style={{position:"fixed",...position}} role="listbox" aria-label={ui(label)}>{options.map(option=><button type="button" key={option.value} role="option" aria-selected={value===option.value} data-value={option.value} onClick={()=>{onChange(option.value);setOpen(false);trigger.current?.focus();}}>{option.label}{value===option.value && <Check size={12}/>}</button>)}</div>,document.body)}
  </div>;
}

function ProjectNameDialog({ state, busy, onClose, onSubmit, onImported, onProjectsChanged }: {
  state: NonNullable<ProjectDialogState>;
  busy: boolean;
  onClose: () => void;
  onSubmit: (name: string, starter?: string) => Promise<CommandResult>;
  onImported: (name: string, data?: ProjectList) => Promise<void>;
  onProjectsChanged: (data?: ProjectList) => Promise<void>;
}) {
  const [name, setName] = useState(state.mode === "renameFolder" ? state.folder || "" : state.mode === "rename" ? state.project?.name || "" : "");
  const [source, setSource] = useState("blank");
  const [starter, setStarter] = useState("blank");
  const submitting = useRef(false);
  function chooseStarter(id:string) {
    if (!name.trim() || name === starterTitle(starter)) setName(starterTitle(id));
    setStarter(id);
    setError("");
  }
  const [importBusy, setImportBusy] = useState(false);
  const [visited, setVisited] = useState(false);
  const close = () => { if (!busy && !importBusy) onClose(); };
  const [error, setError] = useState("");
  async function submit() {
    const cleaned = name.trim();
    if (!cleaned) return setError("请输入项目名称。");
    setError("");
    if (busy || submitting.current) return;
    submitting.current = true;
    try {
      const result = await onSubmit(cleaned, starter);
      if (!result.ok) setError(result.message);
    } finally { submitting.current = false; }
  }
  const modalRef = useModalFocus(close, busy || importBusy);
  return <div ref={modalRef} className="modal-backdrop" onMouseDown={close}><div className={`project-name-dialog ${state.mode === "create" ? "project-create-dialog" : ""}`} onMouseDown={(event) => event.stopPropagation()}>
    <div className="dialog-heading"><div><FolderPlus size={18} /><span>{state.mode === "folder" ? ui("新建文件夹") : state.mode === "renameFolder" ? ui("重命名文件夹") : state.mode === "create" ? ui("新建项目") : ui("重命名项目")}</span></div><button className="icon-button" aria-label={ui("关闭对话框")} disabled={busy || importBusy} onClick={close}><X size={17} /></button></div>
    {window.studioStore && state.mode==="create" && <div className="project-source-field"><span>{ui("项目来源")}</span>
      <button className="cancel-button" disabled={busy||importBusy} onClick={async()=>{
       setImportBusy(true);setError("");
       try{const result=await window.studio.importSource();if(result.ok&&result.name)await onImported(result.name,result.data);else if(!result.canceled)setError(result.message);}
       catch{setError("无法导入，请检查源文件。");}finally{setImportBusy(false);}
      }}>{ui("从本机导入 .py")}</button></div>}
    {!window.studioStore && state.mode === "create" && <div className="project-source-field"><span>{ui("项目来源")}</span><ProjectSourceMenu value={source} disabled={busy || importBusy} onChange={value => { setSource(value); if (value === "3b1b") setVisited(true); }} /></div>}
    <div className="project-blank-form" hidden={source !== "blank"}>
    {state.mode === "create" && source === "blank" && <SceneStarter value={starter} disabled={busy} change={chooseStarter}/>}
    <label className="project-name-field">{state.mode === "folder" ? ui("文件夹名称") : ui("项目名称")}<input autoFocus value={name} maxLength={80} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) submit(); }} placeholder={ui("例如：毛球定理")} /></label>

    <div role="alert" className="starter-error" title={error}>{error}</div>
    <div className="dialog-actions"><button className="cancel-button" disabled={busy || importBusy} onClick={close}>{ui("取消")}</button><button className="save-button" disabled={busy || !name.trim()} onClick={submit}>{busy ? ui("处理中…") : state.mode === "create" ? ui("创建并打开") : ui("保存名称")}</button></div>
    </div>
    {visited && <div className="project-import-form" hidden={source !== "3b1b"}><ThreeBlueOneBrownImportDialog embedded onClose={close} onImported={onImported} onProjectsChanged={onProjectsChanged} onBusyChange={setImportBusy} /></div>}
  </div></div>;
}

function ThreeBlueOneBrownImportDialog({ onClose, onImported, onProjectsChanged, embedded = false, onBusyChange }: {
  embedded?: boolean;
  onBusyChange?: (busy: boolean) => void;
  onClose: () => void;
  onImported: (name: string, data?: ProjectList) => Promise<void>;
  onProjectsChanged: (data?: ProjectList) => Promise<void>;
}) {
  const [url, setUrl] = useState("https://github.com/3b1b/videos");
  const [years, setYears] = useState<string[]>([]);
  const [projects, setProjects] = useState<string[]>([]);
  const [sourceFiles, setSourceFiles] = useState<string[]>([]);
  const [year, setYear] = useState("");
  const [project, setProject] = useState("");
  const [entry, setEntry] = useState("");
  const [projectName, setProjectName] = useState("");
  const [projectSearch, setProjectSearch] = useState("");
  const [analysis, setAnalysis] = useState<ThreeBlueOneBrownProjectAnalysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { onBusyChange?.(busy || analyzing); }, [busy, analyzing, onBusyChange]);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [importedName, setImportedName] = useState("");
  const [dependencyReport, setDependencyReport] = useState<DependencyReport | null>(null);
  const visibleProjects = projects.filter((item) => item.toLowerCase().includes(projectSearch.trim().toLowerCase()));

  useEffect(() => window.studio.on3b1bAnalysis((upgraded) => {
    setAnalysis((current) => current?.id === upgraded.id ? upgraded : current);
    setStatus((current) => current.includes("整理") ? "本机 AI 已完成中文说明和推荐顺序升级。" : current);
  }), []);

  async function analyzeProject(nextProject: string, nextEntry: string, nextYear = year, useAI=false) {
    if (!nextYear || !nextProject || !nextEntry) return setAnalysis(null);
    setAnalyzing(true); setStatus(useAI?"正在按项目源码整理场景用途…":"正在用内置规则整理场景用途和推荐顺序…");
    const result = await window.studio.inspect3b1bProject(nextYear, nextProject, nextEntry, useAI);
    setAnalyzing(false);
    if (!result.ok || !result.analysis) { setAnalysis(null); setError(result.message); return; }
    setAnalysis(result.analysis);
    setStatus(result.analysis.summary);
  }

  async function scanRepository() {
    setBusy(true); setError(""); setStatus("正在读取官方仓库目录…");
    const result = await window.studio.browse3b1b(url);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    const nextYears = result.years || [];
    const nextYear = result.selectedYear || nextYears[0] || "";
    setYears(nextYears); setYear(nextYear); setProjects(result.projects || []);
    setProject(result.selectedProject || ""); setSourceFiles(result.sourceFiles || []); setAnalysis(null);
    const nextEntry = result.selectedEntry && result.sourceFiles?.includes(result.selectedEntry) ? result.selectedEntry : result.sourceFiles?.[0] || "";
    setEntry(nextEntry);
    if (result.selectedProject) setProjectName(`${result.selectedProject.replace(/[-_]+/g, " ")} ${nextYear.replace(/^_/, "")}`);
    setStatus(result.snapshot ? "当前使用本地目录快照。下载源码仍需联网。" : result.selectedProject ? "已识别视频目录，正在整理内容。" : "请选择年份和视频目录。");
    if (result.selectedProject && nextEntry) void analyzeProject(result.selectedProject, nextEntry, nextYear);
  }

  async function chooseYear(nextYear: string) {
    setYear(nextYear); setProject(""); setEntry(""); setSourceFiles([]); setAnalysis(null); setBusy(true); setError(""); setStatus("正在读取视频目录…");
    const result = await window.studio.list3b1bYear(nextYear);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setProjects(result.projects || []); setStatus("请选择一个视频目录。");
  }

  async function chooseProject(nextProject: string) {
    setProject(nextProject); setEntry(""); setSourceFiles([]); setAnalysis(null);
    if (!nextProject) return;
    setBusy(true); setError(""); setStatus("正在查找可编辑的 Python 场景…");
    const result = await window.studio.list3b1bFiles(year, nextProject);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    const files = result.sourceFiles || [];
    const nextEntry = files[0] || "";
    setSourceFiles(files); setEntry(nextEntry); setProjectName(`${nextProject.replace(/[-_]+/g, " ")} ${year.replace(/^_/, "")}`);
    setStatus(files.length ? `找到 ${files.length} 个场景源码文件，正在整理。` : "这个目录没有 Python 场景文件。");
    if (nextEntry) void analyzeProject(nextProject, nextEntry);
  }

  async function importNow() {
    if (!year || !project || !entry) return setError("请先选择年份、视频目录和入口文件。");
    setBusy(true); setError(""); setStatus("正在下载源码、公共组件并搜索素材依赖…");
    const result = await window.studio.import3b1b({ year, project, entry, name: projectName.trim() || undefined, analysis });
    setBusy(false);
    await onProjectsChanged(result.data);
    if (!result.ok || !result.name) return setError(result.message);
    setImportedName(result.name);
    const report = result.dependencies || null;
    setDependencyReport(report);
    if (report?.missing.length) setStatus(`源码已导入，但仍有 ${report.missing.length} 个公开仓库中未找到的素材。预览已暂停。`);
    else await onImported(result.name, result.data);
  }

  async function resolveAgain(placeholders: boolean) {
    if (!importedName) return;
    setBusy(true); setError(""); setStatus(placeholders ? "正在创建占位素材…" : "正在重新搜索官方公开资源…");
    const result = await window.studio.resolve3b1bDependencies(importedName, placeholders);
    setBusy(false);
    if (!result.report) return setError(result.message);
    setDependencyReport(result.report);
    if (result.report.missing.length) setStatus(`仍有 ${result.report.missing.length} 个素材未找到，预览继续暂停。`);
    else await onImported(importedName);
  }

  const modalRef = useModalFocus(onClose, busy);
  return <div ref={embedded ? undefined : modalRef} className={embedded ? "import-embedded" : "modal-backdrop"} onMouseDown={embedded || busy ? undefined : onClose}><section className="import-3b1b-dialog" onMouseDown={(event) => event.stopPropagation()}>
    {!embedded && <div className="dialog-heading"><div><BookOpen size={18} /><span>3Blue1Brown 官方项目库</span></div><button className="icon-button" disabled={busy} aria-label={ui("关闭对话框")} onClick={onClose}><X size={17} /></button></div>}
    {!importedName ? <div className="import-3b1b-body">
      <label>GitHub 链接<div className="import-url-row"><input autoFocus value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://github.com/3b1b/videos" /><button disabled={busy} onClick={scanRepository}>{busy ? "扫描中…" : "扫描仓库"}</button></div></label>
      {years.length > 0 && <div className="import-choice-grid">
        <div className="import-field"><span>年份</span><ProjectSourceMenu label="年份" value={year} disabled={busy} onChange={chooseYear} options={years.map(item=>({value:item,label:item.replace(/^_/, "")}))} /></div>
        <label>{ui("搜索项目")}<div className="library-search"><Search size={14} /><input value={projectSearch} onChange={(event) => setProjectSearch(event.target.value)} placeholder="线性代数、Fourier、sphere…" /></div></label>
      </div>}
      {years.length > 0 && <div className="library-project-grid">{visibleProjects.map((item) => <button className={project === item ? "selected" : ""} disabled={busy} key={item} onClick={() => void chooseProject(item)}><strong>{item.replace(/[-_]+/g, " ")}</strong><small>{year.replace(/^_/, "")} · 按需下载</small></button>)}</div>}
      {sourceFiles.length > 0 && <>
        <div className="import-field"><span>入口场景文件</span><ProjectSourceMenu label="入口场景文件" value={entry} disabled={busy || analyzing} onChange={nextEntry=>{setEntry(nextEntry);void analyzeProject(project,nextEntry)}} options={sourceFiles.map(item=>({value:item,label:item}))} /></div>
        <label>本机项目名称<input value={projectName} maxLength={80} onChange={(event) => setProjectName(event.target.value)} /></label>
      </>}
      {analysis && <section className="library-analysis">
        <header><div><strong>{analysis.title}</strong><span>{analysis.summary}</span></div><button type="button" className="text-button lesson-ai" title="将当前公开仓库的入口源码交给已配置的动画助手" disabled={busy || analyzing} onClick={()=>void analyzeProject(project,entry,year,true)}>{analyzing?"整理中…":analysis.analyzer==="ai"?"重新整理":"AI 整理"}</button></header>
        <div className="library-scene-list">{analysis.scenes.map((scene, index) => <article key={scene.name} className={`scene-${scene.category}`}>
          <b>{index + 1}</b><div><strong>{scene.title}</strong><code>{ui(scene.name)}</code><p>{scene.summary}</p></div><aside><span>{scene.categoryLabel}</span><small>推荐度 {scene.importance}</small></aside>
        </article>)}</div>
        <footer>列表为推荐浏览顺序；导入后保留作者源代码，只调整场景显示顺序。</footer>
      </section>}
      {status && <div className="import-status" role="status"><span className={busy ? "spinning-dot" : ""} />{status}</div>}
      {error && <div className="field-error">{error}</div>}
    </div> : <div className="import-3b1b-body dependency-stop">
      <strong>依赖未完整，已停止预览</strong>
      <p>{status}</p>
      <div className="dependency-list">{dependencyReport?.missing.map((item) => <div key={`${item.kind}-${item.name}`}><span>{item.kind === "pi-creature" ? "角色 SVG" : "素材"}</span><code>{item.name}</code></div>)}</div>
      <small>“重新搜索”会再次检查视频目录、仓库历史公开资源和 3Blue1Brown 官方网站。只有你确认后，才会用占位素材继续。</small>
      {error && <div className="field-error">{error}</div>}
    </div>}
    <div className="dialog-actions">
      {importedName ? <>
        <button disabled={busy} onClick={() => resolveAgain(false)}>重新搜索</button>
        <button className="placeholder-button" disabled={busy} onClick={() => resolveAgain(true)}>使用占位素材并继续</button>
      </> : <>
        <button className="cancel-button" disabled={busy} onClick={onClose}>{ui("取消")}</button>
        <button className="save-button" disabled={busy || analyzing || !year || !project || !entry || !analysis} onClick={importNow}>{busy ? ui("处理中…") : analyzing ? "正在整理…" : "导入并打开"}</button>
      </>}
    </div>
  </section></div>;
}

function DependencyStopDialog({ projectName, missing, onClose, onReady, onMissing }: {
  projectName: string;
  missing: ImportedDependency[];
  onClose: () => void;
  onReady: () => Promise<void>;
  onMissing: (items: ImportedDependency[]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(`仍缺少 ${missing.length} 个素材，预览已暂停。`);
  async function resolve(placeholders: boolean) {
    setBusy(true);
    setMessage(placeholders ? "正在生成占位素材…" : "正在重新搜索 3Blue1Brown 的公开资源…");
    const result = await window.studio.resolve3b1bDependencies(projectName, placeholders);
    setBusy(false);
    if (result.report?.missing.length) {
      onMissing(result.report.missing);
      setMessage(`重新搜索完成，仍缺少 ${result.report.missing.length} 个素材。`);
      return;
    }
    if (!result.report) return setMessage(result.message);
    await onReady();
  }
  const modalRef = useModalFocus(onClose, busy);
  return <div ref={modalRef} className="modal-backdrop"><section className="import-3b1b-dialog dependency-runtime-dialog">
    <div className="dialog-heading"><div><CircleStop size={18} /><span>缺少项目依赖</span></div><button className="icon-button" disabled={busy} aria-label={ui("关闭对话框")} onClick={onClose}><X size={17} /></button></div>
    <div className="import-3b1b-body dependency-stop">
      <strong>预览没有继续启动</strong><p>{message}</p>
      <div className="dependency-list">{missing.map((item) => <div key={`${item.kind}-${item.name}`}><span>{item.kind === "pi-creature" ? "角色 SVG" : "素材"}</span><code>{item.name}</code></div>)}</div>
      <small>软件会检查项目目录和官方公开素材。选择使用占位图后，缺失内容会以临时图形代替。</small>
    </div>
    <div className="dialog-actions"><button disabled={busy} onClick={() => resolve(false)}>重新搜索</button><button className="placeholder-button" disabled={busy} onClick={() => resolve(true)}>使用占位素材并继续</button></div>
  </section></div>;
}

function ConfirmDialog({ title, message, busy, onClose, onConfirm }: { title: string; message: string; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  const modalRef = useModalFocus(onClose, busy);
  return <div ref={modalRef} className="modal-backdrop" onMouseDown={onClose}><div className="confirm-dialog" onMouseDown={(event) => event.stopPropagation()}>
    <div className="dialog-heading"><div><Trash2 size={18} /><span>{title}</span></div><button className="icon-button" aria-label={ui("关闭对话框")} onClick={onClose}><X size={17} /></button></div>
    <p>{message}</p><div className="dialog-actions"><button className="cancel-button" onClick={onClose}>{ui("取消")}</button><button className="danger-button" disabled={busy} onClick={onConfirm}>{busy ? ui("处理中…") : ui("移入回收站")}</button></div>
  </div></div>;
}

function ProjectThumbnail({ thumbnail, kind, error }: { thumbnail?: string | null; kind: string; error?: string | null }) {
  const [broken,setBroken] = useState<string>();
  const available = thumbnail && broken !== thumbnail;
  const hint = error || (thumbnail && !available ? "封面图片暂不可用" : undefined);
  return <div className="project-thumb" title={hint}>
    {available ? <img src={thumbnail} alt="" onError={()=>setBroken(thumbnail)} /> : <div className="empty-thumb"><img src="./manim-v2.png" alt="" /></div>}
    <span className="project-kind">{kind}</span>
  </div>;
}

function EmptyProjects({ text, searching }: { text: string; searching: boolean }) {
  return <div className="empty-projects" role="status">{searching ? <Search size={24} /> : <img src="./manim-v2.png" width={42} height={42} alt="" />}<strong>{ui(text)}</strong><span>{searching ? ui("试试其他关键词，或在搜索框按 Esc 清除。") : ui("你的项目文件始终保存在本机。")}</span></div>;
}

function navigateProjectGrid(event: React.KeyboardEvent<HTMLDivElement>) {
  const card = event.target as HTMLElement;
  if (!card.matches(".project-card") || event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    if (!event.repeat) card.click();
    return;
  }
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const cards = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(".project-card"));
  const columns = cards.filter(item => item.offsetTop === cards[0].offsetTop).length;
  const index = cards.indexOf(card);
  const moves: Record<string, number> = { ArrowLeft: index - 1, ArrowRight: index + 1, ArrowUp: index - columns, ArrowDown: index + columns, Home: 0, End: cards.length - 1 };
  cards[moves[event.key]]?.focus();
}

function ReviewDialog({ proposal, hunks, choices, setChoices, busy, message, onApply, onReject }: {
  proposal: AIProposal; hunks: DiffHunk[]; choices: Record<number, DiffChoice>; setChoices: (value: Record<number, DiffChoice>) => void;
  busy: boolean; message: string; onApply: () => void; onReject: () => void;
}) {
  const chooseAll = (choice: DiffChoice) => setChoices(Object.fromEntries(hunks.map((hunk) => [hunk.id, choice])));
  const modalRef = useModalFocus(undefined, busy);
  return <div ref={modalRef} className="modal-backdrop review-backdrop"><div className="review-dialog">
    <div className="dialog-heading"><div><Sparkles size={18} /><span>{ui("审阅 AI 修改")}</span><small>{hunks.length} {" " + ui("处变更")}</small></div><button className="icon-button" onClick={onReject}><X size={17} /></button></div>
    <div className="review-summary"><Bot size={17} /><span>{proposal.input}</span><div><button onClick={() => chooseAll("mine")}>{ui("全部保留我的")}</button><button onClick={() => chooseAll("ai")}>{ui("全部接受 AI")}</button></div></div>
    <div className="diff-overview"><div className="diff-column-labels"><span>{ui("当前代码")}</span><span>{ui("AI 提案")}</span></div><DiffEditor height="calc(100% - 30px)" beforeMount={monaco=>monaco.editor.defineTheme("studio-review",{base:"vs-dark",inherit:true,rules:[],colors:{"editor.background":"#202020","diffEditor.insertedTextBackground":"#3b665033","diffEditor.removedTextBackground":"#75454a33","diffEditor.insertedLineBackground":"#28433755","diffEditor.removedLineBackground":"#4d2f3355","diffEditor.diagonalFill":"#292929"}})} language="python" original={proposal.baseContent} modified={proposal.proposedContent} theme="studio-review" options={{ readOnly: true, renderSideBySide: true, minimap: { enabled: false }, fontSize: 12, lineHeight: 19, scrollBeyondLastLine: false }} /></div>
    <div className="hunk-list">
      {hunks.length === 0 && <div className="no-diff">{ui("AI 没有改变代码，你的文件保持原样。")}</div>}
      {hunks.map((hunk, index) => <section className={`hunk-card ${choices[hunk.id]}`} key={hunk.id}>
        <header><span>{ui("修改") + " "}{index + 1} · {uiMessage("原第 {count} 行",{count:hunk.oldStart+1})}</span><div><button className={choices[hunk.id] === "mine" ? "selected mine" : ""} onClick={() => setChoices({ ...choices, [hunk.id]: "mine" })}>{ui("保留我的")}</button><button className={choices[hunk.id] === "ai" ? "selected ai" : ""} onClick={() => setChoices({ ...choices, [hunk.id]: "ai" })}>{ui("接受 AI")}</button></div></header>
        <p className="hunk-counts">{uiMessage("删除 {count} 行 · 新增 {name} 行",{count:hunk.oldLines.length,name:hunk.newLines.length})}</p>
      </section>)}
    </div>
    {message && <div className="review-warning">{message}</div>}
    <div className="dialog-actions review-actions"><span>{ui("应用前会自动保存历史版本，可随时撤销。")}</span><button className="cancel-button" onClick={onReject}>{ui("取消提案")}</button><button className="save-button" disabled={busy || hunks.length === 0} onClick={onApply}>{busy ? ui("应用中…") : ui("应用已选修改")}</button></div>
  </div></div>;
}

function InfoDialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const modalRef = useModalFocus(onClose, false);
  return <div ref={modalRef} className="modal-backdrop" onMouseDown={onClose}><div className="info-dialog" onMouseDown={(event) => event.stopPropagation()}><div className="dialog-heading"><div><CircleHelp size={18} /><span>{title}</span></div><button className="icon-button" aria-label={ui("关闭对话框")} onClick={onClose}><X size={17} /></button></div>{children}</div></div>;
}

const storeServices = [
  {name:"DeepSeek",url:"https://api.deepseek.com",model:"deepseek-flash"},
  {name:"通义千问 · 百炼北京",url:"https://dashscope.aliyuncs.com/compatible-mode/v1",model:"qwen-plus"},
  {name:"智谱 GLM",url:"https://open.bigmodel.cn/api/paas/v4",model:"glm-5.4"},
  {name:"自定义接口",url:"",model:""}
];
function storeService(url:string) {
  const normalized=url.trim().replace(/\/+$/,"");
  if(normalized==="https://api.deepseek.com/v1")return storeServices[0];
  return storeServices.find(item=>item.url===normalized) || storeServices[3];
}
function LanguagePicker({config,onSaved}:{config:StudioConfig;onSaved:(config:StudioConfig)=>void}) {
  const [pending,setPending]=useState(false);
  const [failed,setFailed]=useState(false);
  return <label className="language-reserved"><Languages size={17}/><strong>{failed?ui("保存设置失败，请重试。"):ui("界面语言")}</strong>
    <select value={config.language} disabled={pending} onChange={async event=>{
      setPending(true);
      try {
        const result=await window.studioLanguage.select(event.target.value);
        applyLanguage(result.language);
        onSaved({...config,language:result.choice});
        setFailed(false);
      } catch {setFailed(true);} finally {setPending(false);}
    }}>
      <option value="system">{ui("跟随系统")}</option>
      <option value="zh-Hans">简体中文</option><option value="zh-Hant">繁體中文</option>
      <option value="en">English</option><option value="ja">日本語</option><option value="ko">한국어</option>
    </select></label>;
}

function SettingsDialog({ assistant, config, onClose, onSaved }: { assistant:boolean; config: StudioConfig; onClose: () => void; onSaved: (config: StudioConfig) => void }) {
  useEffect(() => {
    const dialog = document.querySelector<HTMLDialogElement>(".settings-dialog");
    const header = dialog?.querySelector<HTMLElement>(".dialog-heading");
    if (!dialog || !header) return;
    if (!dialog.open) dialog.showModal();
    let drag: { x: number; y: number; left: number; top: number } | null = null;
    const place = (left: number, top: number) => { const r = dialog.getBoundingClientRect(); Object.assign(dialog.style, { margin:"0", left:`${Math.max(8,Math.min(left,innerWidth-r.width-8))}px`, top:`${Math.max(8,Math.min(top,innerHeight-r.height-8))}px` }); };
    const down = (e: PointerEvent) => { if(e.button !== 0 || (e.target as Element).closest("button")) return; const r=dialog.getBoundingClientRect(); drag={x:e.clientX,y:e.clientY,left:r.left,top:r.top}; header.setPointerCapture(e.pointerId); e.preventDefault(); };
    const move = (e: PointerEvent) => { if(drag) place(drag.left+e.clientX-drag.x,drag.top+e.clientY-drag.y); };
    const up = () => { drag=null; };
    const resize = () => { if(dialog.style.margin) { const r=dialog.getBoundingClientRect(); place(r.left,r.top); } };
    header.addEventListener("pointerdown",down); header.addEventListener("pointermove",move); header.addEventListener("pointerup",up); header.addEventListener("lostpointercapture",up); window.addEventListener("resize",resize);
    return () => { header.removeEventListener("pointerdown",down); header.removeEventListener("pointermove",move); header.removeEventListener("pointerup",up); header.removeEventListener("lostpointercapture",up); window.removeEventListener("resize",resize); };
  }, []);
  const [section, setSection] = useState(window.studioStore && !assistant ? "general" : "assistant");
  const [saveError, setSaveError] = useState("");
  const [fonts,setFonts]=useState<StudioFont[]>([{id:'',family:'',label:'默认字体',source:'默认'}]);
  const [uiFont,setUiFont]=useState(config.uiFont || '');
  const [videoFont,setVideoFont]=useState(config.videoFont || '');
  const [fontBusy,setFontBusy]=useState(false);
  const [uiSample,setUiSample]=useState('');
  const [videoSample,setVideoSample]=useState('');
  useEffect(()=>{window.studio.listFonts().then(setFonts).catch(()=>setSaveError('字体列表加载失败。'));},[]);
  useEffect(()=>{let active=true;window.studio.fontCss(uiFont).then(css=>{if(active)setUiSample(css.split('Studio Selected').join('Studio UI Sample').split(':root').join('.ui-font-sample'))}).catch(()=>{});return()=>{active=false}},[uiFont]);
  useEffect(()=>{let active=true;window.studio.fontCss(videoFont).then(css=>{if(active)setVideoSample(css.split('Studio Selected').join('Studio Video Sample').split(':root').join('.video-font-sample'))}).catch(()=>{});return()=>{active=false}},[videoFont]);
  async function importFont(target:'ui'|'video'){setFontBusy(true);setSaveError('');try{const result=await window.studio.importFont();if(result){setFonts(result.fonts);(target==='ui'?setUiFont:setVideoFont)(result.id)}}catch(error){setSaveError(error instanceof Error?error.message:'导入字体失败。')}finally{setFontBusy(false)}}

  const [provider, setProvider] = useState<ProviderKind>(config.provider);
  const [baseUrl, setBaseUrl] = useState(config.baseUrl);
  const [model, setModel] = useState(config.model);
  const [apiKey, setApiKey] = useState("");
  const [clearKey,setClearKey] = useState(false);
  const [service,setService]=useState(()=>storeService(config.baseUrl));
  const [checking,setChecking]=useState(false);
  const [checkMessage,setCheckMessage]=useState("");
  const keyInput=useRef<HTMLInputElement>(null);
  const storedHere=config.apiKeyConfigured && !clearKey && baseUrl===config.baseUrl;
  useEffect(()=>{if(window.studioStore && section==="assistant" && !storedHere)keyInput.current?.focus();},[section]);
  function resetCheck(){setCheckMessage("");setSaveError("");}
  function selectService(name:string) {
    const next=storeServices.find(item=>item.name===name);
    if(!next)return;
    setService(next);setBaseUrl(next.url);setModel(next.model);setApiKey("");setClearKey(false);resetCheck();
  }
  async function checkKey(){
    setChecking(true);resetCheck();
    try{const result=await window.studio.checkDeepSeek({baseUrl,model,apiKey});setCheckMessage(result.message);}
    catch{setCheckMessage("验证失败，请检查网络。");}
    finally{setChecking(false);}
  }
  const [saving, setSaving] = useState(false);
  const [appVersion, setAppVersion] = useState("1.0.0");
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>({ state: "idle", currentVersion: "1.0.0", latestVersion: "1.0.0", message: "可随时检查新版本" });
  const detected = Boolean(config.codexPath);
  useEffect(() => {
    let active = true;
    window.studio.getAppVersion().then((version) => {
      if (!active) return;
      setAppVersion(version);
      setUpdateStatus((status) => ({ ...status, currentVersion: version, latestVersion: status.state === "idle" ? version : status.latestVersion }));
    }).catch(() => {});
    window.studio.getUpdateStatus().then(status => { if (active) setUpdateStatus(status); }).catch(() => {});
    const offUpdate = window.studio.onUpdateStatus((status) => active && setUpdateStatus(status));
    return () => { active = false; offUpdate(); };
  }, []);
  const updateBusy = updateStatus.state === "checking" || updateStatus.state === "downloading" || updateStatus.state === "installing";
  async function checkUpdate() {
    setUpdateStatus((status) => ({ ...status, state: "checking", message: "正在检查更新…" }));
    setUpdateStatus(await window.studio.checkForUpdates());
  }
  async function installUpdate() {
    setUpdateStatus(await window.studio.downloadUpdate());
  }
  async function commit() {
    setSaving(true);
    setSaveError("");
    try {
      const next = await window.studio.saveProvider({ provider, baseUrl, model, clearKey, uiFont, videoFont, language: config.language, apiKey: apiKey || undefined });
      onSaved(next);
      onClose();
    } catch {
      setSaveError(window.studioStore?"请检查 HTTPS 接口地址、模型名称与密钥格式。":"保存设置失败，请重试。");
    } finally {
      setSaving(false);
    }
  }
  return <dialog className="settings-dialog" aria-labelledby="settings-title" onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}>
    <div className="dialog-heading"><div><Settings size={18} /><span id="settings-title">{ui("设置")}</span></div><button className="icon-button" aria-label={ui("关闭")} disabled={saving} onClick={onClose}><X size={17} /></button></div>
    <div className="settings-body">
    {!window.studioStore && saveError && <p className="field-error" role="alert">{ui(saveError)}</p>}
    <div className="settings-layout"><nav className="settings-nav" aria-label={ui("设置分类")}>{[...(window.studioStore ? [["general","界面"],["assistant","动画助手"],["privacy","隐私与安全"]] : [["assistant", "动画助手"], ["general", "界面"], ["updates", "软件更新"]]), ...(!window.studioLocalMode ? [["account", "账号"]] : [])].map(([id, label]) => <button key={id} className={section === id ? "selected" : ""} onClick={() => setSection(id)}>{ui(label)}</button>)}</nav><div className="settings-content">
    {window.studioStore && <section hidden={section!=="privacy"}><h2>{ui("隐私与安全")}</h2>
    <p>{ui("编辑、公式排版、预览和导出在本机完成。应用不要求注册，不投放广告，也不上传使用统计。")}</p>
    <p>{ui("项目保存在本机应用容器中。通过项目菜单移入回收站，可在回收站管理。导出至其他目录的副本由你自行管理。")}</p>
    <p>{ui("动画助手可选。每次发送前都会显示目标服务。确认后会向该服务发送本轮对话、当前场景完整源码和对象名，使用密钥鉴权。服务商的处理与保留期限以其隐私政策为准。取消发送或清除密钥可停止后续请求。")}</p>
    <p>{ui("预览、封面和导出会执行 Python。各工程共享沙盒内的文件和网络权限，使用前请检查来源。")}</p>
    <p>{ui("提案会在本机项目内保存，包括原始代码和请求。拒绝提案仍保留记录。遇到不当内容，请勿应用，可在“动画助手”中清除密钥并保存，停止使用该接口。")}</p>
    <p>{ui("隐私与不当内容反馈 · Wenzhang Li")}<br/><span style={{userSelect:"text",WebkitUserSelect:"text",overflowWrap:"anywhere"}}>deven.astereve@outlook.com</span><br/>{ui("请说明服务商、模型和问题类别。请勿发送密钥、完整对话或私人项目。")}</p>
    <p>{ui("本地引擎为 ManimGL 1.7.2、Python 3.11 和 FFmpeg。许可文本可在应用包的 Resources/ThirdPartyNotices 中查阅。")}</p></section>}
    <section hidden={section !== "assistant"}><h2>{ui("动画助手")}</h2>{window.studioStore ? <p className="dialog-description store-api-note">{ui("选择服务，粘贴 API Key 并保存。密钥仅本次启动有效，服务商可能按用量计费。")}</p> : <><p className="dialog-description">{ui("选择动画助手使用的模型。API Key 会通过系统安全存储加密。")}</p>
    <p>{window.studioLocalMode ? ui("使用本机 Codex，或配置兼容 API。自带 API 费用由服务商收取。") : "官方套餐无需填写密钥。自带 API 费用由服务商收取。仅上报调用次数、模型类别、Token 用量、耗时和结果，保留30天；不上传提示词、回复、接口地址或密钥作为统计。"}</p><div className="provider-cards">{!window.studioLocalMode && <button className={provider === "official" ? "selected" : ""} onClick={() => setProvider("official")}><Sparkles size={20} /><strong>官方套餐</strong><span>使用账号的云端额度</span></button>}<button className={provider === "codex" ? "selected" : ""} onClick={() => setProvider("codex")}><Bot size={20} /><strong>{ui("本机 Codex")}</strong><span>{ui("复用当前 ChatGPT 登录")}</span></button><button className={provider === "openai-compatible" ? "selected" : ""} onClick={() => setProvider("openai-compatible")}><Sparkles size={20} /><strong>{ui("兼容 API")}</strong><span>DeepSeek / OpenAI</span></button></div></>}
    {window.studioStore ? <div className="form-grid store-api-grid">
      <label>{ui("服务商")}<select disabled={checking||saving} value={service.name} onChange={e=>selectService(e.target.value)}>{storeServices.map(s=><option key={s.name} value={s.name}>{ui(s.name)}</option>)}</select></label>
      <label>{ui("接口地址")}<input autoComplete="off" spellCheck={false} placeholder="https://…" readOnly={service!==storeServices[3]} disabled={checking||saving} value={baseUrl} onChange={e=>{setBaseUrl(e.target.value);setApiKey("");setClearKey(false);resetCheck();}}/></label>
      <label>{ui("模型名称")}<input autoComplete="off" spellCheck={false} disabled={checking||saving} value={model} onChange={e=>{setModel(e.target.value);resetCheck();}}/></label>
      <label>API Key<input ref={keyInput} type="password" spellCheck={false} autoComplete="off" disabled={checking||saving} value={apiKey} onChange={e=>{setApiKey(e.target.value);setClearKey(false);resetCheck();}} placeholder={storedHere?ui("本次已配置，留空可继续使用"):ui("粘贴服务商提供的 API Key")} /></label>
      <div className="store-key-actions">
        {service===storeServices[0] && <button type="button" className="cancel-button" disabled={checking||saving||(!apiKey.trim()&&!storedHere)} onClick={checkKey}>{checking?ui("验证中…"):ui("验证密钥")}</button>}
        <button type="button" className="cancel-button" disabled={checking||saving||(!apiKey&&!storedHere)} onClick={()=>{setClearKey(true);setApiKey("");resetCheck();}}>{clearKey?ui("保存后清除"):ui("清除密钥")}</button>
      </div>
      <div className="store-key-status" role="status">{(checkMessage && ui(checkMessage))||(service===storeServices[0]?ui("验证只向 DeepSeek 查询模型列表，工程内容留在本机。"):service===storeServices[1]?ui("使用百炼北京地域密钥。工作空间专属地址请选择自定义接口。"):ui("使用兼容 Chat Completions 的 HTTPS 接口。"))}</div>
    </div> : provider === "official" ? <p>使用已登录账号的套餐。未开通或额度不足时会提示联系管理员；不会自动切换到你的 API。</p> : provider === "codex" ? <div className={`detection-card ${detected ? "success" : ""}`}><span className={`status-dot ${detected ? "online" : ""}`} /><div><strong>{detected ? ui("已检测到 Codex") : ui("尚未检测到可调用的 Codex")}</strong><span>{detected ? config.codexPath : ui("桌面运行时会重新检测")}</span></div></div> : <div className="form-grid"><label>{ui("接口地址")}<input value={baseUrl} onChange={(event) => {setBaseUrl(event.target.value);setApiKey("");setClearKey(false);resetCheck();}} /></label><label>{ui("模型名称")}<input value={model} onChange={(event) => setModel(event.target.value)} /></label><label>API Key<input type="password" autoComplete="off" spellCheck={false} value={apiKey} onChange={(event) => {setApiKey(event.target.value);setClearKey(false);}} placeholder={config.apiKeyConfigured && !clearKey && baseUrl===config.baseUrl ? (window.studioStore?ui("本次已配置"):ui("已安全保存；留空不修改")) : ui("输入 API Key")} /></label>
      <div className="native-key-actions">
        <button type="button" className="cancel-button" disabled={checking||saving||(!apiKey&&!storedHere)} onClick={checkKey}>{checking?ui("验证中…"):ui("验证密钥")}</button>
        <button type="button" className="cancel-button" disabled={checking||saving||(!apiKey&&!storedHere)} onClick={()=>{setClearKey(true);setApiKey("");resetCheck()}}>{clearKey?ui("保存后清除"):ui("清除密钥")}</button>
        <span role="status" title={checkMessage}>{checkMessage}</span>
      </div>
    </div>}
    </section><section hidden={section !== "general"}><h2>{ui("界面")}</h2><LanguagePicker config={config} onSaved={onSaved}/>
    <style>{uiSample + videoSample}</style>
    {(['ui','video'] as const).map(target=>{const value=target==='ui'?uiFont:videoFont;const font=fonts.find(f=>f.id===value);return <div className="font-setting" key={target}><header><strong>{target==='ui'?ui("软件界面字体"):ui("动画文字字体")}</strong><button className="cancel-button" disabled={fontBusy} onClick={()=>void importFont(target)}>{fontBusy?ui("导入中…"):ui("导入字体…")}</button></header><select aria-label={target==='ui'?ui("软件界面字体"):ui("动画文字字体")} value={value} onChange={event=>(target==='ui'?setUiFont:setVideoFont)(event.target.value)}>{['默认','内置','已导入','系统'].map(group=><optgroup label={ui(group)} key={group}>{fonts.filter(f=>f.source===group).map(f=><option key={f.id} value={f.id}>{f.id ? f.label : ui(f.label)}</option>)}</optgroup>)}</select><div className={'font-sample '+(target==='ui'?'ui-font-sample':'video-font-sample')} style={{fontFamily:'var(--studio-ui-font)'}}>{ui("中文字体预览 · 数学与动画")}</div>{target==='video'&&<code>{`Text(${JSON.stringify(ui("你好，世界"))}${font?.family?", font="+JSON.stringify(font.family):""})`}<br/>{ui("不指定 font 时使用所选动画字体；代码已指定的字体保持不变。")}</code>}</div>})}
    </section><section hidden={section !== "updates"}><h2>{ui("软件更新")}</h2><div className={`update-card ${updateStatus.state}`}>
      <div className="update-copy"><RefreshCw size={17} className={updateBusy ? "spinning" : ""} /><div><strong>Manim Studio {appVersion}</strong><span>{updateStatus.message}</span></div></div>
      {updateStatus.state === "downloaded" ? <button onClick={() => { onClose(); window.dispatchEvent(new Event("studio-show-update")); }}>返回更新提示</button> : updateStatus.state === "available" ? <button onClick={installUpdate}>{ui("后台下载") + " "}{updateStatus.latestVersion}</button> : <button disabled={updateBusy} onClick={checkUpdate}>{updateStatus.state === "checking" ? ui("检查中…") : ui("检查更新")}</button>}
      {updateStatus.state === "downloading" && <div className="update-progress"><span style={{ width: `${updateStatus.progress || 0}%` }} /></div>}
    </div>
    </section>{!window.studioLocalMode && <section hidden={section !== "account"}><h2>{ui("账号")}</h2>{section === "account" && <Membership />}<button className="cancel-button" onClick={()=>window.dispatchEvent(new Event("studio-logout"))}>退出账号</button></section>}</div></div>
    </div><div className="dialog-actions">{window.studioStore && <span role="alert" className="store-settings-feedback">{ui(saveError)}</span>}<button className="cancel-button" disabled={saving} onClick={onClose}>{ui("取消")}</button><button className="save-button" disabled={saving||checking} onClick={commit}>{saving ? ui("保存中…") : ui("保存设置")}</button></div>
  </dialog>;
}

export default App;





