/**
 * 自动任务：条件（定时 / 文件变化）→ 触发事件 → 向本实例会话投递一条消息。
 *
 * 解耦成三段，互相不认识：
 * - 条件源（Autopilot 内部）：只产生 FiredEvent（任务 + 原因 + 时间），不碰消息、不碰 agent；
 * - 渲染（renderTrigger）：任务 → 一条对话消息。现在是恒等（消息 = 任务 prompt 原文），
 *   不做任何「自动任务」包装——自动消息和正常对话不应该有性质区别；
 * - 投递（createDispatcher）：实例进程内唯一出口，followup 到本实例会话。
 *
 * 约束由系统提供，不在消息里打补丁：
 * - 收口靠 finish-guard 硬规则（不调网络层不放行），不在消息里加提示；
 * - 前缀契约：投递是尾部消息，不动 system/tools（02 §八）；
 * - 审计靠 logs/automation.log（触发原因、时间、投递结果），不靠消息文本。
 *
 * 两个防自激机制：
 * 1. 同任务两次触发最小间隔（MIN_GAP_MS）；
 * 2. watch 任务触发后进入静默窗口（quietSeconds）：agent 自己写网络造成的变化不再触发自己。
 *
 * 任务来源两处（由实例加载器合并后交给这里）：
 * - automation.json（生成器产物，来自 profile.autoTasks，人写）；
 * - automation.extra.json（运行期由 automation_add 工具追加，生成器不覆盖）。
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, watch, type FSWatcher } from 'node:fs'
import { dirname, join } from 'node:path'
import { createUserMessage } from '@deepseek-ai/dsh-llm'

export interface AutomationTask {
  id: string
  title: string
  prompt: string
  when:
    | { kind: 'every'; minutes: number }
    | { kind: 'daily'; time: string }
    | { kind: 'watch'; path: string; debounceSeconds?: number; quietSeconds?: number }
  /** every / daily 任务在首次启动时先触发一次（演示用）。 */
  fireOnStart?: boolean
}

interface AutomationFile {
  tasks: AutomationTask[]
}

export interface AutopilotAgent {
  /** dsh 的 followup 是同步入队（返回 void）；投递结果由会话事件回写。 */
  followup(message: unknown): void
}

export interface AutopilotOptions {
  agent: AutopilotAgent
  tasks: AutomationTask[]
  /** 实例目录：watch 任务的相对路径从这里解析，日志/状态默认落这里。 */
  baseDir: string
  /** 触发/投递记录落盘；省略则只写控制台。 */
  logFile?: string
  log?: (line: string) => void
}

export interface AutopilotHandle {
  /** 运行时追加任务（automation_add 工具用）；同 id 已存在则拒绝。 */
  add(task: AutomationTask): boolean
  stop(): void
  fired(): number
}

/** 一次触发：任务 + 原因 + 时间。条件源只产出它，不关心怎么投。 */
export interface FiredEvent {
  task: AutomationTask
  reason: string
  at: number
}

/** 同一任务两次触发的最小间隔，防止抖动刷屏。 */
const MIN_GAP_MS = 3_000
const DEFAULT_DEBOUNCE_MS = 5_000
/** watch 触发后的默认静默窗口：要覆盖一轮自动任务的耗时（模型多步 + 工具），否则会自激。 */
const DEFAULT_QUIET_SECONDS = 300

/** 运行期追加的任务文件（生成器不写它）。 */
export const EXTRA_FILENAME = 'automation.extra.json'
/**
 * 上次触发时间（按任务 id），重启后据此不重复、不补发。
 * 事实源是 logs/automation.log（每次触发的完整记录）；本文件是可按日志重建的缓存，
 * 不是第二真相源——丢了只影响重启对齐，不影响历史。
 */
export const STATE_FILENAME = 'automation.state.json'

interface AutomationState {
  fired: Record<string, number>
}

export function loadAutomationState(dir: string): Record<string, number> {
  const path = join(dir, STATE_FILENAME)
  if (!existsSync(path)) return {}
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as AutomationState
    return parsed && typeof parsed.fired === 'object' && parsed.fired !== null ? parsed.fired : {}
  } catch {
    return {}
  }
}

