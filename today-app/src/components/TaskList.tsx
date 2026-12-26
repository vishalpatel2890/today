import { useMemo } from 'react'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import type { Task, TaskNotes } from '../types'
import { compareTasks } from '../lib/reorder'
import { TaskCard } from './TaskCard'

interface TaskListProps {
  /** Identifies the list for drag and drop; must be unique on screen */
  listId: string
  tasks: Task[]
  categories: string[]
  newTaskIds?: Set<string>
  /** Turn dragging off, e.g. while the list is collapsed */
  isDragDisabled?: boolean
  /** Short label shown on each card, e.g. its date */
  getBadge?: (task: Task) => string
  onComplete: (id: string) => void
  onDelete: (id: string) => void
  onUpdate: (id: string, text: string, deferredTo: string | null, category: string | null) => void
  onCreateCategory: (name: string) => void
  onNotesUpdate?: (id: string, notes: TaskNotes | null) => void
}

/**
 * Sortable list of task cards. Drops are handled by TaskDndProvider.
 */
export const TaskList = ({
  listId,
  tasks,
  categories,
  newTaskIds,
  isDragDisabled = false,
  getBadge,
  ...actions
}: TaskListProps) => {
  const sortedTasks = useMemo(() => [...tasks].sort(compareTasks), [tasks])
  const ids = useMemo(() => sortedTasks.map(task => task.id), [sortedTasks])

  return (
    <SortableContext id={listId} items={ids} strategy={verticalListSortingStrategy}>
      <ul className="flex flex-col">
        {sortedTasks.map(task => (
          <TaskCard
            key={task.id}
            task={task}
            list={sortedTasks}
            listId={listId}
            categories={categories}
            badge={getBadge?.(task)}
            isNew={newTaskIds?.has(task.id)}
            isDragDisabled={isDragDisabled}
            {...actions}
          />
        ))}
      </ul>
    </SortableContext>
  )
}
