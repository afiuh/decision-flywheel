/**
 * 规则数据化验证（第三版：读/写分层后）。
 *
 * 结构：
 *   network-read  阅读层（pinned：永远不锁）
 *   network-write 修改层（写节点）
 *   general       通用层（业务文件）
 *
 * 默认规则：修改层成功 → 追加 general；通用层改文件 → 回修改层（阅读层由 pinned 保底）。
 * 阅读层事件不改变解锁状态——AI 随时可以重读修正理解。
 */

import { Journal } from './journal.ts'
import { ToolSets } from './toolset.ts'
import { UnlockMachine } from './unlock.ts'
import { compileRules, DEFAULT_PINNED, defaultRuleData, type RuleData } from './unlock-rules.ts'

const sets = new ToolSets([
  {
    name: 'network-read',
    tools: [{ schema: { name: 'node_read', description: '', parameters: {} }, run: async () => '' }],
  },
  {
    name: 'network-write',
    tools: [{ schema: { name: 'node_write', description: '', parameters: {} }, run: async () => '' }],
  },
  {
    name: 'general',
    tools: [
      { schema: { name: 'file_apply', description: '', parameters: {} }, mutates: true, run: async () => '' },
      { schema: { name: 'clock_now', description: '', parameters: {} }, run: async () => '' },
    ],
  },
])

/** 一串工具结果：读一个节点、看时间、改文件、读、写节点 */
const toolResults = [
  { name: 'node_read' },
  { name: 'clock_now' },
  { name: 'file_apply' },
  { name: 'node_read' },
  { name: 'node_write' },
]

const run = (label: string, data: RuleData[]): void => {
  const journal = new Journal()
  const rules = compileRules(data, sets.names())
  const machine = new UnlockMachine(
    sets,
    ['network-read', 'network-write'],
    rules,
    journal,
    [...DEFAULT_PINNED],
  )
  console.log(`\n==== ${label}`)
  console.log('起手:', `[${machine.state().current.join(',')}]`)
  for (const result of toolResults) {
    const set = sets.setOf(result.name)
    const event = journal.append('tool/result', {
      step: 0, name: result.name, callId: `c-${result.name}`, content: '', ok: true,
      ...set === 'general' && result.name === 'file_apply' ? { mutates: true } : {},
    })
    console.log(`  #${event.seq} ${result.name}(${set}) → 可用 [${machine.state().current.join(',')}]`)
  }
}

run('A 默认数据', defaultRuleData())

run('B 阅读永远不锁：规则 allow 只写 general，读层仍在', [
  { id: 'write-opens-general', when: { type: 'tool/result', set: 'network-write', ok: true }, then: { allow: ['general'] } },
  { id: 'general-mutation-back', when: { type: 'tool/result', set: 'general', ok: true, mutates: true }, then: { allow: [] } },
])

try {
  compileRules([{ id: 'bad', when: { type: 'tool/result' }, then: { allow: ['nope'] } }], sets.names())
  console.log('\n编译校验：未报错（不符合预期）')
} catch (error) {
  console.log('\n编译校验：', (error as Error).message)
}
