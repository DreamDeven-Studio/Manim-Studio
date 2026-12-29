import { ui } from "./i18n";
import { useEffect, useRef, useState } from 'react';

export function UpdateNotice({ isBlocked }: { isBlocked: () => boolean }) {
  const blockedRef = useRef(isBlocked);
  blockedRef.current = isBlocked;
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [dismissed, setDismissed] = useState('');
  useEffect(() => {
    const off = window.studio.onUpdateStatus(setStatus);
    const show = () => setDismissed('');
    window.addEventListener('studio-show-update', show);
    let active = true;
    window.studio.getUpdateStatus().then(value => { if (active) setStatus(value); }).catch(() => {});
    const unlock = () => { const root = document.getElementById('root'); if (root) root.inert = false; };
    const release = window.studio.onUpdateRelease(unlock);
    const prepare = window.studio.onUpdatePrepare(id => {
      const root = document.getElementById('root');
      const ok = !blockedRef.current() && Boolean(root);
      if (ok && root) root.inert = true;
      window.studio.updatePrepared(id, { ok });
    });
    return () => { active = false; window.removeEventListener('studio-show-update', show); off(); release(); prepare(); unlock(); };
  }, []);
  if (status?.state === 'installing') return <aside className="update-notice" role="status">正在备份旧版本、安装更新并检查启动状态，请稍候…</aside>;
  if (!status || status.state !== 'downloaded' || dismissed === status.latestVersion) return null;
  return <aside className="update-notice" role="status">
    <span>{status.message}</span>
    <button onClick={() => { void window.studio.installUpdate().then(setStatus); }}>{ui("重启并安装") + " "}{status.latestVersion}</button>
    <button onClick={() => setDismissed(status.latestVersion)}>{ui("稍后")}</button>
  </aside>;
}
