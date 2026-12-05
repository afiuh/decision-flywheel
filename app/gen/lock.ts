/**
 * 实例目录互斥锁：同一实例同一时刻只允许一个生成器在写。
 *
 * 锁文件放在实例目录内（`.gen.lock`），用 O_EXCL 创建：并发第二个进程直接失败。
 * 进程崩溃会留下陈旧锁——错误信息里给出锁路径，人工确认后删除即可。
 */

import { closeSync, openSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export async function withInstanceLock<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const lockPath = join(dir, '.gen.lock')
  let fd: number
  try {
    fd = openSync(lockPath, 'wx')
  } catch {
    throw new Error(`实例目录正被另一个生成器写（锁：${lockPath}）；等它结束，或确认无进程后删除该锁`)
  }
  try {
    writeFileSync(fd, `${JSON.stringify({ pid: process.pid, at: new Date().toISOString() })}\n`)
    return await fn()
  } finally {
    closeSync(fd)
    try {
      unlinkSync(lockPath)
    } catch {
      // 已被清理
    }
  }
}
