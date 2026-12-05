/**
 * 工具集接口接上素体的验证脚本（离线）。
 *
 * 两个套件：general（通用工具层）、network（决策网络工具层）。
 * 验证三件事：
 * 1. 全集注册：两层工具都在模型可见 schema 里，调用任一都通（不靠切换可见性）；
 * 2. 一个工具只属一套：重复归属直接构造失败；
 * 3. 调用前判定：未解锁套件的工具被拒，理由带上「下一步」，且拒绝只作为尾部结果、不中断循环。
 */

import { Loop, prefixFingerprint, type Model, type Tool } from './loop.ts'
import { ToolSets, type ToolSet } from './toolset.ts'

const general: ToolSet = {
  name: 'general',
  tools: [{
    schema: { name: 'env_read', description: '读环境信息（假工具）', parameters: { type: 'object', properties: {} } },
    run: async () => 'env: ok',
  }],
}

const network: ToolSet = {
  name: 'network',
  tools: [{
    schema: { name: 'node_read', description: '读决策网络节点（假工具）', parameters: { type: 'object', properties: {} } },
    run: async () => 'node: 判断已落定',
  }],
}

const sets = new ToolSets([general, network])

/** 解锁状态先用手写的一个集合代替（下一个接口再做状态机） */
const unlocked = new Set<string>(['general'])
const guard = (call: { name: string; arguments: unknown }) => {
  const set = sets.setOf(call.name)
  if (set === undefined) return { allow: true } // 未知工具交给循环报 unknown tool
  if (unlocked.has(set)) return { allow: true }
  const next = sets.names().filter(name => !unlocked.has(name))
  return {
    allow: false,
    reason: `工具 ${call.name} 属于未解锁的套件 ${set}；先完成当前套件的动作，再试 ${next.join(' / ')}`,
  }
}

/** 假模型：先调未解锁的 network，再调已解锁的 general，最后收尾 */
const scriptedModel: Model = async (request) => {
  console.log(`step ${request.step}: tools=${request.tools.map(t => t.name).join(',')} ` +
    `prefix=${prefixFingerprint(request.system, request.tools)}`)
  if (request.step === 1) return { toolCalls: [{ id: 'c1', name: 'node_read', arguments: {} }] }
  if (request.step === 2) return { toolCalls: [{ id: 'c2', name: 'env_read', arguments: {} }] }
  return { content: `收尾：${request.messages.at(-1)?.content}` }
}

const loop = new Loop({ model: scriptedModel, tools: sets.allTools(), beforeToolCall: guard, maxSteps: 6 })
const result = await loop.run('开始')

console.log('---- result', result.reason, 'steps:', result.steps)
for (const message of result.messages) {
  console.log(`${message.role}${message.toolName ? `(${message.toolName})` : ''}: ${message.content}`)
}

// 解锁 network 后再跑一次：同一条调用应当通过
unlocked.add('network')
const loop2 = new Loop({ model: scriptedModel, tools: sets.allTools(), beforeToolCall: guard, maxSteps: 6 })
const result2 = await loop2.run('开始')
console.log('---- 解锁后', result2.reason, 'steps:', result2.steps)
console.log('network 调用结果:', result2.messages.find(m => m.toolName === 'node_read')?.content)

// 重复归属：构造即失败
try {
  new ToolSets([general, { name: 'dup', tools: general.tools }])
  console.log('---- 重复归属：未报错（不符合预期）')
} catch (error) {
  console.log('---- 重复归属：构造失败 ✅', (error as Error).message)
}
