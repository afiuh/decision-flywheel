/**
 * 实例面板（instances 通道）：运行分类下的「实例」条目打开它。
 * 只做展示：名称 / 端口 / 状态 / 路径。
 */

import { useChannel } from './channels.ts'
import { INSTANCES_CHANNEL, instancesFeed } from './instances-channel.ts'
import type { InstanceEntry } from './instances-channel.ts'

const isOnline = (status: string): boolean => status === 'running' || status === 'online'

export function InstancesView() {
  const { items, online } = useChannel<InstanceEntry>(INSTANCES_CHANNEL, instancesFeed)

  return (
    <div className="instances-view">
      <div className="instances-status">
        <span>{online ? '通道在线' : '通道离线'}</span>
        <span>·</span>
        <span>{items.length} 个实例</span>
      </div>
      <div className="instances-list">
        {items.length === 0 && <p className="instances-empty">还没有实例（启动实例后这里会自动出现）</p>}
        {items.map(instance => (
          <div key={`${instance.name}-${String(instance.port)}`} className={`instance-row ${isOnline(instance.status) ? 'on' : ''}`}>
            <span className="instance-name">{instance.name}</span>
            <span className="instance-port">:{instance.port}</span>
            <span className={`instance-status ${isOnline(instance.status) ? 'online' : ''}`}>{isOnline(instance.status) ? '在线' : '离线'}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
