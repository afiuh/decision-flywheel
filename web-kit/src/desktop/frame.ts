/**
 * 框架分割尺寸：上栏高度、左栏宽度。
 * 两条边（上栏下沿、左栏右沿）都可自由拖动，尺寸存 localStorage。
 */

import { useCallback, useEffect, useState } from 'react'
import type { CSSProperties } from 'react'

const TOP_KEY = 'desk:top-h'
const SIDE_KEY = 'desk:side-w'
const TOP_MIN = 26
const TOP_MAX = 140
const SIDE_MIN = 150
const SIDE_MAX = 460
const DEFAULT_TOP = 30
const DEFAULT_SIDE = 200

function readNumber(key: string, fallback: number): number {
  const raw = Number(localStorage.getItem(key))
  return Number.isFinite(raw) && raw > 0 ? raw : fallback
}

export interface FrameState {
  readonly topH: number
  readonly sideW: number
  readonly style: CSSProperties
  startTopDrag: (event: React.PointerEvent) => void
  startSideDrag: (event: React.PointerEvent) => void
}

export function useFrame(): FrameState {
  const [topH, setTopH] = useState(() => Math.min(TOP_MAX, Math.max(TOP_MIN, readNumber(TOP_KEY, DEFAULT_TOP))))
  const [sideW, setSideW] = useState(() => Math.min(SIDE_MAX, Math.max(SIDE_MIN, readNumber(SIDE_KEY, DEFAULT_SIDE))))

  const startTopDrag = useCallback((event: React.PointerEvent) => {
    event.preventDefault()
    const start = event.clientY
    const origin = topH
    const move = (ev: PointerEvent): void => {
      setTopH(Math.min(TOP_MAX, Math.max(TOP_MIN, origin + ev.clientY - start)))
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }, [topH])

  const startSideDrag = useCallback((event: React.PointerEvent) => {
    event.preventDefault()
    const start = event.clientX
    const origin = sideW
    const move = (ev: PointerEvent): void => {
      setSideW(Math.min(SIDE_MAX, Math.max(SIDE_MIN, origin + ev.clientX - start)))
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }, [sideW])

  // 尺寸变化即持久化（量级很小，不需要去抖）
  useEffect(() => {
    localStorage.setItem(TOP_KEY, String(topH))
    localStorage.setItem(SIDE_KEY, String(sideW))
  }, [topH, sideW])

  return {
    topH,
    sideW,
    style: { '--top-h': `${topH}px`, '--side-w': `${sideW}px` } as CSSProperties,
    startTopDrag,
    startSideDrag,
  }
}
