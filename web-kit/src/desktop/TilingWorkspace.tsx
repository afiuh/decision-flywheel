import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { GAP, geometry, neighbor } from './layout.ts'
import type { PaneNode, Rect } from './layout.ts'
import { WindowFrame } from './WindowFrame.tsx'
import { WindowHost } from './WindowHost.tsx'
import type { DesktopState, WindowState } from './state.ts'
import { findWorkspace, windowsOf } from './state.ts'

interface Props {
  state: DesktopState
  workspace: number
  active: boolean
  workspaces: readonly number[]
  counts: Map<number, number>
  focusTitle: string
  onSwitch: (id: number) => void
  onNew: () => void
  onFocus: (id: string) => void
  onClose: (id: string) => void
  onToggleFloat: (id: string) => void
  onToggleFullscreen: (id: string) => void
  onSetFloat: (id: string, rect: { x: number; y: number; w: number; h: number }) => void
  onSetRatio: (workspace: number, path: readonly number[], ratio: number) => void
  onMoveToWorkspace: (id: string, workspace: number) => void
}

/** 主空间 = 上栏/左栏之外的大区域（含下栏）；顶部是空间条，下面是平铺画布。 */
export function TilingWorkspace({ state, workspace, active, workspaces, counts, focusTitle, onSwitch, onNew, onFocus, onClose, onToggleFloat, onToggleFullscreen, onSetFloat, onSetRatio, onMoveToWorkspace }: Props) {
  const canvas = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })

  useEffect(() => {
    const el = canvas.current
    if (el === null) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (width === 0 || height === 0) return
      setSize({ w: width, h: height })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent): void => {
      if (!event.altKey || event.shiftKey || event.ctrlKey || event.metaKey) return
      const map: Record<string, 'left' | 'right' | 'up' | 'down'> = {
        ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
      }
      const dir = map[event.key]
      if (dir === undefined) return
      event.preventDefault()
      const ws = findWorkspace(state, workspace)
      const box = { x: 0, y: 0, w: size.w, h: size.h }
      const target = neighbor(geometry(ws?.tree ?? null, box), state.focus, dir)
      if (target !== null) onFocus(target)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state, size, active, workspace, onFocus])

  const ws = findWorkspace(state, workspace)
  const floating = state.windows.filter(win => win.floating !== undefined && win.workspace === workspace)
  const rect: Rect = { x: 0, y: 0, w: size.w, h: size.h }

  const windowById = (id: string): WindowState | undefined => state.windows.find(win => win.id === id)

  const renderNode = (node: PaneNode, box: Rect, path: number[]): ReactNode => {
    if (node.kind === 'leaf') {
      const win = windowById(node.window)
      if (win === undefined) return null
      return (
        <WindowFrame
          key={win.id}
          win={win}
          focused={state.focus === win.id}
          style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
          onFocus={() => onFocus(win.id)}
          onClose={() => onClose(win.id)}
          onToggleFloat={() => onToggleFloat(win.id)}
          onToggleFullscreen={() => onToggleFullscreen(win.id)}
          onMoveToWorkspace={onMoveToWorkspace}
        >
          <WindowHost win={win} focused={state.focus === win.id} />
        </WindowFrame>
      )
    }
    const total = node.dir === 'h' ? box.w - GAP : box.h - GAP
    const first = Math.max(node.dir === 'h' ? 60 : 50, Math.round(total * node.ratio))
    const aRect: Rect = node.dir === 'h'
      ? { x: box.x, y: box.y, w: first, h: box.h }
      : { x: box.x, y: box.y, w: box.w, h: first }
    const bRect: Rect = node.dir === 'h'
      ? { x: box.x + first + GAP, y: box.y, w: total - first, h: box.h }
      : { x: box.x, y: box.y + first + GAP, w: box.w, h: total - first }
    const splitter = node.dir === 'h'
      ? { left: aRect.x + aRect.w, top: box.y, width: GAP, height: box.h }
      : { left: box.x, top: aRect.y + aRect.h, width: box.w, height: GAP }
    return (
      <div key={`split-${path.join('.')}`} className="split-wrap">
        {renderNode(node.a, aRect, [...path, 0])}
        {renderNode(node.b, bRect, [...path, 1])}
        <div
          className={`splitter ${node.dir}`}
          style={splitter}
          onPointerDown={event => startRatioDrag(event, node, aRect, bRect, path)}
        />
      </div>
    )
  }

  const startRatioDrag = (event: React.PointerEvent, node: Extract<PaneNode, { kind: 'split' }>, aRect: Rect, bRect: Rect, path: number[]): void => {
    event.preventDefault()
    event.stopPropagation()
    const origin = node.dir === 'h' ? event.clientX : event.clientY
    const total = node.dir === 'h' ? aRect.w + bRect.w + GAP : aRect.h + bRect.h + GAP
    const startRatio = node.ratio
    const move = (ev: PointerEvent): void => {
      const delta = (node.dir === 'h' ? ev.clientX : ev.clientY) - origin
      onSetRatio(workspace, path, startRatio + delta / total)
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const tiled = windowsOf(ws?.tree ?? null).length

  return (
    <main className={`ws ${active ? '' : 'hidden'}`}>
      <div className="space-bar">
        {workspaces.map(id => (
          <button key={id} className={`ws-chip ${id === workspace ? 'on' : ''}`} onClick={() => onSwitch(id)} title={`主空间 ${id}`}>
            {id}
            {(counts.get(id) ?? 0) > 0 && <i />}
          </button>
        ))}
        <button className="ws-add" onClick={onNew} title="新建主空间">＋</button>
        <span className="space-title">{focusTitle}</span>
        <span className="space-count">{tiled} 窗</span>
      </div>
      <div className="ws-canvas" ref={canvas}>
        {ws?.tree !== null && ws?.tree !== undefined
          ? renderNode(ws.tree, rect, [])
          : <div className="ws-empty">空主空间——从左栏打开一个项目或对话</div>}
        {floating.map(win => (
          <WindowFrame
            key={win.id}
            win={win}
            focused={state.focus === win.id}
            style={{ left: win.floating!.x, top: win.floating!.y, width: win.floating!.w, height: win.floating!.h }}
            onFocus={() => onFocus(win.id)}
            onClose={() => onClose(win.id)}
            onToggleFloat={() => onToggleFloat(win.id)}
            onToggleFullscreen={() => onToggleFullscreen(win.id)}
            onMoveToWorkspace={onMoveToWorkspace}
            onMove={delta => onSetFloat(win.id, { ...win.floating!, x: win.floating!.x + delta.dx, y: win.floating!.y + delta.dy })}
            onResize={delta => onSetFloat(win.id, { ...win.floating!, w: Math.max(320, win.floating!.w + delta.dx), h: Math.max(200, win.floating!.h + delta.dy) })}
            >
            <WindowHost win={win} focused={state.focus === win.id} />
          </WindowFrame>
        ))}
      </div>
    </main>
  )
}

export { windowsOf }
