/**
 * 生成器版本快照：记录「这次实例是用哪个版本的生成器/实现生成的」。
 *
 * 目的不是复制代码，而是给每个实例锁定生成时的母体版本：
 * - 母体（app/gen + app/src 的关键文件）升级后，旧实例的数据仍可对账自己是从哪版来的；
 * - 重新生成已有实例时，哈希不一致就拒绝（除非 --force），防止母体升级悄悄改掉旧实例。
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 项目根（app/gen/..）。 */
export const PROJECT_ROOT = fileURLToPath(new URL('../..', import.meta.url))

/** 参与快照的文件（生成器 + 它们依赖的素体实现）。 */
const TRACKED = [
  'app/gen/all.ts', 'app/gen/store.ts', 'app/gen/order.ts', 'app/gen/state.ts', 'app/gen/unlock.ts',
  'app/gen/general.ts', 'app/gen/network-read.ts', 'app/gen/network-write.ts',
  'app/gen/automation.ts',
  'app/gen/identity.ts', 'app/gen/notes.ts', 'app/gen/index-segment.ts', 'app/gen/index-network.ts',
  'app/src/impls.ts', 'app/src/load.ts', 'app/src/unlock-rules.ts', 'app/src/unlock.ts',
  'app/src/journal.ts', 'app/src/reader.ts', 'app/src/toolset.ts', 'app/src/generator.ts',
  'app/src/autopilot.ts',
]

/** 一个实例的生成器版本快照。 */
export interface GeneratorSnapshot {
  generatedAt: string
  files: Record<string, string>
}

const SNAPSHOT_FILE = 'generator-snapshot.json'

/** 计算当前母体的文件哈希表。 */
export function currentHashes(): Record<string, string> {
  const files: Record<string, string> = {}
  for (const rel of TRACKED) {
    const path = join(PROJECT_ROOT, rel)
    if (!existsSync(path)) continue
    files[rel] = createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 16)
  }
  return files
}

/** 写快照到实例目录。 */
export function writeSnapshot(dir: string): GeneratorSnapshot {
  const snapshot: GeneratorSnapshot = { generatedAt: new Date().toISOString(), files: currentHashes() }
  writeFileSync(join(dir, SNAPSHOT_FILE), `${JSON.stringify(snapshot, null, 2)}\n`)
  return snapshot
}

/** 读实例目录的快照；不存在返回 undefined。 */
export function readSnapshot(dir: string): GeneratorSnapshot | undefined {
  const path = join(dir, SNAPSHOT_FILE)
  if (!existsSync(path)) return undefined
  return JSON.parse(readFileSync(path, 'utf8')) as GeneratorSnapshot
}

/** 快照与当前母体是否有差异；返回差异文件列表（空 = 一致）。 */
export function snapshotDrift(dir: string): string[] {
  const snapshot = readSnapshot(dir)
  if (snapshot === undefined) return []
  const now = currentHashes()
  const drift: string[] = []
  for (const [rel, hash] of Object.entries(snapshot.files)) {
    if (now[rel] !== hash) drift.push(rel)
  }
  return drift
}
