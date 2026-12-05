/**
 * 解锁状态机（第二版）：输入是会话事件流，不是自造事件。
 *
 * 状态 = 当前允许的套件集合；每次日志追加一条事件就折叠一次。
 * 规则是数据（unlock.json），由编译器翻译成匹配器；判定只读状态。
 */

import type { Journal, JournalEvent } from './journal.ts'
import type { Decision, ToolSets } from './toolset.ts'

/** 解锁阶段：read = 读网络即可解锁 general（起点/刚写完网络）；must-write = 动过文件后必须写网络才能再解锁。 */
export type UnlockPhase = 'read' | 'must-write'

export interface UnlockState {
  /** 当前允许调用的套件 */
  current: readonly string[]
  /** 阶段（只影响规则命中，不影响可用集合） */
  phase: UnlockPhase
  /** 已折叠到的事件 seq（-1 = 还没有事件） */
  seq: number
}

export interface UnlockRule {
  id: string
  when: (event: JournalEvent, sets: ToolSets, state: UnlockState) => boolean
  /** 命中后新的允许集合与阶段 */
  apply: (event: JournalEvent, state: UnlockState) => { current: readonly string[]; phase: UnlockPhase }
}

export class UnlockMachine {
  private stateValue: UnlockState
  private readonly sets: ToolSets
  private readonly rules: readonly UnlockRule[]
  /** 永远解锁的套件（如阅读层）：任何规则都不能把它锁上 */
  private readonly pinned: readonly string[]
  private unsubscribe?: () => void

  constructor(
    sets: ToolSets,
    initial: readonly string[],
    rules: readonly UnlockRule[],
    journal?: Journal,
    pinned: readonly string[] = [],
  ) {
    this.sets = sets
    this.rules = rules
    this.pinned = pinned
    this.stateValue = { current: this.normalize(initial), phase: 'read', seq: -1 }
    // 恢复：先重放已有日志（落盘恢复后状态一致），再订阅后续事件
    if (journal !== undefined) {
      for (const event of journal.all()) this.consume(event)
    }
    this.unsubscribe = journal?.subscribe(event => this.consume(event))
  }

  /** 取消对 journal 的订阅（热重载/多实例时不累积监听）。 */
  dispose(): void {
    this.unsubscribe?.()
    this.unsubscribe = undefined
  }

  state(): UnlockState {
    return this.stateValue
  }

  /** 把 pinned 套件并进集合，保证它们永不被锁 */
  private normalize(current: readonly string[]): string[] {
    const out = [...current]
    for (const set of this.pinned) if (!out.includes(set)) out.push(set)
    return out
  }

  /** 折叠一条日志事件；返回是否发生变化。 */
  consume(event: JournalEvent): { changed: boolean; from: readonly string[]; to: readonly string[] } {
    const from = this.stateValue.current
    const fromPhase = this.stateValue.phase
    // 多条规则命中同一事件时基于「累积结果」计算，不能各自读旧状态互相覆盖
    let to = [...from]
    let phase = fromPhase
    for (const rule of this.rules) {
      const state: UnlockState = { current: to, phase, seq: event.seq }
      if (!rule.when(event, this.sets, state)) continue
      const next = rule.apply(event, state)
      to = [...next.current]
      phase = next.phase
    }
    to = this.normalize(to)
    const changed = to.length !== from.length || to.some((set, index) => set !== from[index]) || phase !== fromPhase
    this.stateValue = { current: to, phase, seq: event.seq }
    return { changed, from, to }
  }

  /** 判定一次调用：只读状态，不推进。 */
  canCall(toolName: string): Decision {
    const set = this.sets.setOf(toolName)
    // fail-closed：不属于任何已注册套件的工具一律拒绝（dsh 的 guard 对所有工具生效）
    if (set === undefined) {
      return {
        allow: false,
        reason: `工具 ${toolName} 不属于任何已注册套件；本实例只允许：${this.sets.names().join('、') || '（无）'}`,
      }
    }
    if (this.pinned.includes(set)) return { allow: true }
    if (this.stateValue.current.includes(set)) return { allow: true }
    const hint = set === 'general'
      ? '先完成决策网络层的判断或记录，通用工具层才会解锁'
      : '改动文件后只解锁决策网络层：先验证做法或把改动整理进网络，再回到通用工具层'
    const available = this.stateValue.current.length === 0 ? '（无）' : this.stateValue.current.join('、')
    return {
      allow: false,
      reason: `工具 ${toolName} 属于套件 ${set}；当前可用：${available}。${hint}`,
    }
  }
}
