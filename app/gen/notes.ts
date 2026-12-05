/**
 * 生成器：注意点段（notes）。
 *
 * 吃实例的 profile.json 的 notes（约束/禁忌清单），吐 prompt.json 的 notes 段（order 20）。
 * 内容是人写的判断；生成器只做编号拼接、校验、写位置。
 *
 * 用法：node app/gen/notes.ts <实例目录>
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { recordGenerator, upsertSegment } from './store.ts'

const LABEL = 'prompt:notes'
const GENERATOR = 'notes-v0'
const SEGMENT_ORDER = 20

interface ProfileFile {
  notes: string[]
}

/** 拼注意点段：确定性输出，不写时间戳。 */
export function generate(notes: readonly string[]): string {
  const items = notes.map(line => line.trim()).filter(line => line !== '')
  if (items.length === 0) throw new Error('profile.json 的 notes 不能为空')
  return ['做网络时守这些规则：', ...items.map((line, index) => `${index + 1}. ${line}`)].join('\n')
}

const dir = process.argv[2]
if (dir === undefined) throw new Error('用法：node app/gen/notes.ts <实例目录>')

const profile = JSON.parse(await readFile(join(dir, 'profile.json'), 'utf8')) as ProfileFile
const text = generate(profile.notes)
const { replaced, at } = await upsertSegment(dir, { name: 'notes', order: SEGMENT_ORDER, text })
await recordGenerator(dir, LABEL, GENERATOR)
console.log(`${GENERATOR}: notes 段第 ${at} 位（${replaced ? '替换' : '插入'}），${text.length} 字符`)
