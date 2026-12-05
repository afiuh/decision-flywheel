import type { ReactNode } from 'react'

/** 一个分类（D 区的 tab）。 */
export interface Group {
  readonly id: string
  readonly label: string
}

/** 分类下的一个条目（C 区的项）。 */
export interface Item {
  readonly id: string
  readonly label: string
}

/** 并行区（E）里的一个面板。 */
export interface Panel {
  readonly id: string
  readonly item: Item
}

/** 框架契约：只负责布局/拖拽，内容由调用方提供。 */
export interface WorkbenchProps {
  /** D：分组。 */
  readonly groups: readonly Group[]
  /** C：某分组下的条目。 */
  readonly itemsOf: (group: Group) => readonly Item[]
  /** A：内容渲染。 */
  readonly renderContent: (item: Item) => ReactNode
  /** B：操作渲染。 */
  readonly renderActions?: (item: Item) => ReactNode
  /** E：并行面板渲染（默认同 A）。 */
  readonly renderPanel?: (item: Item) => ReactNode
  /** 主题（默认 light）。 */
  readonly theme?: 'light' | 'dark'
  /** 顶栏右侧的全局状态位（应用自填）。 */
  readonly status?: ReactNode
}

/**
 * 框架交出去的状态快照（存哪、存什么由应用决定）。
 * 只列已接线的字段；尺寸/折叠等接线后再加，避免类型先行。
 */
export interface WorkbenchState {
  readonly activeGroup: string
  readonly activeItem: string
  readonly parallel: readonly Panel[]
  readonly theme: 'light' | 'dark'
}
