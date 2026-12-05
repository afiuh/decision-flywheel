/**
 * 窗口挂载点：模块在窗口的命名位置上声明自己的内容。
 *
 * - 三个固定位置：标题条右侧 / 内容区顶部 / 底部操作条
 * - 三种占位：fixed（唯一）、list（有序追加）、keyed（按键分派）
 * - 注册即认领：同一点上的冲突（fixed 重复、keyed 同 key、list 同 id）保留第一个，
 *   第二个记 console.error 并返回 no-op disposer —— 不炸页面，但不会渲染
 * - 每次注册返回 disposer；窗口关闭时 clearMounts 统一清理
 */

import type { ReactNode } from 'react'
import type { WindowState } from './state.ts'

export type MountPoint = 'header.trailing' | 'body.top' | 'footer'
export type MountKind = 'fixed' | 'list' | 'keyed'

export interface MountContext {
  readonly win: WindowState
  readonly focused: boolean
}

export interface MountSpec {
  readonly point: MountPoint
  readonly kind: MountKind
  readonly id: string
  /** keyed 时的分派键 */
  readonly key?: string
  readonly order?: number
  readonly render: (ctx: MountContext) => ReactNode
}

const registry = new Map<string, MountSpec[]>()
let version = 0
const listeners = new Set<() => void>()

function emit(): void {
  version += 1
  for (const listener of listeners) listener()
}

function slotKey(winId: string, point: MountPoint): string {
  return `${winId}\u0000${point}`
}

/** 订阅注册表变化（MountPointView 用）。 */
export function subscribeMounts(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** 当前注册表版本（useSyncExternalStore 的快照）。 */
export function mountsVersion(): number {
  return version
}

function conflict(items: readonly MountSpec[], spec: MountSpec): string | null {
  if (spec.kind === 'fixed' && items.some(item => item.kind === 'fixed')) {
    return `${spec.point} 已有 fixed 注册（${items.find(item => item.kind === 'fixed')?.id ?? '?'}）`
  }
  if (spec.kind === 'keyed' && items.some(item => item.kind === 'keyed' && item.key === spec.key)) {
    return `${spec.point} 的 keyed「${spec.key ?? ''}」已被占用`
  }
  if (items.some(item => item.id === spec.id)) {
    return `${spec.point} 已有同 id 注册（${spec.id}）`
  }
  return null
}

/**
 * 在某个窗口的某个点上注册内容。
 * @returns 取消注册（窗口关闭时可用 clearMounts 统一清理）
 */
export function registerMount(winId: string, spec: MountSpec): () => void {
  const key = slotKey(winId, spec.point)
  const items = registry.get(key) ?? []
  const reason = conflict(items, spec)
  if (reason !== null) {
    console.error(`[mounts] 注册被拒绝：${reason}`)
    return () => {}
  }
  registry.set(key, [...items, spec])
  emit()
  return () => {
    const current = registry.get(key)
    if (current === undefined) return
    const next = current.filter(item => item !== spec)
    if (next.length === 0) registry.delete(key)
    else registry.set(key, next)
    emit()
  }
}

/** 某窗口某点上已注册的内容，按 order 升序、同级按注册顺序。 */
export function mountsFor(winId: string, point: MountPoint): readonly MountSpec[] {
  return [...(registry.get(slotKey(winId, point)) ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

/** 窗口关闭时清理它的全部挂载。 */
export function clearMounts(winId: string): void {
  let changed = false
  for (const key of [...registry.keys()]) {
    if (key.startsWith(`${winId}\u0000`)) {
      registry.delete(key)
      changed = true
    }
  }
  if (changed) emit()
}

// 调试入口：控制台可看/可试注册
;(window as unknown as { __mounts?: unknown }).__mounts = { registerMount, mountsFor, clearMounts }
