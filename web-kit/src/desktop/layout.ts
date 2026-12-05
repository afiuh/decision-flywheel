/**
 * 平铺布局树（dwindle 二分）：叶子是窗口，split 是一分为二。
 * 只算几何，不碰 React——窗口位置由布局决定，不存坐标。
 */

export type Rect = { x: number; y: number; w: number; h: number }
export type SplitDir = 'h' | 'v'

export type PaneNode =
  | { kind: 'leaf'; window: string }
  | { kind: 'split'; dir: SplitDir; ratio: number; a: PaneNode; b: PaneNode }

/** 窗口之间的缝（Hyprland gaps_in）。 */
export const GAP = 5

/** 递归把 split 树摊成窗口矩形。 */
export function geometry(node: PaneNode | null, rect: Rect, out: Map<string, Rect> = new Map()): Map<string, Rect> {
  if (node === null) return out
  if (node.kind === 'leaf') {
    out.set(node.window, rect)
    return out
  }
  if (node.dir === 'h') {
    const total = rect.w - GAP
    const aw = Math.max(60, Math.round(total * node.ratio))
    geometry(node.a, { x: rect.x, y: rect.y, w: aw, h: rect.h }, out)
    geometry(node.b, { x: rect.x + aw + GAP, y: rect.y, w: total - aw, h: rect.h }, out)
  } else {
    const total = rect.h - GAP
    const ah = Math.max(50, Math.round(total * node.ratio))
    geometry(node.a, { x: rect.x, y: rect.y, w: rect.w, h: ah }, out)
    geometry(node.b, { x: rect.x, y: rect.y + ah + GAP, w: rect.w, h: total - ah }, out)
  }
  return out
}

/** 焦点窗口的矩形（没有布局或焦点时给主区整体）。 */
export function rectOf(node: PaneNode | null, rect: Rect, window: string | null): Rect {
  if (node === null) return rect
  const map = geometry(node, rect)
  return (window !== null ? map.get(window) : undefined) ?? rect
}

/** 在树里找到窗口所在路径（0=a, 1=b）。 */
export function pathOf(node: PaneNode | null, window: string): number[] | null {
  if (node === null) return null
  if (node.kind === 'leaf') return node.window === window ? [] : null
  const left = pathOf(node.a, window)
  if (left !== null) return [0, ...left]
  const right = pathOf(node.b, window)
  if (right !== null) return [1, ...right]
  return null
}

/** 按路径取节点。 */
export function nodeAt(node: PaneNode, path: readonly number[]): PaneNode {
  let current = node
  for (const step of path) {
    if (current.kind !== 'split') throw new Error('路径与树不匹配')
    current = step === 0 ? current.a : current.b
  }
  return current
}

/** 按路径写回节点（不可变）。 */
function replaceAt(node: PaneNode, path: readonly number[], next: PaneNode): PaneNode {
  if (path.length === 0) return next
  if (node.kind !== 'split') throw new Error('路径与树不匹配')
  const [step, ...rest] = path
  return step === 0
    ? { ...node, a: replaceAt(node.a, rest, next) }
    : { ...node, b: replaceAt(node.b, rest, next) }
}

/** 改某个 split 的比例。 */
export function setRatio(root: PaneNode, path: readonly number[], ratio: number): PaneNode {
  const target = nodeAt(root, path)
  if (target.kind !== 'split') return root
  const clamped = Math.min(0.85, Math.max(0.15, ratio))
  return replaceAt(root, path, { ...target, ratio: clamped })
}

/** 把焦点窗口一分为二，新窗口放 b 侧（右/下）。dir 由调用方按宽高决定。 */
export function insertAtFocus(root: PaneNode | null, focus: string | null, window: string, dir: SplitDir): PaneNode {
  const leaf: PaneNode = { kind: 'leaf', window }
  if (root === null) return leaf
  if (focus === null) return { kind: 'split', dir, ratio: 0.5, a: root, b: leaf }
  const path = pathOf(root, focus)
  if (path === null) return { kind: 'split', dir, ratio: 0.5, a: root, b: leaf }
  const target = nodeAt(root, path)
  if (target.kind !== 'leaf') return { kind: 'split', dir, ratio: 0.5, a: root, b: leaf }
  return replaceAt(root, path, { kind: 'split', dir, ratio: 0.5, a: target, b: leaf })
}

/** 删窗口：兄弟顶替父节点。 */
export function removeWindow(node: PaneNode | null, window: string): PaneNode | null {
  if (node === null) return null
  if (node.kind === 'leaf') return node.window === window ? null : node
  const a = removeWindow(node.a, window)
  const b = removeWindow(node.b, window)
  if (a === null) return b
  if (b === null) return a
  return { ...node, a, b }
}

/** 树里的所有窗口 id（按深度优先，用于恢复焦点）。 */
export function windowsOf(node: PaneNode | null, out: string[] = []): string[] {
  if (node === null) return out
  if (node.kind === 'leaf') {
    out.push(node.window)
    return out
  }
  windowsOf(node.a, out)
  windowsOf(node.b, out)
  return out
}

/** 方向移动焦点：按窗口中心找该方向最近的一个。 */
export function neighbor(rects: Map<string, Rect>, from: string | null, dir: 'left' | 'right' | 'up' | 'down'): string | null {
  if (from === null) return null
  const source = rects.get(from)
  if (source === undefined) return null
  const cx = source.x + source.w / 2
  const cy = source.y + source.h / 2
  let best: { id: string; score: number } | null = null
  for (const [id, r] of rects) {
    if (id === from) continue
    const x = r.x + r.w / 2
    const y = r.y + r.h / 2
    const dx = x - cx
    const dy = y - cy
    const forward = dir === 'left' ? -dx : dir === 'right' ? dx : dir === 'up' ? -dy : dy
    if (forward <= 1) continue
    const lateral = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx)
    const score = forward + lateral * 2
    if (best === null || score < best.score) best = { id, score }
  }
  return best?.id ?? null
}
