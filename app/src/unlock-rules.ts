/**
 * 解锁规则的「数据 → 规则」编译器（第二版：匹配会话日志事件）。
 *
 * 数据形状（unlock.json）：
 *   { "rules": [ { "id": "...", "when": {...}, "then": {...} } ] }
 *
 * when（字段全给即 AND）：
 *   type      事件类型（DSH 词汇：tool/result、assistant/message …）
 *   name      tool/call、tool/result 里的工具名
 *   set       工具所属套件（由 name 查 ToolSets，数据里不必写工具名）
 *   mutates   工具是否改外部现实（由工具元数据查）
 *   ok        结果是否成功（tool/result 的 data.ok）
 *
 * then：allow（替换）/ add / remove（增量）
 */

import type { JournalEvent } from './journal.ts'
import type { UnlockRule, UnlockState } from './unlock.ts'
import type { ToolSets } from './toolset.ts'

/** 代码兜底：数据表达不了的复杂条件按名字注册到这里。 */
export type RulePredicate = (event: JournalEvent, sets: ToolSets) => boolean

export interface RuleWhen {
  type?: string
  name?: string
  /** 工具名白名单（按工具精确匹配，比按套件粗粒度更安全） */
  names?: string[]
  set?: string
  mutates?: boolean
  ok?: boolean
  /** 只在给定阶段命中（read = 读可解锁；must-write = 动过文件后必须写网络） */
  phase?: 'read' | 'must-write'
}

export interface RuleThen {
  allow?: string[]
  add?: string[]
  remove?: string[]
  /** 命中后切换阶段（与 allow/add/remove 独立） */
  setPhase?: 'read' | 'must-write'
}

export interface RuleData {
  id: string
  when: RuleWhen
  /** 可选：注册在 predicates 表里的自定义判断名（数据表达不了的条件走这里） */
  predicate?: string
  then: RuleThen
}

function eventToolName(event: JournalEvent): string | undefined {
  const value = event.data.name
  return typeof value === 'string' ? value : undefined
}

function matches(when: RuleWhen, event: JournalEvent, sets: ToolSets, state: UnlockState): boolean {
  if (when.type !== undefined && event.type !== when.type) return false
  if (when.phase !== undefined && state.phase !== when.phase) return false
  const name = eventToolName(event)
  if (when.name !== undefined && name !== when.name) return false
  if (when.names !== undefined && (name === undefined || !when.names.includes(name))) return false
  if (when.set !== undefined) {
    if (name === undefined || sets.setOf(name) !== when.set) return false
  }
  if (when.mutates !== undefined) {
    if (name === undefined) return false
    if ((sets.get(name)?.mutates === true) !== when.mutates) return false
  }
  if (when.ok !== undefined) {
    if (typeof event.data.ok !== 'boolean' || event.data.ok !== when.ok) return false
  }
  return true
}

function applyThen(then: RuleThen, state: UnlockState): { current: readonly string[]; phase: 'read' | 'must-write' } {
  let next = [...state.current]
  if (then.allow !== undefined) next = [...then.allow]
  if (then.add !== undefined) {
    for (const set of then.add) if (!next.includes(set)) next.push(set)
  }
  if (then.remove !== undefined) next = next.filter(set => !then.remove!.includes(set))
  return { current: next, phase: then.setPhase ?? state.phase }
}

/** 规则 when 允许匹配的事件类型（拼错要报错，不能静默失效）。 */
const KNOWN_EVENT_TYPES = new Set([
  'tool/result',
  'tool/call',
  'assistant/message',
  'assistant/tool_calls',
  'user/message',
  'system/message',
  'developer/message',
])

