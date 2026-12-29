import { ui } from "./i18n";
import { useEffect, useState } from "react";
import { Clapperboard, FolderOpen, Mic, Play, RefreshCw, Save, Sparkles, X } from "lucide-react";

/**
 * 「一句话 → 成片」面板（Manim CE 管线）。
 *
 * 与「动画助手」的区别：助手走 ManimGL 改代码；这里走独立安装的 Manim CE，
 * 一次性产出**带旁白与外挂字幕的成片**，不改动 scene.py。
 *
 * 界面全部复用 studio 已有控件类（.object-search / .text-button / .sidebar-empty 等），
 * 不新增一套外观，避免风格割裂。
 */

type FilmResult = {
  ok: boolean;
  film: { video: string; srt: string | null; duration: number; srtBurnedIn: boolean; videoReencoded: boolean; freezeTailApplied: boolean };
  voice: { duration: number; reference: string };
  screen: { duration: number; natural: number; tailHold: number; quality: string };
  elapsedSeconds: number;
};

type Inspection = {
  ok: boolean;
  ce: { ok: boolean; root: string | null; missing: string[] };
  narration: { ok: boolean; root: string | null; missing: string[] };
};

export function isCommunityScene(source:string) {
  return /^[ \t]*(?:from|import)[ \t]+manim\b/m.test(source);
}

