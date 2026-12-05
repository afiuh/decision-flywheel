/**
 * 生成器：compress 套件（compress）——压缩当前会话（决策网络 + git 摘要，复用压缩机制）。
 * 用法：node app/gen/compress.ts <实例目录>
 */

import { IMPLS } from '../src/impls.ts'
import { recordGenerator, upsertToolset, type ToolDefinition } from './store.ts'

const LABEL = 'compress'
const GENERATOR = 'compress-tools-v0'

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
if (dir === undefined) throw new Error('用法：node app/gen/compress.ts <实例目录>')
const tools = generate()
const { replaced, at } = await upsertToolset(dir, LABEL, tools)
await recordGenerator(dir, LABEL, GENERATOR)
console.log(`${GENERATOR}: ${LABEL} 第 ${at} 位（${replaced ? '替换' : '插入'}）→ ${tools.map(tool => tool.name).join(', ')}`)
