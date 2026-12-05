/**
 * 极简会话日志（对齐 DSH 事件溯源的形状），带落盘与压缩遮蔽。
 *
 * - 事件 = { seq, type, data }，只追加，永不删除；
 * - 落盘：每追加一条写一行 JSONL；构造时若文件存在则重放恢复，seq 接续；
 * - 压缩：追加 `surface/replace` 事件遮蔽一段 seq，再追加摘要消息；日志本身不减行；
 * - `visible()` 给出模型可见的事件（排除被遮蔽的），`deriveMessages()` 只取 surface 事件。
 *
 * 接 DSH 时，本类整体换成 `ctx.session`，事件形状与订阅方式一致。
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import type { Message, ToolCall } from './loop.ts'
import { dirname } from 'node:path'

export interface JournalEvent {
  seq: number
  type: string
  data: Record<string, unknown>
}

export type JournalListener = (event: JournalEvent) => void

/** 会产生模型消息的事件类型（对齐 DSH 的 surface 事件）。 */
const SURFACE_TYPES = new Set(['system/message', 'developer/message', 'user/message', 'assistant/message', 'tool/result'])

export interface JournalOptions {
  /** JSONL 落盘路径；省略则只在内存 */
  file?: string
}

export function loadEvents(file: string): JournalEvent[] {
  const text = readFileSync(file, 'utf8')
  const lines = text.split('\n').filter(line => line.trim() !== '')
  const events: JournalEvent[] = []
  for (const [index, line] of lines.entries()) {
    let event: JournalEvent
    try {
      event = JSON.parse(line) as JournalEvent
    } catch {
      throw new Error(`会话日志第 ${index + 1} 行不是合法 JSON：${file}`)
    }
    // seq 必须严格递增：并发/外部写入导致的重复 seq 会让结束判定与压缩区间失效
    const previous = events.at(-1)
    if (previous !== undefined && event.seq !== previous.seq + 1) {
      throw new Error(`会话日志第 ${index + 1} 行 seq=${String(event.seq)}，期望 ${previous.seq + 1}：${file}`)
    }
    events.push(event)
  }
  return events
}

export class Journal {
  private readonly list: JournalEvent[] = []
  private readonly listeners = new Set<JournalListener>()
  private readonly file?: string

  constructor(options: JournalOptions = {}) {
    this.file = options.file
    if (this.file !== undefined && existsSync(this.file)) {
      this.list.push(...loadEvents(this.file))
    }
  }

  /** 当前最后一条事件的 seq；空日志为 -1。 */
  get lastSeq(): number {
    return this.list.length === 0 ? -1 : this.list[this.list.length - 1]!.seq
  }

  append(type: string, data: Record<string, unknown>): JournalEvent {
    const event: JournalEvent = { seq: this.lastSeq + 1, type, data }
    if (this.file !== undefined) {
      // 先落盘：写失败就抛，内存不产生一条"重启后会消失"的事件
      mkdirSync(dirname(this.file), { recursive: true })
      appendFileSync(this.file, `${JSON.stringify(event)}\n`)
    }
    this.list.push(event)
    for (const listener of this.listeners) listener(event)
    return event
  }

  all(): readonly JournalEvent[] {
    return this.list
  }

  ofType(type: string): readonly JournalEvent[] {
    return this.list.filter(event => event.type === type)
  }

  /** 被 `surface/replace` 遮蔽的 seq 集合（clamp 到当前末尾，区间合并后再展开）。 */
  maskedSeqs(): ReadonlySet<number> {
    const lastSeq = this.lastSeq
    const ranges: Array<[number, number]> = []
    for (const event of this.list) {
      if (event.type !== 'surface/replace') continue
      const start = event.data.startSeq
      const end = event.data.endSeq
      if (typeof start !== 'number' || typeof end !== 'number') continue
      const clamped: [number, number] = [Math.max(0, start), Math.min(end, lastSeq)]
      if (clamped[0] <= clamped[1]) ranges.push(clamped)
    }
    ranges.sort((a, b) => a[0] - b[0])
    const masked = new Set<number>()
    let current: [number, number] | undefined
    for (const range of ranges) {
      if (current === undefined) {
        current = [range[0], range[1]]
        continue
      }
      if (range[0] <= current[1] + 1) {
        current[1] = Math.max(current[1], range[1])
      } else {
        for (let seq = current[0]; seq <= current[1]; seq++) masked.add(seq)
        current = [range[0], range[1]]
      }
    }
    if (current !== undefined) {
      for (let seq = current[0]; seq <= current[1]; seq++) masked.add(seq)
    }
    return masked
  }

  /** 模型可见的事件：排除被遮蔽的与 replace 指令本身。 */
  visible(): readonly JournalEvent[] {
    const masked = this.maskedSeqs()
    return this.list.filter(event => event.type !== 'surface/replace' && !masked.has(event.seq))
  }

  /** 模型可见的事件序列（surface 事件）。 */
  deriveMessages(): readonly JournalEvent[] {
    return this.visible().filter(event => SURFACE_TYPES.has(event.type))
  }

  /**
   * 重建能直接发给模型的对话：tool/call 先挂到 assistant.toolCalls 上，tool/result 再用 callId 回应。
   * 只在 deriveMessages 上做消息组装会丢前置调用（tool 消息没有对应的 assistant.tool_calls，接口会 400）。
   */
  deriveMessageList(): Message[] {
    const messages: Message[] = []
    let pending: ToolCall[] = []
    const flush = (): void => {
      if (pending.length === 0) return
      messages.push({ role: 'assistant', content: '', toolCalls: pending })
      pending = []
    }
    for (const event of this.visible()) {
      switch (event.type) {
        case 'system/message':
        case 'developer/message':
        case 'user/message':
        case 'assistant/message':
          messages.push({
            role: event.type === 'system/message' ? 'system'
              : event.type === 'developer/message' ? 'developer'
                : event.type === 'user/message' ? 'user'
                  : 'assistant',
            content: String(event.data.content ?? ''),
          })
          break
        case 'tool/call': {
          let args: unknown = {}
          try {
            args = typeof event.data.arguments === 'string' ? JSON.parse(event.data.arguments) : {}
          } catch {
            args = {}
          }
          pending.push({
            id: String(event.data.callId ?? ''),
            name: String(event.data.name ?? ''),
            arguments: args,
          })
          break
        }
        case 'tool/result':
          flush()
          messages.push({
            role: 'tool',
            content: String(event.data.content ?? ''),
            toolCallId: String(event.data.callId ?? ''),
            toolName: String(event.data.name ?? ''),
          })
          break
        default:
          break
      }
    }
    flush()
    return messages
  }

  subscribe(listener: JournalListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}
