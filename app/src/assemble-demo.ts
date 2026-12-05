/**
 * 实例装配验证（离线）：装配 meta-agent 与 sample 两个实例。
 *
 * 重点验证：两个实例的 system 来源各自独立——不存在能影响全部实例的全局提示词。
 */

import { fileURLToPath } from 'node:url'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assemble } from './assemble.ts'
import { loadInstance } from './load.ts'

const base = fileURLToPath(new URL('../instances', import.meta.url))

const run = async (name: string): Promise<void> => {
  const instance = await loadInstance(`${base}/${name}`)
  const plan = await assemble(instance)
  console.log(`\n==== 装配 ${plan.instance}（${plan.kind}） 整体: ${plan.ok ? 'PASS' : 'FAIL'}`)
  console.log('段来源：')
  for (const segment of plan.trace.segments) {
    console.log(`  ${segment.name}@${segment.order} ${segment.chars}字符  ← ${segment.source.split('/instances/')[1]}`)
  }
  console.log(`  system 合计 ${plan.trace.systemChars} 字符`)
  console.log('校验：')
  for (const check of plan.checks) {
    console.log(`  [${check.ok ? 'ok' : 'FAIL'}] ${check.id}: ${check.detail}`)
  }
  console.log('插件行：', plan.rows.map(row => `${row.kind}:${row.id}`).join(' / '))

  const out = join(instance.dir, 'assembly.json')
  await writeFile(out, `${JSON.stringify(plan, null, 2)}\n`)
  console.log('装配清单已落盘：', out.replace(base, 'instances'))
}

await run('meta-agent')
await run('sample')
