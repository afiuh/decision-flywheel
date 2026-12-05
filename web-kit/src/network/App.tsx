import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Project, TreeNode } from "@dr/shared";
import { Canvas, type CanvasHandle } from "./canvas/Canvas.tsx";
import { Sidebar } from "./sidebar/Sidebar.tsx";
import { WorkspaceBar } from "./workspace/WorkspaceBar.tsx";

/**
 * 多项目：两个 AI 用的决策网络库（公用决策库 / 实例库）里的网络。
 * 数据来自本地 API（vite.network.ts，直接读写项目内网络目录）。
 */
export default function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [openPaths, setOpenPaths] = useState<string[]>([]);
  const [active, setActive] = useState(0);
  const [trees, setTrees] = useState<Record<string, TreeNode[]>>({});
  const [error, setError] = useState<string | null>(null);
  const handles = useRef<Record<string, { current: CanvasHandle | null }>>({});

  const activePath = openPaths[active] ?? null;

  const loadProjects = useCallback(() => {
    fetch("/api/projects")
      .then(r => r.json())
      .then((list: Project[]) => {
        setProjects(list);
        setOpenPaths(prev => (prev.length > 0 ? prev : list.map(p => p.path)));
        setActive(prev => Math.min(prev, Math.max(0, list.length - 1)));
        setError(null);
      })
      .catch(e => setError(String((e as Error)?.message ?? e)));
  }, []);

  const loadTree = useCallback((path: string) => {
    fetch(`/api/network/tree?ws=${encodeURIComponent(path)}`)
      .then(r => r.json())
      .then((tree: TreeNode[]) => setTrees(prev => ({ ...prev, [path]: tree })))
      .catch(() => undefined);
  }, []);

  useEffect(() => { loadProjects(); }, [loadProjects]);
  useEffect(() => {
    for (const p of openPaths) if (trees[p] === undefined) loadTree(p);
  }, [openPaths, trees, loadTree]);

  const names = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of projects) map[p.path] = p.renderPath;
    return map;
  }, [projects]);

  const openProject = useCallback((path: string) => {
    const i = openPaths.indexOf(path);
    if (i >= 0) { setActive(i); return; }
    setOpenPaths(prev => [...prev, path]);
    setActive(openPaths.length);
  }, [openPaths]);

  const closeWorkspace = useCallback((index: number) => {
    const next = openPaths.filter((_, i) => i !== index);
    setOpenPaths(next);
    setActive(cur => Math.max(0, Math.min(cur > index ? cur - 1 : cur, next.length - 1)));
  }, [openPaths]);

  const openNode = useCallback((id: string) => {
    if (activePath !== null) handles.current[activePath]?.current?.openNode(id);
  }, [activePath]);

  const handleImport = useCallback(async () => {
    const path = window.prompt('决策网络目录的绝对路径')
    if (path === null || path.trim() === '') return
    const res = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: path.trim() }),
    })
    const data = (await res.json()) as { ok?: boolean; error?: string }
    if (data.ok !== true) { window.alert(data.error ?? '导入失败'); return }
    loadProjects()
  }, [loadProjects])

  const handleRemove = useCallback(async (path: string) => {
    if (!window.confirm(`从列表移除「${path}」？\n只移除记录，不删除磁盘文件。`)) return
    const res = await fetch(`/api/projects?path=${encodeURIComponent(path)}`, { method: 'DELETE' })
    const data = (await res.json()) as { ok?: boolean; error?: string }
    if (data.ok !== true) { window.alert(data.error ?? '移除失败'); return }
    loadProjects()
  }, [loadProjects])

  const onCreateChild = useCallback(() => {
    if (activePath !== null) handles.current[activePath]?.current?.createChild();
  }, [activePath]);

  const onTreeChanged = useCallback(() => {
    if (activePath !== null) loadTree(activePath);
  }, [activePath, loadTree]);

  return (
    <div className="app">
      <WorkspaceBar
        openPaths={openPaths}
        active={active}
        names={names}
        activePath={activePath}
        tree={activePath === null ? undefined : trees[activePath]}
        onSelect={setActive}
        onClose={closeWorkspace}
        onCreateChild={onCreateChild}
        onPick={openNode}
      />
      <div className="body">
        <Sidebar
          projects={projects}
          openPaths={openPaths}
          activePath={activePath}
          onOpen={openProject}
          onClose={path => { const i = openPaths.indexOf(path); if (i >= 0) closeWorkspace(i); }}
          onRemove={path => { void handleRemove(path) }}
          onImport={() => { void handleImport() }}
          onCreate={() => undefined}
          onOpenTemplate={() => undefined}
        />
        <main className="content">
          {openPaths.map((p, i) => {
            if (handles.current[p] === undefined) handles.current[p] = { current: null };
            return (
              <div key={p} className="pane" style={{ display: i === active ? "block" : "none" }}>
                <Canvas
                  project={p}
                  tree={trees[p] ?? []}
                  handleRef={handles.current[p]}
                  onSelect={() => undefined}
                  onChanged={onTreeChanged}
                />
              </div>
            );
          })}
          {error !== null && <div className="empty-state"><p>网络加载失败：{error}</p></div>}
        </main>
      </div>
    </div>
  );
}
