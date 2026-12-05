/**
 * 生成器：renderer 套件（renderer）——导入/移除/改渲染地址（渲染器项目语义）。
 * 用法：node app/gen/renderer.ts <实例目录>
 */

import { IMPLS } from '../src/impls.ts'
import { recordGenerator, upsertToolset, type ToolDefinition } from './store.ts'

const LABEL = 'renderer'
const GENERATOR = 'renderer-tools-v0'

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
if (dir === undefined) throw new Error('用法：node app/gen/renderer.ts <实例目录>')
const tools = generate()
const { replaced, at } = await upsertToolset(dir, LABEL, tools)
await recordGenerator(dir, LABEL, GENERATOR)
console.log(`${GENERATOR}: ${LABEL} 第 ${at} 位（${replaced ? '替换' : '插入'}）→ ${tools.map(tool => tool.name).join(', ')}`)
