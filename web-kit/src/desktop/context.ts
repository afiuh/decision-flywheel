/**
 * 共享工作上下文：四样选中状态。
 * 窗口通过 useWorkContext 订阅，任何一处改动，所有窗口同步（同一件事的两个面）。
 */

import { useSyncExternalStore } from 'react'

export interface WorkContext {
  /** 当前实例（meta-agent / sample / …） */
  readonly instanceId: string
  /** 当前决策网络节点 */
  readonly nodeId: string | null
  /** 当前层（解锁层） */
  readonly layer: 'read' | 'write' | 'general' | null
  /** 当前时间点（journal 事件 seq；null = 实时） */
  readonly atSeq: number | null
}

const INITIAL: WorkContext = { instanceId: 'meta-agent', nodeId: null, layer: null, atSeq: null }

let current: WorkContext = INITIAL
const listeners = new Set<() => void>()

export function getWorkContext(): WorkContext {
  return current
}

/** 合并更新；值相同的字段不触发通知（避免无谓重渲染）。 */
export function setWorkContext(patch: Partial<WorkContext>): void {
  const next = { ...current, ...patch }
  const changed = (Object.keys(patch) as (keyof WorkContext)[]).some(key => next[key] !== current[key])
  if (!changed) return
  current = next
  for (const listener of listeners) listener()
}

export function resetWorkContext(): void {
  current = INITIAL
  for (const listener of listeners) listener()
}

export function subscribeWorkContext(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** 订阅全量上下文。 */
export function useWorkContext(): WorkContext {
  return useSyncExternalStore(subscribeWorkContext, getWorkContext)
}

// 调试入口：控制台可读/可改共享状态
;(window as unknown as { __ctx?: unknown }).__ctx = { getWorkContext, setWorkContext, resetWorkContext }
