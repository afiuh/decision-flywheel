/**
 * 数据管线（可复用）：一个 HTTP 服务承载多条通道，只认「帧」和「命令」。
 *
 * 通道由后端 hook 注册（快照 + 命令两个回调），业务边界全在 hook 里；
 * 管线不做任何判断、不组装内容、不知道 chat / automation 之类的语义。
 *
 * 路由（channel 用查询参数，避免路径里带点）：
 *   GET  /api/events?channel=<ch>   → SSE：先 set 帧（快照），再 append / delta 帧
 *   GET  /api/snapshot?channel=<ch> → 一帧 set（快照）
 *   POST /api/command?channel=<ch>  → 交给该通道的 onCommand，返回原样回执
 *
 * 帧：{ v: 1, channel, kind, ...payload, at }
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

export interface PipeHandlers {
  /** 连接快照：该通道当前列表。 */
  snapshot(): unknown[]
  /** 命令处理：返回回执（原样回给前端）。 */
  onCommand(body: unknown): unknown
}

export interface PipeHub {
  /** 注册一条通道（重复注册同名的会替换）。 */
  register(channel: string, handlers: PipeHandlers): void
  /** 广播一帧到该通道的所有 SSE 客户端。 */
  broadcast(channel: string, kind: string, payload: Record<string, unknown>): void
  stop(): void
  port(): number
}

export interface PipeHubOptions {
  port: number
  log?: (line: string) => void
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

export function startPipeHub(options: PipeHubOptions): PipeHub {
  const log = options.log ?? ((line: string) => console.log(`[aih][pipe] ${line}`))
  const handlers = new Map<string, PipeHandlers>()
  const clients = new Map<string, Set<ServerResponse>>()

  const frame = (channel: string, kind: string, payload: Record<string, unknown>): Record<string, unknown> => ({
    v: 1,
    channel,
    kind,
    ...payload,
    at: Date.now(),
  })

  const sendJson = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { ...CORS, 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(body))
  }

  const readBody = (req: IncomingMessage): Promise<string> => new Promise((resolve, reject) => {
    let text = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => { text += chunk; if (text.length > 1_000_000) reject(new Error('body 过大')) })
    req.on('end', () => resolve(text))
    req.on('error', reject)
  })

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${String(options.port)}`)
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return }

    const channel = url.searchParams.get('channel') ?? ''
    const handler = handlers.get(channel)
    if (channel === '' || handler === undefined) {
      sendJson(res, 404, { v: 1, ok: false, error: `未知通道：${channel === '' ? '（缺 channel）' : channel}` })
      return
    }

    if (url.pathname === '/api/snapshot') {
      sendJson(res, 200, frame(channel, 'set', { snapshot: true, items: handler.snapshot() }))
      return
    }

    if (url.pathname === '/api/events') {
      res.writeHead(200, {
        ...CORS,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      })
      // 连接快照：先给当前列表，前端不用再调 snapshot
      res.write(`event: snapshot\ndata: ${JSON.stringify(frame(channel, 'set', { snapshot: true, items: handler.snapshot() }))}\n\n`)
      const set = clients.get(channel) ?? new Set<ServerResponse>()
      set.add(res)
      clients.set(channel, set)
      const ping = setInterval(() => { res.write(': ping\n\n') }, 15_000)
      req.on('close', () => { clearInterval(ping); set.delete(res) })
      return
    }

    if (url.pathname === '/api/command') {
      if (req.method !== 'POST') { sendJson(res, 405, { v: 1, ok: false, error: '只接受 POST' }); return }
      void readBody(req).then(async (text) => {
        let body: unknown
        try { body = text === '' ? {} : JSON.parse(text) } catch (error) {
          sendJson(res, 400, { v: 1, ok: false, error: `body 不是合法 JSON：${String(error)}` })
          return
        }
        // 命令处理允许异步（新会话要 await agents.create）：必须等结果再回执
        const result = (await handler.onCommand(body)) as { ok?: unknown } | undefined
        sendJson(res, result?.ok === true ? 200 : 400, result)
      }).catch((error: unknown) => {
        sendJson(res, 400, { v: 1, ok: false, error: String(error) })
      })
      return
    }

    sendJson(res, 404, { ok: false, error: '未知路由' })
  })

  server.on('error', (error) => {
    log(`监听失败（${String(options.port)}）：${String((error as Error)?.message ?? error)}——前端连不上`)
  })
  server.listen(options.port, '127.0.0.1', () => {
    log(`已启动：http://127.0.0.1:${String(options.port)}/api/events?channel=<ch>`)
  })

  return {
    register(channel: string, value: PipeHandlers): void {
      handlers.set(channel, value)
    },
    broadcast(channel: string, kind: string, payload: Record<string, unknown>): void {
      const set = clients.get(channel)
      if (set === undefined || set.size === 0) return
      const text = `event: ${kind}\ndata: ${JSON.stringify(frame(channel, kind, payload))}\n\n`
      for (const client of set) client.write(text)
    },
    stop(): void {
      for (const set of clients.values()) for (const client of set) client.end()
      clients.clear()
      server.close()
    },
    port: () => options.port,
  }
}
