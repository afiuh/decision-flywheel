/**
 * 统一入口：依次跑工具集与提示词生成器。
 *
 * 生成器之间不互相调用，串接靠「都往同一份契约的正确位置写」；这里只按顺序起子进程。
 * 保护：实例目录互斥锁（同一实例同一时刻只允许一个生成器写）+ 母体版本快照（升级后旧实例冻结）。
 * 用法：node app/gen/all.ts <实例目录> [网络名] [--force]
 *   - 带网络名：index 用 index-network（岗位实例）
 *   - 不带网络名：index 用 index-segment（公库索引，元智能体）
 *   - --force：母体升级后仍要重生成已冻结的实例
 */

import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withInstanceLock } from './lock.ts'
import { snapshotDrift, writeSnapshot } from './snapshot.ts'

/** app/gen 目录：子生成器按它的绝对路径起，避免依赖调用的 cwd。 */
const GEN_DIR = fileURLToPath(new URL('.', import.meta.url))

const dir = process.argv[2]
const network = process.argv[3] === undefined || process.argv[3].startsWith('--') ? undefined : process.argv[3]
const force = process.argv.includes('--force')
if (dir === undefined) throw new Error('用法：node app/gen/all.ts <实例目录> [网络名] [--force]')

await withInstanceLock(dir, async () => {
  // 母体升级保护：已有快照且文件哈希变了，说明这个实例是用旧版生成器造的
  if (!force) {
    const drift = snapshotDrift(dir)
    if (drift.length > 0) {
      throw new Error(`母体已升级（${drift.join(', ')}），实例 ${dir} 已冻结；确认要重生成请加 --force`)
    }
  }

  const scripts = ['order.ts', 'state.ts', 'unlock.ts', 'general-read.ts', 'general-write.ts', 'compress.ts', 'git.ts', 'delete.ts', 'renderer.ts', 'network-read.ts', 'network-write.ts', 'automation.ts', 'identity.ts', 'notes.ts']
  for (const script of scripts) {
    execFileSync('node', [join(GEN_DIR, script), dir], { stdio: 'inherit' })
  }
  execFileSync('node', network === undefined
    ? [join(GEN_DIR, 'index-segment.ts'), dir]
    : [join(GEN_DIR, 'index-network.ts'), dir, network], { stdio: 'inherit' })

  writeSnapshot(dir)
  console.log(`snapshot: 已记录母体版本（${dir}/generator-snapshot.json）`)
})
