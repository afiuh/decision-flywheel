/**
 * 多会话管理（实例进程内）：多个会话并行，各自可续聊。
 *
 * - create：新建 agent（dsh agents.create），旧会话保留；活跃指针 = 最近创建的会话；
 * - agentFor / followup：按会话投递（前端每窗口绑定自己的 sessionId）；
 * - list：会话列表（前端「对话」索引按它列项）；
 * - cancel：打断指定会话的当前轮（默认活跃会话）。
 *
 * 只做会话生命周期，不做渲染、不碰数据管线。
 */

export interface SessionAgent {
  followup(message: unknown): void
  cancel(cause: unknown): void
  readonly status?: string
}

export interface SessionInfo {
  id: string
  createdAt: number
  status: 'idle' | 'running' | 'created'
  active: boolean
}

export interface SessionManagerOptions {
  createAgent(sessionId: string): Promise<SessionAgent>
  /** 初始会话 id（默认 aih-main：固定 id 才能在重启后恢复同一会话的历史）。 */
  initialId?: string
  now?: () => number
  log?: (line: string) => void
}

export interface SessionManager {
  /** 最近创建的会话 id（chat 无参默认）。 */
  active(): string
  /** 当前活跃会话的 agent。 */
  currentAgent(): SessionAgent
  /** 指定会话的 agent（不存在返回 undefined）。 */
  agentFor(sessionId: string): SessionAgent | undefined
  /** 会话列表（按创建顺序）。 */
  list(): SessionInfo[]
  /** 新建会话并切活跃指针；返回新会话 id。 */
  create(): Promise<string>
  /** 打断指定会话的当前轮（默认活跃会话）。 */
  cancel(sessionId?: string): void
}

export async function createSessionManager(options: SessionManagerOptions): Promise<SessionManager> {
  const now = options.now ?? (() => Date.now())
  const log = options.log ?? ((line: string) => console.log(`[aih][session] ${line}`))
  const agents = new Map<string, SessionAgent>()
  const createdAt = new Map<string, number>()
  const order: string[] = []
  let activeId = ''

  const nextId = (): string => `aih-${String(now())}-${Math.random().toString(36).slice(2, 6)}`

  /** 恢复一个已存在的会话（重启后按日志 seed 重放重建 agent；不设为 active）。 */
  async function restore(sessionId: string): Promise<boolean> {
    if (agents.has(sessionId)) return false
    const agent = await options.createAgent(sessionId)
    agents.set(sessionId, agent)
    order.push(sessionId)
    createdAt.set(sessionId, options.now?.() ?? Date.now())
    options.log?.(`[aih][session] 已恢复会话：${sessionId}`)
    return true
  }

  async function create(initialId?: string): Promise<string> {
    const previous = activeId
    const id = initialId ?? nextId()
    const agent = await options.createAgent(id)
    agents.set(id, agent)
    createdAt.set(id, now())
    order.push(id)
    activeId = id
    log(`新建会话：${id}${previous === '' ? '' : `（旧会话 ${previous} 保留，可续聊）`}`)
    return id
  }

  await create(options.initialId ?? 'aih-main')

  return {
    restore,
    active: () => activeId,
    currentAgent: () => {
      const agent = agents.get(activeId)
      if (agent === undefined) throw new Error(`活跃会话不存在：${activeId}`)
      return agent
    },
    agentFor: (sessionId) => agents.get(sessionId),
    list: () => order.map(id => ({
      id,
      createdAt: createdAt.get(id) ?? 0,
      status: (agents.get(id)?.status === 'running' ? 'running' : 'idle') as SessionInfo['status'],
      active: id === activeId,
    })),
    create,
    cancel: (sessionId) => {
      const id = sessionId ?? activeId
      const agent = agents.get(id)
      if (agent === undefined) throw new Error(`会话不存在：${id}`)
      agent.cancel({ kind: 'user' })
      log(`已请求打断当前轮：${id}`)
    },
  }
}
