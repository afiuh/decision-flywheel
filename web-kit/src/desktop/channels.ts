/**
 * 前端通道通用层：订阅后端信息出口（10 / 10-1 的信封）。
 *
 * 信封：{ v, channel, seq, mode: 'snapshot' | 'append' | 'set', data }
 * - snapshot：连接时先给一次（append 类给数组，set 类给整体）
 * - append：追加一条
 * - set：整体替换
 * 未知 channel / 未知 mode 一律忽略；断线由 feed 自己负责重连。
 */

import { useEffect, useRef, useState } from 'react'

export type EnvelopeMode = 'snapshot' | 'append' | 'set' | 'delta'

export interface Envelope {
  readonly v: 1
  readonly channel: string
  readonly seq: number
  readonly mode: EnvelopeMode
  readonly data: unknown
}

type Push = (envelope: Envelope) => void
export type Feed = (push: Push) => () => void

export interface ChannelState<T> {
  readonly items: readonly T[]
  readonly value: T | null
  readonly lastSeq: number
  /** feed 是否已连上（演示 feed 恒为 true） */
  readonly online: boolean
}

const EMPTY = { items: [], value: null, lastSeq: -1, online: true } as const

/** 流式增量帧的数据形状（part 区分正文 / 思考）。 */
interface DeltaData {
  readonly part: 'text' | 'reasoning'
  readonly text: string
  readonly at?: number
}

/** 带 streaming 标记的对话条目（delta 累积时用）。 */
interface StreamingItem {
  role?: unknown
  text?: unknown
  reasoning?: unknown
  streaming?: unknown
  [key: string]: unknown
}

function isAssistantStreaming(item: unknown): item is StreamingItem {
  return typeof item === 'object' && item !== null
    && (item as StreamingItem).role === 'assistant'
    && (item as StreamingItem).streaming === true
}

/** 订阅一个 channel；feed 决定数据从哪来（出口 SSE / 演示样本）。 */
export function useChannel<T>(channel: string, feed: Feed): ChannelState<T> {
  const [state, setState] = useState<ChannelState<T>>(EMPTY as unknown as ChannelState<T>)
  const feedRef = useRef(feed)
  feedRef.current = feed

  useEffect(() => {
    const push = (envelope: Envelope): void => {
      if (envelope.channel !== channel) return
      if (envelope.mode !== 'snapshot' && envelope.mode !== 'append' && envelope.mode !== 'set' && envelope.mode !== 'delta') return
      setState(prev => {
        if (envelope.mode === 'snapshot') {
          if (Array.isArray(envelope.data)) return { items: envelope.data as T[], value: null, lastSeq: envelope.seq, online: true }
          return { items: [], value: envelope.data as T, lastSeq: envelope.seq, online: true }
        }
        if (envelope.mode === 'append') {
          const items = [...prev.items]
          const last = items[items.length - 1]
          // 最终消息到达：若最后一条是流式累积的 assistant 条目，用它替换（不重复显示）
          if (isAssistantStreaming(last) && (envelope.data as StreamingItem).role === 'assistant') {
            items[items.length - 1] = envelope.data as T
          } else {
            items.push(envelope.data as T)
          }
          return { items, value: prev.value, lastSeq: envelope.seq, online: true }
        }
        if (envelope.mode === 'delta') {
          const delta = envelope.data as DeltaData
          if (typeof delta.text !== 'string' || delta.text === '') return prev
          const items = [...prev.items]
          const last = items[items.length - 1]
          if (isAssistantStreaming(last)) {
            const field = delta.part === 'text' ? 'text' : 'reasoning'
            const before = typeof last[field] === 'string' ? last[field] as string : ''
            items[items.length - 1] = { ...last, [field]: before + delta.text }
          } else {
            items.push({
              v: 1, role: 'assistant', kind: 'message',
              text: delta.part === 'text' ? delta.text : '',
              ...(delta.part === 'reasoning' ? { reasoning: delta.text } : {}),
              streaming: true, ts: Date.now(),
            } as unknown as T)
          }
          return { items, value: prev.value, lastSeq: envelope.seq, online: true }
        }
        return { items: prev.items, value: envelope.data as T, lastSeq: envelope.seq, online: true }
      })
    }
    return feedRef.current(push)
  }, [channel])

  return state
}

