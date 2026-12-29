import { useModalFocus } from "./useModalFocus";
import { useEffect, useState } from "react";
import { ui } from "./i18n";

export default function RuntimeSetup() {
  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    let active = true;
    const receive = (next: RuntimeStatus) => {
      if (!active) return;
      setStatus(next);
      if (next.state === "ready") window.dispatchEvent(new Event("studio-runtime-ready"));
    };
    const inspect = async (requested: boolean) => {
      try {
        const next = await window.studio.inspectRuntime();
        if (!active) return;
        setError("");
        receive(next);
        if (next.supported && (requested || next.state !== "ready")) setOpen(true);
      } catch (reason) {
        if (active) setError(String(reason));
      }
    };
    const off = window.studio.onRuntimeStatus(receive);
    const show = window.studio.onRuntimeSetupRequested(() => void inspect(true));
    void inspect(false);
    return () => { active = false; off(); show(); };
  }, []);

  const busy = starting || ["downloading", "verifying", "installing", "checking"].includes(status?.state || "");
  const modalRef = useModalFocus(() => setOpen(false), busy, open && Boolean(status?.supported));
  if (!open || !status?.supported) return null;
  const ready = status.state === "ready";
  const start = async () => {
    setStarting(true);
    setError("");
    try {
      const result = await window.studio.installRuntime(status!.id);
      if (result?.state) setStatus(result);
      else setError(result?.message || ui("未能准备运行库。"));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setStarting(false); }
  };
  const details = error || status.message || ui("正在检查…");
  return <div ref={modalRef} className="runtime-setup-backdrop">
    <section className="runtime-setup-dialog" role="dialog" aria-modal="true" aria-labelledby="runtime-setup-title">
      <h2 id="runtime-setup-title">{ui("准备动画运行环境")}</h2>
      <div className="runtime-status" role={error || status.state === "error" ? "alert" : "status"}>{ui(details)}</div>
      <div className="runtime-components">{status.missing.length
        ? ui("缺少组件") + " · " + status.missing.join("、")
        : status.components.join(" · ")}</div>
      <label>{ui("运行库安装位置")}<input readOnly value={status.location} /></label>
      <div className="runtime-note">{ui(ready ? "基础动画可以直接使用。排版公式时还需要 LaTeX 和 dvisvgm。" : "准备期间会从 Python 软件包源下载依赖，保存在本机。")}</div>
      <div className="runtime-progress">{busy
        ? <progress aria-label={ui("运行库准备进度")} />
        : status.optionalMissing?.length ? ui("可选组件")+" · "+status.optionalMissing.join("、") : ""}</div>
      <footer>
        <button hidden={ready || (!busy && !status.available)} disabled={busy}
          onClick={() => void start()}>{ui(status.state === "error" ? "重新准备" : "下载并准备")}</button>
        <button onClick={() => busy ? void window.studio.cancelRuntime() : setOpen(false)}>
          {ui(ready ? "开始使用" : busy ? "取消准备" : "稍后准备")}
        </button>
      </footer>
    </section>
  </div>;
}
