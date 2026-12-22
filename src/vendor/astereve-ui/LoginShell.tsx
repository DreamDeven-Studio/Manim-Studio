import type {FormEvent,ReactNode,PointerEvent,MouseEvent} from 'react';
import {states,layout} from './config';
import './login.css';import './tokens.css';
export type LoginShellProps={brand:'manim'|'yizhen'|'jingxun';product:string;subtitle:string;logo:string;email:string;password:string;busy:boolean;message?:string;messageKind?:'error'|'info';onEmail:(value:string)=>void;onPassword:(value:string)=>void;onSubmit:(event:FormEvent)=>void;onLink:(kind:'register'|'forgot-password')=>void;onBind:()=>void;footer:ReactNode;accountContent?:ReactNode;windowControls?:ReactNode;onTitlebarPointerDown?:(event:PointerEvent<HTMLElement>)=>void;onTitlebarDoubleClick?:(event:MouseEvent<HTMLElement>)=>void};
export function LoginShell(p:LoginShellProps){return <main className="ae-login" data-ae-brand={p.brand}>
<header className="ae-window-titlebar" onPointerDown={p.onTitlebarPointerDown} onDoubleClick={p.onTitlebarDoubleClick}><span>{p.product}</span>{p.windowControls}</header><form className="ae-login-card" onSubmit={p.onSubmit}>
<div className="ae-brand">ASTEREVE <span>ACCOUNT</span></div><img className="ae-product-icon" src={p.logo} alt={p.product} width={layout.logoSize} height={layout.logoSize}/>
<h1>登录 {p.product}</h1><p className="ae-subtitle">{p.subtitle}</p>
{p.accountContent??<><label htmlFor="ae-email">邮箱地址</label><input id="ae-email" type="email" autoComplete="username" value={p.email} onChange={e=>p.onEmail(e.target.value)} required disabled={p.busy} placeholder="你的 Astereve 账号邮箱"/>
<div className="ae-label-row"><label htmlFor="ae-password">密码</label><button type="button" disabled={p.busy} onClick={()=>p.onLink('forgot-password')}>忘记密码？</button></div>
<input id="ae-password" type="password" autoComplete="current-password" value={p.password} onChange={e=>p.onPassword(e.target.value)} required maxLength={128} disabled={p.busy} placeholder="输入账号密码"/>
<p className="ae-login-message" data-kind={p.messageKind??'error'} role="status" aria-live="polite">{p.message}</p>
<button className="ae-login-submit" type="submit" disabled={p.busy}>{p.busy?states.busyLabel:states.idleLabel}</button>
<p className="ae-register">还没有账号？<button type="button" disabled={p.busy} onClick={()=>p.onLink('register')}>注册 Astereve 账号</button></p>
<p className="ae-register"><button type="button" disabled={p.busy||!p.email||!p.password} onClick={p.onBind}>管理员电脑绑定 / 邮箱恢复</button></p></>}
<div className="ae-login-footer">{p.footer}</div></form></main>}
