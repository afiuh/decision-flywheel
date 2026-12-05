/**
 * 本地网络 API（dev server 中间件）：直接读写项目内部的决策网络。
 * 对齐 decision-renderer 的接口形状，前端渲染器的功能（编辑/新建/重命名/删除）可以原样用。
 *
 * - GET  /api/network/tree            节点树
 * - GET  /api/layout?ws=              布局数据
 * - GET  /api/node/<id>?ws=           节点正文
 * - POST /api/node/<id>?ws=           保存正文
 * - POST /api/node?ws=                新建子节点 { parent, title }
 * - PATCH /api/node/<id>?ws=          重命名 { name }
 * - DELETE /api/node/<id>?ws=         删除节点
 */

import type { Plugin } from 'vite'
import type { IncomingMessage } from 'node:http'
import { readdir, readFile, writeFile, mkdir, rm, stat } from 'node:fs/promises'
import { join, resolve, basename, dirname } from 'node:path'
import type { TreeNode } from './src/network/shared/types.ts'
import { computeLayoutFile } from './src/network/shared/layout.ts'

const APP_ROOT = '/mnt/data/工作区/项目/构造中/AI黑客松比赛'

/** 两个 AI 用的决策网络库（网络级项目，renderPath 用 > 分组）。 */
const PROJECTS: Record<string, string> = {
  '公用决策库>决策网络理论': `${APP_ROOT}/app/networks/决策网络理论`,
  '公用决策库>通用问题框架': `${APP_ROOT}/app/networks/通用问题框架`,
  '实例库>元对话-层判断': `${APP_ROOT}/app/instances/meta-agent/networks/元对话-层判断`,
  '实例库>样例企业': `${APP_ROOT}/app/instances/meta-agent/networks/样例企业`,
}

function rootOf(ws: string | null): string {
  if (ws !== null && PROJECTS[ws] !== undefined) return PROJECTS[ws]
  throw new Error('未知项目: ' + String(ws))
}
const CHILD_SUFFIX = '-子节点'
const SKIP = new Set(['节点模板', 'README'])

function safeId(id: string): string {
  if (id.length === 0 || id.startsWith('/') || id.includes('..')) throw new Error('非法节点 id')
  return id
}

function absOf(root: string, id: string): string {
  const abs = resolve(root, safeId(id) + '.md')
  if (!abs.startsWith(resolve(root) + '/')) throw new Error('路径越界')
  return abs
}

function dirOf(root: string, id: string): string {
  const abs = resolve(root, safeId(id) + CHILD_SUFFIX)
  if (!abs.startsWith(resolve(root) + '/')) throw new Error('路径越界')
  return abs
}

async function isDir(p: string): Promise<boolean> {
  try { return (await stat(p)).isDirectory() } catch { return false }
}

const sortZh = (a: string, b: string): number => a.localeCompare(b, 'zh')

async function nodeBases(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  return entries
    .filter(e => e.isFile() && e.name.endsWith('.md'))
    .map(e => e.name.slice(0, -3))
    .filter(b => !SKIP.has(b))
    .sort(sortZh)
}

async function parseTree(root: string): Promise<TreeNode[]> {
  const nodes: TreeNode[] = []
  for (const base of await nodeBases(root)) nodes.push(await parseNode(root, base))
  return nodes
}

async function parseNode(root: string, id: string): Promise<TreeNode> {
  const md = await readFile(join(root, id + '.md'), 'utf8')
  const children = await parseChildren(root, id + CHILD_SUFFIX)
  return { id, title: extractTitle(md) ?? basename(id), path: id + '.md', status: extractStatus(md), hasChildren: children.length > 0, children }
}

async function parseChildren(root: string, relDir: string): Promise<TreeNode[]> {
  const abs = join(root, relDir)
  if (!(await isDir(abs))) return []
  const out: TreeNode[] = []
  for (const base of await nodeBases(abs)) out.push(await parseNode(root, relDir + '/' + base))
  return out
}

function extractTitle(md: string): string | null {
  const m = md.match(/^#\s+(.+)$/m)
  return m ? m[1].trim() : null
}

function extractStatus(md: string): TreeNode['status'] {
  const section = md.match(/##\s*状态[\s\S]*?(?=\n##\s|$)/)?.[0] ?? md
  if (/⏳/.test(section)) return 'doing'
  if (/❌/.test(section)) return 'todo'
  if (/✅/.test(section)) return 'done'
  return ''
}

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = []
    req.on('data', chunk => chunks.push(chunk as Buffer))
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        resolveBody(raw === '' ? {} : JSON.parse(raw) as Record<string, unknown>)
      } catch (error) { reject(error) }
    })
    req.on('error', reject)
  })
}

