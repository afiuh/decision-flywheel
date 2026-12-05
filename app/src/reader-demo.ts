/**
 * 读法规则验证脚本（离线）。
 *
 * 复用加载器的三条规则，验证：
 * 1. 新会话先读子节点 → 「必须先读根节点」；
 * 2. 读根后跳读第 2 层 → 「层级跳跃」；
 * 3. 读根后读第 1 层 → 通过；
 * 4. read_group 根（无父）→ [根, 第一个子] + 其余子节点只列名；
 * 5. read_group 子节点（有父）→ [父, 当前]。
 */

import { IMPLS } from './impls.ts'

const call = async (sessionId: string, name: string, args: unknown): Promise<void> => {
  console.log(`\n==== [${sessionId}] ${name} ${JSON.stringify(args)}`)
  try {
    const text = await IMPLS[name].run(args, { step: 0, sessionId })
    console.log(text.length > 320 ? `${text.slice(0, 320)}\n…（共 ${text.length} 字符）` : text)
  } catch (error) {
    console.log('Error:', (error as Error).message)
  }
}

const THEORY = '决策网络理论'
const ROOT = '决策网络理论.md'
const L1 = '决策网络理论-子节点/决策网络使用规范.md'
const L2 = '决策网络理论-子节点/决策网络使用规范-子节点/定根.md'

// 1. 新会话直接读子节点
await call('fresh', 'node_read', { network: THEORY, path: L1 })

// 2. 读根后跳读第 2 层
await call('jump', 'node_read', { network: THEORY, path: ROOT })
await call('jump', 'node_read', { network: THEORY, path: L2 })

// 3. 读根后读第 1 层
await call('ok', 'node_read', { network: THEORY, path: ROOT })
await call('ok', 'node_read', { network: THEORY, path: L1 })

// 4. 一次一组：根（无父）
await call('group-root', 'read_group', { network: THEORY, path: ROOT })

// 5. 一次一组：子节点（有父）——同一会话先读根
await call('group-child', 'node_read', { network: THEORY, path: ROOT })
await call('group-child', 'read_group', { network: THEORY, path: L1 })
