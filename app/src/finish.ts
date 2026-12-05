/**
 * 结束判定（unlock 语义的收口）。
 *
 * 规则（2026-12-05 敲定）：
 * 1. 不调用决策网络工具就结束 → 不允许（开始和结束都要在网络层）；
 * 2. 结束前最后一次成功的工具调用必须属于 network-read 或 network-write；
 * 3. 若「动过业务文件」（general 里 mutates 的工具成功）之后还没有成功的 network-write，
 *    则必须先用写工具把改动整理/写回网络，才能结束。
 *
 * 只读不算覆盖改动：读过不等于写回。
 */

import type { Journal, JournalEvent } from './journal.ts'
import type { ToolSets } from './toolset.ts'
import { FINISH_SET_NAMES } from './load.ts'

/** 「写回」只认正式写：临时写是草稿，回滚是在改文件而非整理判断。 */
export const WRITE_BACK_TOOLS = new Set(['node_write'])

/** 「停下问人」是合法终点：最后动作是 ask_user 时允许收尾。 */
export const ASK_TOOLS = new Set(['ask_user'])

export interface FinishVerdict {
  allow: boolean
  hint?: string
}

function successfulResults(journal: Journal): JournalEvent[] {
  return journal.all().filter(event => event.type === 'tool/result' && event.data.ok === true)
}

function setNameOf(event: JournalEvent, sets: ToolSets): string | undefined {
  const name = event.data.name
  return typeof name === 'string' ? sets.setOf(name) : undefined
}

function isMutation(event: JournalEvent, sets: ToolSets): boolean {
  const name = event.data.name
  if (typeof name !== 'string') return false
  return sets.setOf(name) === FINISH_SET_NAMES.business && sets.get(name)?.mutates === true
}

export function canFinish(journal: Journal, sets: ToolSets): FinishVerdict {
  const results = successfulResults(journal)
  const last = results.at(-1)

  // 1. 没有任何成功的网络层动作：必须先进入决策网络层
  if (last === undefined || setNameOf(last, sets) === undefined) {
    return { allow: false, hint: '先进入决策网络层：读一个节点，或用写工具把判断写回网络' }
  }

  // 问人是合法终点：刚向用户提问，允许收尾
  if (typeof last.data.name === 'string' && ASK_TOOLS.has(last.data.name)) {
    return { allow: true }
  }

  // 2. 最后一次成功动作不在网络层 → 先回网络层
  const lastSet = setNameOf(last, sets)
  if (lastSet !== FINISH_SET_NAMES.networkRead && lastSet !== FINISH_SET_NAMES.networkWrite) {
    return { allow: false, hint: '结束前要回到决策网络层：读一个节点确认，或用 node_write 把判断写回网络' }
  }

  // 3. 动过业务文件 → 必须有后续写回
  const lastMutation = [...results].reverse().find(event => isMutation(event, sets))
  if (lastMutation !== undefined) {
    const lastWrite = [...results].reverse().find(event =>
      typeof event.data.name === 'string' && WRITE_BACK_TOOLS.has(event.data.name))
    if (lastWrite === undefined || lastWrite.seq < lastMutation.seq) {
      return { allow: false, hint: '动过业务文件：先用 node_write 把改动整理/写回决策网络，再结束（只读或草稿不算写回）' }
    }
  }

  return { allow: true }
}
