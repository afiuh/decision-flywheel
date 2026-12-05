/**
 * 临时写入 / 回滚 / 历史 验证（离线）。
 *
 * 1. 临时改一个已存在节点 → 读回的是改后内容；
 * 2. node_list_temp 列出未回滚改动；
 * 3. node_revert_temp 恢复原内容 → 读回原内容；
 * 4. 临时新建节点 → 回滚后文件被删；
 * 5. history 对公用库节点（在 git 仓库里）给提交记录，对实例库给“不在仓库”。
 */

import { fileURLToPath } from 'node:url'
import { IMPLS } from './impls.ts'

const instanceDir = fileURLToPath(new URL('../instances/meta-agent', import.meta.url))
const session = 'temp-demo'
const NET = '样例企业'
const ROOT = `${NET}.md`
const CHILD = `${NET}-子节点/进货.md`

const call = async (name: string, args: unknown): Promise<void> => {
  console.log(`\n==== ${name} ${JSON.stringify(args).slice(0, 110)}`)
  try {
    const text = await IMPLS[name].run(args, { step: 0, sessionId: session, instanceDir })
    console.log(text.length > 220 ? `${text.slice(0, 220)}\n…（${text.length} 字符）` : text)
  } catch (error) {
    console.log('Error:', (error as Error).message)
  }
}

// 先按读法打开网络并读子节点（后面读回用同一会话）
await call('open_network', { network: NET })
await call('node_read', { network: NET, path: CHILD })

// 1. 临时改已存在节点
await call('node_write_temp', {
  network: NET,
  path: CHILD,
  title: '进货（临时改动）',
  body: '临时的判断：今天少进一点。',
})

// 2. 列出临时改动
await call('node_list_temp', {})

// 3. 回滚并读回
await call('node_revert_temp', { network: NET, path: CHILD })
await call('node_read', { network: NET, path: CHILD })

// 4. 临时新建后回滚
await call('node_write_temp', {
  network: NET,
  path: `${NET}-子节点/临时节点.md`,
  title: '临时节点',
  body: '写完就撤。',
})
await call('node_revert_temp', { network: NET, path: `${NET}-子节点/临时节点.md` })
await call('node_read', { network: NET, path: ROOT })

// 5. 历史
await call('history', { network: '决策网络理论', path: '决策网络理论.md' })
await call('history', { network: NET })
