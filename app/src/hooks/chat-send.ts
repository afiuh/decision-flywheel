/**
 * 前端 hook 之二：对话输入（控制型）——只做「命令处理」。
 *
 * 前端文字 → 一条普通用户消息（与自动任务同一条 followup 路径），返回回执。
 * 不做传输、不管端口、不做乐观更新（前端等回执再更新 UI，纪律 4）。
 *
 * 命令：{ text: string } → { v: 1, ok: true, ack: { id, at } } 或 { v: 1, ok: false, error }
 * - 空文本 / 非字符串 → 拒绝（error 说明）；
 * - 超长（默认 10 万字符）→ 拒绝；
 * - followup 抛错 → ok:false + error（失败也回执，不留悬空）。
 */

import { createUserMessage } from '@deepseek-ai/dsh-llm'

/** 命令回执（控制型 hook 的输出）。 */
export interface ChatSendResult {
  v: 1
  ok: boolean
  ack?: { id: string; at: number }
  error?: string
}

export interface ChatSend {
  /** 处理一条控制命令；返回回执。 */
  command(body: unknown): ChatSendResult
}

export interface ChatSendOptions {
  /** 投递一条消息进会话（dsh agent.followup）。 */
  followup(message: unknown): void
  /** 时钟（单测注入）。 */
  now?: () => number
  /** 单条输入长度上限（默认 10 万字符）。 */
  maxChars?: number
}

export function createChatSend(options: ChatSendOptions): ChatSend {
  const now = options.now ?? (() => Date.now())
  const maxChars = options.maxChars ?? 100_000
  let seq = 0

  return {
    command(body: unknown): ChatSendResult {
      const text = (body as { text?: unknown } | null | undefined)?.text
      if (typeof text !== 'string' || text.trim() === '') {
        return { v: 1, ok: false, error: 'text 不能为空' }
      }
      if (text.length > maxChars) {
        return { v: 1, ok: false, error: `text 过长（${String(text.length)} > ${String(maxChars)}）` }
      }

      const at = now()
      const id = `send-${String(at)}-${String(++seq)}`
      try {
        options.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
      } catch (error) {
        return { v: 1, ok: false, error: String((error as Error)?.message ?? error) }
      }
      return { v: 1, ok: true, ack: { id, at } }
    },
  }
}
