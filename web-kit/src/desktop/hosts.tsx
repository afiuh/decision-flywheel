import type { ReactNode } from 'react'
import type { WindowState } from './state.ts'
import '@xyflow/react/dist/style.css'
import { ChatView } from './ChatView.tsx'
import { InstancesView } from './InstancesView.tsx'
import NetworkApp from '../network/App.tsx'
import '../network/styles.scoped.css'

export interface HostContext {
  readonly win: WindowState
  readonly focused: boolean
}

/**
 * 窗口模块注册表（component 通道）：只登记真实做过的模块。
 * 行为（挂载点/资源）在 window-types.tsx 的类型声明里，不在组件里。
 */
export const HOSTS: Record<string, (ctx: HostContext) => ReactNode> = {
  chat: ctx => <ChatView sessionId={ctx.win.sessionId} instance={ctx.win.instance} />,
  instances: () => <InstancesView />,
  network: () => <div className="network-root"><NetworkApp /></div>,
}
