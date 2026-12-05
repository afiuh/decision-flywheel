/**
 * 前端 hook：对话状态（展现型）——只做「抽取」。
 *
 * 从会话事件推导状态帧：turn/start → running；turn/end → idle。
 * 前端用它显示「对话中 / 空闲」和当前是哪个会话。
 *
 * 不做传输、不碰管线；快照与广播由出口负责。
 */

export interface SessionState {
  v: 1
  sessionId: string
  status: 'idle' | 'running'
  turn: number
  at: number
}

/** 连接快照：当前会话的初始状态（默认空闲，turn 从事件里补）。 */
export function sessionSnapshot(sessionId: string, turn = 0, status: 'idle' | 'running' = 'idle'): SessionState {
  return { v: 1, sessionId, status, turn, at: Date.now() }
}

/** 从会话事件抽状态帧；非 turn 事件返回 null。 */
export function extractSessionEvent(
  sessionId: string,
  event: { type?: unknown; data?: unknown },
  at: number = Date.now(),
): SessionState | null {
  const type = event?.type
  const turn = Number((event?.data as { turn?: unknown } | undefined)?.turn ?? 0)
  if (type === 'turn/start') return { v: 1, sessionId, status: 'running', turn, at }
  if (type === 'turn/end') return { v: 1, sessionId, status: 'idle', turn, at }
  return null
}
