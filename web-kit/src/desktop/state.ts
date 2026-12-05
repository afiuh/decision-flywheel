/**
 * 桌面状态：主空间（workspace）持有自己的平铺树；窗口是视图实例。
 * 空主空间自动回收（Hyprland 行为）；窗口可平铺、可浮动、可跨空间搬。
 */

import { insertAtFocus, pathOf, removeWindow, setRatio, windowsOf, nodeAt } from './layout.ts'
import type { PaneNode, Rect, SplitDir } from './layout.ts'

export type WindowKind = 'chat' | 'network' | 'flow' | 'verify' | 'diff' | 'doc'

/**
 * 窗口内容来源：容器按 source 决定怎么装。
 * - blank：空窗口（框架占位）
 * - iframe：直接复用任意网页/应用（零适配；跨源只能原样）
 * - component：复用本地组件，在 hosts 注册表里注册一个名字即可
 */
export type WindowSource =
  | { readonly kind: 'blank' }
  | { readonly kind: 'iframe'; readonly src: string; readonly injectCss?: string }
  | { readonly kind: 'component'; readonly name: string }

export interface WindowState {
  readonly id: string
  readonly kind: WindowKind
  readonly title: string
  /** 窗口类型（WINDOW_TYPES 的 id）；缺省回退到 kind */
  readonly typeId?: string
  readonly source?: WindowSource
  /** 绑定的索引节点 id（同一节点不重复开窗） */
  readonly bound?: string
  /** 对话窗口绑定的会话 id */
  readonly sessionId?: string
  /** 对话窗口绑定的实例基址（如 http://127.0.0.1:7350） */
  readonly instance?: string
  /** 浮动窗口的矩形（不参与平铺树） */
  readonly floating?: { x: number; y: number; w: number; h: number }
  /** 浮动窗口归属的主空间 */
  readonly workspace?: number
  readonly fullscreen?: boolean
}

export interface WorkspaceState {
  readonly id: number
  readonly tree: PaneNode | null
}

export interface DesktopState {
  readonly windows: readonly WindowState[]
  readonly workspaces: readonly WorkspaceState[]
  readonly active: number
  readonly focus: string | null
  readonly seq: number
}

export type DesktopAction =
  | { type: 'open'; kind: WindowKind; title: string; dir?: SplitDir; typeId?: string; source?: WindowSource; bound?: string; sessionId?: string; instance?: string }
  | { type: 'bindSession'; id: string; sessionId: string; instance: string }
  | { type: 'setTitle'; id: string; title: string }
  | { type: 'close'; id: string }
  | { type: 'focus'; id: string | null }
  | { type: 'switch'; id: number }
  | { type: 'cycle'; step: 1 | -1 }
  | { type: 'moveWindowTo'; id: string; workspace: number }
  | { type: 'toggleFloat'; id: string }
  | { type: 'toggleFullscreen'; id: string }
  | { type: 'setFloat'; id: string; floating: { x: number; y: number; w: number; h: number } }
  | { type: 'setRatio'; workspace: number; path: readonly number[]; ratio: number }

export function findWorkspace(state: DesktopState, id: number): WorkspaceState | undefined {
  return state.workspaces.find(ws => ws.id === id)
}

/** 主空间里的窗口（平铺 + 浮动）。 */
export function windowCount(state: DesktopState, workspace: number): number {
  const ws = findWorkspace(state, workspace)
  const tiled = ws === undefined ? 0 : windowsOf(ws.tree).length
  const floating = state.windows.filter(w => w.floating !== undefined && w.workspace === workspace).length
  return tiled + floating
}

/** 主空间里第一个可聚焦窗口（回收后重建焦点用）。 */
export function firstFocus(state: DesktopState, workspace: number): string | null {
  const ws = findWorkspace(state, workspace)
  const tiled = ws === undefined ? [] : windowsOf(ws.tree)
  if (tiled.length > 0) return tiled[0]
  const floating = state.windows.find(w => w.floating !== undefined && w.workspace === workspace)
  return floating?.id ?? null
}

