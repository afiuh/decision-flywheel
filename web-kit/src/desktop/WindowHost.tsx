import type { ReactNode } from 'react'
import type { WindowState } from './state.ts'
import { HOSTS } from './hosts.tsx'
import { useWindowLifecycle } from './useWindowLifecycle.ts'

/**
 * 窗口容器：只认 source，不认模块。
 * 装载的同时执行窗口类型的 setup（挂载点/资源），卸载时逆序清理。
 */
export function WindowHost({ win, focused }: { win: WindowState; focused: boolean }): ReactNode {
  useWindowLifecycle(win)
  const source = win.source
  if (source === undefined || source.kind === 'blank') return null
  if (source.kind === 'iframe') {
    return (
      <div className="host host-iframe">
        <iframe src={source.src} title={win.title} />
      </div>
    )
  }
  const render = HOSTS[source.name]
  if (render === undefined) return <div className="host host-missing">未注册的窗口模块：{source.name}</div>
  return <div className="host host-component">{render({ win, focused })}</div>
}
