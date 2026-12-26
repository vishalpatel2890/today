import { useDndContext, useDroppable } from '@dnd-kit/core'
import ChevronRight from 'lucide-react/dist/esm/icons/chevron-right'
import { useId } from 'react'
import { format, isValid, parseISO } from 'date-fns'
import type { Task, TaskNotes } from '../types'
import { TaskList } from './TaskList'
import type { DropTargetData, TaskDragData } from './TaskDndProvider'

interface CategorySectionProps {
  /** Name shown in the header */
  label: string
  /** Stored category; null for uncategorized tasks */
  category: string | null
  tasks: Task[]
  isExpanded: boolean
  onToggle: () => void
  onComplete: (id: string) => void
  onDelete: (id: string) => void
  onUpdate: (id: string, text: string, deferredTo: string | null, category: string | null) => void
  categories: string[]
  onCreateCategory: (name: string) => void
  onNotesUpdate?: (id: string, notes: TaskNotes | null) => void
}

/**
 * Format deferred date for display in Deferred view
 * AC-3.5.5: Show "Jan 15" format or "Someday" for null dates
 */
const formatDeferredDate = (deferredTo: string | null): string => {
  if (!deferredTo) return 'Someday'
  const date = parseISO(deferredTo)
  return isValid(date) ? format(date, 'MMM d') : 'Someday'
}

const getDateBadge = (task: Task) => formatDeferredDate(task.deferredTo)

/**
 * CategorySection - Collapsible category with header and task list
 * AC-3.5.2: Displays chevron, category name, and task count
 * AC-3.5.3: Click header to toggle expand/collapse
 */
export const CategorySection = ({
  label,
  category,
  tasks,
  isExpanded,
  onToggle,
  onComplete,
  onDelete,
  onUpdate,
  categories,
  onCreateCategory,
  onNotesUpdate,
}: CategorySectionProps) => {
  const listId = `category-${category ?? ''}`
  const contentId = useId()
  const { active } = useDndContext()
  const { setNodeRef, isOver } = useDroppable({
    id: `drop-${listId}`,
    data: { type: 'category', category, listId, label } satisfies DropTargetData,
  })
  const draggedFrom = (active?.data.current as TaskDragData | undefined)?.listId
  const isDropTarget = isOver && draggedFrom !== listId

  return (
    <div
      ref={setNodeRef}
      className={`mb-2 rounded-lg transition-shadow ${isDropTarget ? 'bg-surface-muted ring-2 ring-primary' : ''}`}
    >
      {/* Category Header - AC-3.5.2 */}
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-3 transition-colors hover:bg-surface-muted"
        aria-expanded={isExpanded}
        aria-controls={contentId}
      >
        <ChevronRight
          className={`h-4 w-4 text-muted-foreground transition-transform duration-200 ${isExpanded ? 'rotate-90' : ''}`}
          strokeWidth={2}
        />
        <span className="font-medium text-foreground">{label}</span>
        <span className="text-sm text-muted-foreground">({tasks.length})</span>
      </button>

      {/* Collapsible Content - AC-3.5.3 */}
      <div
        id={contentId}
        className="grid transition-[grid-template-rows] duration-200 ease-out"
        style={{ gridTemplateRows: isExpanded ? '1fr' : '0fr' }}
      >
        {/* inert: collapsed tasks must not be reachable with the keyboard */}
        <div className="overflow-hidden" inert={!isExpanded}>
          <div className="px-1 pt-2 sm:pl-6">
            {/* Task list with date badges - AC-3.5.5 */}
            <TaskList
              listId={listId}
              tasks={tasks}
              categories={categories}
              isDragDisabled={!isExpanded}
              getBadge={getDateBadge}
              onComplete={onComplete}
              onDelete={onDelete}
              onUpdate={onUpdate}
              onCreateCategory={onCreateCategory}
              onNotesUpdate={onNotesUpdate}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
