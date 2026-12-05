/**
 * git 工具集（git）：检查环境 / 看状态 / 明确范围提交 / 显式推送。
 *
 * 引导原则（2026-12-06）：
 * - **先检查再动手**：git_info 看是否仓库、分支、remote、未提交情况；
 * - **不无脑提交**：git_commit 必须给 paths（要提交的路径），只 add 指定路径；
 * - **不无脑推送**：git_push 是显式工具，只在用户明确要求时用；
 * - 只读工具（status/diff/log）mutates=false；commit/push 是 mutates。
 *
 * bash 沙箱另外禁掉了 git 写命令（防绕过工具直接 add/commit/push）。
 */

import { execFileSync } from 'node:child_process'

export interface GitToolCtx {
  step: number
  sessionId?: string
  instanceDir?: string
}

export interface GitToolEntry {
  description: string
  parameters: Record<string, unknown>
  toolset: string
  mutates?: boolean
  run: (args: unknown, ctx: GitToolCtx) => Promise<string>
}

const MAX_CHARS = 4000

function runGit(instanceDir: string, args: readonly string[]): string {
  try {
    const output = execFileSync('git', args, { cwd: instanceDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return output.trim()
  } catch (error) {
    const stderr = String((error as { stderr?: unknown }).stderr ?? '').trim()
    const message = stderr !== '' ? stderr : String((error as Error)?.message ?? error)
    throw new Error(`git ${args.join(' ')} 失败：${message.slice(0, 500)}`)
  }
}

function truncate(text: string): string {
  return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}\n…（截断，原文 ${String(text.length)} 字符）` : text
}

function isRepo(instanceDir: string): boolean {
  try {
    return execFileSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: instanceDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() === 'true'
  } catch {
    return false
  }
}

export const GIT_TOOL_ENTRIES: Record<string, GitToolEntry> = {
  git_info: {
    description: '检查 Git 环境：是否在仓库里、当前分支、remote 列表、上游/领先落后、未提交文件数。提交或推送前**先调用它**（决定是新建仓库、设 remote 还是直接提交）',
    parameters: { type: 'object', properties: {}, required: [] },
    toolset: 'git',
    mutates: false,
    run: async (_args, ctx) => {
      const dir = ctx.instanceDir ?? process.cwd()
      if (!isRepo(dir)) {
        return [
          `当前目录不在 git 仓库里：${dir}`,
          '如果要开始版本管理：先确认这是你要提交的目录，再决定是否 `git init`（注意：实例目录可能只是项目仓库的一部分）。',
        ].join('\n')
      }
      const branch = runGit(dir, ['branch', '--show-current']) || '（detached HEAD）'
      const remotes = runGit(dir, ['remote', '-v']).split('\n').filter(Boolean)
      const status = runGit(dir, ['status', '--short']).split('\n').filter(Boolean)
      let upstream = '（无 upstream）'
      try {
        const counts = runGit(dir, ['rev-list', '--left-right', '--count', '@{u}...HEAD']).split(/\s+/u)
        upstream = `upstream ${String(counts[0] ?? '?')} 落后 / ${String(counts[1] ?? '?')} 领先`
      } catch {
        // 没有 upstream：保持默认
      }
      return [
        `仓库：${dir}`,
        `分支：${branch}`,
        `remote：${remotes.length === 0 ? '（无）' : remotes.join('；')}`,
        `上游：${upstream}`,
        `未提交：${String(status.length)} 个文件`,
        status.length === 0 ? '' : `\n${truncate(status.slice(0, 20).join('\n'))}`,
      ].filter(line => line !== '').join('\n')
    },
  },
  git_status: {
    description: '查看工作区状态（git status --short；只读）。提交前先用它确认改动范围',
    parameters: { type: 'object', properties: {}, required: [] },
    toolset: 'git',
    mutates: false,
    run: async (_args, ctx) => {
      const dir = ctx.instanceDir ?? process.cwd()
      if (!isRepo(dir)) throw new Error(`不在 git 仓库里：${dir}（先决定是否 git init）`)
      return truncate(runGit(dir, ['status', '--short']) || '（工作区干净）')
    },
  },
  git_diff: {
    description: '查看未提交差异（git diff --stat；只读）',
    parameters: { type: 'object', properties: {}, required: [] },
    toolset: 'git',
    mutates: false,
    run: async (_args, ctx) => {
      const dir = ctx.instanceDir ?? process.cwd()
      if (!isRepo(dir)) throw new Error(`不在 git 仓库里：${dir}`)
      return truncate(runGit(dir, ['diff', '--stat']) || '（没有未暂存差异）')
    },
  },
  git_log: {
    description: '查看最近提交（git log --oneline -n 10；只读）',
    parameters: { type: 'object', properties: {}, required: [] },
    toolset: 'git',
    mutates: false,
    run: async (_args, ctx) => {
      const dir = ctx.instanceDir ?? process.cwd()
      if (!isRepo(dir)) throw new Error(`不在 git 仓库里：${dir}`)
      return truncate(runGit(dir, ['log', '--oneline', '-n', '10']))
    },
  },
  git_commit: {
    description: '提交**指定路径**的改动（git add -- <paths> + git commit -m）。前置：先 git_info/git_status 看清环境与改动范围；**不要无脑全量提交**（paths 必填，只提交你确认的路径）；提交成功会解锁 delete 套件',
    parameters: {
      type: 'object',
      properties: {
        message: { type: 'string', description: '提交说明（必填，写清这次改了什么）' },
        paths: { type: 'string', description: '要提交的路径（必填；逗号或换行分隔，如 a.txt, src/b.ts；相对实例目录或仓库内路径）' },
      },
      required: ['message', 'paths'],
    },
    toolset: 'git',
    mutates: true,
    run: async (args, ctx) => {
      const dir = ctx.instanceDir ?? process.cwd()
      if (!isRepo(dir)) throw new Error(`不在 git 仓库里：${dir}（先决定是否 git init）`)
      const record = (args ?? {}) as Record<string, unknown>
      const message = typeof record.message === 'string' ? record.message.trim() : ''
      if (message === '') throw new Error('git_commit 需要 message（提交说明）')
      const paths = typeof record.paths === 'string'
        ? record.paths.split(/[,，\n]/u).map(item => item.trim()).filter(item => item !== '')
        : []
      if (paths.length === 0) throw new Error('git_commit 需要 paths（要提交的路径，逗号或换行分隔；不要无脑全量提交）')
      runGit(dir, ['add', '--', ...paths])
      const staged = runGit(dir, ['diff', '--cached', '--name-only']).split('\n').filter(Boolean)
      if (staged.length === 0) return `这些路径没有可提交的改动：${paths.join('、')}`
      const out = runGit(dir, ['commit', '-m', message])
      return truncate(`${out}\n（已解锁 delete 套件）`)
    },
  },
  git_push: {
    description: '推送当前分支到远程（显式操作）。**只在用户明确要求推送时使用**；推送前先 git_info 确认 remote/分支，并确认改动已提交',
    parameters: {
      type: 'object',
      properties: {
        remote: { type: 'string', description: '远程名（默认 origin）' },
        branch: { type: 'string', description: '分支名（默认当前分支）' },
      },
      required: [],
    },
    toolset: 'git',
    mutates: true,
    run: async (args, ctx) => {
      const dir = ctx.instanceDir ?? process.cwd()
      if (!isRepo(dir)) throw new Error(`不在 git 仓库里：${dir}`)
      const record = (args ?? {}) as Record<string, unknown>
      const remote = typeof record.remote === 'string' && record.remote !== '' ? record.remote : 'origin'
      const branch = typeof record.branch === 'string' && record.branch !== ''
        ? record.branch
        : runGit(dir, ['branch', '--show-current'])
      if (branch === '') throw new Error('当前是 detached HEAD，请指定 branch 参数')
      const out = runGit(dir, ['push', remote, branch])
      return truncate(out)
    },
  },
}
