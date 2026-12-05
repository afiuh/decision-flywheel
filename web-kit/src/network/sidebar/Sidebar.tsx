import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Project, SidebarEntry } from "@dr/shared";
import { buildSidebarTree, countProjects, leafName } from "@dr/shared";

interface Props {
  projects: Project[];
  openPaths: string[];
  activePath: string | null;
  onOpen: (path: string) => void;
  onClose: (path: string) => void;
  onRemove: (path: string) => void;
  onImport: () => void;
  onCreate: () => void;
  onOpenTemplate: (path: string) => void;
}

const MIN_W = 140;
const MAX_W = 480;
const COLLAPSED_W = 26;
const GROUP_STATE_KEY = "dr:sidebar:collapsed";

function Arrow({ direction }: { direction: "left" | "right" }) {
  const rotate = direction === "right" ? 90 : 270;
  return (
    <svg viewBox="0 0 16 16" width="10" height="10" fill="currentColor" style={{ transform: `rotate(${rotate}deg)` }} aria-hidden>
      <path d="M8 4l5 7H3z" />
    </svg>
  );
}

/** 折叠的组：视图状态，可丢，所以放 localStorage，不进导入数据文件 */
function loadCollapsedGroups(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(GROUP_STATE_KEY) ?? "{}") as { collapsed?: unknown };
    return new Set(Array.isArray(raw.collapsed) ? raw.collapsed.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function Sidebar({ projects, openPaths, activePath, onOpen, onClose, onRemove, onImport, onCreate, onOpenTemplate }: Props) {
  const [width, setWidth] = useState(230);
  const [collapsed, setCollapsed] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(loadCollapsedGroups);
  const dragging = useRef(false);

  const tree = useMemo(() => buildSidebarTree(projects), [projects]);

  useEffect(() => {
    try {
      localStorage.setItem(GROUP_STATE_KEY, JSON.stringify({ collapsed: [...collapsedGroups] }));
    } catch {
      /* 配额满了就放弃：折叠状态可丢 */
    }
  }, [collapsedGroups]);

  const toggleGroup = useCallback((path: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const startResize = useCallback(
    (event: React.PointerEvent) => {
      if (collapsed) return;
      event.preventDefault();
      dragging.current = true;
      const startX = event.clientX;
      const startW = width;
      const move = (ev: PointerEvent) => {
        setWidth(Math.min(MAX_W, Math.max(MIN_W, startW + ev.clientX - startX)));
      };
      const up = () => {
        dragging.current = false;
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    },
    [width, collapsed],
  );

  const renderEntries = (entries: SidebarEntry[], depth: number) =>
    entries.map((entry) => {
      if (entry.kind === "group") {
        const folded = collapsedGroups.has(entry.path);
        return (
          <li key={`g:${entry.path}`} className="tree-group">
            <button
              className="tree-group-head"
              style={{ paddingLeft: 6 + depth * 12 }}
              onClick={() => toggleGroup(entry.path)}
              title={entry.path}
            >
              <span className="tree-arrow">{folded ? "▸" : "▾"}</span>
              <span className="tree-group-name">{entry.name}</span>
              <span className="tree-count">{countProjects(entry)}</span>
            </button>
            {!folded && <ul className="tree-children">{renderEntries(entry.children, depth + 1)}</ul>}
          </li>
        );
      }

      const p = entry.project;
      const opened = openPaths.includes(p.path);
      return (
        <li key={p.path} className="project-row" style={{ paddingLeft: depth * 12 }}>
          <button
            className={`project${activePath === p.path ? " active" : ""}${p.exists ? "" : " missing"}`}
            onClick={() => onOpen(p.path)}
            title={p.path}
          >
            <span className="project-name">{leafName(p)}</span>
            {opened && <span className="badge">已打开</span>}
            {!p.exists && <span className="badge warn">缺失</span>}
          </button>
          <span className="row-actions">
            {opened && (
              <button className="row-action" title="关闭项目（保留在列表）" onClick={() => onClose(p.path)}>
                关
              </button>
            )}
            <button className="row-action" title="节点模板" onClick={() => onOpenTemplate(p.path)}>
              ⚙
            </button>
            <button className="row-action danger" title="从列表移除（不删磁盘文件）" onClick={() => onRemove(p.path)}>
              删
            </button>
          </span>
        </li>
      );
    });

  return (
    <aside className="sidebar" style={{ width: collapsed ? COLLAPSED_W : width }} data-collapsed={collapsed}>
      {!collapsed && (
        <>
          <div className="group-head">
            <span>项目与导入</span>
            <div className="group-actions">
              <button onClick={onCreate} title="新建项目">＋</button>
              <button onClick={onImport} title="导入目录">导入</button>
            </div>
          </div>
          <ul className="project-list">
            {renderEntries(tree, 0)}
            {projects.length === 0 && <li className="empty">还没有项目，点「导入」选一个目录</li>}
          </ul>
        </>
      )}

      <div className="grip" onPointerDown={startResize} title={collapsed ? "" : "拖动调整宽度"} />
      <button
        className="collapse-edge"
        onClick={() => setCollapsed((v) => !v)}
        title={collapsed ? "展开项目栏" : "收起项目栏"}
      >
        <Arrow direction={collapsed ? "right" : "left"} />
      </button>
    </aside>
  );
}
