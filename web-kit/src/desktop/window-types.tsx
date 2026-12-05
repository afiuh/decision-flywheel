/**
 * 窗口类型：一个类型的全部行为声明在一处（source 由窗口数据给，行为在这里）。
 * setup 在窗口挂载时执行，卸载时按注册逆序清理 —— 等价 dsh 的 ctx.effect。
 */

import type { WindowState } from './state.ts'
import type { MountPoint, MountSpec } from './mounts.ts'
import { registerMount } from './mounts.ts'
import { ContextView } from './ContextView.tsx'

export interface WindowTypeHost {
  readonly win: WindowState
  /** 卸载时 abort（长任务/监听用它判停） */
  readonly signal: AbortSignal
  /** 注册清理函数（逆序执行） */
  effect(cleanup: () => void): void
  /** 往窗口挂载点注册内容（卸载时自动移除） */
  mount(spec: MountSpec): void
}

export interface WindowTypeManifest {
  readonly id: string
  readonly label: string
  /** 该类型用到的挂载点（声明用途，便于检查） */
  readonly points?: readonly MountPoint[]
  /** 装载时执行；返回值与 effect 注册的清理一起在卸载时执行 */
  readonly setup?: (host: WindowTypeHost) => void | (() => void)
}

/** 生命周期轨迹（调试/验证用）：window.__life */
function trace(kind: 'setup' | 'dispose', winId: string): void {
  const holder = window as unknown as { __life?: string[] }
  holder.__life = [...(holder.__life ?? []), `${kind}:${winId}`]
}

export function traceLifecycle(): readonly string[] {
  return (window as unknown as { __life?: string[] }).__life ?? []
}

export const WINDOW_TYPES: Record<string, WindowTypeManifest> = {
  blank: {
    id: 'blank',
    label: '空白',
    points: ['body.top'],
    setup: host => {
      host.mount({
        point: 'body.top', kind: 'list', id: 'blank.ctx', order: 5,
        render: () => <ContextView />,
      })
    },
  },
  instances: {
    id: 'instances',
    label: '实例（instances）',
    points: ['header.trailing'],
    setup: host => {
      host.mount({
        point: 'header.trailing', kind: 'fixed', id: 'instances.badge',
        render: () => <span className="mount-badge">instances</span>,
      })
    },
  },
  network: {
    id: 'network',
    label: '决策网络（network）',
    points: ['header.trailing'],
    setup: host => {
      host.mount({
        point: 'header.trailing', kind: 'fixed', id: 'network.badge',
        render: () => <span className="mount-badge">network</span>,
      })
    },
  },
  chat: {
    id: 'chat',
    label: '模型对话（chat v1）',
    points: ['header.trailing', 'body.top'],
    setup: host => {
      host.mount({
        point: 'header.trailing', kind: 'fixed', id: 'chat.badge',
        render: () => <span className="mount-badge">chat v1</span>,
      })
      host.mount({
        point: 'body.top', kind: 'list', id: 'chat.ctx', order: 5,
        render: () => <ContextView />,
      })
      trace('setup', host.win.id)
      return () => trace('dispose', host.win.id)
    },
  },

}

/** 解析窗口类型：显式 typeId 优先，缺省回退到 kind（兼容旧存档）。 */
export function resolveWindowType(win: WindowState): WindowTypeManifest | undefined {
  return WINDOW_TYPES[win.typeId ?? win.kind]
}
