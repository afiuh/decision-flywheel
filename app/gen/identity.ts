/**
 * 生成器：身份段（identity）。
 *
 * 吃实例的 profile.json 的 identity（角色/目的/边界），吐 prompt.json 的 identity 段（order 10）。
 * 说明文字由人写，生成器只做结构化拼接、校验、写位置。
 *
 * 用法：node app/gen/identity.ts <实例目录>
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { recordGenerator, upsertSegment } from './store.ts'

const LABEL = 'prompt:identity'
const GENERATOR = 'identity-v0'
const SEGMENT_ORDER = 10

interface ProfileFile {
  identity: {
    role: string
    purpose: string
    boundaries: string[]
  }
}

/** 拼身份段：确定性输出，不写时间戳。 */
export function generate(identity: ProfileFile['identity']): string {
  const role = identity.role.trim()
  const purpose = identity.purpose.trim()
  if (role === '' || purpose === '') throw new Error('profile.json 的 identity.role / purpose 不能为空')
  if (identity.boundaries.length === 0) throw new Error('profile.json 的 identity.boundaries 不能为空')
  const lines = [
    `你是「${role}」。`,
    `你的目的：${purpose}。`,
    '边界：',
    ...identity.boundaries.map((line, index) => `${index + 1}. ${line.trim()}`),
  ]
  return lines.join('\n')
}

const dir = process.argv[2]
if (dir === undefined) throw new Error('用法：node app/gen/identity.ts <实例目录>')

const profile = JSON.parse(await readFile(join(dir, 'profile.json'), 'utf8')) as ProfileFile
const text = generate(profile.identity)
const { replaced, at } = await upsertSegment(dir, { name: 'identity', order: SEGMENT_ORDER, text })
await recordGenerator(dir, LABEL, GENERATOR)
console.log(`${GENERATOR}: identity 段第 ${at} 位（${replaced ? '替换' : '插入'}），${text.length} 字符`)
