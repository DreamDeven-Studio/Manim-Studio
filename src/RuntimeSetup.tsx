import { useModalFocus } from './useModalFocus';
import { useEffect, useState } from 'react';
const size = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
export default function RuntimeSetup() {
  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!window.studio?.inspectRuntime) return;
    let active = true;
    const receive = (next: RuntimeStatus) => { if (!active) return; setStatus(next); if (next.state === 'ready') window.dispatchEvent(new Event('studio-runtime-ready')); };
    const off = window.studio.onRuntimeStatus(receive);
    const show = window.studio.onRuntimeSetupRequested(() => { setOpen(true); void window.studio.inspectRuntime().then(receive).catch(e => setError(String(e.message))); });
    void window.studio.inspectRuntime().then(next => { receive(next); if (active && next.supported && next.state !== 'ready') setOpen(true); }).catch(e => { if (active) setError(String(e.message)); });
    return () => { active = false; off(); show(); };
  }, []);
  const busy = ['downloading', 'verifying', 'installing', 'checking'].includes(status?.state || '');
  const modalRef = useModalFocus(() => setOpen(false), busy, open && Boolean(status?.supported));
  if (!open || !status?.supported) return null;
  const start = () => { setError(''); void window.studio.installRuntime(status.id).then(next => { setStatus(next); if (next.state === 'ready') window.dispatchEvent(new Event('studio-runtime-ready')); }).catch(e => setError(String(e.message))); };
  return <div ref={modalRef} className="runtime-setup-backdrop" aria-labelledby="runtime-setup-title"><section className="runtime-setup-dialog">
    <h2 id="runtime-setup-title">准备动画运行环境</h2>
    <p role="status">{status.message || '正在检测依赖…'}</p>
    {status.missing.length > 0 && <p>待准备：{status.missing.join('、')}</p>}
    <p>包含 {status.components.join('、')}，安装在本应用的独立目录。</p>
    {status.available && <p>下载 <strong>{size(status.size)}</strong> · 解压后约 {size(status.unpackedSize)}</p>}
    <label>安装位置<input aria-label="运行库安装位置" readOnly value={status.location} /></label>
    <p className="runtime-setup-note">无需管理员权限。公式排版使用的 LaTeX 属于可选组件，基础动画不需要；当前向导暂不自动安装 LaTeX。{Boolean(status.optionalMissing?.length) && ` 尚未找到：${status.optionalMissing?.join("、")}。`}</p>
    {status.state === 'downloading' && <><progress aria-label="运行库下载进度" max={status.size} value={status.downloaded} /><p>{size(status.downloaded)} / {size(status.size)}</p></>}
    {(status.state === 'installing' || status.state === 'verifying') && <progress aria-label="运行库准备进度" />}
    {(error || status.state === 'error') && <p role="alert">{error || status.message}</p>}
    <footer>{status.state === 'ready' ? <button onClick={() => setOpen(false)}>开始使用</button> : <>
      {!busy && status.available && <button onClick={start}>{status.state === 'error' ? '重新下载并准备' : `下载并准备 ${size(status.size)}`}</button>}
      {busy && status.state !== 'checking' && <button onClick={() => { void window.studio.cancelRuntime(); }}>取消准备</button>}
      {!busy && <button onClick={() => setOpen(false)}>稍后准备</button>}
    </>}</footer>
  </section></div>;
}


