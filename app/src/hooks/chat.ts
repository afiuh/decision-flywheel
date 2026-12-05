/**
 * 前端 hook 之一：模型对话（chat）——**只做抽取**。
 *
 * 输入：dsh 会话事件，或历史 message。
 * 输出：一条展示条目；抽不出（空正文、非对话事件）返回 null。
 *
 * 不做传输、不管端口、不做投递、不产生 id——同步、无 IO、无依赖，可单测。
 * 传输与投递归数据出口（10）；前端渲染归前端。
 *
 * 字段契约（v1，前端照此渲染）：
 *   { v: 1, role: 'user' | 'assistant' | 'tool', kind: 'message' | 'tool-call' | 'tool-result', text, reasoning?, callId?, ts }
 *   - reasoning：assistant 的思考内容（content 里 type:'reasoning' 的块），**不能丢**——前端要有折叠展示入口；
 *   - 思考模式下正文可能为空但 reasoning 有内容：返回条目（text 为空、reasoning 有值），不返回 null；
 *   - 工具事件用 kind 区分调用与结果，前端可折叠。
 *   - callId：工具条目的关联键（取自事件），前端用它把 tool-result 折进对应的 tool-call。
 *   - 流式增量：extractChatDelta(chunk) → { v:1, role:'assistant', kind:'delta', part:'text'|'reasoning', text, at }
 */

/** 一条对话展示条目（hook 的输出 / 前端的输入）。 */
export interface ChatItem {
  v: 1
  role: 'user' | 'assistant' | 'tool'
  kind: 'message' | 'tool-call' | 'tool-result' | 'error'
  text: string
  /** 思考内容（仅 assistant；前端提供折叠展示，不能隐藏丢弃）。 */
  reasoning?: string
  /** 工具条目的关联键（callId / toolCallId），前端用它把结果折进调用行。 */
  callId?: string
  ts: number
}

/** 流式增量帧（前端追加到当前 assistant 气泡）。 */
export interface ChatDelta {
  v: 1
  role: 'assistant'
  kind: 'delta'
  part: 'text' | 'reasoning'
  text: string
  at: number
}

/** 从 content（字符串或 Anthropic 风格内容块数组）里抽纯文本。 */
export function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map(part => {
      if (typeof part !== 'object' || part === null) return ''
      const block = part as { type?: unknown; text?: unknown }
      return block.type === 'text' ? String(block.text ?? '') : ''
    })
    .join('')
}

/** 从 content 里抽思考内容（`{ type: 'reasoning', text }` 块）。 */
export function reasoningOf(content: unknown): string {
  if (!Array.isArray(content)) return ''
  return content
    .map(part => {
      if (typeof part !== 'object' || part === null) return ''
      const block = part as { type?: unknown; text?: unknown }
      return block.type === 'reasoning' ? String(block.text ?? '') : ''
    })
    .filter(text => text.trim() !== '')
    .join('\n')
}

/** 抽历史消息（连接快照里用）。 */
export function extractChatMessage(message: { role?: unknown; content?: unknown }, ts: number = Date.now()): ChatItem | null {
  const role = message.role === 'user' ? 'user' : message.role === 'assistant' ? 'assistant' : 'tool'
  const text = textOf(message.content)
  const reasoning = role === 'assistant' ? reasoningOf(message.content) : ''
  if (text.trim() === '' && reasoning === '') return null
  return { v: 1, role, kind: 'message', text, ...(reasoning === '' ? {} : { reasoning }), ts }
}

/** 抽会话事件（实时 append 用）。 */
export function extractChatEvent(event: { type?: unknown; data?: unknown }, ts: number = Date.now()): ChatItem | null {
  const type = event?.type
  const data = (event?.data ?? {}) as Record<string, unknown>
  const message = (data.message ?? data) as Record<string, unknown>

  if (type === 'user/message') {
    const text = textOf(message.content ?? data.content)
    return text.trim() === '' ? null : { v: 1, role: 'user', kind: 'message', text, ts }
  }
  if (type === 'assistant/message') {
    const content = message.content ?? data.content
    const text = textOf(content)
    const reasoning = reasoningOf(content)
    // 思考内容不能丢：正文为空但 reasoning 有内容时也要出条目（text 为空），前端折叠展示
    if (text.trim() === '' && reasoning === '') return null
    return { v: 1, role: 'assistant', kind: 'message', text, ...(reasoning === '' ? {} : { reasoning }), ts }
  }
  if (type === 'tool/call') {
    const name = String(data.name ?? message.name ?? 'tool')
    const callId = String(data.callId ?? message.callId ?? '')
    return { v: 1, role: 'tool', kind: 'tool-call', text: `调用 ${name}`, ...(callId === '' ? {} : { callId }), ts }
  }
  if (type === 'tool/result') {
    const text = textOf(message.content ?? data.content).trim()
    const callId = String(message.toolCallId ?? data.callId ?? '')
    return { v: 1, role: 'tool', kind: 'tool-result', text: text === '' ? '（无输出）' : text.slice(0, 2000), ...(callId === '' ? {} : { callId }), ts }
  }
  if (type === 'turn/end') {
    // 模型调用失败：dsh 把错误记在 reason.kind === 'error'（LlmError 的 message/code）
    const reason = (data.reason ?? {}) as Record<string, unknown>
    if (reason.kind !== 'error') return null
    const error = (reason.error ?? {}) as Record<string, unknown>
    const message = String(error.message ?? error.code ?? '未知错误')
    return { v: 1, role: 'assistant', kind: 'error', text: `模型调用失败：${message}`, ts }
  }
  return null
}

/** 抽模型流式 chunk（text / reasoning 增量）；其他 chunk 返回 null。 */
export function extractChatDelta(chunk: { type?: unknown; text?: unknown }, at: number = Date.now()): ChatDelta | null {
  const type = chunk?.type
  const text = typeof chunk?.text === 'string' ? chunk.text : ''
  if (text === '') return null
  if (type === 'text-delta') return { v: 1, role: 'assistant', kind: 'delta', part: 'text', text, at }
  if (type === 'reasoning-delta') return { v: 1, role: 'assistant', kind: 'delta', part: 'reasoning', text, at }
  return null
}
