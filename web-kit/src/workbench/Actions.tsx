import type { ReactNode } from 'react'
import { Grip } from './Grip'

/** B：操作区（顶部可拉高）。 */
export function Actions({ children, onResize, height }: {
  children?: ReactNode
  onResize: (event: React.PointerEvent) => void
  height: number
}) {
  return (
    <footer className="wb-actions" style={{ height }}>
      <Grip kind="top" onPointerDown={onResize} />
      {children}
    </footer>
  )
}
