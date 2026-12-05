/**
 * 空白循环素体（blank loop skeleton）。
 *
 * 只做四步：模型调用 → 工具执行 → 结果追加 → 再调用。
 * 没有 system 内容、没有工具集、没有状态、没有解锁、没有提示词——那些是后面接进来的东西。
 * 模型与工具都是注入的：换成真实模型 / dsh agent-loop / 工具集时，只换注入，不改循环。
 *
 * 对前缀契约（02）的最小承诺：
 * - messages 只追加，绝不回改历史；
 * - 每一步请求的 system 与 tools 不变（指纹可验证）；
 * - 运行时状态（解锁、进度）将来只能走尾部追加，不进 system/tools。
 */

import { createHash } from 'node:crypto'
import type { Journal } from './journal.ts'

export type Role = 'system' | 'user' | 'assistant' | 'tool'

export interface Message {
  role: Role
  content: string
  /** assistant 消息携带的工具调用（真实 API 要求 tool 消息回应它们） */
  toolCalls?: readonly ToolCall[]
  /** 思考模式下的思维链；带 tools 的请求必须在后续轮次回传 */
  reasoningContent?: string
  /** 工具结果消息回指它对应的调用 */
  toolCallId?: string
  toolName?: string
}

export interface ToolSchema {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export interface ToolCall {
  id: string
  name: string
  arguments: unknown
}

export interface Tool {
  schema: ToolSchema
  /** 是否会改变外部现实（改文件等）——解锁状态机据此回到决策网络层 */
  mutates?: boolean
  run(args: unknown, ctx: {
    step: number
    sessionId?: string
    /** 实例目录：工具需要读写实例内资源时用（如写节点到实例网络库） */
    instanceDir?: string
    /** 可写根（沙箱范围，来自生成物 sandbox.json）；业务写工具只允许落在这里面 */
    writableRoots?: readonly string[]
    signal?: AbortSignal
  }): Promise<string>
}

export interface ModelReply {
  content?: string
  toolCalls?: readonly ToolCall[]
  reasoningContent?: string
}

export interface ModelRequest {
  system: string
  tools: readonly ToolSchema[]
  messages: readonly Message[]
  step: number
}

export type Model = (request: ModelRequest) => Promise<ModelReply>

export interface LoopOptions {
  model: Model
  tools?: readonly Tool[]
  system?: string
  maxSteps?: number
  /** 单个工具的最长执行时间（毫秒）；超时补一条失败结果并继续，避免整轮挂起 */
  toolTimeoutMs?: number
  onStep?: (step: number, request: ModelRequest) => void
  /** 调用工具前判定：拒绝时把理由作为 tool 结果追加（尾部），不中断循环 */
  beforeToolCall?: (call: ToolCall) => { allow: boolean; reason?: string }
  /** 会话标识：工具侧状态（读法进度等）按会话隔离 */
  sessionId?: string
  /** 工具调用结束后回调（供解锁状态机喂事件） */
  afterToolCall?: (call: ToolCall, result: { ok: boolean; mutates?: boolean; content: string }) => void
  /** 会话日志：每次模型/工具动作追加事件（对齐 DSH session 事件溯源） */
  journal?: Journal
  /** 实例目录（透传给工具） */
  instanceDir?: string
  /** 结束判定：模型想收尾（不再调工具）时询问；不放行就追加一条尾部提示并继续 */
  beforeFinish?: () => { allow: boolean; hint?: string }
}

export interface LoopResult {
  messages: Message[]
  steps: number
  reason: 'done' | 'max-steps' | 'stopped-by-finish' | 'error'
  error?: unknown
  /** 撞上限时被结束判定拦下的理由（reason='stopped-by-finish' 时给出）。 */
  hint?: string
}

function isInvalidArguments(args: unknown): boolean {
  return typeof args === 'object' && args !== null && (args as { __aihInvalidArguments?: unknown }).__aihInvalidArguments === true
}

/** 素体里 system 为空——内容由后续的生成器/提示词方案填。 */
export const EMPTY_SYSTEM = ''

/** 素体里工具集为空——工具由后续的工具集插件填。 */
export const EMPTY_TOOLS: readonly Tool[] = []

/** 前缀指纹：system + tools 的稳定摘要，用来证明「每步不变」。 */
export function prefixFingerprint(system: string, tools: readonly ToolSchema[]): string {
  const canonical = JSON.stringify({ system, tools: tools.map(tool => tool.schema ?? tool) })
  return createHash('sha256').update(canonical).digest('hex').slice(0, 16)
}

export class Loop {
  private readonly model: Model
  private readonly tools: readonly Tool[]
  private readonly system: string
  private readonly maxSteps: number
  private readonly toolTimeoutMs: number
  private readonly onStep?: LoopOptions['onStep']
  private readonly beforeToolCall?: LoopOptions['beforeToolCall']
  private readonly sessionId: string
  private readonly afterToolCall?: LoopOptions['afterToolCall']
  private readonly journal?: Journal
  private readonly instanceDir?: string
  private readonly beforeFinish?: LoopOptions['beforeFinish']

