import type { Project } from "./types.ts";

/** 侧栏树的一层：组（可嵌套）或项目叶子；顺序 = 记录的数组顺序 */
export type SidebarEntry =
  | { kind: "group"; name: string; path: string; children: SidebarEntry[] }
  | { kind: "project"; project: Project };

/** `决策库>化学学习` → ["决策库", "化学学习"]；去空格、丢空段 */
export function splitRenderPath(renderPath: string): string[] {
  return renderPath
    .split(">")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 叶子显示的名字：名字链最后一段；链为空时退回物理路径的目录名 */
export function leafName(project: Project): string {
  const segs = splitRenderPath(project.renderPath ?? "");
  if (segs.length) return segs[segs.length - 1];
  const parts = project.path.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? project.path;
}

/**
 * 导入清单 → 侧栏树。组由 `renderPath` 的名字链隐式产生，不单独声明；
 * 兄弟顺序 = 在 `projects` 数组里第一次出现的位置（组内、组间同一条规则）。
 */
export function buildSidebarTree(projects: Project[]): SidebarEntry[] {
  const root: SidebarEntry[] = [];
  const groups = new Map<string, Extract<SidebarEntry, { kind: "group" }>>();

  for (const project of projects) {
    const segs = splitRenderPath(project.renderPath ?? "");
    let level = root;
    let prefix = "";
    for (const seg of segs.slice(0, -1)) {
      prefix = prefix ? `${prefix}>${seg}` : seg;
      let group = groups.get(prefix);
      if (!group) {
        group = { kind: "group", name: seg, path: prefix, children: [] };
        groups.set(prefix, group);
        level.push(group);
      }
      level = group.children;
    }
    level.push({ kind: "project", project });
  }

  return root;
}

/** 组里有多少个项目（含子组） */
export function countProjects(entry: SidebarEntry): number {
  if (entry.kind === "project") return 1;
  return entry.children.reduce((n, child) => n + countProjects(child), 0);
}
