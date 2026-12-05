/**
 * git 工具集（git）：在实例目录里跑 git——状态/差异/日志只读，commit 写。
 *
 * - 只读工具（status/diff/log）：mutates=false，不消耗解锁；
 * - git_commit：mutates=true，提交成功会解锁 delete 套件（规则在 unlock.json）。
 * - 命令 cwd = 实例目录；git 仓库向上找（实例在项目仓库内时用项目仓库）。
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

export const GIT_TOOL_ENTRIES: Record<string, GitToolEntry> = {
  git_status: {
    description: '查看实例目录的 git 状态（git status --short；只读，不消耗解锁）',
    parameters: { type: 'object', properties: {}, required: [] },
    toolset: 'git',
    run: async (_args, ctx) => {
      const dir = ctx.instanceDir ?? process.cwd()
      return truncate(runGit(dir, ['status', '--short']))
    },
  },
  git_diff: {
    description: '查看实例目录的未提交差异（git diff --stat；只读，不消耗解锁）',
    parameters: { type: 'object', properties: {}, required: [] },
    toolset: 'git',
    run: async (_args, ctx) => {
      const dir = ctx.instanceDir ?? process.cwd()
      return truncate(runGit(dir, ['diff', '--stat']))
    },
  },
  git_log: {
    description: '查看最近提交（git log --oneline -n 10；只读，不消耗解锁）',
    parameters: { type: 'object', properties: {}, required: [] },
    toolset: 'git',
    run: async (_args, ctx) => {
      const dir = ctx.instanceDir ?? process.cwd()
      return truncate(runGit(dir, ['log', '--oneline', '-n', '10']))
    },
  },
  git_commit: {
    description: '提交实例目录的改动（git add -A + git commit -m；mutates：提交成功会解锁 delete 套件）',
    parameters: {
      type: 'object',
      properties: {
        message: { type: 'string', description: '提交说明（必填，写清这次改了什么）' },
      },
      required: ['message'],
    },
    toolset: 'git',
    mutates: true,
    run: async (args, ctx) => {
      const dir = ctx.instanceDir ?? process.cwd()
      const record = (args ?? {}) as Record<string, unknown>
      const message = typeof record.message === 'string' ? record.message.trim() : ''
      if (message === '') throw new Error('git_commit 需要 message（提交说明）')
      const status = runGit(dir, ['status', '--short'])
      if (status === '') return '没有需要提交的改动（工作区干净）'
      runGit(dir, ['add', '-A'])
      const out = runGit(dir, ['commit', '-m', message])
      return truncate(`${out}\n（已解锁 delete 套件）`)
    },
  },
}
