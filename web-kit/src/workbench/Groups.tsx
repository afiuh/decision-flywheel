import type { Group } from '../types'

/** D：分组 tabs。 */
export function Groups({ groups, active, onSelect }: { groups: readonly Group[]; active: string; onSelect: (id: string) => void }) {
  return (
    <div className="wb-groups">
      {groups.map(group => (
        <button key={group.id} className={group.id === active ? 'active' : ''} onClick={() => onSelect(group.id)}>{group.label}</button>
      ))}
    </div>
  )
}