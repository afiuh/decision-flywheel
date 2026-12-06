/**
 * 实例迭代重建（后端）：重生成 → 重启 → 新前缀生效。
 *
 * 冷路径（先落地）：实例的 profile / 网络 / 生成器输入变了 → 跑生成器链（--force 绕过母体冻结）
 * → 停掉旧进程（注册表 running）→ 重新 spawn（新端口、新前缀装配）。
 *
 * 热路径（02 §七 的自动整体替换）留作加分项：进程内检测前缀变化 + 替换上下文 + 冷启动。
 *
 * 纯后端：不碰前端；前端从注册表读新端口。
 */

import { execFileSync } from 'node:child_process'
import { basename, join } from 'node:path'
import { unregisterInstance, type InstanceEntry } from './instance-registry.ts'
import { launchInstance } from './instance-launcher.ts'

export interface RebuildOptions {
  /** 实例目录。 */
  dir: string
  /** app 根目录。 */
  appDir: string
  /** 岗位实例的网络名（元智能体不传）。 */
  network?: string
  /** 等待旧进程退出的上限（默认 10s）。 */
  stopTimeoutMs?: number
  log?: (line: string) => void
}

export interface RebuildResult {
  name: string
  port: number
  pid: number
  /** 生成器输出行（便于核对新前缀段）。 */
  generated: string[]
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

function registryFile(appDir: string): string {
  return join(appDir, 'instances', 'registry.json')
}

/** 停掉注册表里该实例的旧进程（SIGTERM），等它退出或超时。 */
async function stopInstance(entry: InstanceEntry | undefined, timeoutMs: number, log: (line: string) => void): Promise<void> {
  if (entry === undefined || entry.status !== 'running' || entry.pid === undefined) return
  try {
    process.kill(entry.pid, 'SIGTERM')
    log(`已请求停止旧实例 ${entry.name}（pid ${String(entry.pid)}）`)
  } catch {
    log(`旧实例 ${entry.name} 已不在（pid ${String(entry.pid)}）`)
    return
  }
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    try {
      process.kill(entry.pid, 0)
    } catch {
      log(`旧实例已退出（pid ${String(entry.pid)}）`)
      return
    }
    await sleep(200)
  }
  log(`旧实例未在 ${String(timeoutMs)}ms 内退出，继续（端口可能冲突）`)
}

export async function rebuildInstance(options: RebuildOptions): Promise<RebuildResult> {
  const log = options.log ?? ((line: string) => console.log(`[aih][rebuild] ${line}`))
  const name = basename(options.dir)
  const file = registryFile(options.appDir)

  // 1) 停旧进程（只处理 running 且有 pid 的）
  const entry = (await import('./instance-registry.ts')).findInstance({ file }, options.dir)
  await stopInstance(entry, options.stopTimeoutMs ?? 10_000, log)
  unregisterInstance({ file }, options.dir)

  // 2) 重生成（--force：允许母体升级后重建；生成器自带锁与快照保护）
  const generated: string[] = []
  const args = [join(options.appDir, 'gen', 'all.ts'), options.dir]
  if (options.network !== undefined) args.push(options.network)
  args.push('--force')
  try {
    const output = execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', ...args], { encoding: 'utf8' })
    generated.push(...output.split('\n').filter(line => line.trim() !== ''))
    log(`已重生成 ${name}（${String(generated.length)} 行输出）`)
  } catch (error) {
    const message = String((error as Error)?.message ?? error)
    throw new Error(`重生成失败：${message}（实例 ${name} 保持旧进程状态，可手动重试）`)
  }

  // 3) 重新启动（新端口、新前缀装配）
  const launched = await launchInstance({ dir: options.dir, appDir: options.appDir })
  return { name: launched.name, port: launched.port, pid: launched.pid, generated }
}
