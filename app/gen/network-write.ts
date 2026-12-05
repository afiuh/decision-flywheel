/**
 * 生成器：决策网络修改工具层（network-write）。
 * 与 general 生成器同构：输入源相同（注册表），只有归属过滤与输出位置不同。
 * 用法：node app/gen/network-write.ts <实例目录>
 */

import { IMPLS } from '../src/impls.ts'
import { recordGenerator, upsertToolset, type ToolDefinition } from './store.ts'

const LABEL = 'network-write'
const GENERATOR = 'network-write-tools-v0'

/** 注册表里归属 network 的工具。 */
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
if (dir === undefined) throw new Error('用法：node app/gen/network-write.ts <实例目录>')

const tools = generate()
if (tools.length === 0) throw new Error('注册表里没有归属 network 的工具')
const { replaced, at } = await upsertToolset(dir, LABEL, tools)
await recordGenerator(dir, LABEL, GENERATOR)
console.log(`${GENERATOR}: ${LABEL} 第 ${at} 位（${replaced ? '替换' : '插入'}）→ ${tools.map(tool => tool.name).join(', ')}`)
