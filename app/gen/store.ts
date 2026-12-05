/**
 * 生成器共用的写位置约定。
 *
 * 每个工具集生成器只负责「自己那一层的数据」，往哪写、写哪一格由本模块统一：
 * - 套件数据 → `toolsets.json` 的 `toolsets[]` 中同名项；不存在则按 `order.json` 的位置插入；
 * - 生成器标识 → `instance.json` 的 `generators.{label}`，一个生成器只写自己那一格，互不覆盖。
 *
 * 生成器之间不互相调用、不知道彼此存在；串起来靠的是「都往同一份契约的正确位置写」。
 */

import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
  impl: string
  /** 是否会改动外部现实（写文件等） */
  mutates?: boolean
}

export interface SegmentDefinition {
  name: string
  order: number
  text: string
}

interface PromptFile {
  segments: SegmentDefinition[]
}

export interface ToolSetDefinition {
  name: string
  tools: ToolDefinition[]
}

interface ToolsetsFile {
  toolsets: ToolSetDefinition[]
}

async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch {
    return fallback
  }
}

/** 在 order 中定位插入下标：插在“排在自己前面的最后一个已存在套件”之后。 */
function insertionIndex(sets: readonly ToolSetDefinition[], order: readonly string[], name: string): number {
  const position = order.indexOf(name)
  if (position === -1) return sets.length
  for (let index = position - 1; index >= 0; index--) {
    const existing = sets.findIndex(set => set.name === order[index])
    if (existing !== -1) return existing + 1
  }
  return 0
}

/** 写一套工具的定义：存在则整层替换，不存在则按顺序插入。 */
export async function upsertToolset(
  dir: string,
  name: string,
  tools: readonly ToolDefinition[],
): Promise<{ replaced: boolean; at: number }> {
  const toolsetsPath = join(dir, 'toolsets.json')
  const file = await readJson<ToolsetsFile>(toolsetsPath, { toolsets: [] })
  const { order } = await readJson<{ order: string[] }>(join(dir, 'order.json'), { order: [] })

  const index = file.toolsets.findIndex(set => set.name === name)
  const entry: ToolSetDefinition = { name, tools: [...tools] }
  let at: number
  if (index === -1) {
    at = insertionIndex(file.toolsets, order, name)
    file.toolsets.splice(at, 0, entry)
  } else {
    file.toolsets[index] = entry
    at = index
  }

  await writeFile(toolsetsPath, `${JSON.stringify(file, null, 2)}\n`)
  return { replaced: index !== -1, at }
}

/** 记录生成器标识：只写自己那一格。 */
export async function recordGenerator(dir: string, label: string, generator: string): Promise<void> {
  const metaPath = join(dir, 'instance.json')
  const meta = await readJson<Record<string, unknown>>(metaPath, {})
  const generators = (meta.generators ?? {}) as Record<string, string>
  generators[label] = generator
  meta.generators = generators
  meta.generatedAt = new Date().toISOString()
  delete meta.generator
  await writeFile(metaPath, `${JSON.stringify(meta, null, 2)}\n`)
}

/** 写一段提示词：存在则整段替换，不存在则按 order 插入。 */
export async function upsertSegment(
  dir: string,
  segment: SegmentDefinition,
): Promise<{ replaced: boolean; at: number }> {
  const promptPath = join(dir, 'prompt.json')
  const file = await readJson<PromptFile>(promptPath, { segments: [] })
  const index = file.segments.findIndex(item => item.name === segment.name)
  let at: number
  if (index === -1) {
    at = file.segments.findIndex(item => item.order > segment.order)
    if (at === -1) at = file.segments.length
    file.segments.splice(at, 0, segment)
  } else {
    file.segments[index] = segment
    at = index
  }
  await writeFile(promptPath, `${JSON.stringify(file, null, 2)}\n`)
  return { replaced: index !== -1, at }
}

/** 通用 JSON 写入（格式化 + 结尾换行，幂等）。 */
export async function writeJsonFile(dir: string, file: string, value: unknown): Promise<void> {
  await writeFile(join(dir, file), `${JSON.stringify(value, null, 2)}\n`)
}
