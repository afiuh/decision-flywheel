/**
 * 实例管理器：注册表 + 端口 + 健康校正的唯一入口。
 *
 * 设计（2026-12-06 整理）：
 * - **端口是实例的固定属性**：注册表已有该实例的端口就沿用（重启不漂移）；新实例由 allocatePort 首次分配后固化；
 * - **健康校正（reconcile）**：启动时把「pid 已死」的 running 记录标 offline——不再需要手工校正注册表；
 * - **统一收口**：launcher / create_instance / instance_rebuild 都走 register/unregister/resolvePort，不再各自拼规则。
 */

import { existsSync } from 'node:fs'
import {
  allocatePort,
  defaultRegistryFile,
  findInstance,
  listInstances,
  registerInstance,
  saveRegistry,
  unregisterInstance,
  type InstanceEntry,
} from './instance-registry.ts'

export interface InstanceManager {
  /** 注册表文件路径。 */
  file: string
  /** 当前实例列表（读注册表，实时）。 */
  list(): InstanceEntry[]
  /** 按实例名找记录。 */
  find(name: string): InstanceEntry | undefined
  /** 解析实例端口：显式覆盖（未被其他 running 实例占用时）> 注册表既有（按目录）> 新分配。 */
  resolvePort(name: string, dir: string, explicit?: number): number
  /**
   * 健康校正：running 但 pid 已不存在的记录 → offline；目录已不存在的记录（目录改名/删除）→ 移除。
   * 返回被校正与被移除的实例名。
   */
  reconcile(): { corrected: string[]; removed: string[] }
  /** 登记（同名替换）。 */
  register(entry: { name: string; dir: string; port: number; pid: number }): void
  /** 标记下线。 */
  unregister(name: string): void
}

export function createInstanceManager(appDir: string): InstanceManager {
  const file = defaultRegistryFile(appDir)

  return {
    file,
    list: () => [...listInstances({ file })],
    find: (name) => findInstance({ file }, name),
    resolvePort(name: string, dir: string, explicit?: number): number {
      const entries = listInstances({ file })
      if (explicit !== undefined && Number.isFinite(explicit) && explicit > 0) {
        const taken = entries.find(entry => entry.status === 'running' && entry.port === explicit && entry.dir !== dir)
        if (taken === undefined) return explicit
      }
      // 既有记录（按目录）：端口固定沿用（重启不漂移）；被其他 running 实例占用则自分配
      const existing = entries.find(entry => entry.dir === dir)
      if (existing !== undefined) {
        const conflict = entries.some(entry => entry.status === 'running' && entry.port === existing.port && entry.dir !== dir)
        return conflict ? allocatePort({ file }) : existing.port
      }
      // 新实例：首次分配后固化
      return allocatePort({ file })
    },
    reconcile(): { corrected: string[]; removed: string[] } {
      const entries = listInstances({ file })
      // 目录已不存在（改名/删除）→ 移除记录；目录还在但 pid 已死 → offline
      const removed = entries.filter(entry => !existsSync(entry.dir)).map(entry => entry.name)
      const alive = entries.filter(entry => existsSync(entry.dir))
      const corrected = alive
        .filter(entry => entry.status === 'running' && entry.pid !== undefined && !existsSync(`/proc/${String(entry.pid)}`))
        .map(entry => entry.name)
      const instances = alive.map(entry => (corrected.includes(entry.name) ? { ...entry, status: 'offline' as const } : entry))
      if (corrected.length > 0 || removed.length > 0) {
        saveRegistry({ file }, { version: 1, instances })
      }
      return { corrected, removed }
    },
    register(entry): void {
      registerInstance({ file }, entry)
    },
    unregister(name): void {
      unregisterInstance({ file }, name)
    },
  }
}
