import { useDndContext, useDroppable } from '@dnd-kit/core'
import type { DropTargetData } from './TaskDndProvider'

export type TabId = 'today' | 'tomorrow' | 'deferred'

interface TabBarProps {
  activeTab: TabId
  /** Number of open tasks per tab */
  counts: Record<TabId, number>
  onTabChange: (tab: TabId) => void
}

const tabs: { id: TabId; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'tomorrow', label: 'Tomorrow' },
  { id: 'deferred', label: 'Deferred' },
]

interface TabProps {
  id: TabId
  label: string
  count: number
  isActive: boolean
  onSelect: () => void
}

const Tab = ({ id, label, count, isActive, onSelect }: TabProps) => {
  const { active } = useDndContext()
  const { setNodeRef, isOver } = useDroppable({
    id: `tab-${id}`,
    data: { type: 'tab', tab: id, label } satisfies DropTargetData,
    // Dropping on the current tab would do nothing
    disabled: isActive,
  })
  const isDropTarget = active !== null && !isActive

  let stateClass = 'text-muted-foreground hover:bg-surface/50'
  if (isOver) stateClass = 'scale-[1.03] bg-primary text-white shadow-lg'
  else if (isDropTarget) stateClass = 'bg-surface/60 text-foreground outline-dashed outline-1 outline-tertiary'
  else if (isActive) stateClass = 'bg-surface text-foreground shadow-sm'

  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onSelect}
      aria-current={isActive ? 'page' : undefined}
      className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-2.5 font-body text-sm font-medium transition-all duration-150 ${stateClass}`}
    >
      {label}
      {count > 0 && <span className="text-xs tabular-nums opacity-60">{count}</span>}
    </button>
  )
}

/** View switcher. While a task is being dragged, the other tabs accept it. */
export const TabBar = ({ activeTab, counts, onTabChange }: TabBarProps) => (
  // Sticky so the tabs stay reachable as drop targets in a long list
  <div className="sticky top-0 z-10 -mx-1 bg-background px-1 py-2">
    <nav className="flex gap-1 rounded-lg bg-surface-muted p-1" aria-label="Task views">
      {tabs.map(({ id, label }) => (
        <Tab
          key={id}
          id={id}
          label={label}
          count={counts[id]}
          isActive={activeTab === id}
          onSelect={() => onTabChange(id)}
        />
      ))}
    </nav>
  </div>
)
