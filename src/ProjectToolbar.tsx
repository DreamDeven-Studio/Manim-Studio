import { ui } from "./i18n";
import { useEffect, useRef } from "react";
import { Search, X } from "lucide-react";
import type { ProjectSort, ProjectTab } from "./projectLibrary";
import "./project-library.css";

type ToolbarProps = {
  tab: ProjectTab;
  folder: string | null;
  query: string;
  sort: ProjectSort;
  count: number;
  trashCount: number;
  blocked: boolean;
  error: string;
  onRetry: () => void;
  mac: boolean;
  onSearch: (value: string) => void;
  onSort: (value: ProjectSort) => void;
  onTab: (tab: ProjectTab) => void;
};

export default function ProjectToolbar({ tab, folder, query, sort, count, trashCount, blocked, error, onRetry, mac, onSearch, onSort, onTab }: ToolbarProps) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (blocked) return;
    const find = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey || event.code !== "KeyF") return;
      if (!(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener("keydown", find);
    return () => window.removeEventListener("keydown", find);
  }, [blocked, mac]);
  const clear = () => { onSearch(""); input.current?.focus(); };
  const placeholder = tab === "trash" ? "搜索回收站" : folder ? "搜索当前文件夹" : "搜索项目或文件夹";
  const shortcut = mac ? "⌘F" : "Ctrl+F";
  return <div className="project-toolbar">
    <div className="project-tabs" role="group" aria-label={ui("项目分类")}>
      {(["active", "archived", "trash"] as const).map(key => (
        <button key={key} className={tab === key ? "selected" : ""} aria-pressed={tab === key} onClick={() => onTab(key)}>
          {key === "active" ? ui("项目") : key === "archived" ? ui("已归档") : ui("回收站")}
          {key === "trash" && trashCount > 0 && <span className="project-trash-count" title={String(trashCount)}>{trashCount > 999 ? "999+" : trashCount}</span>}
        </button>
      ))}
    </div>
    <div className="project-filters">
      <div className="project-result-count" role="status">
        {error ? <button onClick={onRetry} title={error} aria-label={ui("重试读取项目列表。") + error}>{ui("重试读取")}</button> : <span>{count} {count===1 && document.documentElement.lang==="en"?"item":ui("项")}</span>}
      </div>
      <select className="project-sort" aria-label={ui("项目排序")} value={tab === "trash" ? "default" : sort} disabled={tab === "trash"}
        title={tab === "trash" ? ui("回收站保留原有顺序") : ui("置顶项始终按置顶时间排列")}
        onChange={event => onSort(event.target.value as ProjectSort)}>
        <option value="default">{ui("默认顺序")}</option>
        <option value="recent">{ui("最近更新")}</option>
        <option value="name">{ui("名称排序")}</option>
      </select>
      <div role="search" className="search-box">
        <Search size={15} />
        <input ref={input} value={query} aria-label={ui(placeholder)} aria-keyshortcuts={mac ? "Meta+F" : "Control+F"} placeholder={ui(placeholder)}
          onChange={event => onSearch(event.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.repeat || blocked) return;
            if (event.key === "Escape") {
              event.preventDefault();
              if (query) clear(); else input.current?.blur();
            } else if (event.key === "ArrowDown" || (event.key === "Enter" && query.trim())) {
              event.preventDefault();
              const first = event.currentTarget.closest(".project-browser")?.querySelector<HTMLElement>(".project-card, .trash-row button");
              if (event.key === "Enter" && first?.matches(".project-card")) first.click();
              else first?.focus();
            }
          }} />
        <div className="project-search-end">
          {query ? <button onClick={clear} aria-label={ui("清除搜索")} title={ui("清除搜索 (Esc)")}><X size={14} /></button> : <kbd>{shortcut}</kbd>}
        </div>
      </div>
    </div>
  </div>;
}