/**
 * 演示 feed：先给快照（前 3 条），再逐条 append。
 * 出口（10）实现后，换成一个 EventSource feed 即可，渲染器不变。
 */
export function mockFeed<T>(channel: string, items: readonly T[], delay = 350): Feed {
  return push => {
    let seq = 0
    push({ v: 1, channel, seq: seq++, mode: 'snapshot', data: items.slice(0, 3) })
    const timers: number[] = []
    for (const item of items.slice(3)) {
      const timer = window.setTimeout(() => {
        push({ v: 1, channel, seq: seq++, mode: 'append', data: item })
      }, delay * (timers.length + 1))
      timers.push(timer)
    }
    return () => { for (const timer of timers) window.clearTimeout(timer) }
  }
}

/**
 * 真实出口 feed：连数据管线的 SSE（GET /api/events）。
 * 帧 → 信封：set → snapshot、append → append、delta → delta。
 */
interface PoolEntry {
  readonly source: EventSource
  readonly subscribers: Set<Push>
  seq: number
}

/** 同一 URL 的连接池：多个订阅者共享一个 EventSource（避免超过浏览器同源连接上限）。 */
const ssePool = new Map<string, PoolEntry>()

async function fetchSnapshot(url: string, channel: string, push: Push): Promise<void> {
  try {
    const response = await fetch(url.replace('/api/events', '/api/snapshot'))
    const frame = (await response.json()) as { kind?: unknown; items?: unknown }
    if (frame.kind !== 'set') return
    push({ v: 1, channel, seq: 0, mode: 'snapshot', data: Array.isArray(frame.items) ? frame.items : [] })
  } catch {
    // 快照补拉失败忽略（等后续帧）
  }
}

export function sseFeed(url: string): Feed {
  const channel = (() => {
    try { return new URL(url).searchParams.get('channel') ?? '' } catch { return '' }
  })()

  return (push) => {
    let entry = ssePool.get(url)
    if (entry === undefined) {
      const subscribers = new Set<Push>()
      const created: PoolEntry = { source: new EventSource(url), subscribers, seq: 0 }
      const handle = (event: MessageEvent<string>): void => {
        try {
          const frame = JSON.parse(event.data) as Record<string, unknown>
          const frameChannel = String(frame.channel ?? '')
          if (frameChannel === '') return
          created.seq += 1
          const seq = created.seq
          const send = (envelope: Envelope): void => { for (const sub of subscribers) sub(envelope) }
          if (frame.kind === 'set') {
            send({ v: 1, channel: frameChannel, seq, mode: 'snapshot', data: Array.isArray(frame.items) ? frame.items : [] })
          } else if (frame.kind === 'append') {
            send({ v: 1, channel: frameChannel, seq, mode: 'append', data: frame.item })
          } else if (frame.kind === 'delta') {
            send({ v: 1, channel: frameChannel, seq, mode: 'delta', data: { part: frame.part, text: frame.text, at: frame.at } })
          }
        } catch {
          // 坏帧忽略（前端容错）
        }
      }
      created.source.addEventListener('snapshot', handle as EventListener)
      created.source.addEventListener('append', handle as EventListener)
      created.source.addEventListener('delta', handle as EventListener)
      // 服务端的「整体替换」帧也叫 set（新会话时清空聊天用），按 snapshot 处理
      created.source.addEventListener('set', handle as EventListener)
      ssePool.set(url, created)
      entry = created
    } else if (entry.subscribers.size > 0) {
      // 连接已有订阅者：新订阅者补一次快照（SSE 只在连接建立时发 snapshot）
      void fetchSnapshot(url, channel, push)
    }
    const target = entry
    target.subscribers.add(push)
    return () => {
      target.subscribers.delete(push)
      if (target.subscribers.size === 0) {
        target.source.close()
        ssePool.delete(url)
      }
    }
  }
}
