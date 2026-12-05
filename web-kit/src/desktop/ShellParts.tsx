import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ContextBar } from './ContextView.tsx'
import { findNode } from './index-store.ts'
import type { IndexNode, IndexTreeApi } from './index-store.ts'
import type { InstanceEntry } from './instances-channel.ts'
import type { SessionInfo } from './chat-channel.ts'
import type { ChatMeta } from './chat-meta.ts'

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
        {nodes.map(node => (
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

/* ---------- 左栏：可编辑的索引树 + 底部操作栏 ---------- */

export function Sidebar({ root, api, onOpen, onNewChat, instances, sessionsByInstance, onNewChatAt, onOpenChat, chatMeta }: {
  readonly root: IndexNode | null
  readonly api: IndexTreeApi
  readonly onOpen: (node: IndexNode) => void
  readonly onNewChat?: (node: IndexNode) => void
  readonly instances?: readonly InstanceEntry[]
  readonly sessionsByInstance?: Record<string, readonly SessionInfo[]>
  readonly onNewChatAt?: (base: string) => void
  readonly onOpenChat?: (base: string, sessionId: string) => void
  readonly chatMeta?: { metas: Record<string, ChatMeta>; abandoned: ReadonlySet<string> }
}) {
  const [closed, setClosed] = useState<Set<string>>(() => new Set())
  const [editing, setEditing] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropOn, setDropOn] = useState<string | null>(null)

  const toggleClosed = (id: string): void => {
    setClosed(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const commitRename = (id: string, name: string): void => {
    api.rename(id, name)
    setEditing(null)
  }

  const dragRef = useRef<{ id: string; x: number; y: number } | null>(null)
  const dragIdRef = useRef<string | null>(null)
  const suppressClick = useRef(false)

  const startDrag = (event: React.PointerEvent, node: IndexNode): void => {
    if (event.button !== 0) return
    suppressClick.current = false
    dragRef.current = { id: node.id, x: event.clientX, y: event.clientY }
    const move = (ev: PointerEvent): void => {
      const pending = dragRef.current
      if (pending === null) return
      if (dragIdRef.current === null) {
        if (Math.hypot(ev.clientX - pending.x, ev.clientY - pending.y) < 8) return
        dragIdRef.current = pending.id
        setDragId(pending.id)
      }
      const el = document.elementFromPoint(ev.clientX, ev.clientY)
      const row = el?.closest?.('.tree-row[data-group-id]')
      setDropOn(row?.getAttribute('data-group-id') ?? null)
    }
    const up = (ev: PointerEvent): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      const id = dragIdRef.current
      if (id !== null) {
        suppressClick.current = true
        const el = document.elementFromPoint(ev.clientX, ev.clientY)
        const row = el?.closest?.('.tree-row[data-group-id]')
        const target = row?.getAttribute('data-group-id') ?? null
        if (target !== null && target !== id) api.move(id, target)
        else if (target === null && root !== null) api.move(id, root.id)
        setTimeout(() => { suppressClick.current = false }, 0)
      }
      dragRef.current = null
      dragIdRef.current = null
      setDragId(null)
      setDropOn(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const selected = selectedId === null ? null : findNode(root?.children ?? [], selectedId)

  const renderDynamicInstances = (depth: number): ReactNode => {
    const list = instances ?? []
    if (list.length === 0) {
      return <p className="tree-empty" style={{ paddingLeft: 22 + depth * 14 }}>还没有实例（启动实例后自动出现）</p>
    }
    const fmt = (at: number): string => {
      const date = new Date(at)
      return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
    }
    return (
      <>
        {list.map(instance => {
          const base = `http://127.0.0.1:${String(instance.port)}`
          const online = instance.status === 'running' || instance.status === 'online'
          const sessions = sessionsByInstance?.[base] ?? []
          const instanceKey = `inst:${base}`
          const instanceClosed = closed.has(instanceKey)
          return (
            <div key={instanceKey}>
              <div className="tree-row dyn-instance" style={{ paddingLeft: 8 + depth * 14 }} onClick={() => toggleClosed(instanceKey)}>
                <button className="tree-group-head" title={`${instance.name}（端口 ${String(instance.port)}）`} onClick={event => { event.stopPropagation(); toggleClosed(instanceKey) }}>
                  <span className={`caret ${instanceClosed ? 'closed' : ''}`}>▾</span>
                  <span className={`dyn-dot ${online ? 'on' : ''}`} />
                  <span>{instance.name}</span>
                </button>
                <button
                  className="tree-new"
                  title="在该实例上新建对话"
                  onClick={event => { event.stopPropagation(); onNewChatAt?.(base) }}
                >＋</button>
              </div>
              {!instanceClosed && sessions.length === 0 && online && (
                <p className="tree-empty" style={{ paddingLeft: 22 + (depth + 1) * 14 }}>（无会话，点 ＋ 新建）</p>
              )}
              {!instanceClosed && sessions
                .filter(session => {
                  const meta = chatMeta?.metas[session.id]
                  if (chatMeta?.abandoned.has(session.id) === true) return false
                  return meta?.hasMessages === true || session.active
                })
                .map(session => {
                  const meta = chatMeta?.metas[session.id]
                  const label = meta?.title ?? fmt(session.createdAt)
                  return (
                    <div key={`${base}:${session.id}`} className="tree-row dyn-chat" style={{ paddingLeft: 8 + (depth + 1) * 14 }}>
                      <button className="tree-item" onClick={() => onOpenChat?.(base, session.id)} title={session.id}>
                        <span className="tree-item-label">{label}</span>
                        <span className="tree-item-meta">{session.active ? '当前' : ''}</span>
                      </button>
                    </div>
                  )
                })}
            </div>
          )
        })}
      </>
    )
  }

  const renderNode = (node: IndexNode, depth: number): ReactNode => {
    const isEditing = editing === node.id
    const isFile = node.kind === 'file'
    const isSelected = selectedId === node.id
    const rowStyle = { paddingLeft: 8 + depth * 14 }

    return (
      <section key={node.id}>
        <div
          className={`tree-row ${isSelected ? 'on' : ''} ${dropOn === node.id ? 'drop-on' : ''} ${dragId === node.id ? 'dragging' : ''}`}
          style={rowStyle}
          data-group-id={node.kind === 'group' ? node.id : undefined}
          onClick={() => { if (!suppressClick.current) setSelectedId(node.id) }}
          onPointerDown={event => { if (!isEditing) startDrag(event, node) }}
        >
          {isFile
            ? (isEditing
                ? <NameEditor name={node.name} onCommit={value => commitRename(node.id, value)} onCancel={() => setEditing(null)} />
                : (
                  <>
                    <button className="tree-item" onClick={() => { if (!suppressClick.current) onOpen(node) }} title={node.name}>
                      <span className="tree-item-label">{node.name}</span>
                    </button>
                    {node.type === 'chat' && onNewChat !== undefined && (
                      <button className="tree-new" title="新建对话" onClick={event => { event.stopPropagation(); onNewChat(node) }}>＋</button>
                    )}
                  </>
                ))
            : (
              <button className="tree-group-head" onClick={() => toggleClosed(node.id)} onDoubleClick={() => setEditing(node.id)}>
                <span className={`caret ${closed.has(node.id) ? 'closed' : ''}`}>▾</span>
                <FolderIcon />
                {isEditing
                  ? <NameEditor name={node.name} onCommit={value => commitRename(node.id, value)} onCancel={() => setEditing(null)} />
                  : <span>{node.name}</span>}
              </button>
            )}
        </div>

        {!isFile && !closed.has(node.id) && (
          <>
            {node.children.map(child => renderNode(child, depth + 1))}
            {node.dynamic === 'instances' && renderDynamicInstances(depth + 1)}
            {node.children.length === 0 && node.dynamic !== 'instances' && (
              <p className="tree-empty" style={{ paddingLeft: 22 + depth * 14 }}>空组：拖东西进来，或用下方「新建组」</p>
            )}
          </>
        )}
      </section>
    )
  }

  return (
    <aside className="side">
      <div className="side-list">
        {root === null && <p className="side-empty">还没有顶层组（在上栏新建）</p>}
        {root !== null && root.children.length === 0 && (
          <p className="tree-empty">空组：拖东西进来，或用下方「新建组」</p>
        )}
        {root?.children.map(child => renderNode(child, 0))}
      </div>

      <div className="side-ops">
        {selected === null
          ? <span className="side-ops-empty">选中一个索引，操作显示在这里</span>
          : (
            <>
              <button className="side-op" onClick={() => setEditing(selected.id)}>重命名</button>
              {selected.kind === 'group' && (
                <button className="side-op" onClick={() => api.addGroup(selected.id)}>新建组</button>
              )}
              {selected.kind === 'file' && selected.type === 'chat' && onNewChat !== undefined && (
                <button className="side-op" onClick={() => onNewChat(selected)}>新建对话</button>
              )}
              {selected.kind === 'group' && (
                <button className="side-op" onClick={() => { api.remove(selected.id); setSelectedId(null) }}>删除组</button>
              )}
            </>
          )}
      </div>
    </aside>
  )
}

export function BottomBar({ title }: { readonly title: string }) {
  return (
    <footer className="bottom">
      <span className="bottom-who">{title}</span>
    </footer>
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
