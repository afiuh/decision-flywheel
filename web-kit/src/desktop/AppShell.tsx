import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { createDesktop, reduce, windowsOf } from './state.ts'
import { loadDesktop, saveDesktop } from './persist.ts'
import { clearMounts } from './mounts.ts'
import { setWorkContext } from './context.ts'
import { findNode, useIndexTree } from './index-store.ts'
import type { IndexNode } from './index-store.ts'
import { useFrame } from './frame.ts'
import { TilingWorkspace } from './TilingWorkspace.tsx'
import { abandonChat, ensureTitle, isChatEmpty, useChatMeta } from './chat-meta.ts'
import { Sidebar, TopBar } from './ShellParts.tsx'
import { newSessionAt, sessionsFeedAt } from './chat-channel.ts'
import type { SessionInfo } from './chat-channel.ts'
import { useChannel } from './channels.ts'
import { INSTANCES_CHANNEL, instancesFeed } from './instances-channel.ts'
import type { InstanceEntry } from './instances-channel.ts'

/**
 * 桌面壳：
 * - 上栏 = 索引顶层组（盘，可重命名）
 * - 左栏 = 当前组的可编辑树（重命名 / 新建组 / 拖拽移动）
 * - 主空间 = 上栏/左栏之外的大区域（含下栏），顶部是空间条
 */
