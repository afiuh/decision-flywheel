/**
 * 实例注册表（多实例隔离的后端基础设施）。
 *
 * 一个文件（默认 `app/instances/registry.json`）记录本机启动过的实例：
 *   { version, instances: [{ name, dir, port, status, pid, startedAt }] }
 *
 * - register：launcher 启动时登记（同名替换）；
 * - unregister：退出时标记 offline（记录保留可查）；
 * - allocatePort：按「基端口 + 步长 × 序号」分配，跳过已被 running 实例占用的端口；
 * - 写入用 tmp + rename（崩溃不留半文件）；读坏文件返回空表并告警。
 *
 * 纯后端：给 launcher 与数据出口用，前端只读文件/接口，不在这里做 UI。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export interface InstanceEntry {
  readonly name: string
  readonly dir: string
  readonly port: number
  readonly status: 'running' | 'offline'
  readonly pid?: number
  readonly startedAt?: number
}

export interface InstanceRegistry {
  readonly version: 1
  readonly instances: readonly InstanceEntry[]
}

export interface RegistryOptions {
  /** 注册表文件路径。 */
  file: string
  log?: (line: string) => void
}

export function loadRegistry(options: RegistryOptions): InstanceRegistry {
  const log = options.log ?? ((line: string) => console.warn(`[aih][registry] ${line}`))
  if (!existsSync(options.file)) return { version: 1, instances: [] }
  try {
    const parsed = JSON.parse(readFileSync(options.file, 'utf8')) as Partial<InstanceRegistry>
    if (!Array.isArray(parsed.instances)) return { version: 1, instances: [] }
    return { version: 1, instances: parsed.instances.filter(entry => entry !== null && typeof entry === 'object') as InstanceEntry[] }
  } catch (error) {
    log(`注册表损坏，按空表处理：${String((error as Error)?.message ?? error)}`)
    return { version: 1, instances: [] }
  }
}

export function saveRegistry(options: RegistryOptions, registry: InstanceRegistry): void {
  mkdirSync(dirname(options.file), { recursive: true })
  const temp = `${options.file}.tmp-${String(process.pid)}-${String(Date.now())}`
  writeFileSync(temp, `${JSON.stringify(registry, null, 2)}\n`)
  renameSync(temp, options.file)
}

/** 登记实例（**按目录唯一**：同目录替换、不同目录的同名实例可共存；status 默认 running）。 */
export function registerInstance(options: RegistryOptions, entry: InstanceEntry): InstanceRegistry {
  const registry = loadRegistry(options)
  const next: InstanceEntry = { status: 'running', ...entry, startedAt: entry.startedAt ?? Date.now() }
  const instances = registry.instances.filter(existing => existing.dir !== entry.dir)
  instances.push(next)
  const updated: InstanceRegistry = { version: 1, instances }
  saveRegistry(options, updated)
  return updated
}

/** 标记实例下线（按目录匹配；记录保留，可查历史）。 */
export function unregisterInstance(options: RegistryOptions, key: string): InstanceRegistry {
  const registry = loadRegistry(options)
  const instances = registry.instances.map(entry => (
    entry.dir === key || entry.name === key ? { ...entry, status: 'offline' as const } : entry
  ))
  const updated: InstanceRegistry = { version: 1, instances }
  saveRegistry(options, updated)
  return updated
}

export function listInstances(options: RegistryOptions): readonly InstanceEntry[] {
  return loadRegistry(options).instances
}

/** 查找实例：优先按目录，其次按名字（同名实例请传目录）。 */
export function findInstance(options: RegistryOptions, key: string): InstanceEntry | undefined {
  const entries = loadRegistry(options).instances
  return entries.find(entry => entry.dir === key) ?? entries.find(entry => entry.name === key)
}

/** 分配端口：从 base 起按 step 递增，跳过 running 实例已占用的端口。 */
export function allocatePort(options: RegistryOptions, base = 7350, step = 10): number {
  const used = new Set(loadRegistry(options).instances.filter(entry => entry.status === 'running').map(entry => entry.port))
  for (let port = base; port < base + step * 100; port += step) {
    if (!used.has(port)) return port
  }
  throw new Error(`端口分配失败：${String(base)} 起没有空闲端口`)
}

/** 默认注册表路径：<app>/instances/registry.json（由调用方给 app 根）。 */
export function defaultRegistryFile(appDir: string): string {
  return join(appDir, 'instances', 'registry.json')
}
