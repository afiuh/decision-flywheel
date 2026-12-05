/**
 * 写节点工具验证（离线）：元智能体往实例网络库写节点，再按读法规则读回来。
 *
 * 1. 写网络根 + 子节点（实例库，不动公用母本）；
 * 2. library_list 能看到实例库；
 * 3. open_network 根、node_read 子节点（先读根才允许下层）；
 * 4. 越界路径被拒。
 */

import { fileURLToPath } from 'node:url'
import { IMPLS } from './impls.ts'

const instanceDir = fileURLToPath(new URL('../instances/meta-agent', import.meta.url))
const session = 'write-demo'

const call = async (name: string, args: unknown): Promise<void> => {
  console.log(`\n==== ${name} ${JSON.stringify(args).slice(0, 120)}`)
  try {
    const text = await IMPLS[name].run(args, { step: 0, sessionId: session, instanceDir })
    console.log(text.length > 340 ? `${text.slice(0, 340)}\n…（${text.length} 字符）` : text)
  } catch (error) {
    console.log('Error:', (error as Error).message)
  }
}

const NET = '样例企业'

await call('node_write', {
  network: NET,
  path: `${NET}.md`,
  title: NET,
  body: '问题：这家企业怎样才能把关键岗位的经验变成可执行、可验证的资产？',
})

await call('node_write', {
  network: NET,
  path: `${NET}-子节点/进货.md`,
  title: '进货',
  body: '问题：每天进多少货，才能既不断货又不压货？\n\n事函数：X=昨日销量与库存，处理后输出 Y=一张现实可执行的进货单。\n\n验证：进货单落到现实、当日可核对；行为级看是否断货/压货。',
})

await call('library_list', {})
await call('open_network', { network: NET })
await call('node_read', { network: NET, path: `${NET}-子节点/进货.md` })
await call('node_write', { network: NET, path: '../../evil.md', title: '越界' })
