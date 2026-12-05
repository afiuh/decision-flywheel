/**
 * 压缩：只作用在日志上，不删任何行。
 *
 * 做法对齐 DSH 的替换语义：
 * 1. 追加一条 `surface/replace` 事件，遮蔽 [0, uptoSeq] 这段旧历史；
 * 2. 追加一条摘要消息（user/message，带 compression 标记）作为新的可见起点；
 * 3. 日志长度只增不减；状态机仍按全量日志重放（状态是投影，不受遮蔽影响）。
 */

import type { Journal } from './journal.ts'

export interface CompactOptions {
  /** 摘要文本（模型可见） */
  summary: string
  /** 要遮蔽的区间（含端点，可多段） */
  ranges: readonly CompactRange[]
}

export interface CompactRange {
  startSeq: number
  endSeq: number
}

export function compact(journal: Journal, options: CompactOptions): { masked: number; summarySeq: number } {
  const { summary, ranges } = options
  if (ranges.length === 0) throw new Error('压缩范围为空')

  // 边界用快照：循环里 append 会推进 lastSeq，不能拿它当上限
  const lastSeq = journal.lastSeq
  const events = journal.all()

  // 不可遮蔽：system/developer 消息与最后一条 user（当前输入）
  const protectedSeqs = new Set<number>()
  for (const event of events) {
    if (event.type === 'system/message' || event.type === 'developer/message') protectedSeqs.add(event.seq)
  }
  const lastUser = [...events].reverse().find(event => event.type === 'user/message')
  if (lastUser !== undefined) {
    // 只有"尚未被回应"的 user（当前输入）才保护；历史里的 user 可以压缩
    const answered = events.some(event => event.seq > lastUser.seq)
    if (!answered) protectedSeqs.add(lastUser.seq)
  }

  // 合并重叠/相邻区间后再统计与校验
  const merged: CompactRange[] = []
  for (const range of [...ranges].sort((a, b) => a.startSeq - b.startSeq)) {
    if (range.startSeq < 0 || range.endSeq < range.startSeq) {
      throw new Error(`压缩区间不合法：${range.startSeq}–${range.endSeq}`)
    }
    if (range.endSeq > lastSeq) {
      throw new Error(`压缩区间超过日志末尾（${range.endSeq} > ${lastSeq}）`)
    }
    const previous = merged.at(-1)
    if (previous !== undefined && range.startSeq <= previous.endSeq + 1) {
      previous.endSeq = Math.max(previous.endSeq, range.endSeq)
    } else {
      merged.push({ ...range })
    }
  }

  for (const range of merged) {
    for (let seq = range.startSeq; seq <= range.endSeq; seq++) {
      if (protectedSeqs.has(seq)) {
        const type = events.find(event => event.seq === seq)?.type ?? 'unknown'
        throw new Error(`压缩区间包含不可遮蔽事件 seq=${seq}（${type}）：system 与当前 user 消息不能被压缩`)
      }
    }
  }

  let masked = 0
  for (const range of merged) {
    journal.append('surface/replace', { startSeq: range.startSeq, endSeq: range.endSeq })
    masked += range.endSeq - range.startSeq + 1
  }
  const summaryEvent = journal.append('user/message', {
    role: 'user',
    content: summary,
    compression: true,
    coversRanges: merged,
  })

  return { masked, summarySeq: summaryEvent.seq }
}
