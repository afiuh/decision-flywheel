/**
 * 复用 pi（@earendil-works/pi-coding-agent）的原生工具集：read / write / bash / find / grep / ls。
 *
 * 不重写实现：直接调用 pi SDK 的 create*ToolDefinition，把它的工具定义接进我们的工具集。
 * 我们只加两件事：
 *   1. 沙箱：写路径必须落在可写根内（sandbox.json）；bash 限制在实例目录、只读命令；
 *   2. 适配：参数 schema（JSON Schema）与执行结果（content 文本）转成 ImplEntry 的形状。
 *
 * 生成器照常从 IMPLS 派生 toolsets.json，因此新工具只需要在这里注册一次。
 */

import { spawn } from 'node:child_process'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import {
  createBashToolDefinition,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  type BashOperations,
  type EditOperations,
  type ReadOperations,
  type WriteOperations,
} from '@earendil-works/pi-coding-agent'

type ToolCtx = {
  step: number
  sessionId?: string
  instanceDir?: string
  writableRoots?: readonly string[]
}

interface PiEntry {
  description: string
  parameters: Record<string, unknown>
  toolset?: string
  mutates?: boolean
  run: (args: unknown, ctx: ToolCtx) => Promise<string>
}

/** 执行上下文（pi 只用到 cwd 与 tools，其它按扩展上下文给最小值）。 */
function toolContext(ctx: ToolCtx): { cwd: string; tools: [] } {
  return { cwd: ctx.instanceDir ?? process.cwd(), tools: [] }
}

/** 写入范围判定：目标必须落在某个可写根内。 */
function ensureWritable(target: string, roots: readonly string[]): void {
  if (roots.length === 0) throw new Error('本实例没有可写根（sandbox.json 未生成或为空），写入被拒绝')
  const normalized = resolve(target)
  const allowed = roots.some(root => normalized === root || normalized.startsWith(`${root}${sep}`))
  if (!allowed) throw new Error(`写入 ${target} 不在可写根内：${roots.join(' / ')}`)
}

/** 写操作：落盘前校验可写根。 */
function writeOperations(roots: readonly string[]): WriteOperations {
  return {
    async writeFile(absolutePath, content) {
      ensureWritable(absolutePath, roots)
      await mkdir(dirname(absolutePath), { recursive: true })
      await (await import('node:fs/promises')).writeFile(absolutePath, content)
    },
    async mkdir(dir) {
      ensureWritable(dir, roots)
      await mkdir(dir, { recursive: true })
    },
  }
}

/** 编辑操作：读本地、写前校验可写根。 */
function editOperations(roots: readonly string[]): EditOperations {
  return {
    async readFile(absolutePath) {
      return readFile(absolutePath)
    },
    async writeFile(absolutePath, content) {
      ensureWritable(absolutePath, roots)
      await mkdir(dirname(absolutePath), { recursive: true })
      await (await import('node:fs/promises')).writeFile(absolutePath, content)
    },
    async access(absolutePath) {
      await readFile(absolutePath)
    },
  }
}

/** 读操作：默认本地文件系统（读不设范围，沙箱只约束可写）。 */
const readOperations: ReadOperations = {
  async readFile(absolutePath) {
    return readFile(absolutePath)
  },
  async access(absolutePath) {
    await readFile(absolutePath)
  },
}

/** bash 沙箱：只能在实例目录内、只读命令（禁重定向与改文件命令）。 */
const READ_ONLY_REFUSED = /\b(rm|rmdir|mv|cp|dd|shred|chmod|chown|truncate|touch|mkdir|ln|tee)\b/u
/** git 写操作走 git 工具（带引导与 mutates 语义），bash 里禁掉，防止绕过工具无脑 add/commit/push。 */
const GIT_WRITE_REFUSED = /\bgit\s+(init|add|commit|push|pull|fetch|remote|checkout|switch|reset|rebase|merge|stash|branch|tag|rm|mv)\b/u

