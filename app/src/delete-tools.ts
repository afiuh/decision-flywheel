/**
 * 删除工具集（delete）：删除文件/目录。
 *
 * - 范围由生成物 sandbox.json 的可写根决定（与 file_apply 同一口径）；
 * - mutates=true：删除成功会收回 delete 套件（用一次即锁，需再次 git 提交解锁）；
 * - 平时锁上：初始可用套件不含 delete，由 unlock.json 规则（git_commit 成功 → add delete）打开。
 */

import { stat } from 'node:fs/promises'
import { rm } from 'node:fs/promises'
import { resolve, sep } from 'node:path'

export interface DeleteToolCtx {
  step: number
  sessionId?: string
  instanceDir?: string
  writableRoots?: string[]
}

export interface DeleteToolEntry {
  description: string
  parameters: Record<string, unknown>
  toolset: string
  mutates?: boolean
  run: (args: unknown, ctx: DeleteToolCtx) => Promise<string>
}

export const DELETE_TOOL_ENTRIES: Record<string, DeleteToolEntry> = {
  delete_path: {
    description: '删除文件或目录（范围由 sandbox.json 的可写根决定；删目录需 recursive=true）。mutates：删除成功会收回 delete 套件（用一次即锁，需 git 提交后再解锁）',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '要删除的路径（相对实例目录或绝对路径）' },
        recursive: { type: 'boolean', description: '目录是否递归删除（默认 false：只能删空目录）' },
      },
      required: ['path'],
    },
    toolset: 'delete',
    mutates: true,
    run: async (args, ctx) => {
      const record = (args ?? {}) as Record<string, unknown>
      const target = String(record.path ?? '')
      if (target === '') throw new Error('delete_path 需要 path')
      const roots = ctx.writableRoots ?? []
      if (roots.length === 0) throw new Error('本实例没有可写根（sandbox.json 未生成或为空），删除被拒绝')
      const base = resolve(ctx.instanceDir ?? process.cwd())
      const normalized = resolve(base, target)
      const allowed = roots.some(root => {
        const absolute = resolve(root)
        return normalized === absolute || normalized.startsWith(`${absolute}${sep}`)
      })
      if (!allowed) throw new Error(`delete_path 只允许删除可写根内：${roots.join(' / ')}（当前 ${target}）`)
      if (normalized === base) throw new Error('不能删除实例目录本身')
      const info = await stat(normalized).catch(() => undefined)
      if (info === undefined) throw new Error(`路径不存在：${target}`)
      const recursive = record.recursive === true
      if (info.isDirectory() && !recursive) throw new Error(`目录删除需要 recursive=true（${target}）`)
      await rm(normalized, { recursive, force: false })
      return `已删除：${target}${info.isDirectory() ? '（目录）' : ''}`
    },
  },
}
