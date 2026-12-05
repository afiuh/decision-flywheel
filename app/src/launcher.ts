/**
 * 作品 launcher：用作品自带的内核（kernel/dsh-kernel）起 profile 树。
 * profile 根 cordis.yml 是空列表，树由同目录的 cordis.patch.yml 组成。
 */

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  boot,
  loadProfileDirectory,
  readProfilePatches,
  PROFILE_PATCH_FILENAME,
  type ProfileContext,
} from '@deepseek-ai/dsh-app-boot'
import { provideCmdline } from '@deepseek-ai/dsh-cmdline'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { extractChatDelta, extractChatEvent, extractChatMessage } from './hooks/chat.ts'
import { createChatSend } from './hooks/chat-send.ts'
import { startPipeHub } from './hooks/pipe.ts'
import { teeStream } from './hooks/stream.ts'
import { createSessionCommand } from './hooks/session-send.ts'
import { extractSessionEvent, sessionSnapshot } from './hooks/session-view.ts'
import { instancesFingerprint, readInstances } from './hooks/instances-view.ts'
import { consumePendingCompression, runCompression } from './compress-tool.ts'
import { createSessionManager } from './session-manager.ts'
import { allocatePort, defaultRegistryFile, listInstances, registerInstance, unregisterInstance } from './instance-registry.ts'

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url))
const PROFILE_DIR = here('../profile')
const INSTALL_ANCHOR = here('../package.json')
const BIN = 'aih'

const home = process.env.DSH_HOME ?? resolveDshHome()
const patchPath = join(PROFILE_DIR, PROFILE_PATCH_FILENAME)

// profile 根必须是空入口列表：树由 patch 组成
writeFileSync(join(PROFILE_DIR, 'cordis.yml'), '[]\n')

const profile = loadProfileDirectory(BIN, PROFILE_DIR, INSTALL_ANCHOR)
const profileContext: ProfileContext = {
  name: BIN,
  dir: PROFILE_DIR,
  patchPath,
  installAnchor: INSTALL_ANCHOR,
  cwd: process.cwd(),
  home,
  startedBundles: [],
  overlayPaths: [],
  telemetryDisabledEnv: process.env.DSH_TELEMETRY_DISABLED,
}

const patches = readProfilePatches(BIN, profileContext, profile)
let shuttingDown = false
async function shutdown(ctx: { dispose(): Promise<void> } | undefined, code: number): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  try {
    const target = ctx as unknown as { dispose?: () => Promise<void>; root?: { dispose?: () => Promise<void> } }
    if (typeof target?.dispose === 'function') await target.dispose()
    else if (typeof target?.root?.dispose === 'function') await target.root.dispose()
  } catch (error) {
    console.error('[aih] dispose 失败：', error)
  }
  process.exitCode = code
  // 让 stdout 落地，避免日志被截断
  await new Promise<void>(resolve => process.stdout.write('', () => resolve()))
}

const ctx = await boot(BIN, join(PROFILE_DIR, 'cordis.yml'), patches, async (hostCtx) => {
  hostCtx.provide('profileContext', profileContext)
  provideCmdline(hostCtx, {
    args: process.argv.slice(3),
    exit: (code: number) => { void shutdown(ctx as unknown as { dispose(): Promise<void> }, code) },
  })
})
process.on('SIGINT', () => { void shutdown(ctx, 130) })
process.on('SIGTERM', () => { void shutdown(ctx, 143) })

console.log('[aih] 树已挂载')
for (const name of ['sessions', 'tools', 'systemPrompt', 'agents', 'loader', 'llm', 'aihInstance'] as const) {
  const service = ctx.get(name) as unknown
  console.log(`  service ${name}: ${service === undefined ? 'MISSING' : typeof service}`)
}

