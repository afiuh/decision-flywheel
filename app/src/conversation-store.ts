/**
 * 会话事件存储（自研持久化，B 方案）：只增不减。
 *
 * - append：每个会话事件追加一行 JSON；按每会话最后 seq 去重（seed 重放不重复写）；
 * - loadSeed：读全量事件（重启 seed 重放用），并从文件恢复最后 seq；
 * - 压缩只改 surface（会话视图），日志不裁剪、不覆盖。
 */

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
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
  }
}