export default function CeFilmPanel({ scenes, projectName, disabled, source, beforeRender, onActivity, onProgress }: {
  scenes: string[];
  projectName: string;
  disabled?: boolean;
  source:string;
  beforeRender:()=>Promise<boolean>;
  onActivity:(busy:boolean)=>void;
  onProgress?: (message: string) => void;
}) {
  const [sceneClass, setSceneClass] = useState("");
  const [narration, setNarration] = useState("");
  const [name, setName] = useState("");
  const [quality, setQuality] = useState<"ql" | "qm" | "qh" | "qk">("qh");
  const [busy, setBusy] = useState(false);
  const [genBusy, setGenBusy] = useState(false);
  const [phase, setPhase] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<FilmResult | null>(null);
  const [codeResult, setCodeResult] = useState<CeFilmCodeResult | null>(null);
  const [userQuestion, setUserQuestion] = useState("");
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [savedAt, setSavedAt] = useState("");
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    void window.studio.inspectCeFilm?.().then(setInspection).catch((reason) => setError(String(reason?.message || reason)));
  }, []);

  // 打开项目就把上次的旁白等设置恢复回来：否则关掉软件旁白就没了，
  // 每次都要重新敲一遍，"重复出片"就无从谈起。
  useEffect(() => {
    let alive = true;
    void window.studio.loadCeFilmSettings?.()
      .then((saved) => {
        if (!alive || !saved?.ok) return;
        if (saved.narration) setNarration(saved.narration);
        if (saved.sceneClass) setSceneClass(saved.sceneClass);
        if (saved.name) setName(saved.name);
        if (saved.quality) setQuality(saved.quality as "ql" | "qm" | "qh" | "qk");
        if (saved.savedAt) setSavedAt(saved.savedAt);
        setRestored(Boolean(saved.narration));
      })
      .catch(() => { /* 没有存档属正常情况，不打扰用户 */ });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (scenes.length && !scenes.includes(sceneClass)) setSceneClass(scenes[0]);
    if (!name && projectName) setName(`${projectName}-CE成片`);
  }, [scenes, sceneClass, name, projectName]);

  async function persistSettings(): Promise<void> {
    try {
      const payload = await window.studio.saveCeFilmSettings({ narration, sceneClass, name, quality });
      if (!payload.ok) throw Error(payload.message);
      if (payload.savedAt) {setSavedAt(payload.savedAt);setRestored(true);setError("");}
    } catch { setError(ui("未能保存旁白设置。")); }
  }

  useEffect(() => window.studio.onCeFilmProgress?.((progress: { message?: string }) => {
    const message = progress?.message || "";
    setPhase(ui(message));
    onProgress?.(message);
  }), [onProgress]);

  async function run() {
    setError("");
    setResult(null);
    if (!isCommunityScene(source)) {setError(ui("请先将代码切换到 Manim CE，或用上方的导出按钮。"));return;}
    if (!sceneClass) { setError(ui("请选择场景类名。")); return; }
    if (!narration.trim()) { setError(ui("请填写旁白文字。")); return; }
    setBusy(true);onActivity(true);
    setPhase(ui("正在准备…"));
    try {
      // 先记下这次的旁白等设置：出片失败也不该丢掉刚写好的旁白。
      if(!await beforeRender()) throw new Error(ui("未能保存当前场景。"));
      await persistSettings();
      const payload = await window.studio.runCeFilm({
        sceneClass,
        narration: narration.trim(),
        name: name.trim() || `${projectName}-CE成片`,
        quality,
      });
      if (!payload?.ok) throw new Error(payload?.message || "出片失败。");
      setResult(payload as FilmResult);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);onActivity(false);
      setPhase("");
    }
  }

  /**
   * 让 AI 按 CE 规则改代码。
   * 复用 studio 现有 provider，但用 CE 规则与 CE 校验器（ManimGL 校验器无法通过 CE 代码）。
   * 只把结果交给用户，不擅自写进 scene.py —— 由用户决定是否采用。
   */
  async function generateCode() {
    setError("");
    setCodeResult(null);
    const goal = narration.trim() || "画一个简短的数学动画";
    setGenBusy(true);onActivity(true);setUserQuestion("");
    setPhase(ui("正在按 Manim CE 规则生成代码…"));
    try {
      const payload = await window.studio.generateCeFilmCode({
        baseContent:source,
        input: `${goal}\n（目标场景类：${sceneClass || "新建一个"}；时长与旁白匹配，约 ${narration.trim().length ? "按旁白内容设计" : "5 秒"}。）`,
      });
      if (payload?.question) { setUserQuestion(payload.question); return; }
      if (!payload?.ok) throw new Error(payload?.message || "生成失败。");
      setCodeResult(payload);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setGenBusy(false);onActivity(false);
      setPhase("");
    }
  }

  async function cancelGenerate() {
    await window.studio.cancelCeFilmGenerate().catch(() => {});
  }

  const ready = inspection?.ok;
  const blocked = genBusy || disabled || inspection === null || !ready;

  return (
    // 这里**不能**再用 .panel / .workspace-sidebar：本组件被放进「导出」侧栏内部，
    // 而 .panel 自带边框、圆角、背景与阴影，嵌套会多出一张卡片和一个标题栏，
    // 与侧栏里其它小节风格不一致。改为普通小节，复用 .explorer-section。
    <div className="ce-film-panel">
      <div className="explorer-section">
        <div className="explorer-caption"><strong>{ui("生成成片")}</strong><span className="tiny-label">CE</span></div>
        {inspection === null
          ? <div className="object-empty">{ui("正在检查…")}</div>
          : inspection.ok
            ? <div className="code-controlled">{ui("Manim CE 与本机旁白可用。")}</div>
            : <div className="object-empty">
                {ui("还缺")} · {[...inspection.ce.missing, ...inspection.narration.missing].join("、")}
              </div>}
        <label className="object-name-field"><span>{ui("场景类")}</span>
          <select className="object-search" value={sceneClass} disabled={busy} onChange={(event) => setSceneClass(event.target.value)}>
            {scenes.length === 0 && <option value="">{ui("当前代码没有场景类")}</option>}
            {scenes.map((scene) => <option key={scene} value={scene}>{scene}</option>)}
          </select>
        </label>
        <textarea
          className="object-search ce-narration"
          aria-label={ui("旁白文字")}
          placeholder={ui("先合成旁白，再按实际时长补足画面。")}
          value={narration}
          disabled={busy}
          rows={4}
          onChange={(event) => {setRestored(false);setSavedAt("");setNarration(event.target.value);}}
        />
        <label className="object-name-field"><span>{ui("作品名")}</span>
          <input className="object-search" aria-label={ui("作品名")} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="object-name-field"><span>{ui("画质")}</span>
          <select className="object-search" value={quality} disabled={busy} onChange={(event) => setQuality(event.target.value as "ql" | "qm" | "qh" | "qk")}>
            <option value="ql">{ui("480p（草稿）")}</option>
            <option value="qm">720p</option>
            <option value="qh">1080p</option>
            <option value="qk">4K</option>
          </select>
        </label>
      </div>

      <div className="prompt-footer">
        {/* 这不是按钮，是状态说明：用面板里已有的只读说明样式，不要伪装成可点按钮。 */}
        <div className="code-controlled" title={ui("字幕保存为单独的 SRT 文件。")}>
          <Mic size={12} /><span>{ui("外挂字幕")}</span>
        </div>
        <button
          className="text-button"
          title={ui("保存旁白和出片设置")}
          disabled={busy || genBusy || disabled}
          onClick={() => void persistSettings()}
        >
          <Save size={14} /><span>{ui(restored || savedAt ? "已记住旁白" : "记住旁白")}</span>
        </button>
        <button
          className="text-button"
          title={ui("用 AI 生成 Manim CE 代码，保留当前文件。")}
          disabled={!genBusy && (busy || disabled || inspection === null || !ready)}
          onClick={() => (genBusy ? void cancelGenerate() : void generateCode())}
        >
          {genBusy ? <><X size={14} /><span>{ui("取消生成")}</span></> : <><Sparkles size={14} /><span>{ui("生成 CE 代码")}</span></>}
        </button>
        <button
          className="text-button"
          title={ui("生成旁白并出片")}
          disabled={!busy && blocked}
          onClick={() => busy ? void window.studio.stopScene() : void run()}
        >
          {busy ? <><RefreshCw size={14} /><span>{ui("取消出片")}</span></> : <><Play size={14} /><span>{ui("生成成片")}</span></>}
        </button>
      </div>

      <div className="ce-status" role="status" title={error || phase}>{error || phase}</div>
      {userQuestion && <div className="object-empty">{ui("AI 需要你确认")} · {userQuestion}</div>}

      {codeResult?.content && (
        <div className="explorer-section">
          <div className="explorer-caption"><strong>{ui("AI 提案")}</strong><span className="tiny-label">{ui("已过静态检查")}</span></div>
          <div className="code-controlled">
            {`CE ${codeResult.validation?.version || ""} · ${codeResult.validation?.scenes?.join("、") || ""} · ${ui("自动修复")} ${codeResult.repairs ?? 0}`}
          </div>
          <textarea className="object-search ce-narration" readOnly rows={10} value={codeResult.content} aria-label={ui("AI 生成的 CE 代码")} />
          <div className="code-controlled">{ui("审核后可复制到 scene.py。")}</div>
        </div>
      )}

      {result && (
        <div className="sidebar-export-list">
          <button onClick={() => window.studio.openExport(result.film.video)}>
            <Clapperboard size={16} />
            <div>
              <strong>{result.film.duration.toFixed(1)} {" " + ui("秒 ·") + " "}{result.screen.quality}</strong>
              <span>{ui("旁白")} {result.voice.duration.toFixed(1)}s · {ui("画面")} {result.screen.duration.toFixed(1)}s · {ui("用时")} {result.elapsedSeconds}s</span>
            </div>
            <em className="completed">{ui("完成")}</em>
          </button>
          {result.film.srt && (
            <button onClick={() => window.studio.openExport(result.film.srt as string)}>
              <FolderOpen size={16} />
              <div><strong>{ui("外挂字幕")}</strong><span>{ui("未烧录进画面")}</span></div>
              <em className="completed">SRT</em>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
