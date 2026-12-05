import type { TreeNode } from "@dr/shared";

export const DEFAULT_SIZE = { width: 120, height: 36 };
export const CONTENT_SIZE = { width: 560, height: 440 };
export const CONTENT_PREFIX = "content:";

export interface Rect { x: number; y: number; width: number; height: number }

/** a 被 b 挤出的最小位移（沿穿透较浅的轴）；不重叠返回 null */
export function pushOutRect(a: Rect, b: Rect): { dx: number; dy: number } | null {
  const left = b.x - (a.x + a.width);
  const right = (b.x + b.width) - a.x;
  const up = b.y - (a.y + a.height);
  const down = (b.y + b.height) - a.y;
  if (left >= 0 || right <= 0 || up >= 0 || down <= 0) return null;
  const px = Math.abs(left) < Math.abs(right) ? left : right;
  const py = Math.abs(up) < Math.abs(down) ? up : down;
  return Math.abs(px) <= Math.abs(py) ? { dx: px, dy: 0 } : { dx: 0, dy: py };
}

/** a 被 b 挤出的位移（沿圆心连线）；两圆不相交返回 null */
export function pushOutCircle(
  a: { x: number; y: number }, ra: number,
  b: { x: number; y: number }, rb: number,
): { dx: number; dy: number } | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy);
  const need = ra + rb;
  if (dist >= need) return null;
  if (dist < 1e-6) return { dx: -need, dy: 0 };
  const k = (need - dist) / dist;
  return { dx: -dx * k, dy: -dy * k };
}

export interface LayoutInput {
  roots: TreeNode[];
  expanded: Set<string>;
  sizes: Map<string, { width: number; height: number }>;
  dragged: Map<string, number>;
  skipSeparate?: boolean;
  /** 服务端预计算的 layout.json；没有时不渲染 */
  layoutData?: LayoutData | null;
}

export interface LayoutData {
  version: number;
  nodes: Record<string, {
    path: string;
    diag: number;
    subtreeSize: number;
    r0Folded: number;
    circleRadiusFolded: number;
    children: Record<string, {
      distanceFolded: number;
      distanceExpanded: number;
      arc: number;
      weight: number;
    }>;
  }>;
}

/** 运行时布局结果：角度 + 累加出来的坐标（距离表在 layout.json，位置不存） */
export interface LayoutResult {
  positions: Map<string, { x: number; y: number }>;
  parents: Map<string, string | null>;
  radii: Map<string, number>;
  angles: Map<string, number>;
  arcs: Map<string, number>;
  circles: Map<string, number>;
}

export function radialLayout({ roots, expanded, dragged, layoutData }: LayoutInput): LayoutResult {
  const positions = new Map<string, { x: number; y: number }>();
  const parents = new Map<string, string | null>();
  const radii = new Map<string, number>();
  const angles = new Map<string, number>();
  const circles = new Map<string, number>();
  const arcs = new Map<string, number>();

  if (!layoutData) return { positions, parents, radii, angles, arcs, circles };

  const compute = (n: TreeNode, parentPos: { x: number; y: number }) => {
    if (!expanded.has(n.id) || n.children.length === 0) return;
    const node = layoutData.nodes[n.id];
    if (!node) return;

    // 按权重降序（layout.json 里的 weight = 子树节点数）
    const order = n.children
      .map((c, i) => ({ i, w: node.children[c.id]?.weight ?? 1 }))
      .sort((a, b) => b.w - a.w)
      .map((x) => x.i);

    let acc = 0;
    for (const i of order) {
      const child = n.children[i];
      const edge = node.children[child.id];
      if (!edge) continue;

      // arc 是「占整圈的比例」；角度从 -90° 开始累加
      const angle = dragged.get(child.id) ?? -Math.PI / 2 + (acc + edge.arc / 2) * Math.PI * 2;
      const distance = expanded.has(child.id) && child.children.length > 0
        ? edge.distanceExpanded
        : edge.distanceFolded;

      const pos = {
        x: parentPos.x + Math.cos(angle) * distance,
        y: parentPos.y + Math.sin(angle) * distance,
      };
      positions.set(child.id, pos);
      parents.set(child.id, n.id);
      radii.set(child.id, distance);
      angles.set(child.id, angle);
      arcs.set(child.id, edge.arc);
      circles.set(child.id, expanded.has(child.id) && child.children.length > 0 ? node.children[child.id]?.distanceExpanded ?? 0 : edge.distanceFolded);
      compute(child, pos);
      acc += edge.arc;
    }
  };

  for (const root of roots) {
    positions.set(root.id, { x: 0, y: 0 });
    parents.set(root.id, null);
    radii.set(root.id, 0);
    angles.set(root.id, 0);
    arcs.set(root.id, 1);
    const node = layoutData.nodes[root.id];
    circles.set(root.id, node?.circleRadiusFolded ?? 0);
    compute(root, { x: 0, y: 0 });
  }

  return { positions, parents, radii, angles, arcs, circles };
}