export function AppShell() {
  const [state, dispatch] = useReducer(reduce, undefined, () => loadDesktop() ?? createDesktop())
  const [log, setLog] = useState('')
  const tree = useIndexTree()
  const frame = useFrame()
  const { items: instances } = useChannel<InstanceEntry>(INSTANCES_CHANNEL, instancesFeed)
  const sessionsByInstance = useSessionsByInstance(instances)
  const chatMeta = useChatMeta()

  const [topId, setTopId] = useState<string | null>(() => tree.nodes[0]?.id ?? null)
  useEffect(() => {
    if (tree.nodes.length === 0) { setTopId(null); return }
    if (topId === null || !tree.nodes.some(node => node.id === topId)) setTopId(tree.nodes[0].id)
  }, [tree.nodes, topId])

  const root = topId === null ? null : tree.nodes.find(node => node.id === topId) ?? null
  const focusWindow = state.windows.find(w => w.id === state.focus)

  // 调试：控制台可看当前桌面状态
  useEffect(() => {
    ;(window as unknown as { __desk: unknown }).__desk = state
  }, [state])

  // 持久化：state 变化后去抖写盘（250ms），刷新/重开自动恢复
  useEffect(() => {
    const timer = setTimeout(() => saveDesktop(state), 250)
    return () => clearTimeout(timer)
  }, [state])

  // 对话命名更新后，窗口标题跟着变
  useEffect(() => {
    for (const win of state.windows) {
      if (win.typeId !== 'chat' || win.sessionId === undefined) continue
      const base = win.instance ?? 'http://127.0.0.1:7350'
      const title = chatMeta.metas[`${base}|${win.sessionId}`]?.title
      if (title !== undefined && title !== win.title) dispatch({ type: 'setTitle', id: win.id, title })
    }
  }, [chatMeta, state.windows])

  // 默认实例的会话列表到达后：给还没绑定会话的对话窗口绑定一次（之后不再跟随 active 变化）
  useEffect(() => {
    const sessions = sessionsByInstance['http://127.0.0.1:7350']
    if (sessions === undefined) return
    const active = sessions.find(item => item.active)?.id ?? sessions[0]?.id
    if (active === undefined) return
    for (const win of state.windows) {
      if (win.typeId === 'chat' && win.sessionId === undefined) {
        dispatch({ type: 'bindSession', id: win.id, sessionId: active, instance: 'http://127.0.0.1:7350' })
      }
    }
  }, [sessionsByInstance, state.windows])

  // 窗口关闭（任何路径）→ 清掉它注册过的挂载点
  const seenIds = useRef(new Set(state.windows.map(win => win.id)))
  useEffect(() => {
    const now = new Set(state.windows.map(win => win.id))
    for (const id of seenIds.current) if (!now.has(id)) clearMounts(id)
    seenIds.current = now
  }, [state.windows, chatMeta])

  const openChat = useCallback((base: string, sessionId: string) => {
    const bound = `chat:${base}:${sessionId}`
    const existing = state.windows.find(win => win.bound === bound)
    if (existing !== undefined) {
      dispatch({ type: 'focus', id: existing.id })
      return
    }
    const label = chatMeta.metas[sessionId]?.title ?? '新对话'
    dispatch({ type: 'open', kind: 'chat', title: label, dir: 'h', typeId: 'chat', source: { kind: 'component', name: 'chat' }, bound, sessionId, instance: base })
    const instanceName = instances.find(item => `http://127.0.0.1:${String(item.port)}` === base)?.name
    setWorkContext({ instanceId: instanceName ?? 'meta-agent' })
    setLog(`打开对话：${base} / ${sessionId.slice(-6)}`)
  }, [state.windows])

  const newChatAt = useCallback(async (base: string) => {
    const result = await newSessionAt(base)
    if (!result.ok) {
      const message = result.error ?? '新建对话失败'
      window.alert(message)
      setLog(message)
      return
    }
    if (result.sessionId !== undefined) {
      ensureTitle(base, result.sessionId, '新对话')
      openChat(base, result.sessionId)
    }
  }, [openChat])

  const openItem = useCallback((node: IndexNode) => {
    const existing = state.windows.find(win => win.bound === node.id)
    if (existing !== undefined) {
      dispatch({ type: 'focus', id: existing.id })
      setLog(`聚焦：${node.name}`)
      return
    }
    if (node.type === 'chat') {
      dispatch({ type: 'open', kind: 'chat', title: node.name, dir: 'h', typeId: 'chat', source: { kind: 'component', name: 'chat' }, bound: node.id, sessionId: node.sessionId, instance: node.instance ?? 'http://127.0.0.1:7350' })
    } else if (node.type === 'instances') {
      dispatch({ type: 'open', kind: 'doc', title: node.name, dir: 'h', typeId: 'instances', source: { kind: 'component', name: 'instances' }, bound: node.id })
    } else if (node.type === 'network') {
      const nextId = `w${state.seq + 1}`
      dispatch({ type: 'open', kind: 'doc', title: node.name, dir: 'h', typeId: 'network', source: { kind: 'component', name: 'network' }, bound: node.id })
      dispatch({ type: 'toggleFullscreen', id: nextId })
    }
    setWorkContext({ nodeId: node.id })
    setLog(`打开：${node.name}`)
  }, [state.seq, state.windows])

  // 全局快捷键（浏览器里 SUPER 被系统占用，用 Alt 当超级键；鼠标入口为主）
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!event.altKey || event.ctrlKey || event.metaKey) return
      if (!/^Digit[0-9]$/.test(event.code)) {
        if (event.shiftKey) return
        if (event.code === 'KeyW' && state.focus !== null) { event.preventDefault(); dispatch({ type: 'close', id: state.focus }); setLog('关闭焦点窗口'); return }
        if (event.code === 'KeyF' && state.focus !== null) { event.preventDefault(); dispatch({ type: 'toggleFullscreen', id: state.focus }); setLog('切换全屏'); return }
        if (event.code === 'KeyV' && state.focus !== null) { event.preventDefault(); dispatch({ type: 'toggleFloat', id: state.focus }); setLog('切换浮动'); return }
        if (event.code === 'Backquote') { event.preventDefault(); dispatch({ type: 'cycle', step: -1 }); setLog('切到上一个主空间'); return }
        return
      }
      const n = event.code === 'Digit0' ? 10 : Number(event.code.slice(5))
      event.preventDefault()
      if (event.shiftKey) {
        if (state.focus === null) return
        dispatch({ type: 'moveWindowTo', id: state.focus, workspace: n })
        setLog(`把焦点窗口搬到主空间 ${n}`)
      } else {
        dispatch({ type: 'switch', id: n })
        setLog(`切到主空间 ${n}`)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state.focus])

  const wsIds = state.workspaces.map(ws => ws.id).sort((a, b) => a - b)
  const counts = new Map<number, number>(state.workspaces.map(ws => [ws.id, windowsOf(ws.tree).length + state.windows.filter(w => w.floating !== undefined && w.workspace === ws.id).length]))

  const switchSpace = (id: number): void => { dispatch({ type: 'switch', id }); setLog(`切到主空间 ${id}`) }
  const newSpace = (): void => {
    const next = wsIds.length === 0 ? 1 : Math.max(...wsIds) + 1
    dispatch({ type: 'switch', id: next })
    setLog(`新建并切到主空间 ${next}`)
  }

  return (
    <div className="desk" style={frame.style}>
      <TopBar nodes={tree.nodes} activeId={topId} onSelect={setTopId} rename={tree.rename} />
      <div className="frame-splitter horizontal" onPointerDown={frame.startTopDrag} title="拖动调整上栏高度" />
      <div className="desk-body">
        <Sidebar
          tree={tree.nodes}
          topId={topId}
          runtime={{ instances, sessionsByInstance, chatMeta }}
          onOpen={nodeId => { const node = findNode(tree.nodes, nodeId); if (node !== null) openItem(node) }}
          onOpenChat={openChat}
          onNewChatAt={base => { void newChatAt(base) }}
          onRename={(id, name) => tree.rename(id, name)}
          onAddGroup={id => tree.addGroup(id)}
          onRemove={id => tree.remove(id)}
          onMove={(id, target) => tree.move(id, target ?? topId)}
          onMoveInstance={(base, target) => tree.moveInstance(base, target)}
        />
        <div className="frame-splitter vertical" onPointerDown={frame.startSideDrag} title="拖动调整左栏宽度" />
        {state.workspaces.map(ws => (
          <TilingWorkspace
            key={ws.id}
            state={state}
            workspace={ws.id}
            active={ws.id === state.active}
            workspaces={wsIds}
            counts={counts}
            focusTitle={focusWindow === undefined ? '—' : focusWindow.title}
            onSwitch={switchSpace}
            onNew={newSpace}
            onFocus={id => dispatch({ type: 'focus', id })}
            onClose={id => {
              const win = state.windows.find(item => item.id === id)
              if (win?.typeId === 'chat' && win.sessionId !== undefined && isChatEmpty(win.instance ?? 'http://127.0.0.1:7350', win.sessionId)) abandonChat(win.instance ?? 'http://127.0.0.1:7350', win.sessionId)
              dispatch({ type: 'close', id })
              setLog('关闭窗口')
            }}
            onToggleFloat={id => { dispatch({ type: 'toggleFloat', id }); setLog('切换浮动') }}
            onToggleFullscreen={id => { dispatch({ type: 'toggleFullscreen', id }); setLog('切换全屏') }}
            onSetFloat={(id, rect) => dispatch({ type: 'setFloat', id, floating: rect })}
            onSetRatio={(workspace, path, ratio) => dispatch({ type: 'setRatio', workspace, path, ratio })}
            onMoveToWorkspace={(id, workspace) => { dispatch({ type: 'moveWindowTo', id, workspace }); setLog(`把窗口移到主空间 ${workspace}`) }}
          />
        ))}
      </div>
    </div>
  )
}