// 启动自检：实例没加载 = 作品降级成裸 agent（无提示词/无工具/无守卫），不允许这样跑
const loadedInstance = ctx.get('aihInstance') as { dir?: string; automation?: { tasks: unknown[] } } | undefined
if (typeof loadedInstance?.dir !== 'string') {
  console.error('[aih] 启动自检失败：aihInstance 缺失（实例没加载），插件树会降级成裸 agent，中止启动')
  await shutdown(ctx, 2)
} else if (ctx.get('aihUnlock') === undefined) {
  // 解锁/收口插件 inject aihUnlock：缺了它们全部 PENDING，作品是「工具不注册 + 收口不生效」的静默空壳
  console.error('[aih] 启动自检失败：aihUnlock 缺失（解锁判定/收口不会生效），中止启动')
  await shutdown(ctx, 3)
} else {
  console.log('[aih] 实例已加载：', loadedInstance.dir)
}
// ---- 创建 agent：demo = 跑一轮验证；live = 常驻，等自动任务触发 ----
if (typeof loadedInstance?.dir === 'string') {
// 会话事件日志（自研持久化，B 方案）：每会话 logs/conversations/<id>.jsonl；
// 重启时读回事件作为 seed 重放（不依赖 dsh 内置存储）。
const conversationDir = join(loadedInstance.dir, 'logs', 'conversations')
mkdirSync(conversationDir, { recursive: true })
const conversationFile = (id: string): string => join(conversationDir, `${id}.jsonl`)
// 每会话最后已落盘的 seq（重启后从日志恢复；用于只增去重）
const lastSeq = new Map<string, number>()
function loadSeed(id: string): unknown[] {
  try {
    const events = readFileSync(conversationFile(id), 'utf8')
      .split('\n')
      .filter(line => line.trim() !== '')
      .map(line => JSON.parse(line))
    let maxSeq = -1
    for (const event of events) {
      const seq = Number((event as { seq?: unknown })?.seq)
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq
    }
    lastSeq.set(id, maxSeq)
    return events
  } catch {
    return []
  }
}

const manager = await createSessionManager({
  // 固定主会话 id：重启后用同一 id 从持久化存储恢复历史
  initialId: 'aih-main',
  createAgent: async (id) => {
    const agents = ctx.get('agents') as any
    const agentOptions = { provider: 'deepseek-official', model: 'deepseek-flash' }
    // 自研持久化（B）：从会话事件日志读 seed，重放历史（不依赖 dsh 存储）
    const seed = loadSeed(id)
    if (seed.length > 0) console.log('[aih][session] 用事件日志恢复会话:', id, `（${String(seed.length)} 条事件）`)
    const created = await agents.create({ sessionId: id, ...(seed.length > 0 ? { seed } : {}), agentOptions })
    await (ctx.get('aihUnlock') as any)?.ensureSession?.(id)
    return created.agent as { followup(message: unknown): void; cancel(cause: unknown): void }
  },
})
console.log('[aih] agent 已创建，session:', manager.active())
console.log('[aih][debug] sessionPersistence:', (ctx.get('sessionPersistence') as { constructor?: { name?: string } } | undefined)?.constructor?.name ?? 'undefined')

// 默认常驻：启动后监听端口、等命令（跑完就退的一次性演示用 AIH_MODE=demo 显式指定）
const mode = process.env.AIH_MODE ?? 'live'

// 探针：验证模型流能否流到 hook（不接前端、不改主链）
if (process.env.AIH_STREAM_PROBE === '1') {
  ctx.on('llm/stream', (options: unknown, next: () => AsyncIterable<{ type?: unknown; text?: unknown }>) =>
    teeStream(next(), (part, text) => console.log('[aih][probe] delta', part, JSON.stringify(text.slice(0, 40)))))
}

if (mode === 'live') {
  // 常驻：条件（定时/文件变化）→ 给本会话投递消息 → 轮子自动跑一轮
  const { loadAutomation, validateTask, startAutopilot } = await import('./autopilot.ts')
  const dir = loadedInstance.dir
  // 任务统一从实例加载器（aihInstance）取：生成器产物 + 运行期追加已由它合并
  // AIH_AUTOMATION_FILE 只用于测试覆盖任务文件
  const override = process.env.AIH_AUTOMATION_FILE
  const tasks = override !== undefined
    ? loadAutomation(dir, override)
    : (loadedInstance.automation?.tasks ?? [])
  for (const task of tasks) validateTask(task as never, dir)
  console.log(`[aih] 常驻模式（AIH_MODE=live）：${tasks.length} 个自动任务，实例 ${dir}`)
  // 没任务就不启动调度器：没有“空转”的单例，也没有无意义的日志文件
  const mainSessionId = manager.list()[0]?.id ?? manager.active()
  const autopilot = tasks.length === 0 ? undefined : startAutopilot({
    agent: { followup: (message: unknown) => manager.agentFor(mainSessionId)?.followup(message) } as unknown as { followup(message: unknown): Promise<unknown> },
    tasks,
    baseDir: dir,
    logFile: join(dir, 'logs', 'automation.log'),
  })
  // 观测投递是否真的进了会话（无模型 key 时也能看到 turn/start）
  const sessions = ctx.get('sessions') as any
  const trace = process.env.AIH_LIVE_TRACE === '1'
    ? setInterval(() => {
      const session = sessions.get(manager.active())
      const events = session?.snapshotEvents() as { type: string }[] | undefined
      if (events) console.log('[aih][trace] 事件数', events.length, '最近：', events.slice(-4).map((event) => event.type).join(','))
    }, 2_000)
    : undefined
  // 数据出口（10）：可复用管线 —— 每条通道只注册「快照 + 命令」，业务边界都在 hook 里
  const registry = { file: defaultRegistryFile(here('..')) }
  const instanceName = basename(loadedInstance.dir)
  // 子侧兜底：AIH_HOOK_PORT 若已被别的 running 实例占用（dir 不同），不硬用，改走 allocatePort。
  // 这样即使父进程还是旧代码（把端口环境变量传下来），新起的子进程也不会撞端口。
  const wanted = process.env.AIH_HOOK_PORT !== undefined ? Number(process.env.AIH_HOOK_PORT) : undefined
  const taken = wanted !== undefined && listInstances(registry).some(entry =>
    entry.status === 'running' && entry.port === wanted && entry.dir !== loadedInstance.dir)
  const hookPort = wanted !== undefined && !Number.isNaN(wanted) && !taken ? wanted : allocatePort(registry)
  registerInstance(registry, { name: instanceName, dir: loadedInstance.dir, port: hookPort, pid: process.pid })
  console.log(`[aih][registry] 已登记实例 ${instanceName} → 端口 ${String(hookPort)}（pid ${String(process.pid)}）`)
  const pipe = startPipeHub({ port: hookPort })
  // 每会话一条 chat 通道（chat.<sessionId>）：快照读该会话历史、命令投递到该会话
  const chatChannels = new Set()
  function registerChatChannel(sessionId) {
    if (chatChannels.has(sessionId)) return
    chatChannels.add(sessionId)
    pipe.register(`chat.${sessionId}`, {
      snapshot: () => ((sessions.get(sessionId)?.deriveMessages() ?? []) as Array<{ role?: unknown; content?: unknown }>)
        .map(message => extractChatMessage(message))
        .filter(item => item !== null),
      onCommand: (body) => createChatSend({ followup: (message) => { manager.agentFor(sessionId)?.followup(message) } }).command(body),
    })
  }
  registerChatChannel(manager.active())
  // 兼容通道：chat.messages = 活跃会话（旧前端）
  pipe.register('chat.messages', {
    snapshot: () => ((sessions.get(manager.active())?.deriveMessages() ?? []) as Array<{ role?: unknown; content?: unknown }>)
      .map(message => extractChatMessage(message))
      .filter(item => item !== null),
    onCommand: (body) => createChatSend({ followup: (message) => { manager.currentAgent().followup(message) } }).command(body),
  })
  // sessions 通道：会话列表（前端「对话」索引）
  pipe.register('sessions', {
    snapshot: () => manager.list(),
    onCommand: () => ({ v: 1, ok: false, error: 'sessions 通道只读' }),
  })
  // session 通道：新建 / 打断 + 状态（new 时清空 chat，前端不用重连）
  const sessionCmd = createSessionCommand({
    active: () => manager.active(),
    create: () => manager.create(),
    cancel: () => manager.cancel(),
  })
  pipe.register('session', {
    snapshot: () => [sessionSnapshot(manager.active())],
    onCommand: async (body) => {
      const result = await sessionCmd.command(body)
      if (result.ok && result.sessionId !== undefined) {
        registerChatChannel(result.sessionId)
        pipe.broadcast('sessions', 'set', { snapshot: true, items: manager.list() })
        pipe.broadcast('chat.messages', 'set', { snapshot: true, items: [] })
        // 新会话：状态快照也广播一次（前端不用等下一次 turn 事件）
        pipe.broadcast('session', 'set', { snapshot: true, items: [sessionSnapshot(manager.active())] })
      }
      return result
    },
  })
  // instances 通道：快照直接读注册表文件（实时），内容变了轮询推 set
  pipe.register('instances', {
    snapshot: () => readInstances(registry.file),
    onCommand: () => ({ v: 1, ok: false, error: 'instances 通道只读' }),
  })
  let instancesPrint = instancesFingerprint(readInstances(registry.file))
  const instancesTimer = setInterval(() => {
    const items = readInstances(registry.file)
    const print = instancesFingerprint(items)
    if (print === instancesPrint) return
    instancesPrint = print
    pipe.broadcast('instances', 'set', { snapshot: true, items })
  }, 2_000)
  // 自研持久化（只增不减，像 seq 与 surface 的关系）：
  // - 日志记录全量事件，seq 单调递增；压缩只改 surface（会话视图），日志不裁剪、不覆盖；
  // - seed 重放不会重复写：按每会话最后 seq 去重（重启后从日志文件恢复 lastSeq）。
  const unsubscribeLog = ctx.on('session/event', (session, event) => {
    const id = String((session as { id?: unknown })?.id ?? '')
    if (id === '') return
    const seq = Number((event as { seq?: unknown })?.seq)
    if (Number.isFinite(seq)) {
      const prev = lastSeq.get(id) ?? -1
      if (seq <= prev) return
      lastSeq.set(id, seq)
    }
    try {
      appendFileSync(conversationFile(id), `${JSON.stringify(event)}\n`)
    } catch (error) {
      console.error('[aih][log] 会话事件写盘失败：', String((error as Error)?.message ?? error))
    }
  })
  const unsubscribeChat = ctx.on('session/event', (session, event) => {
    const id = String((session as { id?: unknown })?.id ?? '')
    if (id === '') return
    const item = extractChatEvent(event as { type?: unknown; data?: unknown })
    if (item === null) return
    pipe.broadcast(`chat.${id}`, 'append', { item })
    if (id === manager.active()) pipe.broadcast('chat.messages', 'append', { item })
  })
  const unsubscribeSession = ctx.on('session/event', (session, event) => {
    const id = String((session as { id?: unknown })?.id ?? '')
    if (id === '') return
    const state = extractSessionEvent(id, event as { type?: unknown; data?: unknown })
    if (state === null) return
    pipe.broadcast('session', 'append', { item: state })
    pipe.broadcast('sessions', 'set', { snapshot: true, items: manager.list() })
  })
  // 压缩：工具只登记请求，turn/end 之后执行（dsh compaction 不允许 open turn）
  const unsubscribeCompress = ctx.on('session/event', (session, event) => {
    if ((event as { type?: unknown })?.type !== 'turn/end') return
    const id = String((session as { id?: unknown })?.id ?? '')
    if (id === '') return
    const request = consumePendingCompression(id)
    if (request === undefined) return
    console.log('[aih][compress] turn/end 触发压缩：', id, JSON.stringify(request))
    const agentsService = ctx.get('agents') as any
    const agent = agentsService?.get?.(id)
    const tokenMeter = ctx.get('tokenMeter') as any
    const sessionsService = ctx.get('sessions') as any
    if (agent === undefined || tokenMeter === undefined || sessionsService === undefined) return
    // turn/end 事件发布中不能向 session append（reenter 禁止）：下一个事件循环再执行
    setTimeout(() => {
    void runCompression({ session: agent.session, agent, tokenMeter, sessions: sessionsService, request })
      .then(result => {
        console.log('[aih][compress] 完成：', result)
        pipe.broadcast(`chat.${id}`, 'append', { item: { v: 1, role: 'assistant', kind: 'message', text: `[压缩] ${result}`, ts: Date.now() } })
      })
      .catch((error: unknown) => {
        console.error('[aih][compress] 失败：', String((error as Error)?.message ?? error))
        pipe.broadcast(`chat.${id}`, 'append', { item: { v: 1, role: 'assistant', kind: 'error', text: `压缩失败：${String((error as Error)?.message ?? error)}`, ts: Date.now() } })
      })
    }, 0)
  })
  // 流式：模型 chunk 分一支给 hook 抽帧，主链照常
  const unsubscribeStream = ctx.on('llm/stream', (options: unknown, next: () => AsyncIterable<{ type?: unknown; text?: unknown }>) =>
    teeStream(next(), (chunk) => {
      const delta = extractChatDelta(chunk)
      if (delta === null) return
      const sid = String((options as { sessionId?: unknown } | null | undefined)?.sessionId ?? '')
      if (sid !== '') pipe.broadcast(`chat.${sid}`, 'delta', { part: delta.part, text: delta.text })
      if (sid === manager.active()) pipe.broadcast('chat.messages', 'delta', { part: delta.part, text: delta.text })
    }))
  console.log(autopilot === undefined ? '[aih] 没有自动任务，不启动调度器（Ctrl+C 退出）' : '[aih] 等待自动触发（Ctrl+C 退出）')
  // 信号统一：SIGINT / SIGTERM 都「停调度器 → 清 trace → 退出」，避免 SIGTERM 下进程不退出
  await new Promise<void>((resolve) => {
    const finish = () => {
      autopilot?.stop()
      pipe.stop()
      if (typeof unsubscribeLog === 'function') unsubscribeLog()
      if (typeof unsubscribeChat === 'function') unsubscribeChat()
      if (typeof unsubscribeSession === 'function') unsubscribeSession()
      if (typeof unsubscribeCompress === 'function') unsubscribeCompress()
      if (typeof unsubscribeStream === 'function') unsubscribeStream()
      unregisterInstance(registry, instanceName)
      clearInterval(instancesTimer)
      if (trace !== undefined) clearInterval(trace)
      resolve()
    }
    process.once('SIGINT', finish)
    process.once('SIGTERM', finish)
  })
  await shutdown(ctx, 0)
} else {
const demoPrompt = process.env.AIH_DEMO_PROMPT ?? [
  '按顺序做四件事，每件做完再下一个，不要跳步：',
  '1) 用 open_network 打开「样例企业」根节点',
  '2) 用 create_instance 把样例企业落成一个店长实例：name=样例企业-店长，role=样例企业的店长，goal=把关键岗位的经验变成可执行可验证的资产',
  '3) 用 node_write 在样例企业根节点写回一句：已生成实例「样例企业-店长」',
  '4) 收尾并说明启动命令',
].join('\n')
await manager.currentAgent().followup(createUserMessage({
  content: [{ type: 'text', text: demoPrompt }],
  source: { kind: 'user' },
}))
console.log('[aih] followup 已排队并唤醒，等待一轮…')

await (manager.currentAgent() as unknown as { whenIdle?: () => Promise<void> }).whenIdle?.()
await new Promise(resolve => setTimeout(resolve, 3_000))

const sessions = ctx.get('sessions') as any
const session = sessions.get(manager.active())
const events = session.snapshotEvents() as { type: string }[]
console.log('[aih] 会话事件:', events.map(event => event.type).join(', '))
const toolEvents = events.filter(event => event.type === 'tool/call' || event.type === 'tool/result')
for (const event of toolEvents) {
  console.log('  ', event.type, JSON.stringify(event.data).slice(0, 600))
}
const messages = session.deriveMessages() as { role: string; content: unknown }[]
for (const message of messages.slice(-2)) {
  console.log(`  ${message.role}: ${JSON.stringify(message.content).slice(0, 200)}`)
}
}
}
await shutdown(ctx, 0)
