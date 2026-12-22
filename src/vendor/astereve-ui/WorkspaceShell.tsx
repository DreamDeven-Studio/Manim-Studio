import type { ReactNode } from 'react';
import './workspace.css';
import './workspace-tokens.css';
export function WorkspaceHeader({ title, leading, actions, badge, className = '' }: {
    title: string;
    leading?: ReactNode;
    actions?: ReactNode;
    badge?: ReactNode;
    className?: string;
}) { return <header className={'ae-workspace-header ' + className}><div className="ae-workspace-brand">{leading}<span>{title}</span>{badge}</div><div className="ae-workspace-actions">{actions}</div></header>; }
export function WorkspaceShell({ header, navigation, children, status, className = '' }: {
    header: ReactNode;
    navigation?: ReactNode;
    children: ReactNode;
    status?: ReactNode;
    className?: string;
}) { return <div className={'ae-workspace ae-workspace-shell ' + className}>{header}<div className="ae-workspace-body">{navigation && <nav className="ae-workspace-nav" aria-label="工作区导航">{navigation}</nav>}<main className="ae-workspace-content">{children}</main></div>{status && <footer className="ae-workspace-status" role="status">{status}</footer>}</div>; }
