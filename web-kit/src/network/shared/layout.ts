import type { TreeNode } from "./types.ts";

export const GAP = 24;

/** 与前端 estimateSize 一致：标题长度 → 卡片尺寸 */
export function estimateSize(title: string): { width: number; height: number } {
  let w = 0;
  for (const ch of title) {
    w += /[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? 13 : 7;
  }
  return { width: Math.max(60, Math.round(w) + 44), height: 30 };
}

export interface LayoutNode {
  path: string;
  diag: number;
  subtreeSize: number;
  r0Folded: number;
  circleRadiusFolded: number;
  children: Record<string, LayoutEdge>;
}

export interface LayoutEdge {
  distanceFolded: number;
  distanceExpanded: number;
  arc: number;
  weight: number;
}

export interface LayoutFile {
  version: 1;
  generatedAt: string;
  nodes: Record<string, LayoutNode>;
}

const diagOf = (n: TreeNode) => {
  const s = estimateSize(n.title);
  return Math.hypot(s.width, s.height);
};

const subtreeSizeOf = (n: TreeNode): number =>
  1 + n.children.reduce((a, c) => a + subtreeSizeOf(c), 0);

const r0FoldedOf = (n: TreeNode): number => {
  if (n.children.length === 0) return 0;
  return n.children.reduce((a, c) => a + diagOf(c) + GAP, 0) / (2 * Math.PI);
};

const circleRadiusFoldedOf = (n: TreeNode): number => {
  const self = diagOf(n) / 2;
  if (n.children.length === 0) return self;
  return r0FoldedOf(n) + Math.max(...n.children.map((c) => diagOf(c) / 2));
};

/** 生成整个项目的布局数据文件（只依赖文件结构，不依赖展开集） */
export function computeLayoutFile(tree: TreeNode[]): LayoutFile {
  const nodes: Record<string, LayoutNode> = {};

  const walk = (n: TreeNode) => {
    const r0 = r0FoldedOf(n);
    const children: Record<string, LayoutEdge> = {};
    for (const c of n.children) {
      children[c.id] = {
        distanceFolded: Math.max(r0, diagOf(c) / 2 + diagOf(n) / 2 + GAP),
        distanceExpanded: Math.max(r0, circleRadiusFoldedOf(c) + diagOf(n) / 2 + GAP),
        arc: (diagOf(c) + GAP) / (2 * Math.PI * Math.max(r0, 1e-6)),
        weight: subtreeSizeOf(c),
      };
    }
    nodes[n.id] = {
      path: n.path,
      diag: diagOf(n),
      subtreeSize: subtreeSizeOf(n),
      r0Folded: r0,
      circleRadiusFolded: circleRadiusFoldedOf(n),
      children,
    };
    n.children.forEach(walk);
  };

  tree.forEach(walk);
  return { version: 1, generatedAt: new Date().toISOString(), nodes };
}
