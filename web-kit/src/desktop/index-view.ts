/**
 * 索引视图层：把「索引树（纯结构）」与「运行数据（实例/会话/元数据）」组合成纯视图行。
 * Sidebar 只渲染这些行、发事件，不再直接读取运行数据。
 *
 * 分层：
 *   索引树（结构，持久化）      ─┐
 *   运行数据（instances/sessions）─┤→ buildIndexView（纯函数）→ ViewRow[] → Sidebar 渲染
 *   chat-meta（标题/放弃）       ─┘
 */

import type { IndexNode } from './index-store.ts'
import type { InstanceEntry } from './instances-channel.ts'
import type { SessionInfo } from './chat-channel.ts'
import type { ChatMeta } from './chat-meta.ts'

export interface RuntimeData {
  readonly instances: readonly InstanceEntry[]
  readonly sessionsByInstance: Record<string, readonly SessionInfo[]>
  readonly chatMeta: { readonly metas: Record<string, ChatMeta>; readonly abandoned: ReadonlySet<string> }
}

interface RowBase {
  readonly key: string
  readonly depth: number
  readonly label: string
}

export interface GroupRow extends RowBase {
  readonly kind: 'group'
  readonly nodeId: string
  readonly closed: boolean
  readonly dynamic: boolean
  readonly empty: boolean
}

export interface FileRow extends RowBase {
  readonly kind: 'file'
  readonly nodeId: string
  readonly nodeType?: string
}

export interface InstanceRow extends RowBase {
  readonly kind: 'instance'
  readonly base: string
  readonly online: boolean
  readonly closed: boolean
  readonly port: number
}

export interface SessionRow extends RowBase {
  readonly kind: 'session'
  readonly base: string
  readonly sessionId: string
  readonly active: boolean
}

export type ViewRow = GroupRow | FileRow | InstanceRow | SessionRow

const fmtTime = (at: number): string => {
  const date = new Date(at)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function buildIndexView(
  tree: readonly IndexNode[],
  topId: string | null,
  closed: ReadonlySet<string>,
  runtime: RuntimeData,
): ViewRow[] {
  const rows: ViewRow[] = []
  const top = topId === null ? undefined : tree.find(node => node.id === topId)
  if (top === undefined) return rows

  // 被显式挂到某组下的实例基址（dynamic 区不再重复渲染它们）
  const pinnedRefs = new Set<string>()
  const collectRefs = (list: readonly IndexNode[]): void => {
    for (const node of list) {
      for (const ref of node.instanceRefs ?? []) pinnedRefs.add(ref)
      collectRefs(node.children ?? [])
    }
  }
  collectRefs(tree)

  const walk = (node: IndexNode, depth: number): void => {
    const groupKey = `g:${node.id}`
    const isClosed = closed.has(groupKey)
    if (node.kind === 'group') {
      rows.push({ kind: 'group', key: `g:${node.id}`, nodeId: node.id, depth, label: node.name, closed: isClosed, dynamic: node.dynamic === 'instances', empty: node.children.length === 0 })
      if (isClosed) return
      for (const child of node.children) walk(child, depth + 1)
      for (const ref of node.instanceRefs ?? []) renderInstance(ref, depth + 1)
      if (node.dynamic === 'instances') renderInstances(depth + 1, pinnedRefs)
      return
    }
    rows.push({ kind: 'file', key: `f:${node.id}`, nodeId: node.id, depth, label: node.name, nodeType: node.type })
  }

  const renderInstance = (base: string, depth: number): void => {
    const instances = runtime.instances.filter(instance => `http://127.0.0.1:${String(instance.port)}` === base)
    const first = instances[0]
    if (first === undefined) return
    const online = instances.some(instance => instance.status === 'running' || instance.status === 'online')
    const key = `inst:${base}`
    const isClosed = closed.has(key)
    const sessions = runtime.sessionsByInstance[base] ?? []
    const label = instances.length > 1 ? `${first.name} +${String(instances.length - 1)}` : first.name
    rows.push({ kind: 'instance', key, base, depth, label, online, closed: isClosed, port: first.port })
    if (isClosed) return
    for (const session of sessions) {
      const meta = runtime.chatMeta.metas[`${base}|${session.id}`]
      if (runtime.chatMeta.abandoned.has(`${base}|${session.id}`)) continue
      if (meta?.hasMessages !== true && !session.active) continue
      rows.push({ kind: 'session', key: `${base}:${session.id}`, base, sessionId: session.id, depth: depth + 1, label: meta?.title ?? fmtTime(session.createdAt), active: session.active })
    }
  }

  const renderInstances = (depth: number, pinned: ReadonlySet<string>): void => {
    // 同一端口可能登记了多个实例名（注册表问题）：按端口合并成一行，会话只挂一次
    const byBase = new Map<string, typeof runtime.instances>()
    for (const instance of runtime.instances) {
      const base = `http://127.0.0.1:${String(instance.port)}`
      const list = byBase.get(base) ?? []
      byBase.set(base, [...list, instance])
    }

    for (const [base, group] of byBase) {
      const first = group[0]
      if (first === undefined) continue
      if (pinned.has(base)) continue
      const online = group.some(instance => instance.status === 'running' || instance.status === 'online')
      const key = `inst:${base}`
      const isClosed = closed.has(key)
      const sessions = runtime.sessionsByInstance[base] ?? []
      const label = group.length > 1 ? `${first.name} +${String(group.length - 1)}` : first.name
      rows.push({ kind: 'instance', key, base, depth, label, online, closed: isClosed, port: first.port })
      if (isClosed) continue
      for (const session of sessions) {
        const meta = runtime.chatMeta.metas[`${base}|${session.id}`]
        if (runtime.chatMeta.abandoned.has(`${base}|${session.id}`)) continue
        if (meta?.hasMessages !== true && !session.active) continue
        rows.push({
          kind: 'session',
          key: `${base}:${session.id}`,
          base,
          sessionId: session.id,
          depth: depth + 1,
          label: meta?.title ?? fmtTime(session.createdAt),
          active: session.active,
        })
      }
    }
  }

  for (const child of top.children) walk(child, 0)
  return rows
}