export function loadAutomation(dir: string, file?: string): AutomationTask[] {
  const path = file ?? join(dir, 'automation.json')
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return []
  }
  const parsed = JSON.parse(text) as AutomationFile
  if (!parsed || !Array.isArray(parsed.tasks)) throw new Error(`automation.json 缺 tasks 数组：${path}`)
  for (const task of parsed.tasks) validateTask(task, path)
  return parsed.tasks
}

/** 读取运行期追加的任务（不存在 = 空）。 */
export function loadExtraAutomation(dir: string): AutomationTask[] {
  const path = join(dir, EXTRA_FILENAME)
  if (!existsSync(path)) return []
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as AutomationFile
  const tasks = Array.isArray(parsed?.tasks) ? parsed.tasks : []
  for (const task of tasks) validateTask(task, path)
  return tasks
}

export function validateTask(task: AutomationTask, file: string): void {
  const where = `${file} 的任务 ${task?.id ?? '(无 id)'}`
  if (typeof task.id !== 'string' || task.id.trim().length === 0) throw new Error(`${where} 缺 id`)
  if (typeof task.title !== 'string' || task.title.trim().length === 0) throw new Error(`${where} 缺 title`)
  if (typeof task.prompt !== 'string' || task.prompt.trim().length === 0) throw new Error(`${where} 缺 prompt`)
  const when = task.when
  if (when === undefined || when === null || typeof when !== 'object') throw new Error(`${where} 缺 when`)
  if (when.kind === 'every') {
    if (!(typeof when.minutes === 'number' && when.minutes > 0)) throw new Error(`${where} 的 minutes 必须是正数`)
  } else if (when.kind === 'daily') {
    if (typeof when.time !== 'string' || !/^\d{1,2}:\d{2}$/.test(when.time)) throw new Error(`${where} 的 time 必须是 HH:MM`)
  } else if (when.kind === 'watch') {
    if (typeof when.path !== 'string' || when.path.length === 0) throw new Error(`${where} 的 path 不能为空`)
    // 禁止把决策网络当触发源：网络是每轮收口的最终写入环节（node_write / 临时写 / 回滚都会改它），
    // 监视它会「自己触发自己」——模型写网络 → watch 触发 → 再跑一轮 → 再写网络，过度思考且烧额度。
    // 自动任务只能监视业务数据目录；要监视网络变化，请用 human 手动重读，不要自动化。
    const normalized = when.path.replace(/\\/gu, '/').replace(/^\.\//u, '')
    if (normalized === 'networks' || normalized.startsWith('networks/')) {
      throw new Error(`${where} 的 path=${when.path} 指向决策网络（networks/）：网络是每轮收口的最终写入环节，监视它必然自激；请改监视业务数据目录`)
    }
    if (when.quietSeconds !== undefined && !(typeof when.quietSeconds === 'number' && when.quietSeconds >= 0)) {
      throw new Error(`${where} 的 quietSeconds 必须是非负数`)
    }
  } else {
    throw new Error(`${where} 的 when.kind 只支持 every / daily / watch`)
  }
}

/**
 * 渲染：任务 → 一条对话消息。
 * 现在是恒等：消息就是任务 prompt 原文——自动消息与正常对话没有性质区别。
 * 保留这个函数，是为了将来要模板化（变量、口吻）时只改这里。
 */
export function renderTrigger(event: FiredEvent): string {
  return event.task.prompt
}

/**
 * 投递：实例进程内唯一出口。
 * 一个进程一个实例一个会话，所以只需要 agent，不需要「找实例」。
 */
export function createDispatcher(agent: AutopilotAgent): (text: string) => Promise<void> {
  return async (text: string) => {
    // followup 是同步入队（void）：投递结果由会话事件回写，失败不会在这里抛出
    agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
  }
}

/** 当前进程里运行中的 autopilot（一个进程一个）。 */
let active: Autopilot | undefined
export function getActiveAutopilot(): AutopilotHandle | undefined {
  return active
}

export function startAutopilot(options: AutopilotOptions): AutopilotHandle {
  const runtime = new Autopilot(options)
  const dispatch = createDispatcher(options.agent)
  active = runtime
  runtime.subscribe((event) => dispatch(renderTrigger(event)))
  for (const task of options.tasks) runtime.add(task)
  return runtime
}

class Autopilot implements AutopilotHandle {
  private readonly timers: NodeJS.Timeout[] = []
  private readonly watchers: FSWatcher[] = []
  private readonly debounceTimers = new Set<NodeJS.Timeout>()
  private readonly taskIds = new Set<string>()
  private readonly lastFire = new Map<string, number>()
  /** watch 任务触发后的静默窗口截止时间：窗口内的变化视为自身写入，忽略。 */
  private readonly suppressUntil = new Map<string, number>()
  private readonly logFile: string
  private readonly log: (line: string) => void
  private readonly options: AutopilotOptions
  private readonly statePath: string
  private readonly stateFired: Record<string, number>
  private readonly listeners: ((event: FiredEvent) => void | Promise<void>)[] = []
  private firedCount = 0

  constructor(options: AutopilotOptions) {
    this.options = options
    this.statePath = join(options.baseDir, STATE_FILENAME)
    this.stateFired = loadAutomationState(options.baseDir)
    this.logFile = options.logFile ?? join(options.baseDir, 'logs', 'automation.log')
    if (options.logFile !== undefined) {
      try {
        mkdirSync(dirname(this.logFile), { recursive: true })
      } catch { /* 目录已存在 */ }
    }
    this.log = options.log ?? ((line: string) => console.log(`[aih][auto] ${line}`))
  }

  /** 条件源 → 订阅者（wiring 在 startAutopilot 里接上投递）。 */
  subscribe(listener: (event: FiredEvent) => void | Promise<void>): void {
    this.listeners.push(listener)
  }

  private emit(event: FiredEvent): void {
    for (const listener of this.listeners) {
      try {
        const result = listener(event)
        if (result instanceof Promise) {
          result.catch((error: unknown) => {
            this.log(`投递失败：${event.task.id} — ${String(error)}`)
            this.fileLog(`投递失败 ${event.task.id} — ${String(error)}`)
          })
        }
      } catch (error) {
        this.log(`投递回调失败：${event.task.id} — ${String(error)}`)
        this.fileLog(`投递回调失败 ${event.task.id} — ${String(error)}`)
      }
    }
  }

  private fileLog(line: string): void {
    const stamp = new Date().toLocaleString('zh-CN', { hour12: false })
    try {
      appendFileSync(this.logFile, `${stamp} ${line}\n`)
    } catch { /* 日志失败不影响触发 */ }
  }

  private persistState(): void {
    try {
      // 原子写：写到一半被杀会让实例起不来（loader 对 state 严格校验）
      const tmp = `${this.statePath}.tmp-${String(process.pid)}-${String(Date.now())}`
      writeFileSync(tmp, `${JSON.stringify({ fired: this.stateFired }, null, 2)}\n`)
      renameSync(tmp, this.statePath)
    } catch { /* 状态落盘失败不影响触发 */ }
  }

  add(task: AutomationTask): boolean {
    if (this.taskIds.has(task.id)) return false
    this.taskIds.add(task.id)
    const when = task.when
    if (when.kind === 'every') {
      const ms = Math.max(1_000, Math.round(when.minutes * 60_000))
      this.scheduleEvery(task, ms, when.minutes)
      this.log(`已登记：${task.id}（每 ${when.minutes} 分钟）`)
      this.fileLog(`登记 ${task.id}（每 ${when.minutes} 分钟）`)
      // fireOnStart 只在首次启动生效；重启后（已有上次触发时间）不重复触发
      if (task.fireOnStart && this.stateFired[task.id] === undefined) void this.fire(task, '启动即触发')
    } else if (when.kind === 'daily') {
      const [hh, mm] = when.time.split(':').map(Number) as [number, number]
      const scheduleNext = (): void => {
        const current = new Date()
        const next = new Date(current)
        next.setHours(hh, mm, 0, 0)
        if (next.getTime() <= current.getTime()) next.setDate(next.getDate() + 1)
        this.timers.push(setTimeout(() => { void this.fire(task, `每日 ${when.time}`); scheduleNext() }, next.getTime() - current.getTime()))
      }
      scheduleNext()
      this.log(`已登记：${task.id}（每日 ${when.time}）`)
      this.fileLog(`登记 ${task.id}（每日 ${when.time}）`)
    } else {
      const target = join(this.options.baseDir, when.path)
      const debounceMs = Math.max(1_000, (when.debounceSeconds ?? DEFAULT_DEBOUNCE_MS / 1000) * 1_000)
      // 重启后仍在静默窗口内：继续静默，避免重启导致自激
      const lastFired = this.stateFired[task.id]
      if (typeof lastFired === 'number') {
        const until = lastFired + (when.quietSeconds ?? DEFAULT_QUIET_SECONDS) * 1_000
        if (until > Date.now()) this.suppressUntil.set(task.id, until)
      }
      let pendingReason = ''
      try {
        const watcher = watch(target, { recursive: true }, (eventType, filename) => {
          const now = Date.now()
          const until = this.suppressUntil.get(task.id) ?? 0
          if (now < until) {
            this.fileLog(`静默忽略 ${task.id}（${eventType}${filename ? `：${String(filename)}` : ''}，剩 ${Math.ceil((until - now) / 1000)}s）`)
            return
          }
          pendingReason = `文件变化（${eventType}${filename ? `：${String(filename)}` : ''}）`
          for (const timer of this.debounceTimers) clearTimeout(timer)
          this.debounceTimers.clear()
          const debounce = setTimeout(() => {
            this.debounceTimers.delete(debounce)
            if (pendingReason.length === 0) return
            const reason = pendingReason
            pendingReason = ''
            void this.fire(task, reason)
          }, debounceMs)
          this.debounceTimers.add(debounce)
        })
        // 监视目标被删/改名/权限变化时 Node 会 emit error；没监听会变成未捕获异常，常驻进程直接崩
        watcher.on('error', (error) => {
          this.log(`监视出错：${task.id} — ${String(error)}`)
          this.fileLog(`监视出错 ${task.id} — ${String(error)}`)
        })
        this.watchers.push(watcher)
        this.log(`已登记：${task.id}（监视 ${target}，去抖 ${debounceMs / 1000}s，静默 ${when.quietSeconds ?? DEFAULT_QUIET_SECONDS}s）`)
        this.fileLog(`登记 ${task.id}（监视 ${target}）`)
      } catch (error) {
        this.log(`监视登记失败：${task.id} — ${String(error)}`)
        this.fileLog(`监视登记失败 ${task.id} — ${String(error)}`)
      }
    }
    return true
  }

  /**
   * every 任务的下一次触发：按上次触发时间对齐。
   * - 没触发过：一个间隔后；
   * - 间隔还没走完（例如重启很快）：等剩余时间；
   * - 错过了一个或多个间隔：从现在起再等一个间隔（不补发）。
   */
  private scheduleEvery(task: AutomationTask, everyMs: number, minutes: number): void {
    const last = this.stateFired[task.id]
    let delay = everyMs
    if (typeof last === 'number') {
      const elapsed = Date.now() - last
      delay = elapsed >= everyMs ? everyMs : everyMs - elapsed
    }
    this.timers.push(setTimeout(() => {
      void this.fire(task, `每 ${minutes} 分钟`)
      this.scheduleEvery(task, everyMs, minutes)
    }, delay))
  }

  /** 条件命中：防抖判定 + 记录 + 发出触发事件（不做投递）。 */
  private async fire(task: AutomationTask, reason: string): Promise<void> {
    const at = Date.now()
    const last = this.lastFire.get(task.id) ?? 0
    if (at - last < MIN_GAP_MS) {
      this.fileLog(`间隔不足丢弃 ${task.id}（距上次 ${at - last}ms）`)
      return
    }
    this.lastFire.set(task.id, at)
    // 记上次触发时间并落盘：重启后不重复、不补发
    this.stateFired[task.id] = at
    this.persistState()
    if (task.when.kind === 'watch') {
      const quiet = (task.when.quietSeconds ?? DEFAULT_QUIET_SECONDS) * 1_000
      this.suppressUntil.set(task.id, at + quiet)
    }
    const stamp = new Date(at).toLocaleString('zh-CN', { hour12: false })
    this.log(`触发：${task.title}（${task.id}）— ${reason} @ ${stamp}`)
    this.fileLog(`触发 ${task.id}（${task.title}）— ${reason}`)
    this.firedCount += 1
    this.fileLog(`投递入队 ${task.id}`)
    this.emit({ task, reason, at })
  }

  stop(): void {
    for (const timer of this.timers) { clearInterval(timer); clearTimeout(timer) }
    for (const timer of this.debounceTimers) clearTimeout(timer)
    for (const watcher of this.watchers) watcher.close()
    this.log(`已停止（本次共触发 ${this.firedCount} 次）`)
    this.fileLog(`停止（共触发 ${this.firedCount} 次）`)
    if (active === this) active = undefined
  }

  fired(): number {
    return this.firedCount
  }
}
