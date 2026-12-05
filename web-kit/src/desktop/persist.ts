/**
 * 桌面持久化：{ version, state } 信封 + 逐项校验 + 损坏回退。
 * 存的内容只有可序列化部分（窗口、主空间树、当前空间、焦点、seq）。
 */

import { normalizeDesktop } from './state.ts'
import type { DesktopState } from './state.ts'

const KEY = 'aih.desk'
const VERSION = 1

interface Envelope {
  readonly version: number
  readonly state: unknown
}

/** 读回桌面；没有存档、版本不符、损坏时返回 null（调用方回退默认桌面）。 */
export function loadDesktop(): DesktopState | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(KEY)
    if (raw === null) return null
    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed !== 'object' || parsed === null) return null
    const envelope = parsed as Envelope
    if (envelope.version !== VERSION) return null
    return normalizeDesktop(envelope.state)
  } catch {
    return null
  }
}

/** 写回桌面；配额/隐私模式失败时静默忽略（演示优先）。 */
export function saveDesktop(state: DesktopState): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(KEY, JSON.stringify({ version: VERSION, state } satisfies Envelope))
  } catch {
    /* 忽略：存储不可用不应打断操作 */
  }
}

/** 清掉存档（调试/复位用）。 */
export function clearDesktop(): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* 忽略 */
  }
}