/** 打开窗口：插在焦点处二分；dir 由调用方按主区/焦点窗口宽高决定（默认宽>=高则左右分）。 */
function open(state: DesktopState, kind: WindowKind, title: string, dir: SplitDir, typeId?: string, source?: WindowSource, bound?: string, sessionId?: string, instance?: string): DesktopState {
  const id = `w${state.seq + 1}`
  const win: WindowState = { id, kind, title, ...(typeId === undefined ? {} : { typeId }), ...(source === undefined ? {} : { source }), ...(bound === undefined ? {} : { bound }), ...(sessionId === undefined ? {} : { sessionId }), ...(instance === undefined ? {} : { instance }) }
  const ws = findWorkspace(state, state.active)
  if (ws === undefined) return state
  const tree = insertAtFocus(ws.tree, state.focus, id, dir)
  return settle({
    ...state,
    windows: [...state.windows, win],
    seq: state.seq + 1,
    focus: id,
    workspaces: state.workspaces.map(w => (w.id === ws.id ? { ...w, tree } : w)),
  })
}

function close(state: DesktopState, id: string): DesktopState {
  const win = state.windows.find(w => w.id === id)
  if (win === undefined) return state
  const owner = state.workspaces.find(ws => windowsOf(ws.tree).includes(id))
  const next: DesktopState = {
    ...state,
    windows: state.windows.filter(w => w.id !== id),
    workspaces: owner === undefined ? state.workspaces : state.workspaces.map(ws => (ws.id === owner.id ? { ...ws, tree: removeWindow(ws.tree, id) } : ws)),
    focus: state.focus === id ? null : state.focus,
  }
  return settle(next)
}

/** 空主空间回收：离开后删掉没有窗口的空间；当前激活的空空间保留（Hyprland 里空空间可停）。 */
function settle(state: DesktopState): DesktopState {
  const alive = state.workspaces.filter(ws => windowCount(state, ws.id) > 0 || ws.id === state.active)
  if (alive.length === 0) return { ...state, workspaces: [{ id: 1, tree: null }], active: 1, focus: null }
  const active = alive.some(ws => ws.id === state.active) ? state.active : Math.min(...alive.map(ws => ws.id))
  const focus = state.focus !== null && windowCount(state, active) > 0 && belongsTo(state, state.focus, active) ? state.focus : firstFocus(state, active)
  return { ...state, workspaces: alive, active, focus }
}

function belongsTo(state: DesktopState, id: string, workspace: number): boolean {
  const win = state.windows.find(w => w.id === id)
  if (win === undefined) return false
  if (win.floating !== undefined) return win.workspace === workspace
  return windowsOf(findWorkspace(state, workspace)?.tree ?? null).includes(id)
}

function switchTo(state: DesktopState, id: number): DesktopState {
  if (!state.workspaces.some(ws => ws.id === id)) {
    // 目标空间还不存在：空空间已被回收，切换即「新建一个空空间并激活」
    return settle({ ...state, workspaces: [...state.workspaces, { id, tree: null }].sort((a, b) => a.id - b.id), active: id, focus: null })
  }
  const focus = belongsTo(state, state.focus ?? '', id) ? state.focus : firstFocus(state, id)
  return settle({ ...state, active: id, focus })
}

function cycle(state: DesktopState, step: 1 | -1): DesktopState {
  const ids = [...state.workspaces.map(ws => ws.id), ...(state.workspaces.some(ws => ws.id === state.active) ? [] : [state.active])].sort((a, b) => a - b)
  const index = ids.indexOf(state.active)
  return switchTo(state, ids[(index + step + ids.length) % ids.length])
}

function moveWindowTo(state: DesktopState, id: string, workspace: number): DesktopState {
  const win = state.windows.find(w => w.id === id)
  if (win === undefined) return state
  const from = state.workspaces.find(ws => windowsOf(ws.tree).includes(id))
  const isFloating = win.floating !== undefined
  if (!isFloating && from === undefined) return state
  if ((from?.id ?? win.workspace) === workspace) return state
  const target = findWorkspace(state, workspace)
  const targetTree = isFloating ? (target?.tree ?? null) : insertAtFocus(target?.tree ?? null, null, id, 'h')
  const workspaces = state.workspaces
    .map(ws => (ws.id === from?.id ? { ...ws, tree: removeWindow(ws.tree, id) } : ws))
    .map(ws => (ws.id === workspace ? { ...ws, tree: targetTree } : ws))
  const withTarget = workspaces.some(ws => ws.id === workspace) ? workspaces : [...workspaces, { id: workspace, tree: targetTree }]
  const windows = state.windows.map(w => (w.id === id ? { ...w, workspace } : w))
  const moved = settle({ ...state, windows, workspaces: withTarget, focus: null })
  return { ...moved, active: workspace, focus: id }
}