  constructor(options: LoopOptions) {
    this.model = options.model
    this.tools = options.tools ?? EMPTY_TOOLS
    this.system = options.system ?? EMPTY_SYSTEM
    this.maxSteps = options.maxSteps ?? 8
    if (!Number.isInteger(this.maxSteps) || this.maxSteps < 1) {
      throw new Error(`maxSteps 必须是 >=1 的整数，收到 ${String(this.maxSteps)}`)
    }
    this.toolTimeoutMs = options.toolTimeoutMs ?? 120_000
    if (!Number.isInteger(this.toolTimeoutMs) || this.toolTimeoutMs < 1) {
      throw new Error(`toolTimeoutMs 必须是 >=1 的整数，收到 ${String(this.toolTimeoutMs)}`)
    }
    this.onStep = options.onStep
    this.beforeToolCall = options.beforeToolCall
    this.sessionId = options.sessionId ?? 'default'
    this.afterToolCall = options.afterToolCall
    this.journal = options.journal
    this.instanceDir = options.instanceDir
    this.beforeFinish = options.beforeFinish
  }

  /** 写日志；失败降级为告警（日志是观测面，不是正确性依赖）。 */
  private record(type: string, data: Record<string, unknown>): void {
    if (this.journal === undefined) return
    // 日志脱敏/截断：工具参数与结果可能是整份文件；messages 不受影响，只截日志
    const safe: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(data)) {
      safe[key] = typeof value === 'string' && value.length > 4000
        ? `${value.slice(0, 4000)}…（日志截断，原 ${value.length} 字符）`
        : value
    }
    try {
      this.journal.append(type, safe)
    } catch (error) {
      console.warn('[loop] journal 写入失败（已降级）：', (error as Error).message)
    }
  }

  /** 工具名 → 工具 */
  private toolByName(name: string): Tool | undefined {
    return this.tools.find(tool => tool.schema.name === name)
  }

  /**
   * 跑一轮：输入一条用户消息，循环到模型不再调工具、或撞上步数上限。
   * messages 只追加；每一步发出的 system/tools 与前一步相同。
   */
  async run(input: string): Promise<LoopResult> {
    const messages: Message[] = [{ role: 'user', content: input }]
    this.record('user/message', { role: 'user', content: input })
    const schemas = this.tools.map(tool => tool.schema)
    let steps = 0

    for (let step = 1; step <= this.maxSteps; step++) {
      steps = step
      const request: ModelRequest = { system: this.system, tools: schemas, messages: [...messages], step }
      try {
        // 只给只读快照：钩子不能改到真正发给模型的 system / tools / messages
        this.onStep?.(step, structuredClone(request) as ModelRequest)
      } catch (error) {
        return { messages, steps, reason: 'error', error }
      }

      // 超时 / 5xx 在同一步内重试一次（不增加步数）；4xx/网络错误不重试
      let reply: ModelReply | undefined
      let modelError: unknown
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          reply = await this.model(request)
          modelError = undefined
          break
        } catch (error) {
          modelError = error
          const kind = (error as { kind?: string }).kind
          if (attempt === 2 || (kind !== 'timeout' && kind !== 'http-5xx')) break
        }
      }
      if (reply === undefined) return { messages, steps, reason: 'error', error: modelError }

