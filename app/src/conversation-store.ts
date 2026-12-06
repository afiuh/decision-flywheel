/**
 * 会话事件存储（自研持久化，B 方案）：只增不减。
 *
 * - append：每个会话事件追加一行 JSON；按每会话最后 seq 去重（seed 重放不重复写）；
 * - loadSeed：读全量事件（重启 seed 重放用），并从文件恢复最后 seq；
 * - 压缩只改 surface（会话视图），日志不裁剪、不覆盖。
 */

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface ConversationStore {
  /** 存储目录（<实例>/logs/conversations）。 */
  dir: string
  /** 某会话的日志文件路径。 */
  file(sessionId: string): string
  /** 读全量事件（重启恢复到会话用）；读失败返回空数组。 */
  loadSeed(sessionId: string): unknown[]
  /** 追加一条事件（按 seq 去重；写盘失败只记日志）。 */
  append(sessionId: string, event: unknown): void
  /**
   * 启动前修复：若日志 seq 不连续（dsh 事件流本身会有跳号），重编号为 0..N-1
   * 并同步映射引用字段（headerSeq / sourceEventSeqs），保证 seed 重放能通过。
   * 只在启动时（无并发写入）调用；返回修复的条数。
   */
  normalize(sessionId: string): number
  /** 列出本实例的所有会话 id（按日志文件修改时间倒序；最新在前）。 */
  listSessions(): string[]
}

export function createConversationStore(dir: string): ConversationStore {
  mkdirSync(dir, { recursive: true })
  // 每会话最后已落盘的 seq（进程内缓存；loadSeed 会从文件恢复）
  const lastSeq = new Map<string, number>()
  const file = (sessionId: string): string => join(dir, `${sessionId}.jsonl`)

  return {
    dir,
    file,
    loadSeed(sessionId: string): unknown[] {
      try {
        const events = readFileSync(file(sessionId), 'utf8')
          .split('\n')
          .filter(line => line.trim() !== '')
          .map(line => JSON.parse(line))
        let maxSeq = -1
        for (const event of events) {
          const seq = Number((event as { seq?: unknown })?.seq)
          if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq
        }
        lastSeq.set(sessionId, maxSeq)
        return events
      } catch {
        return []
      }
    },
    append(sessionId: string, event: unknown): void {
      const seq = Number((event as { seq?: unknown })?.seq)
      if (Number.isFinite(seq)) {
        const prev = lastSeq.get(sessionId) ?? -1
        if (seq <= prev) return
        lastSeq.set(sessionId, seq)
      }
      try {
        appendFileSync(file(sessionId), `${JSON.stringify(event)}\n`)
      } catch (error) {
        console.error('[aih][log] 会话事件写盘失败：', String((error as Error)?.message ?? error))
      }
    },
    normalize(sessionId: string): number {
      const path = file(sessionId)
      if (!existsSync(path)) return 0
      const events = readFileSync(path, 'utf8')
        .split('\n')
        .filter(line => line.trim() !== '')
        .map(line => JSON.parse(line) as Record<string, unknown>)
      if (events.length === 0) return 0
      // 检查是否连续；连续则不动
      const seqs = events.map(event => Number(event.seq))
      const continuous = seqs.every((seq, index) => seq === index)
      if (continuous) {
        lastSeq.set(sessionId, seqs[seqs.length - 1] ?? -1)
        return 0
      }
      // 重编号：按原事件顺序 0..N-1，并建 old→new 映射（只映射存在的事件）
      const mapping = new Map<number, number>()
      events.forEach((event, index) => {
        const old = Number(event.seq)
        if (Number.isFinite(old)) mapping.set(old, index)
        event.seq = index
      })
      let changed = events.length
      // 映射引用字段（data.headerSeq 与顶层 sourceEventSeqs）
      for (const event of events) {
        const data = event.data
        if (data !== null && typeof data === 'object' && 'headerSeq' in (data as Record<string, unknown>)) {
          const record = data as Record<string, unknown>
          const old = Number(record.headerSeq)
          const mapped = mapping.get(old)
          if (mapped !== undefined) record.headerSeq = mapped
        }
        const refs = event.sourceEventSeqs
        if (Array.isArray(refs)) {
          event.sourceEventSeqs = refs.map(ref => {
            const mapped = mapping.get(Number(ref))
            return mapped !== undefined ? mapped : ref
          })
        }
      }
      writeFileSync(path, events.map(event => `${JSON.stringify(event)}\n`).join(''))
      lastSeq.set(sessionId, events.length - 1)
      return changed
    },
    listSessions(): string[] {
      try {
        return readdirSync(dir)
          .filter(name => name.endsWith('.jsonl'))
          .map(name => ({ name, mtime: statSync(join(dir, name)).mtimeMs }))
          .sort((a, b) => b.mtime - a.mtime)
          .map(entry => entry.name.slice(0, -'.jsonl'.length))
      } catch {
        return []
      }
    },
  }
}
