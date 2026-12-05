import { useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ContextBar } from './ContextView.tsx'
import { buildIndexView } from './index-view.ts'
import type { ViewRow } from './index-view.ts'
import type { IndexNode } from './index-store.ts'
import type { RuntimeData } from './index-view.ts'

/* ---------- 上栏：盘（索引顶层组，可重命名）+ 运行状态 ---------- */

export function TopBar({ nodes, activeId, onSelect, rename }: {
  readonly nodes: readonly IndexNode[]
  readonly activeId: string | null
  readonly onSelect: (id: string) => void
  readonly rename: (id: string, name: string) => void
}) {
  const [editing, setEditing] = useState<string | null>(null)

  return (
    <header className="top run-bar">
      <div className="top-tabs">
        {nodes.filter(node => node.kind === 'group').map(node => (
          <div key={node.id} className="top-tab-row">
            {editing === node.id
              ? <NameEditor name={node.name} onCommit={value => { rename(node.id, value); setEditing(null) }} onCancel={() => setEditing(null)} />
              : (
                <button
                  className={`top-tab ${node.id === activeId ? 'on' : ''}`}
                  onClick={() => onSelect(node.id)}
                  onDoubleClick={() => setEditing(node.id)}
                  title="双击重命名"
                >
                  {node.name}
                </button>
              )}
          </div>
        ))}
      </div>
      <span className="run-spacer" />
      <ContextBar />
    </header>
  )
}

/* ---------- 左栏：索引视图行（只渲染，不读运行数据）+ 底部操作栏 ---------- */

type DragPayload = { readonly kind: 'node'; readonly id: string } | { readonly kind: 'instance'; readonly base: string }

interface SidebarProps {
  readonly tree: readonly IndexNode[]
  readonly topId: string | null
  readonly runtime: RuntimeData
  readonly onOpen: (nodeId: string) => void
  readonly onOpenChat: (base: string, sessionId: string) => void
  readonly onNewChatAt: (base: string) => void
  readonly onRename: (nodeId: string, name: string) => void
  readonly onAddGroup: (nodeId: string) => void
  readonly onRemove: (nodeId: string) => void
  readonly onMove: (nodeId: string, targetGroupId: string | null) => void
  readonly onMoveInstance: (base: string, targetGroupId: string | null) => void
}

