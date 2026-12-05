/**
 * 导出项目内部的决策网络为静态数据（渲染器用）。
 *
 * 输入：AI黑客松比赛 网络根（根 .md + `-子节点/` 目录树）
 * 输出：web-kit/public/network/
 *   - tree.json   节点树（id/title/path/status/children）
 *   - nodes/**.md 每个节点正文（按 id 的目录结构）
 *   - layout.json 布局数据（shared/layout.computeLayoutFile）
 *
 * 用法：node scripts/export-network.mjs [--root <网络根>]
 */

import { readdir, readFile, writeFile, mkdir, rm, stat } from 'node:fs/promises'
import { join, basename, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { computeLayoutFile } from '../src/network/shared/layout.ts'

const CHILD_SUFFIX = '-子节点'
const SKIP = new Set(['节点模板', 'README'])

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name)
  return i === -1 ? fallback : process.argv[i + 1]
}

const ROOT = arg('--root', '/mnt/data/工作区/项目/构造中/AI黑客松比赛')
const OUT = fileURLToPath(new URL('../public/network/', import.meta.url))

async function isDir(p) {
  try { return (await stat(p)).isDirectory() } catch { return false }
}

const sortZh = (a, b) => a.localeCompare(b, 'zh')

async function nodeBases(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  return entries
    .filter(e => e.isFile() && e.name.endsWith('.md'))
    .map(e => e.name.slice(0, -3))
    .filter(b => !SKIP.has(b))
    .sort(sortZh)
}

async function parseTree(root) {
  const nodes = []
  for (const base of await nodeBases(root)) nodes.push(await parseNode(root, base))
  return nodes
}

async function parseNode(root, id) {
  const md = await readFile(join(root, id + '.md'), 'utf8')
  const children = await parseChildren(root, id + CHILD_SUFFIX)
  return { id, title: extractTitle(md) ?? basename(id), path: id + '.md', status: extractStatus(md), hasChildren: children.length > 0, children }
}

async function parseChildren(root, relDir) {
  const abs = join(root, relDir)
  if (!(await isDir(abs))) return []
  const out = []
  for (const base of await nodeBases(abs)) out.push(await parseNode(root, relDir + '/' + base))
  return out
}

function extractTitle(md) {
  const m = md.match(/^#\s+(.+)$/m)
  return m ? m[1].trim() : null
}

function extractStatus(md) {
  const section = md.match(/##\s*状态[\s\S]*?(?=\n##\s|$)/)?.[0] ?? md
  if (/⏳/.test(section)) return 'doing'
  if (/❌/.test(section)) return 'todo'
  if (/✅/.test(section)) return 'done'
  return ''
}

async function writeNodes(nodes) {
  for (const node of nodes) {
    const md = await readFile(join(ROOT, node.path), 'utf8')
    const target = join(OUT, 'nodes', node.id + '.md')
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, md)
    await writeNodes(node.children)
  }
}

const count = nodes => nodes.reduce((sum, n) => sum + 1 + count(n.children), 0)

async function main() {
  await rm(OUT, { recursive: true, force: true })
  await mkdir(join(OUT, 'nodes'), { recursive: true })

  const tree = await parseTree(ROOT)
  await writeFile(join(OUT, 'tree.json'), JSON.stringify(tree))
  await writeNodes(tree)
  const layout = computeLayoutFile(tree)
  await writeFile(join(OUT, 'layout.json'), JSON.stringify(layout))

  const total = count(tree)
  console.log(`网络根：${ROOT}`)
  console.log(`节点：${total} 个（顶层 ${tree.length} 个）`)
  console.log(`输出：${OUT}`)
}

await main()
