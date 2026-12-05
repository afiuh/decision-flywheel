import { useEffect } from 'react'
import type { WindowState } from './state.ts'
import { resolveWindowType } from './window-types.tsx'
import type { WindowTypeHost } from './window-types.tsx'
import { registerMount } from './mounts.ts'

/**
 * 窗口生命周期：挂载时执行类型的 setup，卸载时逆序清理。
 * 依赖只有 win.id —— 标题/尺寸变化不会重建生命周期。
 */
export function useWindowLifecycle(win: WindowState): void {
  useEffect(() => {
    const manifest = resolveWindowType(win)
    if (manifest?.setup === undefined) return
    const controller = new AbortController()
    const cleanups: (() => void)[] = []
    const host: WindowTypeHost = {
      win,
      signal: controller.signal,
      effect(cleanup) {
        cleanups.push(cleanup)
      },
      mount(spec) {
        cleanups.push(registerMount(win.id, spec))
      },
    }
    const result = manifest.setup(host)
    if (typeof result === 'function') cleanups.push(result)
    return () => {
      controller.abort()
      for (const cleanup of cleanups.reverse()) {
        try {
          cleanup()
        } catch (error) {
          console.error('[lifecycle] 清理失败', error)
        }
      }
    }
  }, [win.id])
}
