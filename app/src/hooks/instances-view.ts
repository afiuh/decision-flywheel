/**
 * 前端 hook：实例列表（展现型）——只做「实时读数据表」。
 *
 * 数据源：实例注册表文件（app/instances/registry.json）。
 * - 快照：每次连接/请求都读文件（拿最新的）；
 * - 实时：调用方（launcher）轮询文件，内容变了就广播 set 帧——前端不用轮询。
 *
 * 不做传输、不碰前端；只读文件、出条目。
 */

import { loadRegistry } from '../instance-registry.ts'

/** 读注册表，返回实例条目（快照用；每次调用读最新文件）。 */
export function readInstances(file: string): unknown[] {
  return [...loadRegistry({ file }).instances]
}

/** 内容指纹：用于「变了就推」的判断（只比内容，不比时间戳）。 */
export function instancesFingerprint(items: readonly unknown[]): string {
  return JSON.stringify(items)
}