function toggleFloat(state: DesktopState, id: string): DesktopState {
  const win = state.windows.find(w => w.id === id)
  if (win === undefined) return state
  const owner = state.workspaces.find(ws => windowsOf(ws.tree).includes(id))
  if (win.floating === undefined) {
    const floating = { x: 120, y: 90, w: 560, h: 380 }
    const windows = state.windows.map(w => (w.id === id ? { ...w, floating, workspace: owner?.id ?? state.active } : w))
    const workspaces = owner === undefined ? state.workspaces : state.workspaces.map(ws => (ws.id === owner.id ? { ...ws, tree: removeWindow(ws.tree, id) } : ws))
    return settle({ ...state, windows, workspaces, focus: id })
  }
  const windows = state.windows.map(w => (w.id === id ? { ...w, floating: undefined, workspace: undefined } : w))
  const ws = win.workspace ?? state.active
  const workspaces = state.workspaces.map(w => (w.id === ws ? { ...w, tree: insertAtFocus(w.tree, null, id, 'h') } : w))
  return settle({ ...state, windows, workspaces, active: ws, focus: id })
}

export function reduce(state: DesktopState, action: DesktopAction): DesktopState {
  switch (action.type) {
    case 'setTitle':
      return state.windows.some(win => win.id === action.id && win.title !== action.title)
        ? { ...state, windows: state.windows.map(win => (win.id === action.id ? { ...win, title: action.title } : win)) }
        : state
    case 'bindSession':
      return {
        ...state,
        windows: state.windows.map(win => (win.id === action.id ? { ...win, sessionId: action.sessionId, instance: action.instance } : win)),
      }
    case 'open':
      return open(state, action.kind, action.title, action.dir ?? 'h', action.typeId, action.source, action.bound, action.sessionId, action.instance)
    case 'close':
      return close(state, action.id)
    case 'focus':
      return { ...state, focus: action.id }
    case 'switch':
      return switchTo(state, action.id)
    case 'cycle':
      return cycle(state, action.step)
    case 'moveWindowTo':
      return moveWindowTo(state, action.id, action.workspace)
    case 'toggleFloat':
      return toggleFloat(state, action.id)
    case 'toggleFullscreen':
      return settle({ ...state, windows: state.windows.map(w => (w.id === action.id ? { ...w, fullscreen: w.fullscreen !== true } : w)) })
    case 'setFloat':
      return { ...state, windows: state.windows.map(w => (w.id === action.id ? { ...w, floating: action.floating } : w)) }
    case 'setRatio': {
      const ws = findWorkspace(state, action.workspace)
      if (ws === undefined || ws.tree === null) return state
      if (nodeAt(ws.tree, action.path).kind !== 'split') return state
      const tree = setRatio(ws.tree, action.path, action.ratio)
      return { ...state, workspaces: state.workspaces.map(w => (w.id === ws.id ? { ...w, tree } : w)) }
    }
    default:
      return state
  }
}


/* ---------- 反序列化：逐项校验，坏数据不拖垮整个桌面 ---------- */

const KINDS: ReadonlySet<string> = new Set(['chat', 'network', 'flow', 'verify', 'diff', 'doc'])

function sanitizeSource(value: unknown): WindowState['source'] {
  if (typeof value !== 'object' || value === null) return undefined
  const source = value as { kind?: unknown; src?: unknown; name?: unknown }
  if (source.kind === 'iframe' && typeof source.src === 'string') return { kind: 'iframe', src: source.src }
  if (source.kind === 'component' && typeof source.name === 'string') return { kind: 'component', name: source.name }
  if (source.kind === 'blank') return { kind: 'blank' }
  return undefined
}

function sanitizeFloating(value: unknown): { x: number; y: number; w: number; h: number } | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const rect = value as Record<string, unknown>
  const numbers = [rect.x, rect.y, rect.w, rect.h]
  if (numbers.some(n => typeof n !== 'number' || !Number.isFinite(n))) return undefined
  const [x, y, w, h] = numbers as number[]
  return { x, y, w: Math.max(240, w), h: Math.max(160, h) }
}