/** 编译期校验：id 非空、when 形态合法、规则引用的套件都存在。 */
export function compileRules(
  data: readonly RuleData[],
  knownSets: readonly string[],
  predicates: Record<string, RulePredicate> = {},
): UnlockRule[] {
  const known = new Set(knownSets)
  return data.map((rule) => {
    if (rule.id.trim() === '') throw new Error('unlock 规则缺少 id')
    const predicate = rule.predicate === undefined ? undefined : predicates[rule.predicate]
    if (rule.predicate !== undefined && predicate === undefined) {
      throw new Error(`规则 ${rule.id} 引用了未注册的 predicate：${rule.predicate}`)
    }
    const when = rule.when as RuleWhen | undefined
    if (when === undefined || typeof when !== 'object' || Object.keys(when).length === 0) {
      throw new Error(`规则 ${rule.id} 的 when 不能为空`)
    }
    if (when.type === undefined) {
      throw new Error(`规则 ${rule.id} 必须显式给出 when.type（否则会在任意事件上命中）`)
    }
    if (!KNOWN_EVENT_TYPES.has(when.type)) {
      throw new Error(`规则 ${rule.id} 的 when.type=${when.type} 不是已知事件类型`)
    }
    const changes = rule.then.allow !== undefined || rule.then.add !== undefined || rule.then.remove !== undefined
    if (changes && (when.type !== 'tool/result' || typeof when.ok !== 'boolean')) {
      throw new Error(`规则 ${rule.id} 改状态必须基于 tool/result 且显式给出 when.ok`)
    }
    if (when.names !== undefined && (!Array.isArray(when.names) || when.names.some(name => typeof name !== 'string'))) {
      throw new Error(`规则 ${rule.id} 的 when.names 必须是字符串数组`)
    }
    if (when.set !== undefined && !known.has(when.set)) {
      throw new Error(`规则 ${rule.id} 的 when.set=${when.set} 不是已知套件`)
    }
    if (when.phase !== undefined && when.phase !== 'read' && when.phase !== 'must-write') {
      throw new Error(`规则 ${rule.id} 的 when.phase=${String(when.phase)} 只能是 read 或 must-write`)
    }
    if (rule.then.setPhase !== undefined && rule.then.setPhase !== 'read' && rule.then.setPhase !== 'must-write') {
      throw new Error(`规则 ${rule.id} 的 then.setPhase=${String(rule.then.setPhase)} 只能是 read 或 must-write`)
    }
    for (const set of [...(rule.then.allow ?? []), ...(rule.then.add ?? []), ...(rule.then.remove ?? [])]) {
      if (!known.has(set)) throw new Error(`规则 ${rule.id} 的 then 引用了不存在的套件 ${set}`)
    }
    return {
      id: rule.id,
      when: (event: JournalEvent, sets: ToolSets, state: UnlockState) =>
        matches(rule.when, event, sets, state) && (predicate === undefined || predicate(event, sets)),
      apply: (_event: JournalEvent, state: UnlockState) => applyThen(rule.then, state),
    }
  })
}

/** 内置默认规则的数据形态（与 v0 行为等价）。 */
/** 永远解锁的套件：阅读层，任何规则都不能锁它。 */
export const DEFAULT_PINNED: readonly string[] = ['network-read']

/** 内置默认规则的数据形态：修改网络后开通用层；改业务文件后回修改层。 */
export function defaultRuleData(): RuleData[] {
  return [
    {
      id: 'network-read-opens-general',
      // 起点：读网络即可解锁 general（不必先写记录）
      when: { type: 'tool/result', set: 'network-read', ok: true, phase: 'read' },
      then: { add: ['general'] },
    },
    {
      id: 'network-write-opens-general',
      // 按工具名：network-write 里的只读工具（node_list_temp）不算"写"
      when: { type: 'tool/result', names: ['node_write', 'node_write_temp', 'node_revert_temp'], ok: true },
      then: { add: ['general'], setPhase: 'read' },
    },
    {
      id: 'general-mutation-returns-to-network',
      when: { type: 'tool/result', set: 'general', ok: true, mutates: true },
      then: { allow: ['network-write'], setPhase: 'must-write' },
    },
  ]
}
