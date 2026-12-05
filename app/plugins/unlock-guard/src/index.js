/**
 * @aih/unlock-guard：解锁判定（dsh 里对 tools.guard）＋把工具事件折叠进**每会话**的日志。
 *
 * 多会话（2026-12-05）：一个实例进程内可以有多个会话并行——
 * - 每会话一份 journal（logs/session-<id>.jsonl）+ 一份 UnlockMachine，互不影响；
 * - session/event 按 session.id 路由；guard 按 exec.agent.id 取对应 machine（dsh 的工具执行带 agent）；
 * - 构造失败 = fail-closed：拒绝全部工具。
 */

import { join } from 'node:path'
import { loadInstance } from '../../../src/load.ts'

export const name = 'aih-unlock-guard'
export const inject = ['tools', 'aihInstance', 'systemPrompt']

export async function apply(ctx) {
  let loaded
  try {
    if (typeof ctx.aihInstance?.dir !== 'string' || ctx.aihInstance.dir === '') {
      throw new Error('缺少实例目录（aihInstance.dir）')
    }
    // 只解析一次共享部分（套件/可写根）；journal/machine 每会话单独建
    loaded = await loadInstance(ctx.aihInstance.dir)
  } catch (error) {
    const reason = `解锁状态机构造失败，本会话拒绝全部工具调用：${String(error?.message ?? error)}`
    ctx.logger?.error?.('[aih-unlock] ' + reason)
    ctx.effect(() => ctx.tools.guard(() => reason), 'aih unlock guard (fail-closed)')
    ctx.provide('aihUnlock', {
      sets: undefined,
      writableRoots: [],
      machineFor: () => undefined,
      journalFor: () => undefined,
      ensureSession: async () => {},
      grantTask() { /* fail-closed */ },
      clearTaskGrant() { /* no-op */ },
    })
    ctx.effect(() => ctx.systemPrompt.context({
      name: 'aih-unlock',
      order: 500,
      text: () => '解锁状态机不可用：本会话所有工具调用都会被拒绝，请停下并报告问题。',
    }), 'aih unlock context (fail-closed)')
    return
  }

  const { sets, writableRoots } = loaded
  /** sessionId → { journal, machine }（每会话独立） */
  const sessions = new Map()
  /** callId → 工具名（跨会话唯一，事件路由时用） */
  const callNames = new Map()
  let warnedShape = false

  async function ensure(sessionId) {
    const key = String(sessionId)
    const existing = sessions.get(key)
    if (existing !== undefined) return existing
    const perSession = await loadInstance(ctx.aihInstance.dir, {
      journalFile: join(ctx.aihInstance.dir, 'logs', `session-${key}.jsonl`),
    })
    const entry = { journal: perSession.journal, machine: perSession.machine }
    sessions.set(key, entry)
    ctx.logger?.info?.('[aih-unlock] 会话 %s 初始化，可用：%s', key, perSession.machine.state().current.join(','))
    return entry
  }

  const fold = (entry, event) => {
    const message = event.data?.message ?? {}
    const callId = String(message.toolCallId ?? event.data?.callId ?? '')
    const name = callNames.get(callId) ?? String(event.data?.name ?? '')
    if (name === '') {
      if (!warnedShape) {
        warnedShape = true
        ctx.logger?.error?.('[aih-unlock] tool/result 事件形状不符合预期（缺 callId/name），解锁推进可能失效')
      }
      return
    }
    const tool = sets.get(name)
    entry.journal.append('tool/result', {
      name,
      ok: message.isError !== true,
      mutates: tool?.mutates ?? false,
    })
  }

  // 服务：每会话的 machine/journal
  ctx.provide('aihUnlock', {
    sets,
    writableRoots,
    machineFor: (sessionId) => sessions.get(String(sessionId))?.machine,
    journalFor: (sessionId) => sessions.get(String(sessionId))?.journal,
    ensureSession: (sessionId) => ensure(sessionId),
    grantTask() { /* no-op */ },
    clearTaskGrant() { /* no-op */ },
  })

  // 会话事件按 session.id 路由到该会话的 journal
  ctx.effect(() => ctx.on('session/event', (session, event) => {
    const id = String(session?.id ?? '')
    if (id === '') return
    const type = event?.type
    if (type === 'tool/call') {
      const callId = String(event.data?.callId ?? '')
      const name = String(event.data?.name ?? '')
      if (callId !== '' && name !== '') callNames.set(callId, name)
      return
    }
    if (type !== 'tool/result') return
    const entry = sessions.get(id)
    if (entry === undefined) {
      // 首个事件先到（会话刚建）：懒初始化后补折叠
      void ensure(id).then(created => fold(created, event)).catch((error) => {
        ctx.logger?.error?.('[aih-unlock] 会话 %s 初始化失败：%s', id, String(error?.message ?? error))
      })
      return
    }
    fold(entry, event)
  }), 'aih unlock events')

  // guard：按 exec.agent.id 取对应会话的 machine（没有会话上下文 = fail-closed）
  ctx.effect(() => ctx.tools.guard((exec) => {
    const id = String(exec?.agent?.id ?? '')
    if (id === '') return '没有会话上下文，工具调用被拒绝（fail-closed）'
    const entry = sessions.get(id)
    if (entry === undefined) return `会话 ${id} 的解锁状态尚未就绪（首个事件后初始化），请重试`
    const name = exec.definition?.name ?? exec.name
    // MCP 工具不在实例套件里：压缩机制（dsh-refine）归「整理记忆」语义，始终可用；
    // 其他 MCP server 的工具仍按 fail-closed 拒绝（需要时再加白名单）。
    if (String(name).startsWith('mcp__dsh-refine__')) return undefined
    const verdict = entry.machine.canCall(String(name))
    return verdict.allow ? undefined : verdict.reason
  }), 'aih unlock guard')

  // 解锁状态投影（尾部快照）：多会话下无法按会话区分文本，改为「规则说明」——
  // 具体当前可用由拒绝理由（canCall 的 reason 带 current）在触发时给出。
  ctx.effect(() => ctx.systemPrompt.context({
    name: 'aih-unlock',
    order: 500,
    text: () => '工具分层：network-read / network-write / general-read / general-write。规则：写网络节点解锁 general-write；general-write 的写工具一次消耗一次；只读工具（general-read）不消耗。',
  }), 'aih unlock context')

  ctx.logger?.info?.('[aih-unlock] 就绪（每会话独立状态机），初始套件：%s', loaded.sets ? 'ok' : 'missing')
}
