import { Fragment, useSyncExternalStore } from 'react'
import type { WindowState } from './state.ts'
import { mountsFor, mountsVersion, subscribeMounts } from './mounts.ts'
import type { MountPoint } from './mounts.ts'

/** 渲染某窗口某挂载点上的全部内容；没有注册时不占位。 */
export function MountPointView({ win, focused, point }: { win: WindowState; focused: boolean; point: MountPoint }) {
  useSyncExternalStore(subscribeMounts, mountsVersion)
  const items = mountsFor(win.id, point)
  if (items.length === 0) return null
  return (
    <>
      {items.map(item => (
        <Fragment key={`${item.kind}:${item.id}`}>{item.render({ win, focused })}</Fragment>
      ))}
    </>
  )
}

/** 某窗口某点是否有内容（容器据此决定要不要画底部条）。 */
export function hasMounts(winId: string, point: MountPoint): boolean {
  return mountsFor(winId, point).length > 0
}
