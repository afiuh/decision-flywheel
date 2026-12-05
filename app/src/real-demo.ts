/**
 * 真实模型运行脚本（需要 API key）。
 *
 * 用法：
 *   AIH_API_KEY=xxx node app/src/real-demo.ts [实例目录] ["提示词"]
 *   或 node --env-file=app/.env app/src/real-demo.ts
 *
 * 默认实例 meta-agent，默认提示词让它先读公用决策库的框架根节点——正好验证：
 * 决策网络层 → 通用工具层 的解锁节奏、读法规则、日志事件流。
 */

import { fileURLToPath } from 'node:url'
import { Loop, prefixFingerprint, type ModelRequest } from './loop.ts'
import { loadInstance } from './load.ts'
import { configFromEnv, createChatModel } from './model.ts'
import { canFinish } from './finish.ts'

const instanceDir = process.argv[2] ?? fileURLToPath(new URL('../instances/meta-agent', import.meta.url))
const prompt = process.argv[3] ?? '先打开公用决策库里的「通用问题框架」，读它的根节点，然后用一句话说明它要求你怎么展开问题。'

const config = configFromEnv()
if (config === undefined) {
  console.log('缺少模型 API key，无法运行真实模型。')
  console.log('设置 AIH_API_KEY（或 DEEPSEEK_API_KEY / OPENAI_API_KEY）后重试；示例：')
  console.log('  AIH_API_KEY=sk-xxx node app/src/real-demo.ts')
  console.log('  node --env-file=app/.env app/src/real-demo.ts')
  process.exit(1)
}

console.log('---- 配置')
console.log('baseUrl:', config.baseUrl, '| model:', config.model)

const instance = await loadInstance(instanceDir)
console.log('实例:', instance.meta.name, '| system', instance.system.length, '字符 | 工具', instance.sets.allTools().length, '个')
console.log('初始可用:', instance.machine.state().current.join(','))

const model = createChatModel(config)

const onStep = (step: number, request: ModelRequest): void => {
  console.log(`\nstep ${step}: 可用=[${instance.machine.state().current.join(',')}] ` +
    `messages=${request.messages.length} prefix=${prefixFingerprint(request.system, request.tools)}`)
}

const loop = new Loop({
  model,
  tools: instance.sets.allTools(),
  system: instance.system,
  journal: instance.journal,
  instanceDir: instance.dir,
  beforeToolCall: instance.guard,
  beforeFinish: () => canFinish(instance.journal, instance.sets),
  sessionId: 'real-demo',
  maxSteps: 8,
  onStep,
})

const result = await loop.run(prompt)

console.log('\n---- 结果', result.reason, 'steps:', result.steps)
if (result.error !== undefined) {
  console.error('error:', result.error instanceof Error ? result.error.message : result.error)
}
for (const message of result.messages) {
  const head = message.content.length > 160 ? `${message.content.slice(0, 160)}…` : message.content
  console.log(`${message.role}${message.toolName ? `(${message.toolName})` : ''}: ${head}`)
}

console.log('\n---- 会话日志', instance.journal.all().length, '条')
for (const event of instance.journal.all()) {
  const name = typeof event.data.name === 'string' ? event.data.name : ''
  const ok = typeof event.data.ok === 'boolean' ? ` ok=${event.data.ok}` : ''
  console.log(`  #${event.seq} ${event.type} ${name}${ok}`)
}
console.log('\n最终可用:', instance.machine.state().current.join(','))
