/**
 * 工具注册表。
 *
 * general 层：通用能力（假实现）。
 * network 层：读公用决策库 + 写实例网络库。
 *   - 读：先查实例网络库（<实例>/networks/<网络>），没有则查公用库；
 *   - 写：只写实例网络库，不动公用母本；
 *   - 读法规则复用加载器（先读根 / 同层或下一层 / 一次一组），按会话隔离。
 */

import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { existsSync, renameSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ReaderSessions, depthOf, parentOf } from './reader.ts'
import { generateInstance } from './generator.ts'
import { PI_TOOL_ENTRIES } from './pi-tools.ts'
import { WEB_TOOL_ENTRIES } from './web-tools.ts'
import { GIT_TOOL_ENTRIES } from './git-tools.ts'
import { DELETE_TOOL_ENTRIES } from './delete-tools.ts'
import { RENDERER_TOOL_ENTRIES } from './renderer-tools.ts'
import { COMPRESS_TOOL_ENTRIES } from './compress-tool.ts'
import {
  EXTRA_FILENAME,
  getActiveAutopilot,
  loadAutomation,
  loadExtraAutomation,
  validateTask,
  type AutomationTask,
} from './autopilot.ts'
import { launchInstance } from './instance-launcher.ts'
import { rebuildInstance } from './instance-rebuild.ts'

export type Impl = (args: unknown, ctx: { step: number; sessionId?: string; instanceDir?: string; writableRoots?: string[]; agent?: unknown; runtime?: unknown }) => Promise<string>

export interface ImplEntry {
  description: string
  parameters: Record<string, unknown>
  toolset?: string
  /** 是否会改动外部现实（写业务文件等）；写网络节点不算 */
  mutates?: boolean
  run: Impl
}

/** 公用决策库根目录（随作品分发，只读母本） */
const LIBRARY_DIR = fileURLToPath(new URL('../networks', import.meta.url))
/** app 根目录（launcher.ts 所在层）。 */
const APP_ROOT = fileURLToPath(new URL('..', import.meta.url))
const MAX_CHARS = 4000

interface NetworkEntry {
  name: string
  path: string
  root: string
  kind: string
  note?: string
}

interface LibraryIndex {
  name: string
  networks: NetworkEntry[]
}

interface NetworkLocation {
  name: string
  dir: string
  root: string
  source: 'library' | 'instance'
}

const sessions = new ReaderSessions()

async function loadIndex(): Promise<LibraryIndex> {
  return JSON.parse(await readFile(join(LIBRARY_DIR, 'library.json'), 'utf8')) as LibraryIndex
}

async function listInstanceNetworks(instanceDir: string): Promise<string[]> {
  try {
    const entries = await readdir(join(instanceDir, 'networks'), { withFileTypes: true })
    return entries.filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
  } catch {
    return []
  }
}

/** 网络名白名单：不含分隔符、不是 . / ..、不是绝对路径。 */
function assertNetworkName(name: string): string {
  if (name.trim() === '' || name === '.' || name === '..' || /[/\\]/u.test(name) || isAbsolute(name)) {
    throw new Error(`网络名 ${name} 不合法：不能含路径分隔符、不能是 . 或 ..、不能是绝对路径`)
  }
  return name
}

/** 实例网络库下的网络目录；先校名，再校目录仍在网络库内。 */
function networkDirOf(instanceDir: string, name: string): string {
  assertNetworkName(name)
  const base = join(instanceDir, 'networks')
  const dir = resolve(base, name)
  const inside = relative(base, dir)
  if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw new Error(`网络名 ${name} 不在实例网络库内`)
  }
  return dir
}

/** 节点目标路径；越界判定用 `..` + 分隔符，避免误伤 `..notes.md` 这类合法名。 */
function nodeTargetOf(dir: string, rel: string): string {
  const target = resolve(dir, rel)
  const inside = relative(dir, target)
  if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw new Error(`节点路径 ${rel} 不在网络内`)
  }
  return target
}