/** 每个在线实例订阅自己的 sessions 通道（多实例：实例下按会话列项）。 */
function useSessionsByInstance(instances: readonly InstanceEntry[]): Record<string, readonly SessionInfo[]> {
  const [map, setMap] = useState<Record<string, readonly SessionInfo[]>>({})
  const subs = useRef(new Map<string, () => void>())
  const key = instances.map(instance => `${String(instance.port)}:${instance.status}`).join(',')

  useEffect(() => {
    const bases = new Set(
      instances
        .filter(instance => instance.status === 'running' || instance.status === 'online')
        .map(instance => `http://127.0.0.1:${String(instance.port)}`),
    )
    for (const [base, unsubscribe] of subs.current) {
      if (!bases.has(base)) {
        unsubscribe()
        subs.current.delete(base)
      }
    }
    for (const base of bases) {
      if (subs.current.has(base)) continue
      const feed = sessionsFeedAt(base)
      const unsubscribe = feed(envelope => {
        if (envelope.mode !== 'snapshot') return
        const items = Array.isArray(envelope.data) ? (envelope.data as SessionInfo[]) : []
        setMap(prev => ({ ...prev, [base]: items }))
      })
      subs.current.set(base, unsubscribe)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  useEffect(() => () => {
    for (const unsubscribe of subs.current.values()) unsubscribe()
    subs.current.clear()
  }, [])

  return map
}
