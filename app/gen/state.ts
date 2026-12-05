/**
 * 生成器：状态初值（state.json）。
 *
 * 输入源 = order.json + profile.json 的 `initial`（人定初始层）；缺省 = order 前两层。
 * 生成器校验「初始集合必须是 order 前缀」——数据不能开局越层。
 * 用法：node app/gen/state.ts <实例目录>
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { recordGenerator, writeJsonFile } from './store.ts'

const LABEL = 'state'
const GENERATOR = 'state-v0'

export function generate(order: readonly string[], initial?: readonly string[]): string[] {
  if (order.length === 0) throw new Error('order 为空，无法生成状态初值')
  const value = initial === undefined ? order.slice(0, 2) : [...initial]
  if (value.length === 0) throw new Error('初始集合不能为空')
  const expected = order.slice(0, value.length)
  if (value.some((name, index) => name !== expected[index])) {
    throw new Error(`初始集合必须是 order 前缀：期望 ${expected.join(' / ')}，实际 ${value.join(' / ')}`)
  }
  return value
}

const dir = process.argv[2]
if (dir === undefined) throw new Error('用法：node app/gen/state.ts <实例目录>')

const { order } = JSON.parse(await readFile(join(dir, 'order.json'), 'utf8')) as { order: string[] }
let initial: string[] | undefined
try {
  const profile = JSON.parse(await readFile(join(dir, 'profile.json'), 'utf8')) as { initial?: string[] }
  initial = profile.initial
} catch {
  initial = undefined
}
const current = generate(order, initial)
await writeJsonFile(dir, 'state.json', { current })
await recordGenerator(dir, LABEL, GENERATOR)
console.log(`${GENERATOR}: state → current [${current.join(', ')}]`)
