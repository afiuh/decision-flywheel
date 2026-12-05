/**
 * chat 模块的数据源（真实出口）：
 * - chatFeed：连数据管线的 SSE（GET /api/events），快照 / append / delta 三种帧；
 * - sendChat：POST /api/command（等回执再清输入框，不做乐观更新）。
 *
 * 契约与后端一致：条目 { v, role, kind, text, reasoning?, callId?, ts }；
 * 流式增量 { kind:'delta', part:'text'|'reasoning', text } 由 channels 层累积成 streaming 条目。
 */

import { sseFeed, type Feed } from './channels.ts'

export const CHAT_CHANNEL = 'chat.messages'

/** 对话状态通道（新建/终止、idle/running）。 */
export const SESSION_CHANNEL = 'session'

/** 会话列表通道（每个对话一项）。 */
export const SESSIONS_CHANNEL = 'sessions'

/** 数据出口地址（可用 VITE_OUTLET_URL 覆盖）。 */
const OUTLET: string = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_OUTLET_URL ?? 'http://127.0.0.1:7350'

/** 对话条目契约 v1.1（与 app/src/hooks/chat.ts 的 ChatItem 一致；`streaming` 为前端本地标记）。 */
export interface ChatItem {
  readonly v: 1
  readonly role: 'user' | 'assistant' | 'tool'
  readonly kind: 'message' | 'tool-call' | 'tool-result' | 'error'
  readonly text: string
  readonly reasoning?: string
  readonly callId?: string
  readonly streaming?: boolean
  readonly ts: number
}

/** 订阅数据管线的 SSE；订阅时先收到 snapshot。 */
export const chatFeed: Feed = sseFeed(`${OUTLET}/api/events?channel=${encodeURIComponent(CHAT_CHANNEL)}`)

/** 某会话的通道名：有 sessionId 用 `chat.<id>`，否则回退活跃会话的兼容通道。 */
export function chatChannelOf(sessionId?: string): string {
  return sessionId === undefined ? CHAT_CHANNEL : `chat.${sessionId}`
}

/** 某会话的 chat 订阅源（默认出口 = 环境变量或 7350）。 */
export function chatFeedFor(sessionId?: string): Feed {
  return chatFeedAt(OUTLET, sessionId)
}

/** 按实例基址订阅某会话（多实例：每个对话绑定自己的实例）。 */
export function chatFeedAt(base: string, sessionId?: string): Feed {
  return sseFeed(`${base}/api/events?channel=${encodeURIComponent(chatChannelOf(sessionId))}`)
}

/** 按实例基址订阅会话列表。 */
export function sessionsFeedAt(base: string): Feed {
  return sseFeed(`${base}/api/events?channel=${encodeURIComponent(SESSIONS_CHANNEL)}`)
}

/** 按实例基址订阅会话状态。 */
export function sessionFeedAt(base: string): Feed {
  return sseFeed(`${base}/api/events?channel=${encodeURIComponent(SESSION_CHANNEL)}`)
}

/** 对话状态流（快照 + turn 状态变化）。 */
export const sessionFeed: Feed = sseFeed(`${OUTLET}/api/events?channel=${encodeURIComponent(SESSION_CHANNEL)}`)

/** 会话列表流。 */
export interface SessionInfo {
  readonly id: string
  readonly createdAt: number
  readonly status: 'running' | 'idle'
  readonly active: boolean
}

export const sessionsFeed: Feed = sseFeed(`${OUTLET}/api/events?channel=${encodeURIComponent(SESSIONS_CHANNEL)}`)

export interface SessionState {
  readonly v: 1
  readonly sessionId: string
  readonly status: 'idle' | 'running'
  readonly turn: number
  readonly at: number
}

export interface SessionCommandResult {
  readonly v: 1
  readonly ok: boolean
  readonly sessionId?: string
  readonly error?: string
}

async function sessionCommandAt(base: string, body: unknown): Promise<SessionCommandResult> {
  try {
    const response = await fetch(`${base}/api/command?channel=${encodeURIComponent(SESSION_CHANNEL)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return (await response.json()) as SessionCommandResult
  } catch (error) {
    return { v: 1, ok: false, error: `连不上后端（${String(error)}）` }
  }
}

/** 新建对话（切活跃会话；后端会清空 chat 列表）。 */
export function newSession(): Promise<SessionCommandResult> {
  return newSessionAt(OUTLET)
}

/** 在指定实例上新建对话。 */
export function newSessionAt(base: string): Promise<SessionCommandResult> {
  return sessionCommandAt(base, { action: 'new' })
}

/** 终止当前轮（会话保留，可继续聊）。 */
export function cancelSession(): Promise<SessionCommandResult> {
  return cancelSessionAt(OUTLET)
}

/** 在指定实例上终止当前轮。 */
export function cancelSessionAt(base: string): Promise<SessionCommandResult> {
  return sessionCommandAt(base, { action: 'cancel' })
}

/** 控制回执（与后端 chat-send 契约一致）。 */
export interface ChatCommandResult {
  readonly v: 1
  readonly ok: boolean
  readonly error?: string
  readonly ack?: { readonly id: string; readonly at: number }
}

/**
 * 控制型 hook：POST /api/command。
 * 纪律：等回执再清输入框；消息经 chat.messages 的 append 回来，前端不自己塞列表。
 */
export async function sendChat(text: string, sessionId?: string): Promise<ChatCommandResult> {
  return sendChatAt(OUTLET, text, sessionId)
}

/** 按实例基址发送消息（对话窗口绑定哪个实例就发到哪个实例）。 */
export async function sendChatAt(base: string, text: string, sessionId?: string): Promise<ChatCommandResult> {
  const trimmed = text.trim()
  if (trimmed === '') return { v: 1, ok: false, error: 'text 不能为空' }
  if (trimmed.length > 100_000) return { v: 1, ok: false, error: 'text 过长（>100000）' }
  try {
    const response = await fetch(`${base}/api/command?channel=${encodeURIComponent(chatChannelOf(sessionId))}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: trimmed }),
    })
    const data = (await response.json()) as ChatCommandResult
    return data
  } catch (error) {
    return { v: 1, ok: false, error: `连不上后端（${String(error)}）` }
  }
}
