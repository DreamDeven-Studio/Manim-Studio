import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import './account.css';
import { LoginShell } from './vendor/astereve-ui/LoginShell';
import { WindowControls, type WindowCommand } from './vendor/astereve-ui/WindowControls';

type AccountState = { signedIn: boolean; offline: boolean; email: string; offlineUntil: string; warning: string };
export type BillingState = {status: "ready" | "unavailable"; message?: string; vipUntil?: string | null; balance?: number; held?: number; unit?: string; period?: string};
type AccountResult = { billing?: BillingState; ok: boolean; state?: AccountState; error?: string; message?: string };
declare global {
  interface Window {
    astereveWindow: { request: (command: WindowCommand | "state") => Promise<{ok:boolean;maximized?:boolean;customChrome?:boolean}>; subscribe: (callback:(state:{maximized:boolean;customChrome:boolean})=>void)=>()=>void };
    astereveAccount: {
      action(action: string, data?: unknown): Promise<AccountResult>;
      subscribe(callback: (state: AccountState) => void): () => void;
    };
  }
}
let initial: Promise<AccountResult> | undefined;
const empty: AccountState = { signedIn: false, offline: false, email: '', offlineUntil: '', warning: '' };

export default function AccountGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState(empty);
  const [showNotice,setShowNotice]=useState(false);
  useEffect(()=>{if(!state.signedIn){setShowNotice(false);return;}setShowNotice(true);const timer=setTimeout(()=>setShowNotice(false),3500);return()=>clearTimeout(timer);},[state.signedIn]);
  const [chrome, setChrome] = useState({maximized:false,customChrome:false});
  useEffect(()=>{let active=true;if(!window.astereveWindow)return;const off=window.astereveWindow.subscribe(s=>{if(active)setChrome(s)});void window.astereveWindow.request('state').then(s=>{if(active)setChrome({maximized:!!s.maximized,customChrome:!!s.customChrome})});return()=>{active=false;off()};},[]);
  const controls=chrome.customChrome?<WindowControls maximized={chrome.maximized} onCommand={name=>{void window.astereveWindow.request(name)}}/>:undefined;
  const [restoring, setRestoring] = useState(true);
  useEffect(() => {
    if (restoring || state.signedIn) return;
    const page = document.querySelector<HTMLElement>('.ae-login');
    const card = page?.querySelector<HTMLElement>('.ae-login-card');
    if (!page || !card) return;
    const fit = () => {
      const scale = Math.max(0.55, Math.min(1,
        (page.clientHeight - 68) / card.offsetHeight,
        (page.clientWidth - 40) / 498));
      card.style.setProperty('--login-fit', String(scale));
      page.dataset.scrollable = String(card.offsetHeight * scale > page.clientHeight - 68 + 1);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(page); observer.observe(card);
    return () => observer.disconnect();
  }, [restoring, state.signedIn]);
  const [busy, setBusy] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('正在验证登录状态…');
  useEffect(() => {
    if (!window.astereveAccount) { setRestoring(false); setBusy(false); setMessage('请从 Manim Studio 桌面应用打开登录界面。'); return; }
    let active = true;
    const unsubscribe = window.astereveAccount.subscribe(next => { if (active) setState(next); });
    initial ||= window.astereveAccount.action('restore');
    initial.then(result => {
      if (!active) return;
      if (result.state) setState(result.state);
      if (result.message) setMessage(result.message);
      setMessage(result.error || ''); setRestoring(false); setBusy(false);
    }).catch(() => { if (active) { setMessage('账号服务连接失败，请重试。'); setRestoring(false); setBusy(false); } });
    return () => { active = false; unsubscribe(); };
  }, []);
  async function action(name: string, data?: unknown) {
    if (busy || !window.astereveAccount) return;
    setBusy(true); setMessage('');
    try {
      const result = await window.astereveAccount.action(name, data);
      if (result.state) setState(result.state);
      if (!result.ok) setMessage(result.error || '操作失败，请重试。');
      else if (result.message) setMessage(result.message);
    } catch { setMessage('操作失败，请重试。'); }
    finally { setBusy(false); }
  }
  useEffect(()=>{const logout=()=>{if(window.confirm('退出账号将停止当前预览，继续吗？'))void action('logout');};window.addEventListener('studio-logout',logout);return()=>window.removeEventListener('studio-logout',logout);},[busy]);
  function login(event: FormEvent) {
    event.preventDefault();
    const credentials = { email, password }; setPassword('');
    void action('login', credentials);
  }
  if (restoring) return <div style={{height:"100vh",background:"#181818"}}>{controls}</div>;
  if (state.signedIn) return <>
    {children}
    {controls}
    <aside className={`ae-account-status ${showNotice ? "" : "notice-hidden"}`} aria-hidden={!showNotice} aria-label="Astereve 账号">
      <span title={state.email}>{state.offline ? '离线可用至 ' + new Date(state.offlineUntil).toLocaleDateString() : 'Astereve · 已验证'}</span>
      <button tabIndex={showNotice?0:-1} disabled={busy} onClick={() => { if (window.confirm('退出账号将停止当前预览，请先保存工作。继续退出吗？')) void action('logout'); }}>退出账号</button>
    </aside>
  </>;
  return <LoginShell windowControls={controls} brand="manim" product="Manim Studio" subtitle="让想法动起来，继续你的动画创作。" logo="./manim-v2.png" email={email} password={password} busy={busy} message={message || state.warning} onEmail={setEmail} onPassword={setPassword} onSubmit={login} onLink={kind=>void action('link',kind)} onBind={()=>{const data={email,password};setPassword('');void action('bind',data)}} footer={<><p>一个账号，连接 Astereve 旗下软件。</p><p>软件需单独开通 · 联系开发者 QQ 3284178300</p><p>启动和使用期间需联网验证软件授权。</p></>}/>;
}
