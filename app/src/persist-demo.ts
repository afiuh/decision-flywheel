/**
 * 落盘与压缩验证（离线）。
 *
 * 1. 实例写日志到 JSONL；
 * 2. 模拟重启：同一文件重建实例，状态机重放恢复；
 * 3. 压缩：追加 surface/replace 遮蔽旧历史 + 摘要消息，日志只增不减；
 * 4. 压缩不影响状态机状态（状态来自全量日志，可见面来自遮蔽计算）。
 */

import { rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { compact } from './compact.ts'
import { loadInstance } from './load.ts'

const instanceDir = fileURLToPath(new URL('../instances/sample', import.meta.url))
const journalFile = '/tmp/aih-journal-demo.jsonl'
rmSync(journalFile, { force: true })

const pushToolResult = (instance: Awaited<ReturnType<typeof loadInstance>>, name: string, ok: boolean, mutates = false): void => {
  instance.journal.append('tool/call', { step: 1, callId: `c-${name}`, name, arguments: '{}' })
  instance.journal.append('tool/result', { step: 1, callId: `c-${name}`, name, ok, mutates, content: '' })
}

// ---- 第一段：写日志到盘
const first = await loadInstance(instanceDir, { journalFile })
first.journal.append('user/message', { role: 'user', content: '开始' })
pushToolResult(first, 'node_read', true)
pushToolResult(first, 'file_apply', true, true)
console.log('第一段：事件数', first.journal.all().length, '| 可用', `[${first.machine.state().current.join(',')}]`)

// ---- 第二段：模拟重启，从文件恢复
const second = await loadInstance(instanceDir, { journalFile })
console.log('重启后：事件数', second.journal.all().length, '| 可用', `[${second.machine.state().current.join(',')}]`,
  '| 已折叠 seq', second.machine.state().seq)

// ---- 第三段：压缩（遮蔽 #0..#2）
const before = second.journal.all().length
const result = compact(second.journal, { summary: '前面做了：读根、写文件。', ranges: [{ startSeq: 0, endSeq: 2 }] })
console.log('\n压缩：遮蔽', result.masked, '条，摘要 seq', result.summarySeq,
  '| 日志长度', before, '→', second.journal.all().length)

console.log('\n可见事件：', second.journal.visible().map(event => `#${event.seq} ${event.type}`).join(' / '))
console.log('可见消息：', second.journal.deriveMessages().map(event => `#${event.seq} ${event.type}`).join(' / '))
console.log('压缩后状态（不应改变）：', `[${second.machine.state().current.join(',')}]`)

// 多段压缩：再遮蔽一段（#3–#4），验证区间可多段
const secondPass = compact(second.journal, { summary: '第二次：再压一段。', ranges: [{ startSeq: 3, endSeq: 4 }] })
console.log('\n多段压缩：遮蔽', secondPass.masked, '条，日志长度', second.journal.all().length)
console.log('多段后可见事件：', second.journal.visible().map(event => `#${event.seq} ${event.type}`).join(' / '))
console.log('多段后状态：', `[${second.machine.state().current.join(',')}]`)

// ---- 第四段：再次重启，遮蔽与状态都从文件恢复
const third = await loadInstance(instanceDir, { journalFile })
console.log('\n二次重启：事件数', third.journal.all().length,
  '| 可用', `[${third.machine.state().current.join(',')}]`,
  '| 可见消息', third.journal.deriveMessages().length, '条')
