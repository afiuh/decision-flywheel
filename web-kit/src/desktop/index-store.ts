/**
 * 索引树：可编辑的文件管理器式索引。
 * - 每一块（组 / 具体项）都能重命名；
 * - 组下可以随便新建组；
 * - 块可以拖到任意组下（或拖回顶层）。
 * 持久化到 localStorage（desk:index）。
 *
 * 初始树来自之前定义的路径：运行/项目/对话（对话是具体项）+ 运行/项目/决策网络。
 */

import { useCallback, useEffect, useState } from 'react'

export interface IndexNode {
  readonly id: string
  readonly name: string
  readonly kind: 'group' | 'file'
  /** 动态组：子节点运行时生成（instances=实例与实例下的对话） */
  readonly dynamic?: 'instances'
  /** 显式挂在该组下的实例基址（拖拽实例到组时写入） */
  readonly instanceRefs?: readonly string[]
  /** 具体项打开什么（chat / network …） */
  readonly type?: string
  /** 对话项绑定的会话 id */
  readonly sessionId?: string
  /** 对话项所属实例基址（如 http://127.0.0.1:7350） */
  readonly instance?: string
  readonly children: readonly IndexNode[]
}

const STORAGE_KEY = 'desk:index'

let counter = 0
const uid = (): string => `n${Date.now().toString(36)}${(counter++).toString(36)}`

const DEFAULT_TREE: readonly IndexNode[] = [
  {
    id: 'g-run', name: '运行', kind: 'group', children: [
      {
        id: 'g-project', name: '项目', kind: 'group', dynamic: 'instances', children: [
          { id: 'f-network', name: '决策网络', kind: 'file', type: 'network', children: [] },
        ],
      },
      { id: 'f-instances', name: '实例', kind: 'file', type: 'instances', children: [] },
    ],
  },
]

const cloneTree = (nodes: readonly IndexNode[]): IndexNode[] =>
  nodes.map(node => ({ ...node, children: cloneTree(node.children) }))

function normalizeInstances(nodes: readonly IndexNode[]): IndexNode[] {
  // 不再有「实例」中间组：剥掉旧的动态组/旧实例项；动态标记保留（按 id 或已有标记，不依赖组名）
  const strip = (list: readonly IndexNode[]): IndexNode[] =>
    list
      .filter(node => node.type !== 'instances' && !(node.dynamic === 'instances' && node.name === '实例') && !(node.type === 'chat' && node.instance === undefined))
      .map(node => ({ ...node, children: strip(node.children ?? []) }))

  const mark = (list: readonly IndexNode[]): IndexNode[] =>
    list.map(node => {
      const children = mark(node.children ?? [])
      if (node.dynamic === 'instances' || node.id === 'g-project' || node.name === '项目') {
        return { ...node, dynamic: 'instances' as const, children }
      }
      const { dynamic: _ignored, ...rest } = node
      return { ...rest, children }
    })

  return mark(strip(nodes))
}

export function loadIndexTree(): IndexNode[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as unknown
    if (Array.isArray(raw) && raw.length > 0) return normalizeInstances(cloneTree(raw as IndexNode[]))
  } catch {
    // 解析失败回退默认树
  }
  return normalizeInstances(cloneTree(DEFAULT_TREE))
}

function saveIndexTree(nodes: readonly IndexNode[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(nodes))
}

/* ---------- 树操作 ---------- */

function mapTree(nodes: readonly IndexNode[], fn: (node: IndexNode) => IndexNode): IndexNode[] {
  return nodes.map(node => {
    const mapped = fn(node)
    return { ...mapped, children: mapTree(mapped.children, fn) }
  })
}

function insertInto(nodes: readonly IndexNode[], parentId: string | null, child: IndexNode): IndexNode[] {
  if (parentId === null) return [...nodes, child]
  return nodes.map(node => {
    if (node.id === parentId) return { ...node, children: [...node.children, child] }
    return { ...node, children: insertInto(node.children, parentId, child) }
  })
}

function containsId(node: IndexNode, id: string): boolean {
  if (node.id === id) return true
  return node.children.some(child => containsId(child, id))
}