      const calls = reply.toolCalls ?? []
      // assistant 消息（含 tool_calls）必须入库：真实 API 要求 tool 结果回应某条 assistant.tool_calls
      if ((reply.content !== undefined && reply.content !== '') || calls.length > 0) {
        messages.push({
          role: 'assistant',
          content: reply.content ?? '',
          ...calls.length > 0 ? { toolCalls: calls } : {},
          ...reply.reasoningContent !== undefined ? { reasoningContent: reply.reasoningContent } : {},
        })
        if (reply.content !== undefined && reply.content !== '') {
          this.record('assistant/message', { content: reply.content })
        }
        if (calls.length > 0) {
          this.record('assistant/tool_calls', { calls: calls.map(call => call.name) })
        }
      }

      if (calls.length === 0) {
        let verdict: { allow: boolean; hint?: string } = { allow: true }
        try {
          verdict = this.beforeFinish?.() ?? { allow: true }
        } catch (error) {
          return { messages, steps, reason: 'error', error }
        }
        if (!verdict.allow) {
          const hint = `继续：${verdict.hint ?? '先回到决策网络层完成动作'}`
          messages.push({ role: 'user', content: hint })
          this.record('user/message', { role: 'user', content: hint, steer: 'finish-guard' })
          continue
        }
        return { messages, steps, reason: 'done' }
      }

      const truncated = reply.truncated === true
      for (const call of calls) {
        this.record('tool/call', {
          step,
          callId: call.id,
          name: call.name,
          arguments: JSON.stringify(call.arguments ?? {}),
        })
        let decision: { allow: boolean; reason?: string } | undefined
        try {
          decision = this.beforeToolCall?.(call)
        } catch (error) {
          return { messages, steps, reason: 'error', error }
        }
        const tool = this.toolByName(call.name)
        // 工具不存在也是一条 tool 结果，不中断循环——错误本身就是尾部消息。
        let ok = true
        let content: string
        if (decision !== undefined && !decision.allow) {
          ok = false
          content = `Error: ${decision.reason ?? '调用被拒绝'}`
        } else if (truncated) {
          ok = false
          content = `Error: 模型响应被截断（finish_reason=length），工具 ${call.name} 的参数可能不完整，未执行；请重新调用并给出完整参数`
        } else if (isInvalidArguments(call.arguments)) {
          ok = false
          content = `Error: 工具 ${call.name} 的参数不是合法 JSON，未执行：${String((call.arguments as { raw?: unknown }).raw).slice(0, 200)}`
        } else if (tool === undefined) {
          ok = false
          content = `Error: unknown tool ${call.name}`
        } else {
          // 单工具超时：模型有超时、工具原来没有，一个不返回的工具会让整轮永久挂起
          const controller = new AbortController()
          const timer = setTimeout(() => controller.abort(), this.toolTimeoutMs)
          const timeout = new Promise<never>((_resolve, reject) => {
            controller.signal.addEventListener(
              'abort',
              () => reject(new Error(`工具 ${call.name} 超时（${this.toolTimeoutMs}ms）`)),
              { once: true },
            )
          })
          try {
            content = await Promise.race([
              tool.run(call.arguments, {
                step,
                sessionId: this.sessionId,
                ...this.instanceDir === undefined ? {} : { instanceDir: this.instanceDir },
                signal: controller.signal,
              }),
              timeout,
            ])
          } catch (error) {
            ok = false
            content = `Error: ${(error as Error).message}`
          } finally {
            clearTimeout(timer)
          }
          // 工具必须回字符串：对象/undefined 会让 tool 消息缺 content，下一轮被接口 400
          content = typeof content === 'string' ? content : JSON.stringify(content ?? '')
        }
        messages.push({ role: 'tool', content, toolCallId: call.id, toolName: call.name })
        this.record('tool/result', {
          step,
          callId: call.id,
          name: call.name,
          ok,
          mutates: tool?.mutates ?? false,
          content,
        })
        try {
          this.afterToolCall?.(call, { ok, mutates: tool?.mutates, content })
        } catch (error) {
          console.warn('[loop] afterToolCall 抛错（已忽略）：', (error as Error).message)
        }
      }
    }

    // 撞上限也要走收口判定：不允许「一直调工具」绕过结束判定
    let finalVerdict: { allow: boolean; hint?: string } | undefined
    try {
      finalVerdict = this.beforeFinish?.()
    } catch (error) {
      return { messages, steps, reason: 'error', error }
    }
    if (finalVerdict !== undefined && !finalVerdict.allow) {
      return { messages, steps, reason: 'stopped-by-finish', hint: finalVerdict.hint }
    }
    return { messages, steps, reason: 'max-steps' }
  }
}