/** 定位网络：先实例库、后公用库。 */
async function locateNetwork(name: string, instanceDir?: string): Promise<NetworkLocation> {
  if (instanceDir !== undefined) {
    const dir = networkDirOf(instanceDir, name)
    const root = `${name}.md`
    try {
      await stat(join(dir, root))
      return { name, dir, root, source: 'instance' }
    } catch {
      // 实例库没有，落到公用库
    }
  }
  const index = await loadIndex()
  const entry = index.networks.find(network => network.name === name)
  if (entry === undefined) {
    const available = [...index.networks.map(network => network.name), ...instanceDir === undefined ? [] : await listInstanceNetworks(instanceDir)]
    throw new Error(`找不到网络 ${name}；可用：${available.join(' / ') || '（无）'}`)
  }
  return { name, dir: resolve(LIBRARY_DIR, entry.path), root: entry.root, source: 'library' }
}

function asRecord(args: unknown): Record<string, unknown> {
  return (args ?? {}) as Record<string, unknown>
}

function asString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value === '') throw new Error(`参数 ${field} 需要一个非空字符串`)
  return value
}

function readerFor(sessionId: string | undefined, location: NetworkLocation) {
  // key 带 dir：同一进程里 sample 与 meta-agent 都有「样例企业」时不会共用读法状态
  return sessions.reader(sessionId ?? 'default', `${location.source}:${location.name}:${location.dir}`, location.dir, location.root)
}

async function readBody(reader: ReturnType<typeof readerFor>, rel: string, offset = 0): Promise<string> {
  let text: string
  try {
    text = await readFile(reader.absolute(rel), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      const dir = dirname(reader.absolute(rel))
      let available: string[] = []
      try {
        available = (await readdir(dir))
          .filter(file => file.endsWith('.md') && file !== '节点模板.md')
          .sort()
          .slice(0, 10)
      } catch {
        // 目录也不存在
      }
      throw new Error(`节点不存在：${rel}` +
        (available.length > 0 ? `；该目录可用：${available.join('、')}` : '；该目录不存在或是空目录'))
    }
    throw error
  }
  const end = offset + MAX_CHARS
  const body = text.length > end
    ? `${text.slice(offset, end)}\n…（已截断：原 ${text.length} 字符，本段 ${offset}-${end}；续读用 offset=${end}）`
    : text.slice(offset)
  return `[${rel}]${offset > 0 ? `（offset ${offset}）` : ''}\n\n${body}`
}

async function brief(reader: ReturnType<typeof readerFor>, rel: string): Promise<string> {
  const text = await readFile(reader.absolute(rel), 'utf8')
  const title = text.split('\n').find(line => line.trim().startsWith('# '))
    ?? text.split('\n').find(line => line.trim() !== '')
    ?? ''
  return `${rel} — ${title.replace(/^#\s*/u, '').trim()}`
}

async function relations(reader: ReturnType<typeof readerFor>, rel: string): Promise<string> {
  const parent = parentOf(rel)
  const [children, siblings] = await Promise.all([reader.childrenOf(rel), reader.siblingsOf(rel)])
  return [
    `父：${parent === undefined ? '（无，根）' : parent}`,
    `子：${children.length === 0 ? '（无）' : children.join('、')}`,
    `兄弟：${siblings.length === 0 ? '（无）' : siblings.join('、')}`,
  ].join('\n')
}

/** 标题净化：去换行/首尾空白；空标题拒绝。 */
function sanitizeTitle(title: string): string {
  const cleaned = title.replace(/[\r\n]+/gu, ' ').trim()
  if (cleaned === '') throw new Error('节点标题不能为空')
  return cleaned
}

/** 正文不能伪造父链（父级由工具生成）。 */
function assertBodySafe(body: string): void {
  if (/\*\*父级\*\*\s*[:：]/u.test(body)) {
    throw new Error('正文不能包含「**父级**：」行——父链由 node_write 生成，不能手写')
  }
}

/** 原子写：先写临时文件再 rename，避免半截 JSON/半截节点。 */
async function writeAtomic(target: string, content: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true })
  const tmp = `${target}.tmp-${String(process.pid)}-${String(Date.now())}`
  await writeFile(tmp, content)
  renameSync(tmp, target)
}

