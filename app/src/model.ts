/**
 * 真实模型适配器（DeepSeek OpenAI 兼容格式）。
 *
 * 依据官方文档（2026 版）：
 * - 模型名：deepseek-flash / deepseek-v4-pro（deepseek-chat、deepseek-reasoner 已停用）；
 * - 端点：https://api.deepseek.com/chat/completions（没有 /v1）；
 * - 思考模式默认开启；本适配器默认「关闭」，可通过 thinking: 'enabled' 打开；
 * - 带 tools 的请求必须在后续轮次完整回传 reasoning_content，否则 400——本适配器保留并回传；
 * - 思考模式下 temperature 不生效。
 *
 * key 由调用方提供（环境变量），本文件不读也不存密钥。
 */

import { randomUUID } from 'node:crypto'
import type { Message, Model, ModelReply, ToolCall, ToolSchema } from './loop.ts'

export type ThinkingMode = 'enabled' | 'disabled'
export type ThinkingEffort = 'low' | 'high' | 'max'

export interface ChatModelConfig {
  /** 接口前缀，默认 https://api.deepseek.com */
  baseUrl: string
  apiKey: string
  /** 模型名：deepseek-flash / deepseek-v4-pro */
  model: string
  /** 思考模式，默认关闭（关闭时才能用 temperature） */
  thinking?: ThinkingMode
  reasoningEffort?: ThinkingEffort
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
  debug?: boolean
}

interface ApiToolCall {
  id: string
  function: { name: string; arguments: string }
}

interface ApiMessage {
  role: string
  content?: string | null
  tool_call_id?: string
  tool_calls?: ApiToolCall[]
  reasoning_content?: string
}

/** 素体消息 → API 消息；system 单独作为第一条。 */
export function toApiMessages(system: string, messages: readonly Message[]): ApiMessage[] {
  const out: ApiMessage[] = []
  if (system.trim() !== '') out.push({ role: 'system', content: system })
  for (const message of messages) {
    if (message.role === 'tool') {
      out.push({ role: 'tool', tool_call_id: message.toolCallId, content: message.content })
      continue
    }
    if (message.role === 'assistant' && (
      (message.toolCalls !== undefined && message.toolCalls.length > 0) || message.reasoningContent !== undefined
    )) {
      out.push({
        role: 'assistant',
        content: message.content === '' ? null : message.content,
        ...message.toolCalls !== undefined && message.toolCalls.length > 0
          ? {
            tool_calls: message.toolCalls.map(call => ({
              id: call.id,
              type: 'function',
              function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) },
            })),
          }
          : {},
        ...message.reasoningContent !== undefined ? { reasoning_content: message.reasoningContent } : {},
      })
      continue
    }
    out.push({ role: message.role, content: message.content })
  }
  return out
}

function toApiTools(tools: readonly ToolSchema[]): unknown[] {
  return tools.map(tool => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }))
}

function parseArguments(raw: string): unknown {
  try {
    return raw === '' ? {} : JSON.parse(raw)
  } catch {
    return raw
  }
}

