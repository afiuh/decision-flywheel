import { setWorkContext, useWorkContext } from './context.ts'

const LAYERS = ['read', 'write', 'general'] as const

/** 顶栏的上下文条：实例 / 节点 / 层 / 时间点，点一下切换。 */
export function ContextBar() {
  const ctx = useWorkContext()

  const nextInstance = (): void => {
    setWorkContext({ instanceId: ctx.instanceId === 'meta-agent' ? 'sample' : 'meta-agent' })
  }
  const nextNode = (): void => {
    setWorkContext({ nodeId: ctx.nodeId === null ? 'n1' : ctx.nodeId === 'n1' ? 'n2' : null })
  }
  const nextLayer = (): void => {
    if (ctx.layer === null) {
      setWorkContext({ layer: 'read' })
      return
    }
    const index = LAYERS.indexOf(ctx.layer)
    setWorkContext({ layer: LAYERS[(index + 1) % LAYERS.length] })
  }
  const nextTime = (): void => {
    setWorkContext({ atSeq: ctx.atSeq === null ? 0 : ctx.atSeq + 1 })
  }

  return (
    <div className="ctx-bar">
      <button onClick={nextInstance} title="切换实例">实例 {ctx.instanceId}</button>
      <button onClick={nextNode} title="切换节点">节点 {ctx.nodeId ?? '—'}</button>
      <button onClick={nextLayer} title="切换层">层 {ctx.layer ?? '—'}</button>
      <button onClick={nextTime} title="移动时间点">时间 {ctx.atSeq === null ? '实时' : `#${ctx.atSeq}`}</button>
    </div>
  )
}

/** 窗口里显示当前上下文；挂到多个窗口 = 同一件事的两个面。 */
export function ContextView() {
  const ctx = useWorkContext()
  return (
    <div className="ctx-view">
      <span>实例 <b>{ctx.instanceId}</b></span>
      <span>节点 <b>{ctx.nodeId ?? '—'}</b></span>
      <span>层 <b>{ctx.layer ?? '—'}</b></span>
      <span>时间 <b>{ctx.atSeq === null ? '实时' : `#${ctx.atSeq}`}</b></span>
    </div>
  )
}
