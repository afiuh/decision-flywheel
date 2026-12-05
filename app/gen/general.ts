/**
 * 生成器：通用工具层（general）。
 * 输入源 = 工具注册表；输出位置由 store 统一约定。
 * 用法：node app/gen/general.ts <实例目录>
 */

import { readFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { IMPLS } from '../src/impls.ts'
import { recordGenerator, upsertToolset, writeJsonFile, type ToolDefinition } from './store.ts'

const PROJECT_ROOT = fileURLToPath(new URL('../..', import.meta.url))

/** 读 profile 的 writableRoots（默认实例目录），校验落在项目内，返回生成物内容。 */
async function generateSandbox(dir: string): Promise<{ writableRoots: string[] }> {
  let roots: string[] = ['.']
  try {
    const profile = JSON.parse(await readFile(join(dir, 'profile.json'), 'utf8')) as { writableRoots?: string[] }
    if (profile.writableRoots !== undefined) roots = profile.writableRoots
  } catch {
    // 没有 profile 时用默认（实例目录）
  }
  if (roots.length === 0) throw new Error('profile.json 的 writableRoots 不能为空')
  for (const root of roots) {
    const absolute = resolve(dir, root)
    const inside = relative(PROJECT_ROOT, absolute)
    if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
      throw new Error(`可写根 ${root}（${absolute}）在项目外：沙箱范围必须落在项目内`)
    }
  }
  return { writableRoots: roots }
}

const LABEL = 'general'
const GENERATOR = 'general-tools-v0'

/** 注册表里归属 general 的工具（缺省归属即 general）。 */
export function generate(): ToolDefinition[] {
  return Object.entries(IMPLS)
    .filter(([, entry]) => (entry.toolset ?? LABEL) === LABEL)
    .map(([name, entry]) => ({
      name,
      description: entry.description,
      parameters: entry.parameters,
      impl: name,
      ...entry.mutates === true ? { mutates: true } : {},
    }))
}

const dir = process.argv[2]
if (dir === undefined) throw new Error('用法：node app/gen/general.ts <实例目录>')

const tools = generate()
const { replaced, at } = await upsertToolset(dir, LABEL, tools)
await recordGenerator(dir, LABEL, GENERATOR)
const sandbox = await generateSandbox(dir)
await writeJsonFile(dir, 'sandbox.json', sandbox)
await recordGenerator(dir, 'sandbox', GENERATOR)
console.log(`${GENERATOR}: ${LABEL} 第 ${at} 位（${replaced ? '替换' : '插入'}）→ ${tools.map(tool => tool.name).join(', ')}`)
console.log(`${GENERATOR}: sandbox → 可写根 ${sandbox.writableRoots.join(' / ')}`)
