/**
 * 读法规则（移植自决策网络加载器 decision_loader/sessions.py 与 nodes.py，layout A）。
 *
 * 规则只有三条：
 * 1. 先读根：没有已读节点时，只允许读根（depth 0）；
 * 2. 同层或下一层：目标的 depth 必须等于某个已读节点的 depth 或 depth-1，否则「层级跳跃」；
 * 3. 一次一组：read_group 有父给「父 + 当前」，无父给「当前 + 第一个子」，其余子节点只列摘要。
 *
 * 状态（每会话每网络的已读表）暂存内存；落日志/尾部是后续接口。
 */

import { readdir } from 'node:fs/promises'
import { isAbsolute, join, resolve, relative, sep } from 'node:path'

/** 节点模板不进库读取。 */
const SKIP = new Set(['节点模板.md'])

/** 相对路径的层级：根 0，`X-子节点/a.md` 1，再深一层 2。 */
export function depthOf(rel: string): number {
  return rel.split('/').length - 1
}

/** 父节点候选路径（不检查存在性；由调用方读取时校验）。 */
export function parentOf(rel: string): string | undefined {
  const parts = rel.split('/')
  if (parts.length === 1) return undefined
  const dir = parts[parts.length - 2]!
  if (!dir.endsWith('-子节点')) return undefined
  const base = dir.slice(0, -'-子节点'.length)
  return [...parts.slice(0, -2), `${base}.md`].join('/')
}

/** 子节点目录：`X.md` → `X-子节点/`。 */
export function childDirOf(rel: string): string {
  const slash = rel.lastIndexOf('/')
  const dir = slash === -1 ? '' : rel.slice(0, slash)
  const stem = (slash === -1 ? rel : rel.slice(slash + 1)).replace(/\.md$/, '')
  return (dir === '' ? '' : `${dir}/`) + `${stem}-子节点`
}

export class NetworkReader {
  readonly rootDir: string
  readonly rootRel: string
  private readonly read = new Map<string, number>()

  constructor(rootDir: string, rootRel: string) {
    this.rootDir = rootDir
    this.rootRel = rootRel
  }

  /** 打开网络：清空已读表，重新从根开始（对应加载器 open_network 的副作用）。 */
  open(): void {
    this.read.clear()
    this.read.set(this.rootRel, 0)
  }

  /** 已读表快照（rel → depth）。 */
  readMap(): ReadonlyMap<string, number> {
    return this.read
  }

  /** 归一化相对路径：`a-子节点/../x.md` 与 `x.md` 视为同一条（防伪造深度）。 */
  normalize(rel: string): string {
    const target = resolve(this.rootDir, rel)
    const inside = relative(this.rootDir, target)
    if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
      throw new Error(`节点路径 ${rel} 不在网络内`)
    }
    return inside
  }

  /** 三条规则里的前两条：先读根、同层或下一层。 */
  checkLevel(rel: string): void {
    const depth = depthOf(this.normalize(rel))
    if (this.read.size === 0) {
      if (depth !== 0) throw new Error('必须先读根节点：没有已读节点作参照，链条不合法')
      return
    }
    const levels = new Set(this.read.values())
    if (!levels.has(depth) && !levels.has(depth - 1)) {
      const sorted = [...levels].sort((a, b) => a - b)
      throw new Error(
        `层级跳跃：目标在第 ${depth} 层，已读层级 [${sorted.join(', ')}]；只能同层或下一层（先读相邻层级的节点）`,
      )
    }
  }

  markRead(rel: string): void {
    const normalized = this.normalize(rel)
    this.read.set(normalized, depthOf(normalized))
  }

  /** 绝对路径；越出网络目录直接抛错。 */
  absolute(rel: string): string {
    const target = resolve(this.rootDir, rel)
    const inside = relative(this.rootDir, target)
    if (inside.startsWith('..') || inside === '') throw new Error(`节点路径 ${rel} 不在网络内`)
    return target
  }

  /** 该节点的直接子节点（`X-子节点/` 下的 .md，排序，排除模板）。 */
  async childrenOf(rel: string): Promise<string[]> {
    const dir = childDirOf(rel)
    const target = resolve(this.rootDir, dir)
    if (relative(this.rootDir, target).startsWith('..')) return []
    try {
      const entries = await readdir(target, { withFileTypes: true })
      return entries
        .filter(entry => entry.isFile() && entry.name.endsWith('.md') && !SKIP.has(entry.name))
        .map(entry => `${dir}/${entry.name}`)
        .sort()
    } catch {
      return []
    }
  }

  /** 同目录下的其它节点（兄弟），排除自身与模板。 */
  async siblingsOf(rel: string): Promise<string[]> {
    const slash = rel.lastIndexOf('/')
    const dirRel = slash === -1 ? '' : rel.slice(0, slash)
    const target = resolve(this.rootDir, dirRel === '' ? '.' : dirRel)
    if (relative(this.rootDir, target).startsWith('..')) return []
    try {
      const entries = await readdir(target, { withFileTypes: true })
      return entries
        .filter(entry => entry.isFile() && entry.name.endsWith('.md') && !SKIP.has(entry.name))
        .map(entry => (dirRel === '' ? entry.name : `${dirRel}/${entry.name}`))
        .filter(path => path !== rel)
        .sort()
    } catch {
      return []
    }
  }

  /** 组装「一次一组」的视图：有父 → 父+当前；无父有子 → 当前+第一个子；其余子节点只列名字。 */
  async group(rel: string): Promise<{ nodes: string[]; moreChildren: string[] }> {
    const parent = parentOf(rel)
    const children = await this.childrenOf(rel)
    if (parent !== undefined) return { nodes: [parent, rel], moreChildren: [] }
    if (children.length > 0) return { nodes: [rel, children[0]!], moreChildren: children.slice(1) }
    return { nodes: [rel], moreChildren: [] }
  }
}

/** 每会话一份读法状态（网络名 → reader）。 */
export class ReaderSessions {
  private readonly bySession = new Map<string, Map<string, NetworkReader>>()

  /** 取（必要时创建）某会话某网络的 reader。 */
  reader(sessionId: string, network: string, rootDir: string, rootRel: string): NetworkReader {
    let networks = this.bySession.get(sessionId)
    if (networks === undefined) {
      networks = new Map()
      this.bySession.set(sessionId, networks)
    }
    let reader = networks.get(network)
    if (reader === undefined) {
      reader = new NetworkReader(rootDir, rootRel)
      networks.set(network, reader)
    }
    return reader
  }
}
