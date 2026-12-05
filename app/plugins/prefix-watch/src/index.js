/**
 * @aih/prefix-watch：监听会话日志，前缀形状变化时给提示。
 * 只提示、不压缩——压缩由人决定（与 02 契约一致）。
 * 用 ctx.effect 注册：卸载/热重载时监听器会被清掉。
 * 事件形状变化（reason 不属于已知集合）时报一次错，避免静默失效。
 */

export const name = 'aih-prefix-watch'
export const inject = []

const KNOWN_REASONS = new Set(['initial', 'resume', 'change', 'series'])

export function apply(ctx) {
  let warnedShape = false
  ctx.effect(() => ctx.on('session/event', (session, event) => {
    if (event?.type !== 'request/header') return
    const reason = event.data?.reason
    if (!KNOWN_REASONS.has(reason)) {
      if (!warnedShape) {
        warnedShape = true
        ctx.logger?.error?.('[aih-prefix] request/header.reason 不属于已知集合（收到 %s），前缀提示可能失效；请检查 dsh 事件契约', String(reason))
      }
      return
    }
    if (reason === 'change') {
      ctx.logger?.warn?.('[aih-prefix] 前缀可能失效（session=%s）：压缩由人决定', String(session?.id ?? '?'))
    }
  }), 'aih prefix watch')
}
