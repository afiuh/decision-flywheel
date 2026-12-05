/**
 * @aih/finish-guard：收口判定（dsh 侧），对应素体 finish.ts。
 *
 * 形态（2026-12-05 改）：**不注入消息**。
 * - 「改过业务文件要写回网络」的提示，改成在工具结果末尾追加（tools/post-execute）——
 *   模型在工具返回里看到提醒，用户不会看到"系统冒充老员工说话"的条目；
 * - 收口判定（不调网络层不能收尾 / 只读不算写回）保留为**日志**：只记录，不拦截、不注入。
 */

import { canFinish } from '../../../src/finish.ts'
import { appendFinishReminder } from '../../../src/finish-reminder.ts'

export const name = 'aih-finish-guard'
export const inject = ['aihUnlock', 'agents', 'tools']

/** 追加在业务写工具结果末尾的提醒（写回引导）。 */
export function apply(ctx) {
  /** 每会话最近一次未闭合收口只告警一次（避免刷屏）。 */
  const warned = new Map()

  // 工具结果追加提醒（写回引导，不注入消息）
  ctx.effect(() => ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next()
    const name = String(exec?.definition?.name ?? exec?.name ?? '')
    const sets = ctx.aihUnlock?.sets
    if (sets === undefined) return decision
    let tool
    try {
      tool = sets.get(name)
    } catch {
      return decision
    }
    const isBusinessMutates = tool?.mutates === true && sets.setOf(name) === 'general-write'
    const next2 = appendFinishReminder(decision, { isError: result?.isError === true, isBusinessMutates })
    if (next2 !== decision) ctx.logger?.info?.('[aih-finish] 已在 %s 结果末尾追加写回提醒', name)
    return next2
  }), 'aih finish reminder')

  // 收口判定：只记录日志（不注入、不拦截）
  ctx.effect(() => ctx.on('agent/turn-stopping', (payload) => {
    const agent = payload?.agent ?? (typeof ctx.agents.list === 'function' ? ctx.agents.list().at(-1) : undefined)
    const key = typeof agent?.id === 'string' ? agent.id : 'default'
    try {
      const { journalFor, machineFor, sets } = ctx.aihUnlock
      const journal = journalFor?.(key)
      const machine = machineFor?.(key)
      if (journal === undefined || machine === undefined) {
        // 会话状态尚未初始化（首个事件前）：本轮不判定
        return
      }
      const verdict = canFinish(journal, sets)
      if (verdict.allow) {
        warned.delete(key)
        return
      }
      if (warned.has(key)) return
      warned.set(key, true)
      ctx.logger?.warn?.('[aih-finish] 本轮收口未闭合（未写回网络）：%s', verdict.hint ?? '')
    } catch (error) {
      ctx.logger?.error?.('[aih-finish] 收口判定失败：%s', String(error?.message ?? error))
    }
  }), 'aih finish check')
}