export function Sidebar({ tree, topId, runtime, onOpen, onOpenChat, onNewChatAt, onRename, onAddGroup, onRemove, onMove, onMoveInstance }: SidebarProps) {
  const [closed, setClosed] = useState<Set<string>>(() => new Set())
  const [editing, setEditing] = useState<string | null>(null)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [moveOpen, setMoveOpen] = useState(false)
  const dragRef = useRef<{ payload: DragPayload; x: number; y: number } | null>(null)
  const dragIdRef = useRef<string | null>(null)
  const suppressClick = useRef(false)

  const rows = useMemo(() => buildIndexView(tree, topId, closed, runtime), [tree, topId, closed, runtime])

  const toggle = (key: string): void => {
    setClosed(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const commitRename = (nodeId: string, name: string): void => {
    onRename(nodeId, name)
    setEditing(null)
  }

  const startDrag = (event: React.PointerEvent, payload: DragPayload): void => {
    if (event.button !== 0) return
    event.preventDefault()
    suppressClick.current = false
    dragRef.current = { payload, x: event.clientX, y: event.clientY }
    const move = (ev: PointerEvent): void => {
      const pending = dragRef.current
      if (pending === null) return
      if (dragIdRef.current === null) {
        if (Math.hypot(ev.clientX - pending.x, ev.clientY - pending.y) < 8) return
        const id = pending.payload.kind === 'node' ? pending.payload.id : pending.payload.base
        dragIdRef.current = id
        setDragId(id)
      }
      const el = document.elementFromPoint(ev.clientX, ev.clientY)
      const target = el?.closest?.('.tree-row[data-group-id]')?.getAttribute('data-group-id') ?? null
      setDropTarget(target)
    }
    const up = (ev: PointerEvent): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (dragIdRef.current !== null) {
        suppressClick.current = true
        const el = document.elementFromPoint(ev.clientX, ev.clientY)
        const target = el?.closest?.('.tree-row[data-group-id]')?.getAttribute('data-group-id') ?? null
        if (payload.kind === 'node') {
          if (target !== payload.id) onMove(payload.id, target)
        } else {
          onMoveInstance(payload.base, target)
        }
        setTimeout(() => { suppressClick.current = false }, 0)
      }
      dragRef.current = null
      dragIdRef.current = null
      setDragId(null)
      setDropTarget(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const [dragId, setDragId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)

  const selected = rows.find(row => row.key === selectedKey)
  const selectedNodeId = selected !== undefined && (selected.kind === 'group' || selected.kind === 'file') ? selected.nodeId : null

  const renderRow = (row: ViewRow): ReactNode => {
    const indent = { paddingLeft: 8 + row.depth * 14 }
    const isSelected = selectedKey === row.key
    const isEditing = editing === row.key

    if (row.kind === 'group') {
      return (
        <div
          key={row.key}
          className={`tree-row ${isSelected ? 'on' : ''} ${dropTarget === row.nodeId ? 'drop-on' : ''} ${dragId === row.nodeId ? 'dragging' : ''}`}
          style={indent}
          data-group-id={row.nodeId}
          onClick={() => { if (!suppressClick.current) setSelectedKey(row.key) }}
          onDoubleClick={() => setEditing(row.key)}
        >
          <span className="tree-grip" title="按住拖动" onPointerDown={event => { if (!isEditing) startDrag(event, { kind: 'node', id: row.nodeId }) }}>⠿</span>
          <button className="tree-group-head" onClick={event => { event.stopPropagation(); setSelectedKey(row.key); toggle(row.key) }}>
            <span className={`caret ${row.closed ? 'closed' : ''}`}>▾</span>
            <FolderIcon />
            {isEditing
              ? <NameEditor name={row.label} onCommit={value => commitRename(row.nodeId, value)} onCancel={() => setEditing(null)} />
              : <span>{row.label}</span>}
          </button>
        </div>
      )
    }

    if (row.kind === 'file') {
      return (
        <div
          key={row.key}
          className={`tree-row ${isSelected ? 'on' : ''} ${dragId === row.nodeId ? 'dragging' : ''}`}
          style={indent}
          onClick={() => { if (!suppressClick.current) setSelectedKey(row.key) }}
        >
          <span className="tree-grip" title="按住拖动" onPointerDown={event => { if (!isEditing) startDrag(event, { kind: 'node', id: row.nodeId }) }}>⠿</span>
          {isEditing
            ? <NameEditor name={row.label} onCommit={value => commitRename(row.nodeId, value)} onCancel={() => setEditing(null)} />
            : (
              <button className="tree-item" onClick={() => { if (!suppressClick.current) onOpen(row.nodeId) }} title={row.label}>
                <span className="tree-item-label">{row.label}</span>
              </button>
            )}
        </div>
      )
    }

    if (row.kind === 'instance') {
      return (
        <div key={row.key} className={`tree-row dyn-instance ${dragId === row.base ? 'dragging' : ''}`} style={indent} onClick={() => { if (!suppressClick.current) { setSelectedKey(row.key); toggle(row.key) } }}>
          <span className="tree-grip" title="按住拖动到组" onPointerDown={event => { startDrag(event, { kind: 'instance', base: row.base }) }}>⠿</span>
          <button className="tree-group-head" title={`${row.label}（端口 ${String(row.port)}）`} onClick={event => { event.stopPropagation(); setSelectedKey(row.key); toggle(row.key) }}>
            <span className={`caret ${row.closed ? 'closed' : ''}`}>▾</span>
            <span className={`dyn-dot ${row.online ? 'on' : ''}`} />
            <span>{row.label}</span>
          </button>
          <button className="tree-new" title="在该实例上新建对话" onClick={event => { event.stopPropagation(); onNewChatAt(row.base) }}>＋</button>
        </div>
      )
    }

    // session
    return (
      <div key={row.key} className={`tree-row dyn-chat ${isSelected ? 'on' : ''}`} style={indent} onClick={() => setSelectedKey(row.key)}>
        <button className="tree-item" onClick={() => onOpenChat(row.base, row.sessionId)} title={row.sessionId}>
          <span className="tree-item-label">{row.label}</span>
          <span className="tree-item-meta">{row.active ? '当前' : ''}</span>
        </button>
      </div>
    )
  }

  return (
    <aside className="side">
      <div className="side-list">
        {rows.length === 0 && <p className="side-empty">这个盘下还没有内容</p>}
        {rows.map(renderRow)}
      </div>

      <div className="side-ops">
        {selected === undefined
          ? <span className="side-ops-empty">选中一个索引，操作显示在这里</span>
          : (
            <>
              {selected.kind === 'group' && <button className="side-op" onClick={() => setEditing(selected.key)}>重命名</button>}
              {selected.kind === 'file' && <button className="side-op" onClick={() => setEditing(selected.key)}>重命名</button>}
              {selected.kind === 'group' && <button className="side-op" onClick={() => onAddGroup(selected.nodeId)}>新建组</button>}
              {selected.kind === 'instance' && <button className="side-op" onClick={() => onNewChatAt(selected.base)}>新建对话</button>}
              {(selected.kind === 'group' || selected.kind === 'file') && (
                <span className="side-op-move">
                  <button className="side-op" onClick={() => setMoveOpen(v => !v)}>移动到…</button>
                  {moveOpen && (
                    <span className="move-menu">
                      <button className="move-item" onClick={() => { onMove(selected.nodeId, null); setMoveOpen(false) }}>（顶层）</button>
                      {rows.filter((row): row is Extract<ViewRow, { kind: 'group' }> => row.kind === 'group' && row.nodeId !== selected.nodeId).map(row => (
                        <button key={row.key} className="move-item" onClick={() => { onMove(selected.nodeId, row.nodeId); setMoveOpen(false) }}>{row.label}</button>
                      ))}
                    </span>
                  )}
                </span>
              )}
              {selected.kind === 'group' && <button className="side-op" onClick={() => { onRemove(selected.nodeId); setSelectedKey(null) }}>删除组</button>}
            </>
          )}
      </div>
    </aside>
  )
}

/* ---------- 小件 ---------- */

function NameEditor({ name, onCommit, onCancel }: { name: string; onCommit: (value: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(name)
  return (
    <input
      className="tree-edit"
      autoFocus
      value={value}
      onChange={event => setValue(event.target.value)}
      onBlur={() => onCommit(value)}
      onKeyDown={event => {
        if (event.key === 'Enter') onCommit(value)
        if (event.key === 'Escape') onCancel()
      }}
      onClick={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
    />
  )
}

function FolderIcon() {
  return (
    <svg className="folder-icon" width="13" height="13" viewBox="0 0 16 16" aria-hidden>
      <path d="M2 4h4l1.6 2H14v6H2z" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}
