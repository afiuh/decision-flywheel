/**
 * 真实模型接口验证（离线，不联网）：
 * 用假 fetch 检查请求体（模型名 / thinking / tools / reasoning_content 回传）与响应解析。
 */

import { createChatModel, toApiMessages } from './model.ts'
import type { Message, ToolSchema } from './loop.ts'

const tools: ToolSchema[] = [
  { name: 'node_read', description: '读节点', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
]

// 模拟思考模式历史：assistant 带 reasoning_content + tool_calls（官方要求后续轮次回传）
const messages: Message[] = [
  { role: 'user', content: '先读根节点' },
  {
    role: 'assistant',
    content: '',
    reasoningContent: '先看看根节点讲什么。',
    toolCalls: [{ id: 'c1', name: 'node_read', arguments: { network: '决策网络理论', path: '决策网络理论.md' } }],
  },
  { role: 'tool', content: '[决策网络理论.md] …', toolCallId: 'c1', toolName: 'node_read' },
]

console.log('---- toApiMessages（应含 reasoning_content）')
console.log(JSON.stringify(toApiMessages('你是元智能体', messages), null, 2))

const captured: { body?: unknown; url?: string } = {}
const fakeFetch = (async (url: string, init: RequestInit) => {
  captured.url = String(url)
  captured.body = JSON.parse(String(init.body))
  return new Response(JSON.stringify({
    choices: [{
      message: {
        content: '先看根，再决定往哪拆。',
        reasoning_content: '根节点讲的是问题嵌套。',
        tool_calls: [{ id: 'c2', function: { name: 'node_read', arguments: '{"network":"决策网络理论","path":"决策网络理论-子节点/决策网络使用规范.md"}' } }],
      },
    }],
  }), { status: 200, headers: { 'content-type': 'application/json' } })
}) as unknown as typeof fetch

const runCheck = async (label: string, config: Parameters<typeof createChatModel>[0]): Promise<void> => {
  const model = createChatModel(config)
  const originalFetch = globalThis.fetch
  globalThis.fetch = fakeFetch
  try {
    const reply = await model({ system: '你是元智能体', tools, messages, step: 3 })
    const body = captured.body as {
      model: string
      thinking: { type: string }
      reasoning_effort?: string
      messages: { role: string; reasoning_content?: string }[]
      tools: unknown[]
      tool_choice: string
      temperature?: number
    }
    console.log(`\n==== ${label}`)
    console.log('url:', captured.url)
    console.log('model:', body.model, '| thinking:', JSON.stringify(body.thinking),
      '| effort:', body.reasoning_effort ?? '-', '| temperature:', body.temperature ?? '-')
    console.log('messages:', body.messages.map(m => `${m.role}${m.reasoning_content !== undefined ? '(reasoning)' : ''}`).join(' → '))
    console.log('tools:', (body.tools as { function: { name: string } }[]).map(t => t.function.name).join(','), '| tool_choice:', body.tool_choice)
    console.log('响应:', JSON.stringify(reply))
  } finally {
    globalThis.fetch = originalFetch
  }
}

await runCheck('A 默认（思考开启、effort max，不传 temperature）', {
  baseUrl: 'https://api.deepseek.com', apiKey: 'test-key', model: 'deepseek-flash', temperature: 0.3,
})

await runCheck('B 显式关闭思考（可用 temperature）', {
  baseUrl: 'https://api.deepseek.com', apiKey: 'test-key', model: 'deepseek-v4-pro',
  thinking: 'disabled', temperature: 0.3,
})
