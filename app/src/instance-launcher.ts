/**
 * 启动实例（后端）：spawn 一个 launcher 子进程，让它自己分配端口、登记注册表。
 *
 * - 子进程独立运行（detached + unref）：元对话进程退出后实例继续活着；
 * - 等待注册表里出现「该实例 running」即视为启动成功（launcher 自己登记，避免双重身份）；
 * - 失败/超时：杀掉子进程并报错，不留半启动的进程；
 * - 日志：<实例>/logs/launcher.log（stdout/stderr 都写这里）。
 *
 * 纯后端：不碰前端；前端读注册表/端口即可。
 */

import { spawn } from 'node:child_process'
import { mkdirSync, openSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { findInstance, loadRegistry, type InstanceEntry } from './instance-registry.ts'

export interface LaunchOptions {
  /** 实例目录（绝对或相对 app 根）。 */
  dir: string
  /** app 根目录（launcher.ts 所在工程的根，如实现在 app/ 下）。 */
  appDir: string
  /** 等待登记的超时（默认 30s）。 */
  timeoutMs?: number
  /** 轮询间隔（默认 300ms）。 */
  pollMs?: number
  log?: (line: string) => void
}

export interface LaunchResult {
  name: string
  port: number
  pid: number
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

/** 从注册表里按目录找 running 实例（launcher 登记用实例名=目录名，这里按 dir 兜底匹配）。 */
function findRunningByDir(file: string, dir: string): InstanceEntry | undefined {
  const target = dir.replace(/\/+$/u, '')
  const entries = loadRegistry({ file }).instances
  return entries.find(entry => entry.status === 'running' && (entry.dir === target || entry.dir.endsWith(`/${target}`) || target.endsWith(`/${entry.dir}`)))
}

export async function launchInstance(options: LaunchOptions): Promise<LaunchResult> {
  const log = options.log ?? ((line: string) => console.log(`[aih][launch] ${line}`))
  const timeoutMs = options.timeoutMs ?? 30_000
  const pollMs = options.pollMs ?? 300
  const registryFile = join(options.appDir, 'instances', 'registry.json')
  const logFile = join(options.dir, 'logs', 'launcher.log')
  mkdirSync(dirname(logFile), { recursive: true })

  // 日志直接写文件（stdio 用 fd，不建 pipe）：父进程不持有管道，返回后不会被句柄挂住
  const logFd = openSync(logFile, 'a')
  // 不继承父实例的 AIH_HOOK_PORT：否则子进程会复用父端口（EADDRINUSE）；
  // 删掉它让子进程按注册表 allocatePort 自己分配。
  const childEnv = { ...process.env, AIH_MODE: 'live', AIH_INSTANCE_DIR: options.dir }
  delete childEnv.AIH_HOOK_PORT
  const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', join(options.appDir, 'src', 'launcher.ts')], {
    env: childEnv,
    detached: true,
    stdio: ['ignore', logFd, logFd],
  })
  child.unref()

  const startedAt = Date.now()
  try {
    while (Date.now() - startedAt < timeoutMs) {
      if (child.exitCode !== null) throw new Error(`实例进程提前退出（code ${String(child.exitCode)}），看 ${logFile}`)
      const entry = findRunningByDir(registryFile, options.dir)
      if (entry !== undefined) {
        log(`实例已启动：${entry.name} → 端口 ${String(entry.port)}（pid ${String(entry.pid ?? child.pid ?? 0)}）`)
        return { name: entry.name, port: entry.port, pid: entry.pid ?? child.pid ?? 0 }
      }
      await sleep(pollMs)
    }
    throw new Error(`等待实例登记超时（${String(timeoutMs)}ms），看 ${logFile}`)
  } catch (error) {
    try {
      child.kill('SIGTERM')
    } catch {
      // 已退出
    }
    throw error
  }
}