/** 由 title/body 生成节点文件内容与目标路径（含越界校验）。 */
function buildNodeFile(networkDir: string, rel: string, rawTitle: string, rawBody: string): {
  target: string
  content: string
  existed: boolean
} {
  const target = nodeTargetOf(networkDir, rel)
  const title = sanitizeTitle(rawTitle)
  assertBodySafe(rawBody)
  const parent = parentOf(rel)
  const content = `# ${title}\n\n**父级**：${parent === undefined ? '无（根节点）' : `[${parent}](../${parent})`}\n\n${rawBody}\n`
  return { target, content, existed: existsSync(target) }
}

function tempDir(instanceDir: string): string {
  return join(instanceDir, 'temp')
}

function tempRecordPath(instanceDir: string, network: string, rel: string): string {
  const key = createHash('sha1').update(`${network}/${rel}`).digest('hex').slice(0, 16)
  return join(tempDir(instanceDir), `${key}.json`)
}

interface TempRecord {
  session: string
  network: string
  path: string
  original: string | null
  at: string
}

export const IMPLS: Record<string, ImplEntry> = {
  // 复用 pi 的原生工具（read/write/bash/find/grep/ls），沙箱在 pi-tools 里注入
  ...PI_TOOL_ENTRIES,
  ...WEB_TOOL_ENTRIES,
  ...GIT_TOOL_ENTRIES,
  ...DELETE_TOOL_ENTRIES,
  ...RENDERER_TOOL_ENTRIES,
  ...COMPRESS_TOOL_ENTRIES,
  // ---- general 层 ----
  env_read: {
    description: '读取当前工作环境：实例目录、工作目录、平台（不读环境变量里的密钥）',
    parameters: { type: 'object', properties: {} },
    toolset: 'general-read',
    run: async (_args, ctx) => JSON.stringify({
      instanceDir: ctx.instanceDir ?? null,
      cwd: process.cwd(),
      platform: `${process.platform}/${process.arch}`,
      node: process.version,
    }, null, 2),
  },
  clock_now: {
    description: '读取当前时间（ISO 与本地时区）',
    parameters: { type: 'object', properties: {} },
    toolset: 'general-read',
    run: async () => {
      const now = new Date()
      return JSON.stringify({ iso: now.toISOString(), local: now.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) })
    },
  },
  ask_user: {
    description: '向用户提一个问题并停下：问题写入 ask/ 目录，返回后收尾，等用户回答再继续（不要自己猜答案）',
    parameters: {
      type: 'object',
      properties: {
        question: { type: 'string', description: '要问用户的问题' },
        options: { type: 'string', description: '可选：候选选项，用 / 分隔（如 A/B）' },
      },
      required: ['question'],
    },
    toolset: 'general-read',
    mutates: false,
    run: async (args, ctx) => {
      if (ctx.instanceDir === undefined) throw new Error('当前会话没有实例目录，不能提问')
      const record = asRecord(args)
      const question = asString(record.question, 'question')
      const options = typeof record.options === 'string' ? record.options.trim() : ''
      const id = `ask-${String(Date.now())}`
      await mkdir(join(ctx.instanceDir, 'ask'), { recursive: true })
      await writeFile(join(ctx.instanceDir, 'ask', `${id}.md`), [
        '# 向用户提问', '', question,
        ...(options === '' ? [] : ['', `选项：${options}`]),
        '', `时间：${new Date().toISOString()}`,
      ].join('\n') + '\n')
      return `已向用户提问（记录 ask/${id}.md）：${question}${options === '' ? '' : `\n选项：${options}`}\n等用户回答，不要继续猜。`
    },
  },
  create_instance: {
    description: '根据一个决策网络创建一个新的智能体实例，生成后**自动启动**（spawn launcher、分配端口、登记注册表），返回「已启动：name → 端口 N（pid P）」。前置：先用 library_list/open_network 确认网络存在（先查实例库、再查公用库）；实例名只允许字母/数字/中文/下划线/点/横线，不能是 . 或 ..；同名实例拒绝重建（要改已生成实例请用 instance_rebuild）；启动失败会返回手动启动命令。mutates：会收回 general-write',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '实例名（目录名，如 样例企业-店长；只允许字母/数字/中文/下划线/点/横线）' },
        network: { type: 'string', description: '所依据的决策网络名（先查调用方实例库、再查公用库；可用 library_list 确认）' },
        role: { type: 'string', description: '岗位/角色描述（写进 identity 段，说明这个实例是谁、负责什么）' },
        goal: { type: 'string', description: '这个实例要达成的目的（一句话，可验证）' },
        notes: { type: 'string', description: '可选：额外注意点（写进 notes 段，如交接/口径）' },
      },
      required: ['name', 'network', 'role', 'goal'],
    },
    toolset: 'general-write',
    mutates: true,
    run: async (args, ctx) => {
      if (ctx.instanceDir === undefined) throw new Error('当前会话没有实例目录，不能生成实例')
      const record = asRecord(args)
      const result = await generateInstance({
        name: asString(record.name, 'name'),
        network: asString(record.network, 'network'),
        role: asString(record.role, 'role'),
        goal: asString(record.goal, 'goal'),
        ...(typeof record.notes === 'string' && record.notes.trim() !== '' ? { notes: record.notes } : {}),
        instancesDir: dirname(ctx.instanceDir),
        // 网络来源跟调用实例走（实例隔离）：先在调用方自己的网络库里找
        sourceInstanceDir: ctx.instanceDir,
      })
      // 生成完就启动：spawn 一个 launcher（自己分配端口并登记注册表）
      let launchText: string
      try {
        const launched = await launchInstance({ dir: result.dir, appDir: APP_ROOT })
        launchText = `已启动：${launched.name} → 端口 ${String(launched.port)}（pid ${String(launched.pid)}）`
      } catch (error) {
        launchText = `实例已生成但启动失败：${String((error as Error)?.message ?? error)}；可手动启动：AIH_INSTANCE_DIR=${result.dir} AIH_MODE=live node app/src/launcher.ts`
      }
      return [
        `created: 实例 ${String(record.name)} → ${result.dir}`,
        `网络副本：${result.networkDir}`,
        `提示词段：${result.segments.map(segment => `${segment.name}@${String(segment.order)}`).join(' / ')}`,
        `工具集：${result.toolsets.join(' / ')}`,
        `启动：${launchText}`,
      ].join('\n')
    },
  },
  instance_rebuild: {
    description: '重建一个已启动的实例：停旧进程 → 重跑生成器（--force，新提示词/工具集/网络副本）→ 重新启动（新端口）。用于实例迭代后让新前缀生效；不能重建当前实例自己',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '实例名（目录名，如 样例企业-店长）' },
      },
      required: ['name'],
    },
    toolset: 'general-read',
    // 重建改的是实例配置（判断载体），不是业务数据；不触发「写业务 → 回网络层」的解锁规则
    mutates: false,
    run: async (args, ctx) => {
      if (ctx.instanceDir === undefined) throw new Error('当前会话没有实例目录，不能重建实例')
      const name = asString(asRecord(args).name, 'name')
      if (name === basename(ctx.instanceDir)) throw new Error('不能重建当前实例自己（会杀掉当前进程）')
      const dir = join(dirname(ctx.instanceDir), name)
      if (!existsSync(dir)) throw new Error(`找不到实例目录：${dir}`)
      const result = await rebuildInstance({ dir, appDir: APP_ROOT })
      return [
        `已重建：${result.name} → 端口 ${String(result.port)}（pid ${String(result.pid)}）`,
        `生成器输出：${result.generated.slice(0, 4).join(' / ')}`,
      ].join('\n')
    },
  },
  automation_add: {
    description: '给当前实例加一个自动任务：条件（定时/文件变化）满足时给本对话发一条消息，AI 自动跑一轮。任务写进 automation.extra.json（生成器不覆盖），运行中的 autopilot 会热注册；重启后仍生效',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '任务 id（唯一，如 temperature-patrol）' },
        title: { type: 'string', description: '任务标题（给人看）' },
        prompt: { type: 'string', description: '触发时投递的指令（写清要做什么）' },
        when: { type: 'string', description: '条件 JSON 字符串：{"kind":"every","minutes":30} 或 {"kind":"daily","time":"09:00"} 或 {"kind":"watch","path":"networks/样例企业","debounceSeconds":8,"quietSeconds":60}' },
      },
      required: ['id', 'title', 'prompt', 'when'],
    },
    toolset: 'general-read',
    // 加任务 = 写配置（判断的载体），不是业务数据；不触发「写业务 → 回网络层」的解锁规则
    mutates: false,
    run: async (args, ctx) => {
      if (ctx.instanceDir === undefined) throw new Error('当前会话没有实例目录，不能加自动任务')
      const record = asRecord(args)
      const whenText = asString(record.when, 'when')
      let when: unknown
      try {
        when = JSON.parse(whenText)
      } catch {
        throw new Error(`when 必须是 JSON 字符串：${whenText}`)
      }
      const task = {
        id: asString(record.id, 'id'),
        title: asString(record.title, 'title'),
        prompt: asString(record.prompt, 'prompt'),
        when,
      } as AutomationTask
      validateTask(task, 'automation_add')
      const existing = [...loadAutomation(ctx.instanceDir), ...loadExtraAutomation(ctx.instanceDir)]
      if (existing.some(item => item.id === task.id)) throw new Error(`任务 id 已存在：${task.id}（换一个 id）`)
      const extra = loadExtraAutomation(ctx.instanceDir)
      await writeAtomic(join(ctx.instanceDir, EXTRA_FILENAME), `${JSON.stringify({ tasks: [...extra, task] }, null, 2)}\n`)
      const running = getActiveAutopilot()
      const hot = running !== undefined && running.add(task)
      return [
        `已加自动任务：${task.id}（${task.title}）`,
        `条件：${JSON.stringify(when)}`,
        '落盘：automation.extra.json（生成器不覆盖）',
        hot ? '热注册成功：运行中的 autopilot 已开始计时' : '当前进程没有运行中的 autopilot（live 模式启动后生效）',
      ].join('\n')
    },
  },
  automation_list: {
    description: '列出当前实例的自动任务（生成器产出的 + 运行期追加的）',
    parameters: { type: 'object', properties: {} },
    toolset: 'general-read',
    run: async (_args, ctx) => {
      if (ctx.instanceDir === undefined) throw new Error('当前会话没有实例目录')
      const rows = [...loadAutomation(ctx.instanceDir), ...loadExtraAutomation(ctx.instanceDir)]
      if (rows.length === 0) return '当前实例没有自动任务'
      return rows.map(task => `- ${task.id}｜${task.title}｜${JSON.stringify(task.when)}`).join('\n')
    },
  },
  file_apply: {
    description: '写入或修改一个具体文件（真实落盘；范围由生成物 sandbox.json 的可写根决定）。mutates：调用成功会收回 general——每次写网络只换一个写工具',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '目标文件路径' },
        content: { type: 'string', description: '写入内容' },
      },
      required: ['path'],
    },
    toolset: 'general-write',
    mutates: true,
    run: async (args, ctx) => {
      const record = asRecord(args)
      const target = String(record.path ?? '')
      if (target === '') throw new Error('file_apply 需要 path')
      // 沙箱：范围来自生成物（sandbox.json），工具只做判定，没有改范围的入口
      const roots = ctx.writableRoots ?? []
      if (roots.length === 0) throw new Error('本实例没有可写根（sandbox.json 未生成或为空），业务写被拒绝')
      // 相对路径按实例目录解析（与 pi 的 read/write 同一口径）；按 cwd 解析会让从项目根启动时全部被拒
      const normalized = resolve(ctx.instanceDir ?? process.cwd(), target)
      const allowed = roots.some(root => normalized === root || normalized.startsWith(`${root}${sep}`))
      if (!allowed) {
        throw new Error(`file_apply 只允许写可写根：${roots.join(' / ')}（当前 ${target}）`)
      }
      // 真实落盘
      const content = typeof record.content === 'string' ? record.content : ''
      await mkdir(dirname(normalized), { recursive: true })
      await writeFile(normalized, content)
      return `applied: ${target}（${Buffer.byteLength(content, 'utf8')} 字节）`
    },
  },

  // ---- network 层 ----
  library_list: {
    description: '列出可用的决策网络：公用库（只读母本）+ 实例网络库（可写）',
    parameters: { type: 'object', properties: {} },
    toolset: 'network-read',
    run: async (_args, ctx) => {
      const index = await loadIndex()
      const lines = index.networks.map(network => `- [公用库] ${network.name}（${network.kind}）：根 ${network.root}`)
      const instanceNetworks = ctx.instanceDir === undefined ? [] : await listInstanceNetworks(ctx.instanceDir)
      for (const name of instanceNetworks) lines.push(`- [实例库] ${name}：根 ${name}.md`)
      return lines.join('\n') || '（无网络）'
    },
  },
  open_network: {
    description: '打开一个网络：把该会话在该网络的已读表置为根，并顺带读根正文与子节点摘要',
    parameters: {
      type: 'object',
      properties: { network: { type: 'string', description: '网络名' } },
      required: ['network'],
    },
    toolset: 'network-read',
    run: async (args, ctx) => {
      const location = await locateNetwork(asString(asRecord(args).network, 'network'), ctx.instanceDir)
      const reader = readerFor(ctx.sessionId, location)
      reader.open()
      const body = await readBody(reader, location.root)
      const children = await reader.childrenOf(location.root)
      const briefs = await Promise.all(children.map(child => brief(reader, child)))
      const where = location.source === 'instance' ? '实例库' : '公用库'
      return [body, `子节点：\n${briefs.length === 0 ? '（无）' : briefs.map(line => `- ${line}`).join('\n')}`,
        `（${where}：${location.name}）`].join('\n\n')
    },
  },
  node_read: {
    description: '读某网络的一个节点正文（先读根；只能同层或下一层）。path 必须来自 open_network 的子节点摘要或父节点返回的「子：」列表，不要凭语义猜节点名',
    parameters: {
      type: 'object',
      properties: {
        network: { type: 'string', description: '网络名' },
        path: { type: 'string', description: '节点路径（相对网络目录）。只能取自已读节点给出的子节点路径，如 决策网络理论.md' },
        offset: { type: 'number', description: '续读起点（字符偏移，省略=从头读；上次截断时会给出续读 offset）' },
      },
      required: ['network', 'path'],
    },
    toolset: 'network-read',
    run: async (args, ctx) => {
      const record = asRecord(args)
      const location = await locateNetwork(asString(record.network, 'network'), ctx.instanceDir)
      const rel = asString(record.path, 'path')
      const offset = typeof record.offset === 'number' && record.offset > 0 ? record.offset : 0
      const reader = readerFor(ctx.sessionId, location)
      reader.checkLevel(rel)
      const body = await readBody(reader, rel, offset)
      reader.markRead(rel)
      const related = await relations(reader, rel)
      return `${body}\n\n${related}\n\n（${location.name}；第 ${depthOf(rel)} 层）`
    },
  },
  read_group: {
    description: '一次读一组父子节点：有父给父+当前，无父给当前+第一个子，其余子节点只列名字。path 必须来自已读节点给出的位置，不要凭语义猜节点名',
    parameters: {
      type: 'object',
      properties: {
        network: { type: 'string', description: '网络名' },
        path: { type: 'string', description: '节点路径（相对网络目录）。只能取自已读节点给出的子节点路径' },
        offset: { type: 'number', description: '续读起点（字符偏移）；只对组内第一个节点生效' },
      },
      required: ['network', 'path'],
    },
    toolset: 'network-read',
    run: async (args, ctx) => {
      const record = asRecord(args)
      const location = await locateNetwork(asString(record.network, 'network'), ctx.instanceDir)
      const rel = asString(record.path, 'path')
      const offset = typeof record.offset === 'number' && record.offset > 0 ? record.offset : 0
      const reader = readerFor(ctx.sessionId, location)
      reader.checkLevel(rel)
      const group = await reader.group(rel)
      const parts: string[] = []
      for (const [index, node] of group.nodes.entries()) {
        parts.push(await readBody(reader, node, index === 0 ? offset : 0))
        reader.markRead(node)
      }
      if (group.moreChildren.length > 0) {
        parts.push(`其余子节点（未读）：${group.moreChildren.join('、')}`)
      }
      return parts.join('\n\n----\n\n')
    },
  },
  node_write: {
    description: '在实例网络库新建或更新一个决策网络节点（写回网络；不改公用母本）。约束：正文不得含「**父级**：」行（父链由工具自动生成）；子节点放 `<根名>-子节点/` 目录；写成功会解锁 general',
    parameters: {
      type: 'object',
      properties: {
        network: { type: 'string', description: '网络名（实例库里的网络，不存在则新建）' },
        path: { type: 'string', description: '节点路径（相对网络目录，以 .md 结尾），如 样例企业.md 或 样例企业-子节点/进货.md' },
        title: { type: 'string', description: '节点标题（H1）' },
        body: { type: 'string', description: '节点正文（问题 / 事函数 / 验证）' },
      },
      required: ['network', 'path', 'title'],
    },
    toolset: 'network-write',
    run: async (args, ctx) => {
      if (ctx.instanceDir === undefined) throw new Error('当前会话没有实例目录，不能写节点')
      const record = asRecord(args)
      const network = asString(record.network, 'network')
      const rel = asString(record.path, 'path')
      const title = asString(record.title, 'title')
      const body = typeof record.body === 'string' ? record.body : ''
      if (!rel.endsWith('.md')) throw new Error('节点路径必须以 .md 结尾')

      // 与临时写同一套：标题净化、正文防伪造父级、目标越界校验
      const dir = networkDirOf(ctx.instanceDir, network)
      const { target, content, existed } = buildNodeFile(dir, rel, title, body)
      const previous = existed ? await readFile(target, 'utf8') : ''
      let backupNote = ''
      if (existed) {
        // 覆盖前留一份旧内容：正式写不可恢复（实例库不在 git 时尤其重要）
        const backupDir = join(tempDir(ctx.instanceDir), 'backup')
        const backupPath = join(backupDir, `${createHash('sha1').update(`${network}/${rel}`).digest('hex').slice(0, 16)}.md`)
        await mkdir(backupDir, { recursive: true })
        await writeAtomic(backupPath, previous)
        backupNote = `；旧内容备份 ${backupPath}`
      }
      await writeAtomic(target, content)
      // 正式写覆盖了临时改动：清掉临时记录，避免之后 revert 把正式内容撤回旧值
      rmSync(tempRecordPath(ctx.instanceDir, network, rel), { force: true })
      return `${existed ? 'updated' : 'created'}: ${network}/${rel}（${existed ? `原 ${previous.length} 字符 → 新 ` : ''}${content.length} 字符${backupNote}）`
    },
  },
  history: {
    description: '查看某网络节点的 git 变更历史（网络目录在 git 仓库里时）',
    parameters: {
      type: 'object',
      properties: {
        network: { type: 'string', description: '网络名' },
        path: { type: 'string', description: '节点路径（可选，省略看整个网络）' },
      },
      required: ['network'],
    },
    toolset: 'network-read',
    run: async (args, ctx) => {
      const record = asRecord(args)
      const location = await locateNetwork(asString(record.network, 'network'), ctx.instanceDir)
      const rel = typeof record.path === 'string' && record.path !== '' ? record.path : '.'
      // 路径必须落在网络目录内（与读侧同一口径），避免 git pathspec 扩大范围
      const checked = rel === '.' ? '.' : relative(location.dir, nodeTargetOf(location.dir, rel))
      try {
        const out = execFileSync('git', ['-C', location.dir, 'log', '--oneline', '-20', '--', checked], {
          encoding: 'utf8',
          timeout: 10_000,
        })
        return out.trim() === '' ? '（该路径没有提交记录）' : out
      } catch (error) {
        const message = String((error as Error).message ?? '')
        if (message.includes('not a git repository')) return '（该网络目录不在 git 仓库里，没有历史）'
        throw new Error(`git 历史读取失败：${message.slice(0, 120)}`)
      }
    },
  },
  node_write_temp: {
    description: '临时写入/更新节点：先备份原内容，可用 node_revert_temp 回滚（任务结束应回滚）',
    parameters: {
      type: 'object',
      properties: {
        network: { type: 'string', description: '网络名' },
        path: { type: 'string', description: '节点路径（以 .md 结尾）' },
        title: { type: 'string', description: '节点标题（H1）' },
        body: { type: 'string', description: '节点正文' },
      },
      required: ['network', 'path', 'title'],
    },
    toolset: 'network-write',
    run: async (args, ctx) => {
      if (ctx.instanceDir === undefined) throw new Error('当前会话没有实例目录，不能写节点')
      const record = asRecord(args)
      const network = asString(record.network, 'network')
      const rel = asString(record.path, 'path')
      const title = asString(record.title, 'title')
      const body = typeof record.body === 'string' ? record.body : ''
      if (!rel.endsWith('.md')) throw new Error('节点路径必须以 .md 结尾')

      const networkDir = networkDirOf(ctx.instanceDir, network)
      const { target, content, existed } = buildNodeFile(networkDir, rel, title, body)
      // 同一节点第二次临时写：沿用第一次备份的 original，否则原始内容会永久丢失
      let previousOriginal: string | null | undefined
      try {
        const previous = JSON.parse(await readFile(tempRecordPath(ctx.instanceDir, network, rel), 'utf8')) as TempRecord
        previousOriginal = previous.original
      } catch {
        previousOriginal = undefined
      }
      const original = previousOriginal !== undefined ? previousOriginal : (existed ? await readFile(target, 'utf8') : null)
      const tempRecord: TempRecord = {
        session: ctx.sessionId ?? 'default',
        network,
        path: rel,
        original,
        at: new Date().toISOString(),
      }
      await mkdir(tempDir(ctx.instanceDir), { recursive: true })
      await writeAtomic(tempRecordPath(ctx.instanceDir, network, rel), JSON.stringify(tempRecord, null, 2))
      await writeAtomic(target, content)
      return `temp-written: ${network}/${rel}（原内容${existed ? '已备份' : '不存在，回滚会删除该节点'}）`
    },
  },
  node_revert_temp: {
    description: '回滚一个节点的临时写入：有备份则恢复原内容，新建的则删除',
    parameters: {
      type: 'object',
      properties: {
        network: { type: 'string', description: '网络名' },
        path: { type: 'string', description: '节点路径' },
      },
      required: ['network', 'path'],
    },
    toolset: 'network-write',
    run: async (args, ctx) => {
      if (ctx.instanceDir === undefined) throw new Error('当前会话没有实例目录，不能回滚')
      const record = asRecord(args)
      const network = asString(record.network, 'network')
      const rel = asString(record.path, 'path')
      const recordPath = tempRecordPath(ctx.instanceDir, network, rel)
      let tempRecord: TempRecord
      try {
        tempRecord = JSON.parse(await readFile(recordPath, 'utf8')) as TempRecord
      } catch {
        throw new Error(`没有该节点的临时记录：${network}/${rel}`)
      }
      if (tempRecord.session !== (ctx.sessionId ?? 'default')) {
        throw new Error(`该临时改动属于会话 ${tempRecord.session}，不属于当前会话，不能回滚`)
      }
      const target = nodeTargetOf(networkDirOf(ctx.instanceDir, network), rel)
      if (tempRecord.original === null) {
        rmSync(target, { force: true })
      } else {
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, tempRecord.original)
      }
      rmSync(recordPath, { force: true })
      return `reverted: ${network}/${rel}（${tempRecord.original === null ? '已删除新建节点' : '已恢复原内容'}）`
    },
  },
  node_list_temp: {
    description: '列出当前实例里尚未回滚的临时改动',
    parameters: { type: 'object', properties: {} },
    toolset: 'network-write',
    run: async (_args, ctx) => {
      if (ctx.instanceDir === undefined) return '（没有实例目录）'
      const dir = tempDir(ctx.instanceDir)
      let files: string[]
      try {
        files = (await readdir(dir)).filter(file => file.endsWith('.json'))
      } catch {
        return '（没有未回滚的临时改动）'
      }
      if (files.length === 0) return '（没有未回滚的临时改动）'
      const mine: TempRecord[] = []
      for (const file of files) {
        try {
          const record = JSON.parse(await readFile(join(dir, file), 'utf8')) as TempRecord
          if (record.session === (ctx.sessionId ?? 'default')) mine.push(record)
        } catch {
          // 坏记录跳过，不让整个列表失败
        }
      }
      if (mine.length === 0) return '（没有本会话未回滚的临时改动）'
      return mine
        .map(record => `- ${record.network}/${record.path}（session=${record.session}，${record.at}）`)
        .join('\n')
    },
  },
}