const template = (title: string, parent: string | null): string => {
  const parentLine = parent === null ? '' : `\n**父级**：[${basename(parent)}](../${parent}.md)\n`
  return `# ${title}\n${parentLine}\n## 状态\n⏳ 未开始\n\n## 这个节点要做什么\n\n## 父约束\n\n## 推演\n\n## 验证\n\n## 下一级\n`
}

export function networkPlugin(): Plugin {
  return {
    name: 'aih-network',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://local')
        if (!url.pathname.startsWith('/api/')) { next(); return }
        const send = (status: number, data: unknown): void => {
          res.statusCode = status
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify(data))
        }
        try {
          const pathname = decodeURIComponent(url.pathname)

          if (pathname === '/api/projects' && req.method === 'GET') {
            send(200, Object.keys(PROJECTS).map(renderPath => ({ path: renderPath, renderPath, exists: true })))
            return
          }

          if (pathname === '/api/network/tree' && req.method === 'GET') {
            send(200, await parseTree(rootOf(url.searchParams.get('ws'))))
            return
          }

          if (pathname === '/api/layout' && req.method === 'GET') {
            send(200, computeLayoutFile(await parseTree(rootOf(url.searchParams.get('ws')))))
            return
          }

          if (pathname === '/api/node' && req.method === 'POST') {
            const body = await readBody(req)
            const root = rootOf(url.searchParams.get('ws'))
            const parent = typeof body.parent === 'string' ? safeId(body.parent) : null
            const title = typeof body.title === 'string' ? body.title.trim() : ''
            if (title === '') { send(200, { error: 'title 不能为空' }); return }
            const id = parent === null ? title : parent + CHILD_SUFFIX + '/' + title
            const abs = absOf(root, id)
            if (await isDir(dirOf(root, id)) || await fileExists(abs)) { send(200, { error: '同名节点已存在' }); return }
            await mkdir(dirname(abs), { recursive: true })
            await writeFile(abs, template(title, parent), 'utf8')
            send(200, { ok: true, id })
            return
          }

          const match = pathname.match(/^\/api\/node\/(.+)$/)
          if (match !== null) {
            const id = match[1]
            const root = rootOf(url.searchParams.get('ws'))
            if (req.method === 'GET') {
              const abs = absOf(root, id)
              if (!(await fileExists(abs))) { send(200, { error: '节点不存在' }); return }
              send(200, { markdown: await readFile(abs, 'utf8') })
              return
            }
            if (req.method === 'POST') {
              const body = await readBody(req)
              if (typeof body.markdown !== 'string') { send(200, { error: 'markdown 必须是字符串' }); return }
              await writeFile(absOf(root, id), body.markdown, 'utf8')
              send(200, { ok: true })
              return
            }
            if (req.method === 'PATCH') {
              const body = await readBody(req)
              const name = typeof body.name === 'string' ? body.name.trim() : ''
              if (name === '' || name.includes('/')) { send(200, { error: '名称不能为空或含斜杠' }); return }
              const abs = absOf(root, id)
              if (!(await fileExists(abs))) { send(200, { error: '节点不存在' }); return }
              const targetId = [dirname(id), name].filter(Boolean).join('/')
              await renameNode(root, id, targetId)
              send(200, { ok: true, id: targetId })
              return
            }
            if (req.method === 'DELETE') {
              const abs = absOf(root, id)
              if (!(await fileExists(abs))) { send(200, { error: '节点不存在' }); return }
              await rm(abs, { force: true })
              await rm(dirOf(root, id), { recursive: true, force: true })
              send(200, { ok: true })
              return
            }
          }

          send(404, { error: 'not found' })
        } catch (error) {
          send(500, { error: (error as Error)?.message ?? String(error) })
        }
      })
    },
  }
}

async function fileExists(p: string): Promise<boolean> {
  try {
    const s = await stat(p)
    return s.isFile()
  } catch { return false }
}

async function renameNode(root: string, fromId: string, toId: string): Promise<void> {
  const fromAbs = absOf(root, fromId)
  const toAbs = absOf(root, toId)
  await mkdir(dirname(toAbs), { recursive: true })
  await writeFile(toAbs, await readFile(fromAbs, 'utf8'), 'utf8')
  await rm(fromAbs, { force: true })
  if (await isDir(dirOf(root, fromId))) {
    await mkdir(dirname(dirOf(root, toId)), { recursive: true })
    await rm(dirOf(root, toId), { recursive: true, force: true })
    await moveDir(dirOf(root, fromId), dirOf(root, toId))
  }
}

async function moveDir(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true })
  const entries = await readdir(from, { withFileTypes: true })
  for (const entry of entries) {
    const src = join(from, entry.name)
    const dst = join(to, entry.name)
    if (entry.isDirectory()) await moveDir(src, dst)
    else await writeFile(dst, await readFile(src), 'utf8')
  }
  await rm(from, { recursive: true, force: true })
}
