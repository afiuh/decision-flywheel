/**
 * 空白循环素体的验证脚本（离线，不需要 API key）。
 *
 * 用假模型跑两轮：第 1 步调一个 echo 工具，第 2 步给文本结束。
 * 验证三件事：
 * 1. 循环四步走得通（调用 → 执行 → 追加 → 再调用）；
 * 2. messages 只追加（打印每步长度，单调不减）；
 * 3. 每步前缀指纹相同（system/tools 不变）。
 */

import { Loop, prefixFingerprint, type Model, type ModelRequest, type Tool } from './loop.ts'

const echo: Tool = {
  schema: {
    name: 'echo',
    description: '把输入原样返回（素体用的假工具）',
    parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
  async run(args) {
    return `echo: ${JSON.stringify(args)}`
  },
}

const fingerprintOf = (request: ModelRequest): string => prefixFingerprint(request.system, request.tools)

/** 假模型：第 1 步调工具，第 2 步收尾。 */
const scriptedModel: Model = async (request) => {
  const fingerprint = fingerprintOf(request)
  console.log(
    `step ${request.step}: messages=${request.messages.length} system=${JSON.stringify(request.system)} ` +
    `tools=${request.tools.length} prefix=${fingerprint}`,
  )
  if (request.step === 1) {
    return { toolCalls: [{ id: 'call-1', name: 'echo', arguments: { text: 'hi' } }] }
  }
  const last = request.messages.at(-1)
  return { content: `done after ${request.messages.length} messages; last=${last?.role}:${last?.content}` }
}

async function main(): Promise<void> {
  const loop = new Loop({ model: scriptedModel, tools: [echo], maxSteps: 4 })
  const result = await loop.run('开始')
  console.log('---- result')
  console.log('reason:', result.reason, 'steps:', result.steps)
  for (const message of result.messages) {
    console.log(`${message.role}${message.toolName ? `(${message.toolName})` : ''}: ${message.content}`)
  }
}

await main()
