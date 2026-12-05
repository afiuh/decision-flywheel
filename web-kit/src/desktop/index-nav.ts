/**
 * 路径驱动的索引：`运行/项目/对话`（三段）。
 * - 第一段 → 上栏（盘）
 * - 中间段 → 文件夹（左栏竖向展开，可折叠）
 * - 最后一段 → 具体项（可点击打开；显示名可自定义 = `name`）
 */

import { useMemo, useState } from 'react'

export interface IndexPath {
  /** 形如 `运行/项目/对话` */
  readonly path: string
  /** 具体项打开什么（只有最后一段用得到） */
  readonly kind?: string
  /** 具体项的显示名（可自定义；缺省用路径最后一段） */
  readonly name?: string
}

export interface IndexNode {
  readonly type: 'folder' | 'file'
  readonly key: string
  readonly label: string
  readonly kind?: string
  readonly children: readonly IndexNode[]
}

export function splitPath(path: string): string[] {
  return path.split('/').map(part => part.trim()).filter(part => part !== '')
}

export interface IndexNav {
  readonly tops: readonly string[]
  readonly top: string
  readonly nodes: readonly IndexNode[]
  selectTop: (top: string) => void
}

function buildTree(paths: readonly IndexPath[], top: string): readonly IndexNode[] {
  const roots: IndexNode[] = []
  const byKey = new Map<string, { type: 'folder' | 'file'; key: string; label: string; kind?: string; children: IndexNode[] }>()

  for (const item of paths) {
    const segments = splitPath(item.path)
    if (segments.length < 2 || segments[0] !== top) continue
    let bucket = roots as IndexNode[]
    for (let index = 1; index < segments.length; index++) {
      const key = segments.slice(0, index + 1).join('/')
      const isFile = index === segments.length - 1
      let node = byKey.get(key)
      if (node === undefined) {
        const label = isFile ? (item.name ?? segments[index]) : segments[index]
        node = {
          type: isFile ? 'file' : 'folder',
          key,
          label,
          ...(isFile && item.kind !== undefined ? { kind: item.kind } : {}),
          children: [],
        }
        byKey.set(key, node)
        bucket.push(node as unknown as IndexNode)
      }
      if (isFile) break
      bucket = node.children
    }
  }
  return roots
}

export function useIndexNav(paths: readonly IndexPath[]): IndexNav {
  const tops = useMemo(() => {
    const out: string[] = []
    for (const item of paths) {
      const [top] = splitPath(item.path)
      if (top !== undefined && !out.includes(top)) out.push(top)
    }
    return out
  }, [paths])

  const [top, setTop] = useState<string>(() => tops[0] ?? '')
  const nodes = useMemo(() => buildTree(paths, top), [paths, top])

  return { tops, top, nodes, selectTop: setTop }
}
