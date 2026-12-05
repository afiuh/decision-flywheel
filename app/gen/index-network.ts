/**
 * 生成器：岗位实例的索引段（你依据的决策网络）。
 *
 * 与 index-segment（公库索引）同构：只拼接、校验、写位置，不创作说明文字。
 * 输入源 = 实例网络库里该网络的根节点（标题 + 问题）。
 * 用法：node app/gen/index-network.ts <实例目录> <网络名>
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { recordGenerator, upsertSegment } from './store.ts'

const LABEL = 'prompt:index'
const GENERATOR = 'index-network-v0'
const SEGMENT_ORDER = 30

export function generate(network: string, rootText: string): string {
  const lines = rootText.split('\n')
  const title = (lines.find(line => line.startsWith('# ')) ?? `# ${network}`).replace(/^#\s*/u, '').trim()
  const problemLine = lines
    .map(line => line.trim())
    .find(line => line.startsWith('问题') || line.startsWith('**问题') || /^#{1,6}\s*问题\s*$/u.test(line.trim()))
  const headerIndex = problemLine === undefined ? -1 : lines.findIndex(line => line.trim() === problemLine)
  const rawProblem = problemLine === undefined
    ? ''
    : /^#{1,6}\s*问题\s*$/u.test(problemLine)
      ? (lines.slice(headerIndex + 1).map(line => line.trim()).find(line => line !== '') ?? '')
      : problemLine
  const problem = (rawProblem !== '' ? rawProblem : '（根节点没有写明问题）')
    .replace(/^#{1,6}\s*问题\s*[:：]?/u, '')
    .replace(/^\*\*问题\*\*\s*[:：]?/u, '')
    .replace(/^问题\s*[:：]?/u, '')
    .trim()
  if (title === '' || problem === '') throw new Error(`网络 ${network} 的根节点缺少标题或问题`)
  return [
    `你依据的决策网络是「${network}」：${title}。`,
    `它回答的问题：${problem}`,
    '怎么进入：先 open_network 打开它，再按读法规则读节点（先读根、同层或下一层、一次一组）；正文按需加载，不要一次读整本。',
  ].join('\n')
}

const dir = process.argv[2]
const network = process.argv[3]
if (dir === undefined || network === undefined) {
  throw new Error('用法：node app/gen/index-network.ts <实例目录> <网络名>')
}

const rootText = await readFile(join(dir, 'networks', network, `${network}.md`), 'utf8')
const text = generate(network, rootText)
const { replaced, at } = await upsertSegment(dir, { name: 'index', order: SEGMENT_ORDER, text })
await recordGenerator(dir, LABEL, GENERATOR)
console.log(`${GENERATOR}: index 段第 ${at} 位（${replaced ? '替换' : '插入'}），${text.length} 字符`)
