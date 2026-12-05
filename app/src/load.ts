/**
 * 实例加载器：素体与生成器之间的唯一联系。
 *
 * 约定：生成器往实例目录写四份数据文件，素体从这四份读回「提示词 + 工具集 + 顺序 + 状态初值」。
 * 素体不认识生成器，生成器不认识素体；两边只认这份目录契约。
 *
 *   instance.json  元信息（名字、版本、生成器标识）
 *   prompt.json    提示词段（name/order/text）→ 拼成 system
 *   toolsets.json  套件与工具定义（定义 + impl 名）→ 构造 ToolSets
 *   order.json     套件顺序（解锁顺序）
 *   state.json     状态初值（已解锁的套件）
 */

import { readFile } from 'node:fs/promises'
import { mkdirSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Tool } from './loop.ts'
import { ToolSets, type Guard, type ToolSet } from './toolset.ts'
import { IMPLS } from './impls.ts'
import { UnlockMachine } from './unlock.ts'
import { compileRules, defaultRuleData, DEFAULT_PINNED, type RuleData } from './unlock-rules.ts'
import { Journal } from './journal.ts'

export interface PromptSegment {
  name: string
  order: number
  text: string
}

export interface InstanceMeta {
  name: string
  version: number
  generatedAt?: string
  generator?: string
}

export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
  impl: string
  /** 是否会改动外部现实（写文件等） */
  mutates?: boolean
}

export interface ToolSetDefinition {
  name: string
  tools: ToolDefinition[]
}

/** 项目根（app/src/..）。沙箱范围必须落在项目内。 */
const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url))

export interface Instance {
  dir: string
  /** 可写根（绝对路径）：来自生成物 sandbox.json，回退 profile.json */
  writableRoots: readonly string[]
  meta: InstanceMeta
  /** 由段拼成的 system 文本（按 order 升序，双换行连接） */
  system: string
  sets: ToolSets
  /** 套件顺序（解锁顺序） */
  order: string[]
  /** 解锁状态机：当前允许的套件 + 事件流 */
  machine: UnlockMachine
  /** 会话日志（事件溯源，解锁状态机从中折叠） */
  journal: Journal
  guard: Guard
}

async function readJson<T>(dir: string, file: string): Promise<T> {
  return JSON.parse(await readFile(join(dir, file), 'utf8')) as T
}

