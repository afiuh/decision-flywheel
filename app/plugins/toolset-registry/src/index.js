/**
 * @aih/toolset-registry：把实例工具集注册进 ctx.tools。
 * 定义来自 toolsets.json，实现复用 app/src/impls.ts（数据与代码分离）。
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { IMPLS } from '../../../src/impls.ts'

/** 把 toolsets.json 里的 JSON Schema 转成 dsh 的参数 DSL（字段名 → 字段 schema）。 */
function toDshParameters(schema, where) {
  if (schema === undefined || schema === null) return {}
  if (typeof schema !== 'object' || Array.isArray(schema)) throw new Error(`${where} 的参数 schema 必须是对象`)
  const properties = schema.properties ?? {}
  const rawRequired = schema.required
  if (rawRequired !== undefined && !Array.isArray(rawRequired)) {
    throw new Error(`${where} 的 required 必须是数组（收到 ${typeof rawRequired}）`)
  }
  const required = new Set(rawRequired ?? [])
  const out = {}
  for (const [key, value] of Object.entries(properties)) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`${where}.${key} 的字段 schema 必须是对象`)
    }
    if (value.type === undefined) throw new Error(`${where}.${key} 缺少 type`)
    if (value.type === 'object' || value.type === 'array') {
      throw new Error(`${where}.${key} 是嵌套类型 ${value.type}，dsh 参数 DSL 转换不支持，请拆成标量字段`)
    }
    out[key] = { ...value, ...(required.has(key) ? { required: true } : {}) }
  }
  return out
}

export const name = 'aih-toolset-registry'
export const inject = ['tools', 'aihInstance', 'aihUnlock']

/** 工具超时：默认 60s；慢工具（命令/网络）120s。没有超时一个不返回的工具会挂死整轮。 */
const TOOL_TIMEOUT_MS = 60_000
const SLOW_TOOL_TIMEOUT_MS = 120_000
const SLOW_TOOLS = new Set(['bash', 'web_fetch', 'web_search'])

export function apply(ctx) {
  let warnedSession = false
  const { dir, toolsets } = ctx.aihInstance
  for (const set of toolsets.toolsets) {
    for (const definition of set.tools) {
      const impl = IMPLS[definition.impl]
      if (impl === undefined) {
        ctx.logger?.warn?.('[aih-tools] 未注册的实现：%s（套件 %s）', definition.impl, set.name)
        continue
      }
      try {
        ctx.effect(() => ctx.tools.register(defineTool({
          name: definition.name,
          description: definition.description,
          parameters: toDshParameters(definition.parameters, `${set.name}.${definition.name}`),
          timeoutMs: SLOW_TOOLS.has(definition.name) ? SLOW_TOOL_TIMEOUT_MS : TOOL_TIMEOUT_MS,
          output: {
            schema: { type: 'string' },
            render: (_args, value) => [{ type: 'text', text: String(value) }],
          },
          async execute(args, exec) {
            let sessionId = typeof exec?.agent?.id === 'string' ? exec.agent.id : ''
            if (sessionId === '') {
              if (!warnedSession) {
                warnedSession = true
                ctx.logger?.error?.('[aih-tools] 取不到 exec.agent.id，会话隔离退化为 "dsh"；请检查 dsh 工具执行上下文契约')
              }
              sessionId = 'dsh'
            }
            return impl.run(args, {
              step: 0,
              instanceDir: dir,
              sessionId,
              writableRoots: ctx.aihUnlock.writableRoots,
              agent: exec?.agent,
              // 压缩工具需要 dsh 运行时服务：按需注入（缺服务时工具自己报错）
              runtime: {
                tokenMeter: ctx.get?.('tokenMeter'),
                sessions: ctx.get?.('sessions'),
                waterfall: (...listArgs) => ctx.waterfall(...listArgs),
              },
            })
          },
        })), `aih tool ${definition.name}`)
      } catch (error) {
        // 单个工具的数据问题不拖垮整块注册：记录后跳过，其余工具照常可用
        ctx.logger?.error?.('[aih-tools] 注册失败，已跳过 %s：%s', definition.name, String(error?.message ?? error))
      }
    }
  }
  ctx.logger?.info?.('[aih-tools] registered %d tools', toolsets.toolsets.reduce((sum, set) => sum + set.tools.length, 0))
}
