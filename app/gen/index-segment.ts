/**
 * 生成器：索引段（index）——讲清楚公用决策库里的网络是什么性质、干什么用。
 *
 * 不列节点目录：节点正文是「按需加载」的东西，不是 system 该装的东西。
 * index 段只回答三个问题：库里有哪些网络、各自什么性质、什么时候该用哪个，以及怎么进入。
 *
 * 输入源：app/networks/library.json（网络清单）+ app/networks/guide.json（人写的性质/用途说明）
 * 输出位置：实例 prompt.json 的 index 段（order 30）
 *
 * 用法：node app/gen/index-segment.ts <实例目录>
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { recordGenerator, upsertSegment } from './store.ts'

const NETWORKS_DIR = fileURLToPath(new URL('../networks', import.meta.url))
const LABEL = 'prompt:index'
const GENERATOR = 'index-segment-v0'
const SEGMENT_ORDER = 30

interface LibraryIndex {
  networks: { name: string; kind: string; root: string }[]
}

interface GuideEntry {
  name: string
  nature: string
  what: string
  when: string
}

interface Guide {
  networks: GuideEntry[]
}

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, 'utf8')) as T
}

/** 生成索引段文本：确定性（同一输入同一输出），不写时间戳。 */
export function generate(library: LibraryIndex, guide: Guide): string {
  const lines: string[] = ['公用决策库里有两种工具（都是决策网络），性质不同，用途也不同：']
  for (const entry of guide.networks) {
    const nature = entry.nature.trim()
    const what = entry.what.trim()
    const when = entry.when.trim()
    if (nature === '' || what === '' || when === '') {
      throw new Error(`guide.json 里 ${entry.name} 的性质/用途/时机有空项`)
    }
    lines.push(`- ${entry.name}（${nature}）：${what}。什么时候用：${when}。`)
  }
  lines.push('怎么进入：先 open_network 打开网络，再按读法规则读节点（先读根、同层或下一层、一次一组）；正文按需加载，不要一次读整本。')
  return lines.join('\n')
}

const dir = process.argv[2]
if (dir === undefined) throw new Error('用法：node app/gen/index-segment.ts <实例目录>')

const library = await readJson<LibraryIndex>(join(NETWORKS_DIR, 'library.json'))
const guide = await readJson<Guide>(join(NETWORKS_DIR, 'guide.json'))

// 校验：guide 必须覆盖 library 的全部网络（防止说明过时、库里多网络却没说）
for (const network of library.networks) {
  if (!guide.networks.some(entry => entry.name === network.name)) {
    throw new Error(`guide.json 缺少网络说明：${network.name}`)
  }
}

const text = generate(library, guide)
const { replaced, at } = await upsertSegment(dir, { name: 'index', order: SEGMENT_ORDER, text })
await recordGenerator(dir, LABEL, GENERATOR)

console.log(`${GENERATOR}: index 段第 ${at} 位（${replaced ? '替换' : '插入'}），${text.length} 字符`)
console.log(text)
