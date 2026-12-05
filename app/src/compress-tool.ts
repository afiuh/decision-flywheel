/**
 * 压缩工具（compress）+ 延迟执行登记：复用我们自己的压缩机制，压缩**当前实例会话**。
 *
 * - 工具只「登记」：压缩不能在 turn 内执行（dsh 会报 open turn），所以工具返回
 *   「已登记，本轮结束后执行」；launcher 在 turn/end 后调用 runPendingCompression 真正执行；
 * - 替换内容 = 压缩机制的 buildReplacement（项目决策网络全部节点 + git 最近 20 条）；
 * - 执行 = dsh compaction 事务（selectCompactableRange + compactSurfaceRegion）。
 */

import { resolve } from 'node:path'
import { compactSurfaceRegion, selectCompactableRange } from '@deepseek-ai/dsh-compaction-basic/src/region.ts'
import { buildReplacement } from '../../../DSH压缩机制/src/pipeline/replacement.ts'

export interface CompressRequest {
  retainTokens: number
  projectRoot: string
}

/** sessionId → 待执行压缩请求（进程内登记；launcher 在 turn/end 后消费）。 */
const pending = new Map<string, CompressRequest>()

export interface CompressToolCtx {
  step: number
  sessionId?: string
  instanceDir?: string
  writableRoots?: string[]
  agent?: { session?: unknown; id?: string }
  runtime?: {
    tokenMeter?: unknown
    sessions?: unknown
  }
}

export interface CompressToolEntry {
  description: string
  parameters: Record<string, unknown>
  toolset: string
  mutates?: boolean
  run: (args: unknown, ctx: CompressToolCtx) => Promise<string>
}

export const COMPRESS_TOOL_ENTRIES: Record<string, CompressToolEntry> = {
  compress_session: {
    description: '压缩当前会话来腾上下文（复用压缩机制：决策网络全部节点 + git 最近 20 条）：登记请求，本轮结束后执行。参数 retainTokens 控制保留最近多少 token 原文（默认 8000）',
    parameters: {
      type: 'object',
      properties: {
        retainTokens: { type: 'number', description: '保留最近多少 token 原文（默认 8000）' },
        projectRoot: { type: 'string', description: '可选：项目根（决策网络与 git 的来源）；默认从实例目录向上推' },
      },
      required: [],
    },
    toolset: 'compress',
    mutates: false,
    run: async (args, ctx) => {
      const sessionId = ctx.sessionId ?? ''
      if (sessionId === '') throw new Error('缺少会话 id（工具上下文）')
      if (ctx.agent?.session === undefined) throw new Error('没有当前会话（工具上下文缺 agent.session）')
      const record = (args ?? {}) as Record<string, unknown>
      const retainTokens = typeof record.retainTokens === 'number' && record.retainTokens >= 0 ? record.retainTokens : 8000
      const projectRoot = typeof record.projectRoot === 'string' && record.projectRoot !== ''
        ? record.projectRoot
        : resolve(ctx.instanceDir ?? process.cwd(), '../../..')
      pending.set(sessionId, { retainTokens, projectRoot })
      return `已登记压缩：本轮结束后把旧消息替换成「项目决策网络 + git 最近 20 条」（保留最近 ${String(retainTokens)} token）`
    },
  },
}

/** 取出并清空某会话的待执行压缩请求。 */
export function consumePendingCompression(sessionId: string): CompressRequest | undefined {
  const request = pending.get(sessionId)
  if (request !== undefined) pending.delete(sessionId)
  return request
}

export interface RunCompressionOptions {
  session: unknown
  agent: unknown
  tokenMeter: { measure(session: unknown): unknown }
  sessions: { flush(session: unknown): Promise<void> }
  request: CompressRequest
}

/** 在 turn/end 之后执行压缩（此时无 open turn）。返回可读结果。 */
export async function runCompression(options: RunCompressionOptions): Promise<string> {
  const measurement = options.tokenMeter.measure(options.session) as Parameters<typeof selectCompactableRange>[1]
  const range = selectCompactableRange(options.session as Parameters<typeof selectCompactableRange>[0], measurement, options.request.retainTokens)
  if (range === null) return '没有可压缩的范围（会话太短，或已只剩保留窗口内的消息）'
  const replacement = buildReplacement(options.request.projectRoot)
  const dependencies = {
    meter: options.tokenMeter,
    summarize: async () => ({
      summary: [{ type: 'text', text: replacement }],
      provider: 'refine',
      model: 'refine',
    }),
    recover: () => false,
  }
  await compactSurfaceRegion(
    dependencies as Parameters<typeof compactSurfaceRegion>[0],
    options.session as Parameters<typeof compactSurfaceRegion>[1],
    range.start,
    range.end,
    options.agent as Parameters<typeof compactSurfaceRegion>[4],
    {
      owner: null,
      stability: 'selected-span',
      flush: async () => {
        await options.sessions.flush(options.session)
      },
    },
  )
  return `已压缩：seq ${String(range.start)}-${String(range.end)} 替换为「决策网络 + git 最近 20 条」（${String(replacement.length)} 字符）`
}
