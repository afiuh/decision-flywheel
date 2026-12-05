/**
 * 生成器：套件顺序（order.json）。
 *
 * 输入源 = 实例 profile.json 的 `layers`（人定的层顺序）；缺省用标准三层顺序。
 * 生成器只校验（层名必须来自注册表、不重复）与写位置，不创作顺序判断。
 * 用法：node app/gen/order.ts <实例目录>
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { IMPLS } from '../src/impls.ts'
import { recordGenerator, writeJsonFile } from './store.ts'

const LABEL = 'order'
const GENERATOR = 'order-v0'
const DEFAULT_LAYERS = ['network-read', 'network-write', 'general-read', 'general-write'] as const

export function generate(layers: readonly string[] = DEFAULT_LAYERS): string[] {
  const known = new Set(Object.values(IMPLS).map(entry => entry.toolset).filter((layer): layer is string => layer !== undefined))
  const unknown = layers.filter(layer => !known.has(layer))
  if (unknown.length > 0) throw new Error(`order 层名不在注册表里：${unknown.join(' / ')}`)
  if (new Set(layers).size !== layers.length) throw new Error('order 有重复层')
  if (layers.length === 0) throw new Error('order 不能为空')
  return [...layers]
}

const dir = process.argv[2]
if (dir === undefined) throw new Error('用法：node app/gen/order.ts <实例目录>')

let layers: string[] = [...DEFAULT_LAYERS]
try {
  const profile = JSON.parse(await readFile(join(dir, 'profile.json'), 'utf8')) as { layers?: string[] }
  if (profile.layers !== undefined) layers = profile.layers
} catch {
  // 没有 profile.json 时用默认顺序
}
const order = generate(layers)
await writeJsonFile(dir, 'order.json', { order })
await recordGenerator(dir, LABEL, GENERATOR)
console.log(`${GENERATOR}: order → ${order.join(' → ')}`)
