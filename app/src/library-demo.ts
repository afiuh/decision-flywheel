/**
 * 公用决策库验证脚本（离线）。
 *
 * 验证 network 层工具真的读到了库里的两个网络：
 * - library_list 列出 决策网络理论 / 通用问题框架；
 * - node_read 读到一个根节点和一个子节点；
 * - 越界路径被拒。
 */

import { IMPLS } from './impls.ts'

const run = async (name: string, args: unknown): Promise<void> => {
  console.log(`\n==== ${name} ${JSON.stringify(args)}`)
  try {
    const text = await IMPLS[name].run(args, { step: 0 })
    console.log(text.length > 600 ? `${text.slice(0, 600)}\n…（共 ${text.length} 字符）` : text)
  } catch (error) {
    console.log('Error:', (error as Error).message)
  }
}

await run('library_list', {})
await run('node_read', { network: '决策网络理论', path: '决策网络理论.md' })
await run('node_read', { network: '通用问题框架', path: '通用问题框架-子节点/基本处理单元.md' })
await run('node_read', { network: '决策网络理论', path: '../../etc/passwd' })