/** 可选文件：不存在返回 undefined；坏 JSON/权限问题继续抛，不被伪装成"缺省"。 */
async function readJsonOptional<T>(dir: string, file: string): Promise<T | undefined> {
  try {
    return await readJson<T>(dir, file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/** 结束判定依赖的语义套件名（finish.ts 用它们判断「网络层」「业务层」）。 */
export const FINISH_SET_NAMES = {
  // 拆分后「业务写」= general-write（只读层 general-read 不算写）
  business: 'general-write',
  networkRead: 'network-read',
  networkWrite: 'network-write',
} as const

/** 套件名必须包含结束判定依赖的语义套件，否则收口规则会静默失效。 */
export function validateFinishSets(names: readonly string[]): void {
  const missing = Object.values(FINISH_SET_NAMES).filter(name => !names.includes(name))
  if (missing.length > 0) {
    throw new Error(`实例套件名必须包含结束判定依赖的语义套件：缺 ${missing.join(' / ')}（当前 ${names.join(' / ')}）`)
  }
}

/** 段排序（三处共用）：order 升序，同 order 用 code-unit 名序（与 dsh 对齐）。 */
export function sortSegments<T extends { name: string; order: number }>(segments: readonly T[]): T[] {
  return [...segments].sort((a, b) => a.order - b.order || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

/** 把数据文件里的定义变成可执行的工具：定义来自数据，实现来自 IMPLS。 */
/** 解析可写根：相对实例目录；必须落在项目根内（防止范围指到 /etc 这类地方）。 */
function resolveWritableRoots(dir: string, roots: readonly string[]): string[] {
  if (roots.length === 0) throw new Error('可写根不能为空——沙箱范围必须显式给定')
  return roots.map((root) => {
    const absolute = resolve(dir, root)
    const inside = relative(PROJECT_ROOT, absolute)
    if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
      throw new Error(`可写根 ${root}（${absolute}）在项目外：沙箱范围必须落在项目内`)
    }
    return absolute
  })
}

function toTools(definitions: readonly ToolSetDefinition[], writableRoots: readonly string[]): ToolSet[] {
  return definitions.map((set) => ({
    name: set.name,
    tools: set.tools.map((definition): Tool => {
      const entry = IMPLS[definition.impl]
      if (entry === undefined) {
        throw new Error(`工具 ${definition.name} 的实现 ${definition.impl} 未注册`)
      }
      // 数据与实现的一致性：套件归属与 mutates 不能各说各话（否则解锁/结束判定会被数据单方面推翻）
      if (entry.toolset !== undefined && entry.toolset !== set.name) {
        throw new Error(`工具 ${definition.name} 的实现 ${definition.impl} 声明属于 ${entry.toolset}，数据写的是 ${set.name}`)
      }
      const declaredMutates = definition.mutates === true
      const implMutates = entry.mutates === true
      if (declaredMutates !== implMutates) {
        throw new Error(`工具 ${definition.name} 的 mutates 与实现声明不一致：数据 ${declaredMutates}，实现 ${implMutates}`)
      }
      return {
        schema: { name: definition.name, description: definition.description, parameters: definition.parameters },
        ...definition.mutates === true ? { mutates: true } : {},
        run: (args, ctx) => entry.run(args, { ...ctx, writableRoots }),
      }
    }),
  }))
}

export async function loadInstance(dir: string, options: LoadOptions = {}): Promise<Instance> {
  const [meta, prompt, toolsetDefs, orderData, state] = await Promise.all([
    readJson<InstanceMeta>(dir, 'instance.json'),
    readJson<{ segments: PromptSegment[] }>(dir, 'prompt.json'),
    readJson<{ toolsets: ToolSetDefinition[] }>(dir, 'toolsets.json'),
    readJson<{ order: string[] }>(dir, 'order.json'),
    readJson<{ current?: string[]; unlocked?: string[] }>(dir, 'state.json'),
  ])

  // 提示词：按 order 升序拼接（顺序确定 → 同一实例同一 system）
  const segments = sortSegments(prompt.segments)
  const segmentNames = new Set(segments.map(segment => segment.name))
  if (segmentNames.size !== segments.length) throw new Error('prompt.json 有重复的段名')
  for (const segment of segments) {
    if (!Number.isFinite(segment.order)) throw new Error(`段 ${segment.name} 的 order 必须是有限数字`)
    if (segment.text.trim() === '') throw new Error(`段 ${segment.name} 的 text 不能为空`)
  }
  const system = segments.map(segment => segment.text.trim()).filter(text => text !== '').join('\n\n')

  // 沙箱范围：生成物 sandbox.json 优先（generator 产出），回退 profile.json（兼容旧实例）
  const sandbox = await readJsonOptional<{ writableRoots?: string[] }>(dir, 'sandbox.json')
  const profile = await readJsonOptional<{ writableRoots?: string[] }>(dir, 'profile.json')
  const writableRoots = resolveWritableRoots(dir, sandbox?.writableRoots ?? profile?.writableRoots ?? ['.'])

  const sets = new ToolSets(toTools(toolsetDefs.toolsets, writableRoots))

  // 顺序必须覆盖全部套件，且不引用不存在的套件
  const names = new Set(sets.names())
  if (names.size !== sets.names().length) throw new Error('toolsets.json 有重复的套件名')
  const order = orderData.order
  if (new Set(order).size !== order.length) throw new Error('order.json 有重复的套件')
  validateFinishSets([...names])
  for (const name of order) {
    if (!names.has(name)) throw new Error(`order.json 引用了不存在的套件 ${name}`)
  }
  for (const name of names) {
    if (!order.includes(name)) throw new Error(`套件 ${name} 不在 order.json 里`)
  }

  // 缺省初值 = 设计初值（network-read + network-write）：只开一个套件会让网络写被锁，模型卡在“必须读根”里
  const initial = state.current ?? state.unlocked ?? order.slice(0, 2)
  // 初始可用集合必须是 order 的前缀：数据文件不能开局越层
  const expected = order.slice(0, initial.length)
  if (initial.length === 0 || initial.some((name, index) => name !== expected[index])) {
    throw new Error(
      `state.json 的当前集合必须是 order.json 的前缀：order=[${order.join(', ')}]，` +
      `期望 [${expected.join(', ')}]，实际 [${initial.join(', ')}]`,
    )
  }
  for (const name of initial) {
    if (!names.has(name)) throw new Error(`state.json 引用了不存在的套件 ${name}`)
  }

  // 规则来自数据（unlock.json）；没有该文件则用内置默认规则
  const ruleFile = await readJsonOptional<{ rules: RuleData[]; pinned?: string[] }>(dir, 'unlock.json')
  const rules = ruleFile === undefined
    ? compileRules(defaultRuleData(), [...names])
    : compileRules(ruleFile.rules, [...names])
  // 永远解锁的套件（阅读层）：没有 unlock.json 用默认；写了但省略 pinned 也回退默认（否则读层被锁死）
  const pinned = ruleFile === undefined ? [...DEFAULT_PINNED] : (ruleFile.pinned ?? [...DEFAULT_PINNED])
  // 「阅读层永远不锁」是硬约束：数据不能把它关掉（03-2）
  if (names.has('network-read') && !pinned.includes('network-read')) pinned.push('network-read')
  for (const name of pinned) {
    if (!names.has(name)) throw new Error(`unlock.json 的 pinned 引用了不存在的套件 ${name}`)
  }
  // 先建日志，再让状态机订阅它：工具调用写进日志，状态机自动折叠
  // 日志默认落实例目录（03-3：状态进日志，重启后可重建）
  const journalFile = options.journalFile ?? join(dir, 'logs', 'session.jsonl')
  mkdirSync(join(dir, 'logs'), { recursive: true })
  const journal = new Journal({ file: journalFile })
  const machine = new UnlockMachine(sets, initial, rules, journal, pinned)
  const guard: Guard = call => machine.canCall(call.name)

  return { dir, writableRoots, meta, system, sets, order, machine, journal, guard }
}
export interface LoadOptions {
  /** 会话日志落盘路径；省略则只在内存 */
  journalFile?: string
}
