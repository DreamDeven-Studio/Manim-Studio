import { useEffect, useId, useRef, type ReactNode } from 'react';
import './workspace.css';
import './workspace-tokens.css';
export function Toolbar({ label, children }: {
    label: string;
    children: ReactNode;
}) { return <div className="ae-toolbar" role="toolbar" aria-label={label}>{children}</div>; }
export function EmptyState({ title, description, actions }: {
    title: string;
    description?: string;
    actions?: ReactNode;
}) { return <section className="ae-empty-state"><h2>{title}</h2>{description && <p>{description}</p>}{actions && <div className="ae-empty-actions">{actions}</div>}</section>; }
export function WorkspaceDialog({ open, title, onClose, children, footer, dismissible = true, className = "" }: {
    open: boolean;
    title: string;
    onClose: () => void;
    children: ReactNode;
    footer?: ReactNode;
    dismissible?: boolean;
    className?: string;
}) { const ref = useRef<HTMLDialogElement>(null), id = useId(); useEffect(() => { const dialog = ref.current; if (!dialog)
    return; if (open && !dialog.open)
    dialog.showModal(); if (!open && dialog.open)
    dialog.close(); }, [open]); return <dialog ref={ref} className={`ae-workspace ae-dialog ${className}`} aria-labelledby={id} onCancel={e => { e.preventDefault(); if (dismissible)
    onClose(); }}><header className="ae-dialog-header"><h2 id={id}>{title}</h2><button type="button" className="ae-button" aria-label="关闭" disabled={!dismissible} onClick={onClose}>×</button></header><div className="ae-dialog-body">{children}</div>{footer && <footer className="ae-dialog-footer">{footer}</footer>}</dialog>; }
export type JobPhase = 'queued' | 'running' | 'paused' | 'cancelRequested' | 'cancelled' | 'succeeded' | 'failed';
export function JobStatus({ phase, message }: {
    phase: JobPhase;
    message?: string;
}) { const labels: Record<JobPhase, string> = { queued: '等待中', running: '处理中', paused: '已暂停', cancelRequested: '正在请求取消', cancelled: '已取消', succeeded: '已完成', failed: '失败' }; return <span className="ae-job-status" data-phase={phase} role="status">{message || labels[phase]}</span>; }
