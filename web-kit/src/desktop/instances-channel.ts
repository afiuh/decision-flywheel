/**
 * 实例通道（展现型）：实时读实例注册表。
 * 数据出口：GET /api/events?channel=instances（SSE，snapshot/set 帧；launcher 每 2s 比指纹推变化）。
 */

import { sseFeed, type Feed } from './channels.ts'

export const INSTANCES_CHANNEL = 'instances'

const OUTLET: string = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_OUTLET_URL ?? 'http://127.0.0.1:7350'

/** 注册表条目（app/instances/registry.json 的 instances[]）。 */
export interface InstanceEntry {
  readonly name: string
  readonly dir: string
  readonly port: number
  readonly pid?: number
  /** 后端写 running / offline；兼容旧值 online */
  readonly status: 'running' | 'online' | 'offline' | string
  readonly startedAt?: number
}

export const instancesFeed: Feed = sseFeed(`${OUTLET}/api/events?channel=${encodeURIComponent(INSTANCES_CHANNEL)}`)
