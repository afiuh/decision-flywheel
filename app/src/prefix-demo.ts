/**
 * 多实例前缀池验证（离线）。
 *
 * 前缀池隔离的定义：不同实例 = 不同前缀；任一实例的 system 不含另一实例的段文本；
 * 两个实例各自跑一轮，状态与日志互不影响。
 */

import { fileURLToPath } from 'node:url'
import { Loop, prefixFingerprint, type Model } from './loop.ts'
import { loadInstance } from './load.ts'

const base = fileURLToPath(new URL('../instances', import.meta.url))

const meta = await loadInstance(`${base}/meta-agent`)
const sample = await loadInstance(`${base}/sample`)

const fp = (instance: typeof meta): string => prefixFingerprint(instance.system, instance.sets.schemas())
const fpMeta = fp(meta)
const fpSample = fp(sample)

console.log('---- 前缀池')
console.log('meta-agent:', fpMeta, `(system ${meta.system.length} 字符, 工具 ${meta.sets.allTools().length})`)
console.log('sample    :', fpSample, `(system ${sample.system.length} 字符, 工具 ${sample.sets.allTools().length})`)
console.log('两实例前缀不同：', fpMeta !== fpSample ? 'YES ✅（各自一个池）' : 'NO ❌（会互相打穿缓存）')

console.log('\n---- 交叉污染')
const metaHasSampleText = meta.system.includes('经营助手')
const sampleHasMetaText = sample.system.includes('元智能体')
console.log('meta 的 system 含 sample 的身份文本：', metaHasSampleText ? 'YES ❌' : 'NO ✅')
console.log('sample 的 system 含 meta 的身份文本：', sampleHasMetaText ? 'YES ❌' : 'NO ✅')

console.log('\n---- 各跑一轮（同一 sessionId，验证实例互不影响）')
const makeModel = (label: string): Model => async (request) => {
  console.log(`  [${label}] step ${request.step}`)
  if (request.step === 1) return { toolCalls: [{ id: 'c1', name: 'library_list', arguments: {} }] }
  if (request.step === 2) return { toolCalls: [{ id: 'c2', name: 'clock_now', arguments: {} }] }
  return { content: `${label} 收尾` }
}

const runOnce = async (instance: typeof meta, label: string): Promise<void> => {
  const loop = new Loop({
    model: makeModel(label),
    tools: instance.sets.allTools(),
    system: instance.system,
    journal: instance.journal,
    instanceDir: instance.dir,
    beforeToolCall: instance.guard,
    sessionId: 'shared-session',
    maxSteps: 4,
  })
  const result = await loop.run('开始')
  console.log(`  [${label}] ${result.reason} steps=${result.steps} 可用=${instance.machine.state().current.join(',')} ` +
    `日志=${instance.journal.all().length} 条`)
}

await runOnce(meta, 'meta')
await runOnce(sample, 'sample')
console.log('\n两实例日志条数：', meta.journal.all().length, '/', sample.journal.all().length, '（各自独立）')
