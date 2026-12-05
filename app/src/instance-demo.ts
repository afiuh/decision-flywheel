/**
 * 解锁状态机（第二版：由会话日志驱动）验证脚本。
 *
 * 节奏：决策网络层 → 通用工具层 →（改文件）决策网络层 → 通用工具层
 *
 * 验证：
 * 1. 事件流是唯一事实源：tool/call、tool/result 进日志，状态机订阅折叠；
 * 2. 规则数据（unlock.json）匹配的是日志事件（tool/result + set + ok + mutates）；
 * 3. seq 可作依据：每步打印当前已折叠到的 seq。
 */

import { fileURLToPath } from 'node:url'
import { Loop, prefixFingerprint, type Model } from './loop.ts'
import { loadInstance } from './load.ts'
import { canFinish } from './finish.ts'

const instanceDir = process.argv[2] ?? fileURLToPath(new URL('../instances/sample', import.meta.url))
const instance = await loadInstance(instanceDir)

console.log('---- 实例加载完成')
console.log('初始可用:', instance.machine.state().current.join('、'), '| 已折叠 seq:', instance.machine.state().seq)
console.log('工具全集:', instance.sets.allTools().map(tool => `${tool.schema.name}${tool.mutates ? '(写)' : ''}`).join(', '))

const THEORY = '决策网络理论'

const scriptedModel: Model = async (request) => {
  const state = instance.machine.state()
  console.log(`\nstep ${request.step}: 可用=[${state.current.join(',')}] seq=${state.seq} ` +
    `prefix=${prefixFingerprint(request.system, request.tools)}`)
  switch (request.step) {
    // 1. 通用层未开 → 被拒
    case 1: return { toolCalls: [{ id: 'c1', name: 'env_read', arguments: {} }] }
    // 2. 读网络：永远可用，且不改变解锁状态
    case 2: return { toolCalls: [{ id: 'c2', name: 'node_read', arguments: { network: THEORY, path: '决策网络理论.md' } }] }
    // 3. 修改网络（写节点）→ 解锁通用层
    case 3: return { toolCalls: [{ id: 'c3', name: 'node_write', arguments: { network: '样例企业', path: '样例企业-子节点/进货.md', title: '进货', body: '问题：进多少货？\n\n事函数：X=昨日销量与库存 → Y=进货单。\n\n验证：当日可核对。' } }] }
    // 4. 通用层改业务文件 → 回修改层（读层保底）
    case 4: return { toolCalls: [{ id: 'c4', name: 'file_apply', arguments: { path: '/tmp/demo.md', content: '改了一处' } }] }
    // 5. 通用层已锁 → 被拒
    case 5: return { toolCalls: [{ id: 'c5', name: 'clock_now', arguments: {} }] }
    // 6. 读网络仍然可用（阅读层永不锁），用来修正理解
    case 6: return { toolCalls: [{ id: 'c6', name: 'node_read', arguments: { network: THEORY, path: '决策网络理论-子节点/决策网络使用规范.md' } }] }
    // 7. 动过业务文件 → 结束前必须写回网络（否则会被结束判定拦下）
    case 7: return { toolCalls: [{ id: 'c7', name: 'node_write', arguments: { network: '样例企业', path: '样例企业-子节点/进货.md', title: '进货', body: '问题：进多少货？\n\n事函数：X=昨日销量与库存 → Y=进货单（已按当日销量修正）。\n\n验证：当日可核对。' } }] }
    default: return { content: `收尾：${request.messages.at(-1)?.content}` }
  }
}

const loop = new Loop({
  model: scriptedModel,
  tools: instance.sets.allTools(),
  system: instance.system,
  journal: instance.journal,
  instanceDir: instance.dir,
  beforeToolCall: instance.guard,
  beforeFinish: () => canFinish(instance.journal, instance.sets),
  sessionId: 'unlock-demo',
  maxSteps: 8,
})

const result = await loop.run('开始')
console.log('\n---- result', result.reason, 'steps:', result.steps)

console.log('\n---- 会话日志（seq / type / 关键字段）')
for (const event of instance.journal.all()) {
  const name = typeof event.data.name === 'string' ? event.data.name : ''
  const ok = typeof event.data.ok === 'boolean' ? ` ok=${event.data.ok}` : ''
  const mutates = event.data.mutates === true ? ' (写)' : ''
  console.log(`  #${event.seq} ${event.type} ${name}${ok}${mutates}`)
}

const state = instance.machine.state()
console.log('\n---- 最终状态')
console.log('可用:', `[${state.current.join(',')}]`, '| 已折叠 seq:', state.seq)
console.log('规则来自:', instance.meta.name, '的 unlock.json')
