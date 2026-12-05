/**
 * 生成器：解锁规则（unlock.json）。
 *
 * 输入源 = profile.json 的 `unlock`（人定的 pinned/rules）；缺省用内置默认规则。
 * 生成器只校验（套件名存在、规则形态由 compileRules 复用校验）与写位置。
 * 用法：node app/gen/unlock.ts <实例目录>
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { compileRules, DEFAULT_PINNED, defaultRuleData, type RuleData } from '../src/unlock-rules.ts'
import { recordGenerator, writeJsonFile } from './store.ts'

const LABEL = 'unlock'
const GENERATOR = 'unlock-v0'

export interface UnlockFile {
  pinned: string[]
  rules: RuleData[]
}

export function generate(order: readonly string[], custom?: Partial<UnlockFile>): UnlockFile {
  const pinned = custom?.pinned ?? [...DEFAULT_PINNED]
  const rules = custom?.rules ?? defaultRuleData()
  const known = new Set(order)
  for (const name of pinned) {
    if (!known.has(name)) throw new Error(`unlock.json 的 pinned 引用了未知套件：${name}`)
  }
  // 复用素体的规则编译校验：套件存在、when 形态合法
  compileRules(rules, [...order])
  return { pinned, rules }
}

const dir = process.argv[2]
if (dir === undefined) throw new Error('用法：node app/gen/unlock.ts <实例目录>')

const { order } = JSON.parse(await readFile(join(dir, 'order.json'), 'utf8')) as { order: string[] }
let custom: Partial<UnlockFile> | undefined
try {
  const profile = JSON.parse(await readFile(join(dir, 'profile.json'), 'utf8')) as { unlock?: Partial<UnlockFile> }
  custom = profile.unlock
} catch {
  custom = undefined
}
const unlock = generate(order, custom)
await writeJsonFile(dir, 'unlock.json', unlock)
await recordGenerator(dir, LABEL, GENERATOR)
console.log(`${GENERATOR}: unlock → pinned [${unlock.pinned.join(', ')}]，${unlock.rules.length} 条规则`)