function takeOut(nodes: readonly IndexNode[], id: string): { rest: IndexNode[]; taken: IndexNode | null } {
  const rest: IndexNode[] = []
  let taken: IndexNode | null = null
  for (const node of nodes) {
    if (node.id === id) {
      taken = node
      continue
    }
    const inner = takeOut(node.children, id)
    if (inner.taken !== null) taken = inner.taken
    rest.push({ ...node, children: inner.rest })
  }
  return { rest, taken }
}

function moveNode(nodes: readonly IndexNode[], id: string, targetParentId: string | null): IndexNode[] {
  const { rest, taken } = takeOut(nodes, id)
  if (taken === null) return [...nodes]
  if (targetParentId !== null) {
    const target = findNode(rest, targetParentId)
    if (target === null || target.kind !== 'group') return [...nodes]
    if (containsId(taken, targetParentId)) return [...nodes]
  }
  return insertInto(rest, targetParentId, taken)
}

function removeNode(nodes: readonly IndexNode[], id: string): IndexNode[] {
  const { rest } = takeOut(nodes, id)
  return rest
}

export function findNode(nodes: readonly IndexNode[], id: string): IndexNode | null {
  for (const node of nodes) {
    if (node.id === id) return node
    const found = findNode(node.children, id)
    if (found !== null) return found
  }
  return null
}

/* ---------- hook ---------- */

export interface IndexTreeApi {
  readonly nodes: readonly IndexNode[]
  rename: (id: string, name: string) => void
  addGroup: (parentId: string) => void
  addFile: (parentId: string | null, name: string, type: string, sessionId?: string) => string
  moveInstance: (base: string, targetGroupId: string | null) => void
  move: (id: string, targetParentId: string | null) => void
  remove: (id: string) => void
}

/** 节点所在的父组 id（顶层返回 null，找不到返回 undefined）。 */
export function findParentId(nodes: readonly IndexNode[], id: string, parent: string | null = null): string | null | undefined {
  for (const node of nodes) {
    if (node.id === id) return parent
    const found = findParentId(node.children, id, node.id)
    if (found !== undefined) return found
  }
  return undefined
}

export function useIndexTree(): IndexTreeApi {
  const [nodes, setNodes] = useState<IndexNode[]>(() => loadIndexTree())

  useEffect(() => {
    saveIndexTree(nodes)
  }, [nodes])

  const rename = useCallback((id: string, name: string) => {
    const trimmed = name.trim()
    if (trimmed === '') return
    setNodes(prev => mapTree(prev, node => (node.id === id ? { ...node, name: trimmed } : node)))
  }, [])

  const addGroup = useCallback((parentId: string) => {
    setNodes(prev => insertInto(prev, parentId, { id: uid(), name: '新建组', kind: 'group', children: [] }))
  }, [])

  const addFile = useCallback((parentId: string | null, name: string, type: string, sessionId?: string): string => {
    const id = uid()
    setNodes(prev => insertInto(prev, parentId, { id, name, kind: 'file', type, ...(sessionId === undefined ? {} : { sessionId }), children: [] }))
    return id
  }, [])

  const move = useCallback((id: string, targetParentId: string | null) => {
    setNodes(prev => moveNode(prev, id, targetParentId))
  }, [])

  const remove = useCallback((id: string) => {
    setNodes(prev => removeNode(prev, id))
  }, [])

  const moveInstance = useCallback((base: string, targetGroupId: string | null) => {
    setNodes(prev => {
      const strip = (list: readonly IndexNode[]): IndexNode[] =>
        list.map(node => ({ ...node, instanceRefs: (node.instanceRefs ?? []).filter(item => item !== base), children: strip(node.children ?? []) }))
      const add = (list: readonly IndexNode[]): IndexNode[] =>
        list.map(node => node.id === targetGroupId
          ? { ...node, instanceRefs: [...(node.instanceRefs ?? []), base] }
          : { ...node, children: add(node.children ?? []) })
      const stripped = strip(prev)
      return targetGroupId === null ? stripped : add(stripped)
    })
  }, [])

  return { nodes, rename, addGroup, addFile, moveInstance, move, remove }
}
