/**
 * 前端 hook：对话控制（控制型）——只做「命令处理」。
 *
 * 命令 { action: 'new' | 'cancel' }：
 * - new    → 新建会话并切换活跃指针（旧会话保留，不并行）；
 * - cancel → 打断当前轮（会话保留，可继续聊）。
 *
 * 不做传输、不管端口；出口把 body 交给 command，把返回原样回给前端。
 */

export interface SessionCommandResult {
  v: 1
  ok: boolean
  /** 新建成功时返回新会话 id。 */
  sessionId?: string
  error?: string
}

export interface SessionCommand {
  command(body: unknown): Promise<SessionCommandResult>
}

export interface SessionCommandOptions {
  /** 当前活跃会话 id。 */
  active(): string
  /** 新建会话并返回新 id。 */
  create(): Promise<string>
  /** 打断当前轮。 */
  cancel(sessionId?: string): void
}

export function createSessionCommand(options: SessionCommandOptions): SessionCommand {
  return {
    async command(body: unknown): Promise<SessionCommandResult> {
      const action = (body as { action?: unknown } | null | undefined)?.action
      if (action === 'new') {
        try {
          const sessionId = await options.create()
          return { v: 1, ok: true, sessionId }
        } catch (error) {
          return { v: 1, ok: false, error: String((error as Error)?.message ?? error) }
        }
      }
      if (action === 'cancel') {
        try {
          const session = (body as { session?: unknown } | null | undefined)?.session
          options.cancel(typeof session === 'string' && session !== '' ? session : undefined)
          return { v: 1, ok: true }
        } catch (error) {
          return { v: 1, ok: false, error: String((error as Error)?.message ?? error) }
        }
      }
      return { v: 1, ok: false, error: `未知 action：${String(action)}（只支持 new / cancel）` }
    },
  }
}
