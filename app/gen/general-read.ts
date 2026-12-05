/**
 * 生成器：通用只读层（general-read）。
 * 只读与交互工具（read、find、grep、ls、web 系列、env、clock、ask_user、automation 系列、instance_rebuild）
 * 常驻不收回（pinned 或规则里不 allow 掉）。
 *
 * 输入源 = 工具注册表；输出位置由 store 统一约定。
 * 用法：node app/gen/general-read.ts <实例目录>
 */

import { IMPLS } from '../src/impls.ts'
import { recordGenerator, upsertToolset, type ToolDefinition } from './store.ts'

const LABEL = 'general-read'
const GENERATOR = 'general-read-v0'

/** 注册表里归属 general-read、且非 mutates 的工具。 */
export function generate(): ToolDefinition[] {
  return Object.entries(IMPLS)
    .filter(([, entry]) => entry.toolset === LABEL && entry.mutates !== true)
    .map(([name, entry]) => ({
      name,
      description: entry.description,
      parameters: entry.parameters,
      impl: name,
    }))
}

const dir = process.argv[2]
if (dir === undefined) throw new Error('用法：node app/gen/general-read.ts <实例目录>')

const tools = generate()
const { replaced, at } = await upsertToolset(dir, LABEL, tools)
await recordGenerator(dir, LABEL, GENERATOR)
console.log(`${GENERATOR}: ${LABEL} 第 ${at} 位（${replaced ? '替换' : '插入'}）→ ${tools.map(tool => tool.name).join(', ')}`)
