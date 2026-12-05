import { useEffect, useMemo, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useChannel } from './channels.ts'
import { cancelSessionAt, chatChannelOf, chatFeedAt, sendChatAt } from './chat-channel.ts'
import { recordFirstMessage } from './chat-meta.ts'
import type { ChatItem, SessionState } from './chat-channel.ts'

/**
 * 对话窗口的渲染器：只做展示，不碰抽取与传输。
 * 数据源：chatFeed（演示）→ 出口接上后换 EventSource，渲染器不变。
 */
export function ChatView({ sessionId, instance }: { sessionId?: string; instance?: string }) {
  const base = instance ?? 'http://127.0.0.1:7350'
  const channel = chatChannelOf(sessionId)
  const feed = useMemo(() => chatFeedAt(base, sessionId), [base, sessionId])
  const { items, lastSeq, online } = useChannel<ChatItem>(channel, feed)

  // 工具结果按 callId 配回调用行；配不上的结果单独显示
  const resultByCall = new Map<string, ChatItem>()
  for (const item of items) {
    if (item.kind === 'tool-result' && item.callId !== undefined) resultByCall.set(item.callId, item)
  }
  const visible = items.filter(item => !(item.kind === 'tool-result' && item.callId !== undefined && resultByCall.has(item.callId)))

  // 新消息自动滚到底（用户上翻查看时不强制）
  const streamRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  useEffect(() => {
    const el = streamRef.current
    if (el === null) return
    if (stickToBottom.current) el.scrollTop = el.scrollHeight
  }, [items.length, visible.length])
  const onStreamScroll = (): void => {
    const el = streamRef.current
    if (el === null) return
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
  }

  // 输入区高度（消息区与输入区之间的边界可拖）
  const [composeH, setComposeH] = useState(() => {
    const saved = Number(localStorage.getItem('desk:compose-h'))
    return Number.isFinite(saved) && saved > 0 ? Math.min(420, Math.max(60, saved)) : 120
  })
  useEffect(() => {
    localStorage.setItem('desk:compose-h', String(composeH))
  }, [composeH])
  const startComposeDrag = (event: React.PointerEvent): void => {
    event.preventDefault()
    const startY = event.clientY
    const origin = composeH
    const move = (ev: PointerEvent): void => {
      const next = Math.min(420, Math.max(60, origin + (startY - ev.clientY)))
      setComposeH(next)
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // 主流命名：第一条用户消息作为对话标题
  useEffect(() => {
    if (sessionId === undefined) return
    const firstUser = items.find(item => item.role === 'user' && item.text.trim() !== '')
    if (firstUser !== undefined) recordFirstMessage(base, sessionId, firstUser.text)
  }, [items, sessionId])

  return (
    <div className="chat-view">
      <div className="chat-stream" ref={streamRef} onScroll={onStreamScroll}>
        {items.length === 0 && <p className="chat-empty">还没有消息（等待出口推送）</p>}
        {visible.map((item, index) => (
          <ChatRow
            key={`${item.ts}-${index}`}
            item={item}
            result={item.kind === 'tool-call' && item.callId !== undefined ? resultByCall.get(item.callId) : undefined}
          />
        ))}
      </div>
      <div className="chat-status">
        <span>{online ? '在线' : '离线'}</span>
        <span>·</span>
        <span>{items.length} 条</span>
        <span>·</span>
        <span>seq {lastSeq}</span>
      </div>
      <div className="chat-compose-splitter" onPointerDown={startComposeDrag} title="拖动调整输入区高度" />
      <div className="chat-compose" style={{ height: composeH }}>
        <ChatFooter sessionId={sessionId} instance={instance} />
      </div>
    </div>
  )
}

function ChatRow({ item, result }: { item: ChatItem; result?: ChatItem }) {
  if (item.kind === 'error') {
    return (
      <div className="chat-row assistant">
        <span className="chat-role">系统</span>
        <div className="chat-bubble chat-error">{item.text}</div>
      </div>
    )
  }
  if (item.kind === 'tool-call' || item.kind === 'tool-result') {
    return (
      <details className="chat-tool">
        <summary>
          <span className="chat-tool-kind">{item.kind === 'tool-call' ? '→' : '←'}</span>
          <span className="chat-tool-text">{item.text}</span>
          {result !== undefined && <span className="chat-tool-badge">结果</span>}
        </summary>
        <pre className="chat-tool-body">{result !== undefined ? result.text : item.text}</pre>
      </details>
    )
  }
  return (
    <div className={`chat-row ${item.role}`}>
      <span className="chat-role">{item.role === 'user' ? '老员工' : 'AI'}</span>
      {item.reasoning !== undefined && item.reasoning.trim() !== '' && (
        <details className="chat-reasoning">
          <summary>思考</summary>
          <div className="chat-reasoning-body chat-md">
            <Markdown remarkPlugins={[remarkGfm]}>{item.reasoning}</Markdown>
          </div>
        </details>
      )}
      {item.text.trim() !== '' && (item.role === 'user'
        ? <div className="chat-bubble"><span className="chat-plain">{item.text}</span></div>
        : <div className="chat-bubble"><div className="chat-md"><Markdown remarkPlugins={[remarkGfm]}>{item.text}</Markdown></div></div>)}
    </div>
  )
}

/**
 * 对话模块的主空间下栏：输入框（chat.send 控制型 hook）。
 * - 回车或点「发送」提交；等回执再清空输入（不做乐观更新）；
 * - 失败显示 error，输入内容保留。
 */
export function ChatFooter({ sessionId, instance }: { sessionId?: string; instance?: string }) {
  const base = instance ?? 'http://127.0.0.1:7350'
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  const stop = async (): Promise<void> => {
    const result = await cancelSessionAt(base)
    if (!result.ok) setError(result.error ?? '终止失败')
  }

  const submit = async (event?: React.FormEvent): Promise<void> => {
    event?.preventDefault()
    if (sending) return
    setSending(true)
    const result = await sendChatAt(base, text, sessionId)
    setSending(false)
    if (!result.ok) {
      setError(result.error ?? '发送失败')
      return
    }
    setError('')
    setText('')
  }

  return (
    <form className="chat-footer" onSubmit={event => { void submit(event) }}>
      <div className="chat-footer-line">
        <textarea
          className="chat-input"
          value={text}
          onChange={event => setText(event.target.value)}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.shiftKey) return
            event.preventDefault()
            void submit()
          }}
          placeholder={sending ? '发送中…' : '输入消息（回车发送，Shift+回车换行）'}
          disabled={sending}
        />
        <button className="chat-send" type="submit" disabled={sending || text.trim() === ''}>{sending ? '…' : '发送'}</button>
        <button className="chat-send" type="button" onClick={() => { void stop() }} >终止</button>
      </div>

      {error !== '' && <p className="chat-footer-error">{error}</p>}
    </form>
  )
}
