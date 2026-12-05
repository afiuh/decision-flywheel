import { useEffect, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'

/** localStorage 持久化的 state（JSON 失败/字段缺失时回退默认）。 */
export function usePersistedState<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [state, setState] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      if (raw === null) return initial
      const parsed = JSON.parse(raw) as unknown
      if (typeof parsed !== 'object' || parsed === null) return initial
      // 对象类型合并默认值（新增字段不丢）；数组直接使用
      return (Array.isArray(initial) ? parsed : { ...initial, ...parsed }) as T
    } catch {
      return initial
    }
  })

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(state))
    } catch {
      /* 隐私模式/配额满：忽略 */
    }
  }, [key, state])

  return [state, setState]
}