/**
 * 生成器：删除套件（delete）——delete_path（mutates，用一次即锁）。
 * 用法：node app/gen/delete.ts <实例目录>
 */

import { IMPLS } from '../src/impls.ts'
import { recordGenerator, upsertToolset, type ToolDefinition } from './store.ts'

const LABEL = 'delete'
const GENERATOR = 'delete-tools-v0'

export function generate(): ToolDefinition[] {
  return Object.entries(IMPLS)
    .filter(([, entry]) => entry.toolset === LABEL)
    .map(([name, entry]) => ({
      name,
      description: entry.description,
      parameters: entry.parameters,
      impl: name,
      ...entry.mutates === true ? { mutates: true } : {},
    }))
}

const dir = process.argv[2]
if (dir === undefined) throw new Error('用法：node app/gen/delete.ts <实例目录>')
const tools = generate()
const { replaced, at } = await upsertToolset(dir, LABEL, tools)
await recordGenerator(dir, LABEL, GENERATOR)
console.log(`${GENERATOR}: ${LABEL} 第 ${at} 位（${replaced ? '替换' : '插入'}）→ ${tools.map(tool => tool.name).join(', ')}`)
