/**
 * 结束判定验证（离线）：看日志后缀是否满足收口条件。
 */

import { Journal } from './journal.ts'
import { ToolSets } from './toolset.ts'
import { canFinish } from './finish.ts'

const sets = new ToolSets([
  { name: 'network-read', tools: [{ schema: { name: 'node_read', description: '', parameters: {} }, run: async () => '' }] },
  { name: 'network-write', tools: [{ schema: { name: 'node_write', description: '', parameters: {} }, run: async () => '' }] },
  {
    name: 'general',
    tools: [
      { schema: { name: 'file_apply', description: '', parameters: {} }, mutates: true, run: async () => '' },
      { schema: { name: 'clock_now', description: '', parameters: {} }, run: async () => '' },
    ],
  },
])

const scenario = (label: string, names: string[], expectAllow: boolean): void => {
  const journal = new Journal()
  for (const name of names) {
    const set = sets.setOf(name)
    journal.append('tool/result', { name, ok: true, content: '', ...set === 'general' && name === 'file_apply' ? { mutates: true } : {} })
  }
  const verdict = canFinish(journal, sets)
  const ok = verdict.allow === expectAllow ? 'PASS' : 'FAIL'
  console.log(`[${ok}] ${label}: ${names.join(' → ') || '（无）'} → ${verdict.allow ? '允许结束' : `拒绝：${verdict.hint}`}`)
}

scenario('没调任何工具', [], false)
scenario('只读了一次', ['node_read'], true)
scenario('读了又改文件（没写回）', ['node_read', 'file_apply'], false)
scenario('读了→改文件→写回', ['node_read', 'file_apply', 'node_write'], true)
scenario('读了→看时间（停在通用层）', ['node_read', 'clock_now'], false)
scenario('写了→改文件→只读了（读不算写回）', ['node_write', 'file_apply', 'node_read'], false)
scenario('写了→改文件→再写', ['node_write', 'file_apply', 'node_write'], true)
