import { ui } from "./i18n";
import React, { Component, useEffect, type ErrorInfo, type ReactNode } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import AccountGate from './AccountGate';
import RuntimeSetup from './RuntimeSetup';
import "./styles.css";

class StudioErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error("Manim Studio UI failed", error, info); void window.studio?.startupHealth?.(false); }
  render() {
    if (!this.state.error) return this.props.children;
    return <main className="startup-error"><div><strong>{ui("界面加载失败")}</strong><p>{this.state.error.message}</p><button onClick={() => location.reload()}>{ui("重新加载")}</button></div></main>;
  }
}

document.documentElement.dataset.platform = window.studioPlatform;

const rootElement = document.getElementById('root')!;
rootElement.inert = true;
function StartupHealth() {
  useEffect(() => {
    if (!window.studio?.startupHealth) { rootElement.inert = false; return; }
    void window.studio.startupHealth(true).then(result => { if (result.ok) rootElement.inert = false; });
  }, []);
  return null;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <StudioErrorBoundary>{window.studioLocalMode ? <App /> : <AccountGate><App /></AccountGate>}<RuntimeSetup /><StartupHealth /></StudioErrorBoundary>
  </React.StrictMode>,
);