export function createChatModel(config: ChatModelConfig): Model {
  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`
  const thinking = config.thinking ?? 'enabled'
  return async (request): Promise<ModelReply> => {
    const body = {
      model: config.model,
      messages: toApiMessages(request.system, request.messages),
      ...request.tools.length > 0 ? { tools: toApiTools(request.tools), tool_choice: 'auto' } : {},
      // 思考模式开关（官方：thinking 优先于 reasoning_effort）
      thinking: { type: thinking },
      ...thinking === 'enabled' ? { reasoning_effort: config.reasoningEffort ?? 'max' } : {},
      // 思考模式下 temperature 不生效，干脆不传
      ...config.temperature === undefined || thinking === 'enabled' ? {} : { temperature: config.temperature },
      ...config.maxTokens === undefined ? {} : { max_tokens: config.maxTokens },
    }

    if (config.debug === true) {
      console.log(`[model] POST ${url} model=${config.model} thinking=${thinking} ` +
        `messages=${body.messages.length} tools=${request.tools.length}`)
    }

    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(config.timeoutMs ?? 120_000),
      })
    } catch (error) {
      const name = (error as Error).name
      const cause = (error as { cause?: { name?: string; code?: string } }).cause
      if (name === 'TimeoutError' || cause?.name === 'TimeoutError') {
        throw modelFailure('timeout', `模型接口超时（${config.timeoutMs ?? 120_000}ms）`)
      }
      throw modelFailure('network', `模型接口网络错误：${scrub((error as Error).message)}${cause?.code === undefined ? '' : `（${cause.code}）`}`)
    }

    if (!response.ok) {
      const text = scrub(await response.text()).slice(0, 500)
      const kind = response.status >= 500 ? 'http-5xx' : 'http-4xx'
      throw modelFailure(kind, `模型接口失败 HTTP ${response.status}: ${text}`)
    }

    const json = (await response.json()) as {
      choices?: {
        finish_reason?: string
        message?: {
          content?: string | null
          reasoning_content?: string | null
          tool_calls?: ApiToolCall[]
        }
      }[]
      error?: { message?: string }
      usage?: { prompt_tokens?: number; prompt_cache_hit_tokens?: number; prompt_cache_miss_tokens?: number }
    }
    if (json.error !== undefined) throw modelFailure('api', `模型接口错误：${scrub(String(json.error.message ?? 'unknown'))}`)
    if (config.debug === true && json.usage !== undefined) {
      console.log('[model] usage:', JSON.stringify(json.usage))
    }

    const message = json.choices?.[0]?.message
    if (message === undefined) throw new Error(`模型响应缺少 choices[0].message：${JSON.stringify(json).slice(0, 300)}`)

    const finishReason = json.choices?.[0]?.finish_reason
    // 畸形 tool_calls 防御：缺 function/name 的跳过，缺 id 的补一个（不能让整轮崩在 TypeError 上）
    const calls: ToolCall[] = []
    for (const call of message.tool_calls ?? []) {
      const name = typeof call?.function?.name === 'string' ? call.function.name : ''
      if (name === '') continue
      const id = typeof call.id === 'string' && call.id !== '' ? call.id : `call_${randomUUID().slice(0, 12)}`
      calls.push({ id, name, arguments: parseArguments(call.function?.arguments) })
    }

    return {
      ...finishReason === 'length' ? { truncated: true } : {},
      ...message.content === null || message.content === undefined ? {} : { content: message.content },
      ...calls.length > 0 ? { toolCalls: calls } : {},
      ...message.reasoning_content === null || message.reasoning_content === undefined
        ? {}
        : { reasoningContent: message.reasoning_content },
    }
  }
}

/** 模型错误类型：调用方据此决定重试/换 key/降级。 */
export interface ModelFailure extends Error {
  kind: 'timeout' | 'network' | 'http-4xx' | 'http-5xx' | 'api' | 'parse'
}

/** 构造带 kind 的错误。 */
function modelFailure(kind: ModelFailure['kind'], message: string): ModelFailure {
  const error = new Error(message) as ModelFailure
  error.kind = kind
  return error
}

/** 错误文本打码：不把 key 带进日志/前端。 */
function scrub(text: string): string {
  return text
    .replace(/Bearer\s+\S+/giu, 'Bearer ***')
    .replace(/sk-[A-Za-z0-9_-]{6,}/gu, 'sk-***')
}

/** 从环境变量读取配置；缺 key 时返回 undefined（调用方给出人话提示）。 */
export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ChatModelConfig | undefined {
  const apiKey = env.AIH_API_KEY ?? env.DEEPSEEK_API_KEY ?? env.OPENAI_API_KEY
  if (apiKey === undefined || apiKey.trim() === '') return undefined
  // 默认打开思考模式、强度最大；要关闭或降强度用环境变量显式指定
  const thinking = env.AIH_THINKING === 'disabled' ? 'disabled' : 'enabled'
  return {
    baseUrl: env.AIH_BASE_URL ?? 'https://api.deepseek.com',
    apiKey,
    model: env.AIH_MODEL ?? 'deepseek-flash',
    thinking,
    ...thinking === 'enabled' ? { reasoningEffort: (env.AIH_REASONING_EFFORT ?? 'max') as ThinkingEffort } : {},
    temperature: env.AIH_TEMPERATURE === undefined ? undefined : Number(env.AIH_TEMPERATURE),
    maxTokens: env.AIH_MAX_TOKENS === undefined ? undefined : Number(env.AIH_MAX_TOKENS),
    timeoutMs: env.AIH_TIMEOUT_MS === undefined ? undefined : Number(env.AIH_TIMEOUT_MS),
    debug: env.AIH_DEBUG === '1',
  }
}