/** 唯一例外：只删实例目录 temp/ 下文件的 rm 命令（不允许多条命令、管道、替换）。 */
function isTempOnlyRm(command: string, instanceDir: string): boolean {
  if (/(;|&&|\|\||[|`$()]|\n)/u.test(command)) return false
  const match = /^\s*rm\s+(-[a-zA-Z]+\s+)*(.*?)\s*$/u.exec(command)
  if (match === null) return false
  const targets = (match[2] ?? '').split(/\s+/u).filter(Boolean)
  if (targets.length === 0) return false
  const tempDir = join(instanceDir, 'temp')
  return targets.every(target => {
    const absolute = target.startsWith('/') ? resolve(target) : resolve(instanceDir, target)
    return absolute === tempDir || absolute.startsWith(`${tempDir}${sep}`)
  })
}

/**
 * 输出重定向检测：逐行扫描，跳过 heredoc 内容（内容里的箭头/正则不算）。
 * heredoc 开始行里的 `>`（如 `cat <<'EOF' > out`）仍算输出重定向；`>&1` 这类描述符复制不算。
 */
function hasOutputRedirect(command: string): boolean {
  const lines = command.split('\n')
  let terminator: string | null = null
  for (const line of lines) {
    if (terminator !== null) {
      if (line.trim() === terminator) terminator = null
      continue
    }
    if (/(^|[^<>=])>>?\s*[^\s;&|]/u.test(line)) return true
    const match = /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/u.exec(line)
    if (match !== null) terminator = match[2]
  }
  return false
}

function bashOperations(ctx: ToolCtx): BashOperations {
  const instanceDir = ctx.instanceDir ?? process.cwd()
  return {
    exec: (command, cwd, options) => new Promise((resolvePromise, reject) => {
      if (cwd !== instanceDir && !cwd.startsWith(`${instanceDir}${sep}`)) {
        reject(new Error(`bash 只能在实例目录内执行（请求 cwd=${cwd}）`))
        return
      }
      if (hasOutputRedirect(command)) {
        reject(new Error('bash 在沙箱内只允许只读命令：禁止输出重定向（写文件请用 write/edit）'))
        return
      }
      if (GIT_WRITE_REFUSED.test(command)) {
        reject(new Error('bash 在沙箱内不允许写 git（add/commit/push 等）：请用 git_commit / git_push 工具（它们有前置检查与范围约束）'))
        return
      }
      if (READ_ONLY_REFUSED.test(command) && !isTempOnlyRm(command, instanceDir)) {
        reject(new Error('bash 在沙箱内只允许只读命令：拒绝可能改文件的命令'))
        return
      }
      const child = spawn('bash', ['-lc', command], { cwd, env: { ...process.env, ...options.env } })
      const timer = options.timeout === undefined ? undefined : setTimeout(() => child.kill('SIGKILL'), options.timeout)
      const abort = (): void => { child.kill('SIGKILL') }
      options.signal?.addEventListener('abort', abort)
      child.stdout.on('data', options.onData)
      child.stderr.on('data', options.onData)
      child.on('error', (error) => {
        if (timer !== undefined) clearTimeout(timer)
        reject(error)
      })
      child.on('close', (code) => {
        if (timer !== undefined) clearTimeout(timer)
        options.signal?.removeEventListener('abort', abort)
        resolvePromise({ exitCode: code })
      })
    }),
  }
}

/** pi 工具结果 → 文本（content 里所有 text 块）。 */
function textOf(result: { content?: Array<{ type: string; text?: string }> }): string {
  const parts = (result.content ?? []).map(part => part.text ?? '').filter(text => text !== '')
  return parts.length === 0 ? '（工具没有返回文本）' : parts.join('\n')
}

/**
 * 静态引导：pi 原生描述之后补「套件归属 / 解锁代价 / 沙箱边界」——
 * 都是设计时信息，不改工具形状、不进运行态（不用把解锁状态塞进描述）。
 */
const GUIDANCE: Record<string, string> = {
  bash: '（沙箱：cwd 固定实例目录；只允许只读命令 cat/grep/wc/head/tail/ls/find/pwd 等；重定向与 rm/mv/cp/touch/mkdir 等改文件命令一律拒绝。mutates：这次调用会收回 general——每次写网络只换一个写工具）',
  read: '（属于 general 套件：需先写网络解锁；只读不消耗解锁。读决策网络节点请用 node_read，它属于 network-read、始终可用）',
  write: '（mutates：调用成功会收回 general——每次写网络只换一个写工具）',
  find: '（只读：不消耗解锁）',
  grep: '（只读：不消耗解锁）',
  ls: '（只读：不消耗解锁）',
}

/** 包装一个 pi 工具定义成 ImplEntry。 */
function wrap(
  name: string,
  build: (cwd: string, ctx: ToolCtx) => { execute: (...args: unknown[]) => Promise<{ content?: Array<{ type: string; text?: string }> }>; description: string; parameters: Record<string, unknown> },
  mutates: boolean,
): PiEntry {
  const probe = build(process.cwd(), { step: 0 })
  return {
    description: probe.description + (GUIDANCE[name] ?? ''),
    parameters: probe.parameters,
    toolset: mutates ? 'general-write' : 'general-read',
    mutates,
    run: async (args, ctx) => {
      const definition = build(ctx.instanceDir ?? process.cwd(), ctx)
      const result = await definition.execute(`pi-${String(Date.now())}`, args, undefined, undefined, toolContext(ctx))
      return textOf(result)
    },
  }
}

/** edit：pi 的 edits 是数组，dsh 参数 DSL 不接受嵌套数组——用 JSON 字符串参数包一层。 */
function editEntry(): PiEntry {
  return {
    description: '按 oldText 精确替换文件里的文本（每个 oldText 必须唯一匹配；不做模糊匹配、不改动其他字符——中文标点原样保留）。edits 传 JSON 字符串：[{"oldText":"...","newText":"..."}]。mutates：调用成功会收回 general-write',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '文件路径（相对实例目录或绝对路径，必须落在可写根内）' },
        edits: { type: 'string', description: 'JSON 数组字符串：[{"oldText":"原文","newText":"新文"}]，oldText 必须精确且唯一匹配' },
      },
      required: ['path', 'edits'],
    },
    toolset: 'general-write',
    mutates: true,
    run: async (args, ctx) => {
      const record = (args ?? {}) as Record<string, unknown>
      const path = String(record.path ?? '')
      if (path === '') throw new Error('edit 需要 path')
      let parsed: unknown
      try {
        parsed = JSON.parse(String(record.edits ?? '[]'))
      } catch {
        throw new Error('edits 必须是 JSON 数组字符串：[{"oldText":"...","newText":"..."}]')
      }
      if (!Array.isArray(parsed) || parsed.length === 0) throw new Error('edit 需要至少一条 edits')
      const target = resolve(ctx.instanceDir ?? process.cwd(), path)
      const roots = ctx.writableRoots ?? []
      if (roots.length > 0 && !roots.some(root => {
        const absolute = resolve(root)
        return target === absolute || target.startsWith(`${absolute}${sep}`)
      })) {
        throw new Error(`edit 落点不在可写根内：${target}（可写根：${roots.join('、')}）`)
      }
      const original = await readFile(target, 'utf8')
      let content = original
      let applied = 0
      for (const [index, raw] of parsed.entries()) {
        const edit = raw as { oldText?: unknown; newText?: unknown }
        const oldText = typeof edit.oldText === 'string' ? edit.oldText : ''
        const newText = typeof edit.newText === 'string' ? edit.newText : ''
        if (oldText === '') throw new Error(`edits[${String(index)}].oldText 不能为空`)
        const first = content.indexOf(oldText)
        if (first === -1) throw new Error(`edits[${String(index)}] 的 oldText 在 ${path} 中找不到（必须精确匹配，含空白；不做模糊匹配）`)
        if (content.indexOf(oldText, first + oldText.length) !== -1) {
          throw new Error(`edits[${String(index)}] 的 oldText 在 ${path} 中不唯一（出现多次），请提供更多上下文`)
        }
        content = content.slice(0, first) + newText + content.slice(first + oldText.length)
        applied += 1
      }
      const temp = `${target}.tmp-${String(process.pid)}-${String(Date.now())}`
      await writeFile(temp, content, 'utf8')
      await rename(temp, target)
      return `已编辑 ${path}：${String(applied)} 处替换（${String(original.length)} → ${String(content.length)} 字符；其他字符原样保留）`
    },
  }
}

export const PI_TOOL_ENTRIES: Record<string, PiEntry> = {
  edit: editEntry(),
  read: wrap('read', (cwd) => createReadToolDefinition(cwd, { operations: readOperations }), false),
  write: wrap('write', (cwd, ctx) => createWriteToolDefinition(cwd, { operations: writeOperations(ctx.writableRoots ?? []) }), true),
  bash: wrap('bash', (cwd, ctx) => createBashToolDefinition(cwd, { operations: bashOperations(ctx), exposeSessionEnvironment: false }), true),
  find: wrap('find', (cwd) => createFindToolDefinition(cwd), false),
  grep: wrap('grep', (cwd) => createGrepToolDefinition(cwd), false),
  ls: wrap('ls', (cwd) => createLsToolDefinition(cwd), false),
}
