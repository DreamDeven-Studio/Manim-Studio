import { useCallback, useEffect, useRef, useState } from "react";

const emptyList: ProjectList = { projects: [], trash: [] };

// A refresh started before a rename, restore or move must not roll back the newer result.
export function useProjectList(visible: boolean) {
  const [data, setData] = useState<ProjectList | null>(null);
  const [error, setError] = useState("");
  const request = useRef(0);
  const refreshProjects = useCallback(async (snapshot?: ProjectList) => {
    const id = ++request.current;
    try {
      const list = snapshot || await window.studio.listProjects();
      if (id !== request.current) return;
      setData(list);
      setError("");
    } catch (reason) {
      if (id === request.current) setError(reason instanceof Error ? reason.message : String(reason) || "项目列表暂时不可用");
    }
  }, []);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    let timer: number | undefined;
    async function poll() {
      await refreshProjects();
      if (active) timer = window.setTimeout(poll, 2500);
    }
    void poll();
    return () => {
      active = false;
      ++request.current;
      window.clearTimeout(timer);
    };
  }, [visible, refreshProjects]);
  return { projectList: data || emptyList, projectListReady: !!data, projectListError: error, refreshProjects };
}
