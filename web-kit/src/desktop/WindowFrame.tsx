import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import type { WindowState } from './state.ts'
import { MountPointView } from './MountPoint.tsx'
import { mountsFor, mountsVersion, subscribeMounts } from './mounts.ts'

/** 一个窗口：标题条（挂载点 + 按钮）+ 内容（source + body.top 挂载点）+ 底部（mounts）。 */
export function WindowFrame({ win, focused, style, children, footer, onFocus, onClose, onToggleFloat, onToggleFullscreen, onMove, onResize, onMoveToWorkspace }: {
  win: WindowState
  focused: boolean
  style?: React.CSSProperties
  children: ReactNode
  footer?: ReactNode
  onFocus: () => void
  onClose: () => void
  onToggleFloat: () => void
  onToggleFullscreen: () => void
  onMove?: (delta: { dx: number; dy: number }) => void
  onResize?: (delta: { dx: number; dy: number }) => void
  onMoveToWorkspace?: (id: string, workspace: number) => void
}) {
  const [menu, setMenu] = useState(false)
  const version = useSyncExternalStore(subscribeMounts, mountsVersion)
  void version
  const showFooter = footer !== undefined || mountsFor(win.id, 'footer').length > 0

  useEffect(() => {
    if (!menu) return
    const close = (): void => setMenu(false)
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [menu])

  const dragHeader = (event: React.PointerEvent): void => {
    if (win.floating === undefined || onMove === undefined) return
    if ((event.target as HTMLElement).closest('button') !== null) return
    event.preventDefault()
    const origin = { x: event.clientX, y: event.clientY }
    const move = (ev: PointerEvent): void => onMove({ dx: ev.clientX - origin.x, dy: ev.clientY - origin.y })
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const dragResize = (event: React.PointerEvent): void => {
    if (onResize === undefined) return
    event.preventDefault()
    event.stopPropagation()
    const origin = { x: event.clientX, y: event.clientY }
    const move = (ev: PointerEvent): void => onResize({ dx: ev.clientX - origin.x, dy: ev.clientY - origin.y })
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <section
      className={`win ${focused ? 'focused' : ''} ${win.floating !== undefined ? 'floating' : ''} ${win.fullscreen === true ? 'fullscreen' : ''}`}
      data-type={win.typeId ?? win.kind}
      style={style}
      onPointerDown={onFocus}
    >
      <header className="win-head" onPointerDown={dragHeader}>
        <span className="win-title">{win.title}</span>
        <MountPointView win={win} focused={focused} point="header.trailing" />
        <div className="win-buttons">
          <button title="菜单（搬主空间 / 浮动 / 全屏）" onClick={() => setMenu(v => !v)}>⋯</button>
          <button title="浮动" onClick={onToggleFloat}>◇</button>
          <button title="全屏" onClick={onToggleFullscreen}>□</button>
          <button title="关闭" onClick={onClose}>×</button>
        </div>
      </header>

      {menu && (
        <div className="win-menu" onPointerDown={event => event.stopPropagation()}>
          <div className="win-menu-title">移到主空间</div>
          <div className="win-menu-row">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => (
              <button key={n} onClick={() => { onMoveToWorkspace?.(win.id, n); setMenu(false) }}>{n}</button>
            ))}
          </div>
          <div className="win-menu-sep" />
          <button className="win-menu-item" onClick={() => { onToggleFloat(); setMenu(false) }}>{win.floating !== undefined ? '平铺' : '浮动'}</button>
          <button className="win-menu-item" onClick={() => { onToggleFullscreen(); setMenu(false) }}>{win.fullscreen === true ? '退出全屏' : '全屏'}</button>
          <div className="win-menu-sep" />
          <button className="win-menu-item" onClick={() => { onClose(); setMenu(false) }}>关闭窗口</button>
        </div>
      )}

      <div className="win-body">
        <MountPointView win={win} focused={focused} point="body.top" />
        {children}
      </div>
      {showFooter && (
        <footer className="win-foot">
          <MountPointView win={win} focused={focused} point="footer" />
          {footer}
        </footer>
      )}
      {win.floating !== undefined && <div className="win-resize" onPointerDown={dragResize} />}
    </section>
  )
}
