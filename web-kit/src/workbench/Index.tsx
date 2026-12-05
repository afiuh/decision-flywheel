import type { Item } from '../types'
import { Grip } from './Grip'

/** C：索引列表（可选拖拽 + 并行打开 + 右侧拉宽）。 */
export function Index({ title, items, active, onSelect, onOpen, dragHandlers, onResize, width }: {
  title: string
  items: readonly Item[]
  active: string
  onSelect: (id: string) => void
  onOpen: (item: Item) => void
  dragHandlers: (id: string) => object
  onResize: (event: React.PointerEvent) => void
  width: number
}) {
  return (
    <aside className="wb-side" style={{ width }}>
      <div className="wb-side-title">{title}</div>
      {items.map(item => (
        <div
          key={item.id}
          className={`wb-item ${item.id === active ? 'active' : ''}`}
          onClick={() => onSelect(item.id)}
          {...dragHandlers(item.id)}
        >
          <span>{item.label}</span>
          <button className="wb-open" title="并行打开" onClick={event => { event.stopPropagation(); onOpen(item) }}>→</button>
        </div>
      ))}
      <Grip kind="h" onPointerDown={onResize} />
    </aside>
  )
}
