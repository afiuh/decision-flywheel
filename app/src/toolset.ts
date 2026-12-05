/**
 * 工具集接口（手写第一版）。
 *
 * 只承载 03 已定的两件事：
 * - 层 = 一套工具（如「通用工具层」「决策网络工具层」），一个工具只属一套；
 * - 全集注册：所有套件的工具都进模型可见的 schema，不靠切换可见性（保前缀）。
 *
 * 明确不做：解锁顺序、状态、拦截策略（下一个接口的事）。
 */

import type { Tool, ToolSchema } from './loop.ts'

export interface ToolSet {
  /** 套件名（层的名字，如 general / network） */
  name: string
  /** 这套工具，顺序即模型可见顺序 */
  tools: readonly Tool[]
}

/** 判定结果：允许 / 拒绝（拒绝必须给模型可见的理由，且理由要带下一步） */
export interface Decision {
  allow: boolean
  reason?: string
}

export type Guard = (call: { name: string; arguments: unknown }) => Decision

export class ToolSets {
  private readonly setList: readonly ToolSet[]
  private readonly owner = new Map<string, string>()
  private readonly byName = new Map<string, Tool>()

  constructor(sets: readonly ToolSet[]) {
    this.setList = sets
    for (const set of sets) {
      for (const tool of set.tools) {
        const name = tool.schema.name
        if (this.owner.has(name)) {
          throw new Error(`工具 ${name} 同时属于 ${this.owner.get(name)} 与 ${set.name}：一个工具只能属一套`)
        }
        this.owner.set(name, set.name)
        this.byName.set(name, tool)
      }
    }
  }

  /** 全集：给循环的 tools 注入面，保证 schema 稳定 */
  allTools(): Tool[] {
    return this.setList.flatMap(set => [...set.tools])
  }

  /** 全集 schema（顺序固定） */
  schemas(): ToolSchema[] {
    return this.allTools().map(tool => tool.schema)
  }

  /** 工具所属套件 */
  setOf(toolName: string): string | undefined {
    return this.owner.get(toolName)
  }

  /** 所有套件名，按声明顺序（顺序本身就是配置） */
  names(): string[] {
    return this.setList.map(set => set.name)
  }

  get(toolName: string): Tool | undefined {
    return this.byName.get(toolName)
  }
}