function sanitizeWindow(value: unknown): WindowState | null {
  if (typeof value !== 'object' || value === null) return null
  const win = value as Record<string, unknown>
  if (typeof win.id !== 'string' || win.id === '') return null
  if (typeof win.kind !== 'string' || !KINDS.has(win.kind)) return null
  const title = typeof win.title === 'string' && win.title !== '' ? win.title : win.id
  const floating = sanitizeFloating(win.floating)
  const workspace = typeof win.workspace === 'number' && Number.isFinite(win.workspace) ? win.workspace : undefined
  const source = sanitizeSource(win.source)
  const typeId = typeof win.typeId === 'string' && win.typeId !== ''
    ? win.typeId
    : source?.kind === 'iframe' ? 'renderer'
      : source?.kind === 'component' ? source.name
        : source?.kind === 'blank' ? 'blank'
          : undefined
  return {
    id: win.id,
    kind: win.kind as WindowKind,
    title,
    ...(typeId === undefined ? {} : { typeId }),
    ...(source === undefined ? {} : { source }),
    ...(floating === undefined ? {} : { floating }),
    ...(floating === undefined || workspace === undefined ? {} : { workspace }),
    ...(win.fullscreen === true ? { fullscreen: true } : {}),
  }
}

function sanitizeTree(node: unknown, windows: ReadonlySet<string>): PaneNode | null {
  if (typeof node !== 'object' || node === null) return null
  const pane = node as Record<string, unknown>
  if (pane.kind === 'leaf') {
    return typeof pane.window === 'string' && windows.has(pane.window) ? { kind: 'leaf', window: pane.window } : null
  }
  if (pane.kind !== 'split') return null
  const dir = pane.dir === 'h' || pane.dir === 'v' ? pane.dir : null
  if (dir === null) return null
  const a = sanitizeTree(pane.a, windows)
  const b = sanitizeTree(pane.b, windows)
  const ratio = typeof pane.ratio === 'number' && Number.isFinite(pane.ratio) ? Math.min(0.85, Math.max(0.15, pane.ratio)) : 0.5
  if (a === null) return b
  if (b === null) return a
  return { kind: 'split', dir, ratio, a, b }
}

/** 反序列化：坏字段逐项剔除；整体不可用时返回 null（调用方回退默认桌面）。 */
export function normalizeDesktop(input: unknown): DesktopState | null {
  if (typeof input !== 'object' || input === null) return null
  const raw = input as Record<string, unknown>
  if (!Array.isArray(raw.windows) || !Array.isArray(raw.workspaces)) return null
  const windows = raw.windows.map(sanitizeWindow).filter((win): win is WindowState => win !== null)
  const ids = new Set(windows.map(win => win.id))
  const seen = new Set<number>()
  const workspaces: WorkspaceState[] = []
  for (const item of raw.workspaces) {
    if (typeof item !== 'object' || item === null) continue
    const ws = item as Record<string, unknown>
    if (typeof ws.id !== 'number' || !Number.isFinite(ws.id) || seen.has(ws.id)) continue
    seen.add(ws.id)
    workspaces.push({ id: ws.id, tree: sanitizeTree(ws.tree, ids) })
  }
  if (workspaces.length === 0) return null
  const active = typeof raw.active === 'number' && workspaces.some(ws => ws.id === raw.active) ? raw.active : workspaces[0].id
  const focus = typeof raw.focus === 'string' && ids.has(raw.focus) ? raw.focus : null
  const seqRaw = typeof raw.seq === 'number' && Number.isFinite(raw.seq) ? raw.seq : 0
  const seq = Math.max(seqRaw, ...windows.map(win => Number(win.id.replace(/\D/g, '')) || 0))
  // 浮动窗口必须落在存在的主空间里，否则归到当前空间
  const fixed = windows.map(win => (win.floating === undefined ? win : { ...win, workspace: workspaces.some(ws => ws.id === win.workspace) ? win.workspace : active }))
  const settled = settle({ windows: fixed, workspaces, active, focus, seq })
  const focusOk = settled.focus !== null && settled.windows.some(win => win.id === settled.focus)
  return { ...settled, focus: focusOk ? settled.focus : firstFocus(settled, settled.active) }
}

/** 空白桌面：三个测试窗口（内容留空/装载现成模块），一个主空间。 */
export function createDesktop(): DesktopState {
  return {
    windows: [
      { id: 'w1', kind: 'chat', title: '模型对话', typeId: 'chat', source: { kind: 'component', name: 'chat' }, instance: 'http://127.0.0.1:7350' },
    ],
    workspaces: [
      {
        id: 1,
        tree: { kind: 'leaf', window: 'w1' },
      },
      { id: 2, tree: null },
      { id: 3, tree: null },
    ],
    active: 1,
    focus: 'w1',
    seq: 1,
  }
}

export { pathOf, windowsOf }
export type { PaneNode, Rect }
