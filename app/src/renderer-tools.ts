/**
 * 决策网络渲染器工具集（renderer）：复用渲染器 MCP 的项目语义（projects.json 存储），
 * 让作品里的 AI 能把决策网络导入/移出渲染器、改渲染地址。
 *
 * 存储与 decision-renderer MCP 完全一致：~/.config/decision-renderer/projects.json
 * - Project = { path, renderPath }；renderPath 用 `>` 分组（决策库>化学学习）；
 * - 导入校验：目录存在、含 .md 节点、路径去重、渲染路径不重复；
 * - mutates: false（渲染器配置属展示动作，不消耗解锁、不回网络层）。
 */

import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'

export interface RendererToolCtx {
  step: number
  sessionId?: string
  instanceDir?: string
}

export interface RendererToolEntry {
  description: string
  parameters: Record<string, unknown>
  toolset: string
  mutates?: boolean
  run: (args: unknown, ctx: RendererToolCtx) => Promise<string>
}

const CONFIG_DIR = join(homedir(), '.config', 'decision-renderer')
const CONFIG_FILE = join(CONFIG_DIR, 'projects.json')

interface RendererProject {
  path: string
  renderPath: string
}

interface RendererConfig {
  projects: RendererProject[]
  session?: { open?: string[]; active?: number }
}

async function loadConfig(): Promise<RendererConfig> {
  try {
    const raw = JSON.parse(await readFile(CONFIG_FILE, 'utf8')) as Partial<RendererConfig>
    return {
      projects: Array.isArray(raw.projects) ? raw.projects.filter(p => p !== null && typeof p === 'object' && typeof (p as RendererProject).path === 'string') as RendererProject[] : [],
      session: raw.session,
    }
  } catch {
    return { projects: [] }
  }
}

async function saveConfig(config: RendererConfig): Promise<void> {
  await mkdir(CONFIG_DIR, { recursive: true })
  const temp = `${CONFIG_FILE}.tmp-${String(process.pid)}-${String(Date.now())}`
  await writeFile(temp, `${JSON.stringify(config, null, 2)}\n`)
  const { rename } = await import('node:fs/promises')
  await rename(temp, CONFIG_FILE)
}

function normalizeRenderPath(raw: string): string {
  const parts = raw.split('>').map(part => part.trim())
  while (parts.length > 0 && parts[0] === '') parts.shift()
  while (parts.length > 0 && parts[parts.length - 1] === '') parts.pop()
  if (parts.length === 0) throw new Error('渲染路径不能为空')
  if (parts.some(part => part === '')) throw new Error(`渲染路径里不能有空段：${raw}`)
  return parts.join('>')
}

function resolveDir(ctx: RendererToolCtx, path: string): string {
  return resolve(ctx.instanceDir ?? process.cwd(), path)
}

async function assertNetworkDir(dir: string): Promise<void> {
  const info = await stat(dir).catch(() => undefined)
  if (info === undefined || !info.isDirectory()) throw new Error(`目录不存在：${dir}`)
  const entries = await readdir(dir)
  if (!entries.some(name => name.endsWith('.md'))) {
    throw new Error(`这个目录里没有 .md 节点，不是决策网络目录（应选包含 决策网络.md / 核心战略.md 的那一层）：${dir}`)
  }
}

export const RENDERER_TOOL_ENTRIES: Record<string, RendererToolEntry> = {
  renderer_list: {
    description: '列出决策网络渲染器里的项目（path + renderPath；与渲染器 MCP 的 projects.json 同一份）',
    parameters: { type: 'object', properties: {}, required: [] },
    toolset: 'renderer',
    mutates: false,
    run: async () => {
      const config = await loadConfig()
      if (config.projects.length === 0) return '渲染器里还没有项目'
      return config.projects.map(project => `- ${project.renderPath} → ${project.path}`).join('\n')
    },
  },
  renderer_import: {
    description: '把一个决策网络目录导入渲染器（renderPath 用 > 分组，如 实例库>样例企业；已存在则返回现有记录）。复用渲染器 MCP 的存储与校验口径',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '决策网络根目录（绝对路径，或相对实例目录）' },
        renderPath: { type: 'string', description: '可选的渲染地址（> 分组）；缺省用目录名' },
      },
      required: ['path'],
    },
    toolset: 'renderer',
    mutates: false,
    run: async (args, ctx) => {
      const record = (args ?? {}) as Record<string, unknown>
      const target = typeof record.path === 'string' ? resolveDir(ctx, record.path) : ''
      if (target === '') throw new Error('renderer_import 需要 path')
      await assertNetworkDir(target)
      const chain = normalizeRenderPath(typeof record.renderPath === 'string' && record.renderPath.trim() !== '' ? record.renderPath : basename(target))
      const config = await loadConfig()
      const existing = config.projects.find(project => project.path === target)
      if (existing !== undefined) return `已在渲染器中：${existing.renderPath} → ${existing.path}`
      const taken = config.projects.find(project => project.renderPath === chain)
      if (taken !== undefined) throw new Error(`渲染路径已被占用：${chain}（${taken.path}）`)
      config.projects.push({ path: target, renderPath: chain })
      await saveConfig(config)
      return `已导入渲染器：${chain} → ${target}（共 ${String(config.projects.length)} 个项目）`
    },
  },
  renderer_remove: {
    description: '把项目从渲染器移除（只删项目记录，不动磁盘文件）',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '项目根目录（绝对路径，或相对实例目录）' },
      },
      required: ['path'],
    },
    toolset: 'renderer',
    mutates: false,
    run: async (args, ctx) => {
      const record = (args ?? {}) as Record<string, unknown>
      const target = typeof record.path === 'string' ? resolveDir(ctx, record.path) : ''
      if (target === '') throw new Error('renderer_remove 需要 path')
      const config = await loadConfig()
      const before = config.projects.length
      config.projects = config.projects.filter(project => project.path !== target)
      if (config.projects.length === before) return `渲染器里没有这个项目：${target}`
      if (config.session?.open !== undefined) config.session.open = config.session.open.filter(item => item !== target)
      await saveConfig(config)
      return `已从渲染器移除：${target}（剩 ${String(config.projects.length)} 个项目；磁盘文件未动）`
    },
  },
  renderer_set_path: {
    description: '改项目的渲染地址（> 分组；与渲染器 MCP 的 setRenderPath 同一口径）',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '项目根目录（绝对路径，或相对实例目录）' },
        renderPath: { type: 'string', description: '新的渲染地址（> 分隔的名字链）' },
      },
      required: ['path', 'renderPath'],
    },
    toolset: 'renderer',
    mutates: false,
    run: async (args, ctx) => {
      const record = (args ?? {}) as Record<string, unknown>
      const target = typeof record.path === 'string' ? resolveDir(ctx, record.path) : ''
      if (target === '') throw new Error('renderer_set_path 需要 path')
      const chain = normalizeRenderPath(typeof record.renderPath === 'string' ? record.renderPath : '')
      const config = await loadConfig()
      const project = config.projects.find(item => item.path === target)
      if (project === undefined) throw new Error(`渲染器里没有这个项目：${target}（先用 renderer_import 导入）`)
      const taken = config.projects.find(item => item !== project && item.renderPath === chain)
      if (taken !== undefined) throw new Error(`渲染路径已被占用：${chain}（${taken.path}）`)
      project.renderPath = chain
      await saveConfig(config)
      return `已改渲染地址：${chain} → ${target}`
    },
  },
}
