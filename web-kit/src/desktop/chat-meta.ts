/**
 * 对话的本地元数据（标题、是否已有消息、被放弃的空对话）。
 * - 命名走主流设计：新建时「新对话」，收到第一条用户消息后按它命名（截断）；
 * - 空对话（没有消息）在窗口关闭后不保留——记入 abandoned，列表里不再显示。
 */

import { useSyncExternalStore } from 'react'

const KEY = 'desk:chat-meta'
const KEY_ABANDONED = 'desk:chat-abandoned'
const TITLE_MAX = 18

/** 元数据 key：实例基址 + 会话 id（不同实例的 sessionId 可能重复）。 */
const keyOf = (base: string, sessionId: string): string => `${base}|${sessionId}`

export interface ChatMeta {
  readonly title?: string
  readonly hasMessages?: boolean
}

interface Snapshot {
  readonly metas: Record<string, ChatMeta>
  readonly abandoned: ReadonlySet<string>
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? 'null') as T | null
    return raw === null ? fallback : raw
  } catch {
    return fallback
  }
}

let metas: Record<string, ChatMeta> = loadJson(KEY, {})
let abandoned = new Set<string>(loadJson<string[]>(KEY_ABANDONED, []))

let snapshot: Snapshot = { metas: { ...metas }, abandoned: new Set(abandoned) }
const listeners = new Set<() => void>()

function refresh(): void {
  snapshot = { metas: { ...metas }, abandoned: new Set(abandoned) }
  for (const listener of listeners) listener()
}

function persist(): void {
  localStorage.setItem(KEY, JSON.stringify(metas))
  localStorage.setItem(KEY_ABANDONED, JSON.stringify([...abandoned]))
}

export function useChatMeta(): Snapshot {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => snapshot,
    () => snapshot,
  )
}

/** 收到某会话的第一条用户消息：按它命名（只做一次）。 */
export function recordFirstMessage(base: string, sessionId: string, text: string): void {
  const key = keyOf(base, sessionId)
  if (metas[key]?.hasMessages === true) return
  const trimmed = text.trim()
  if (trimmed === '') return
  const title = trimmed.length > TITLE_MAX ? `${trimmed.slice(0, TITLE_MAX)}…` : trimmed
  metas = { ...metas, [key]: { title, hasMessages: true } }
  persist()
  refresh()
}

/** 新建对话时先给一个名字（无消息），收到首条消息后会被覆盖。 */
export function ensureTitle(base: string, sessionId: string, title: string): void {
  const key = keyOf(base, sessionId)
  if (metas[key] !== undefined) return
  metas = { ...metas, [key]: { title, hasMessages: false } }
  persist()
  refresh()
}

/** 关闭没有消息的对话窗口：不再保留这个空对话。 */
export function abandonChat(base: string, sessionId: string): void {
  const key = keyOf(base, sessionId)
  if (metas[key]?.hasMessages === true) return
  abandoned.add(key)
  persist()
  refresh()
}

/** 某会话是否无消息（用于关闭时判断）。 */
export function isChatEmpty(base: string, sessionId: string): boolean {
  return metas[keyOf(base, sessionId)]?.hasMessages !== true
}
