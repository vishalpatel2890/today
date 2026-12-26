import { useMemo, useState, type ReactNode } from 'react'
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
  type Active,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type Over,
} from '@dnd-kit/core'
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import GripVertical from 'lucide-react/dist/esm/icons/grip-vertical'
import type { Task } from '../types'
import type { TabId } from './TabBar'
import { computeReorder, type SortOrderChange } from '../lib/reorder'

/** Data attached to a draggable task card */
export interface TaskDragData {
  type: 'task'
  task: Task
  /** The displayed list the card is in */
  list: Task[]
  listId: string
}

/** Data attached to things a task can be dropped on, besides other tasks */
export type DropTargetData =
  | { type: 'tab'; tab: TabId; label: string }
  | { type: 'category'; category: string | null; listId: string; label: string }

type AnyDropData = TaskDragData | DropTargetData

interface TaskDndProviderProps {
  children: ReactNode
  onReorder: (changes: SortOrderChange[]) => void
  onMoveToTab: (task: Task, tab: TabId) => void
  onMoveToCategory: (task: Task, category: string | null) => void
}

const dropDataOf = (target: { data: { current?: unknown } }) =>
  target.data.current as AnyDropData | undefined

/**
 * A tab or another category under the pointer wins; otherwise the nearest card in the
 * task's own list, so a slightly sloppy drop still lands somewhere sensible.
 */
const detectCollisions: CollisionDetection = args => {
  const { listId } = args.active.data.current as TaskDragData
  const dataById = new Map(args.droppableContainers.map(c => [c.id, dropDataOf(c)]))

  const target = pointerWithin(args).find(({ id }) => {
    const data = dataById.get(id)
    return data?.type === 'tab' || (data?.type === 'category' && data.listId !== listId)
  })
  if (target) return [target]

  return closestCenter({
    ...args,
    droppableContainers: args.droppableContainers.filter(c => {
      const data = dropDataOf(c)
      return data?.type === 'task' && data.listId === listId
    }),
  })
}

const describe = (active: Active, over: Over | null): string => {
  const data = over && dropDataOf(over)
  if (!data) return ''
  if (data.type !== 'task') return data.label
  const position = data.list.findIndex(t => t.id === over.id) + 1
  return over.id === active.id ? 'its original position' : `position ${position} of ${data.list.length}`
}

const textOf = (active: Active) => (active.data.current as TaskDragData).task.text

const announcements: Announcements = {
  onDragStart: ({ active }) => `Picked up ${textOf(active)}.`,
  onDragOver: ({ active, over }) =>
    over ? `${textOf(active)} is over ${describe(active, over)}.` : undefined,
  onDragEnd: ({ active, over }) =>
    over ? `${textOf(active)} was dropped on ${describe(active, over)}.` : `${textOf(active)} was dropped.`,
  onDragCancel: ({ active }) => `Move cancelled. ${textOf(active)} is back where it was.`,
}

/**
 * Drag and drop for tasks: reorder within a list, drop on a tab to reschedule,
 * or drop on a category to refile. Works with mouse, touch (long press) and keyboard.
 */
export const TaskDndProvider = ({
  children,
  onReorder,
  onMoveToTab,
  onMoveToCategory,
}: TaskDndProviderProps) => {
  const [draggedTask, setDraggedTask] = useState<Task | null>(null)
  /** Name of the tab or category the task is over */
  const [destination, setDestination] = useState<string | null>(null)

  const sensors = useSensors(
    // A small distance keeps clicks and double-clicks working
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // A short hold keeps scrolling working
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const accessibility = useMemo(
    () => ({
      announcements,
      screenReaderInstructions: {
        draggable:
          'Press space to pick up the task, the arrow keys to move it, space again to drop it, or escape to cancel.',
      },
    }),
    []
  )

  const resetDrag = () => {
    setDraggedTask(null)
    setDestination(null)
  }

  const handleDragOver = ({ over }: DragOverEvent) => {
    const target = over && dropDataOf(over)
    setDestination(target && target.type !== 'task' ? target.label : null)
  }

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    resetDrag()
    const target = over && dropDataOf(over)
    if (!target) return

    const { task, list } = active.data.current as TaskDragData
    if (target.type === 'tab') {
      onMoveToTab(task, target.tab)
    } else if (target.type === 'category') {
      onMoveToCategory(task, target.category)
    } else {
      const from = list.findIndex(t => t.id === active.id)
      const to = list.findIndex(t => t.id === over.id)
      const changes = computeReorder(list, from, to)
      if (changes.length > 0) onReorder(changes)
    }
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={detectCollisions}
      accessibility={accessibility}
      onDragStart={({ active }) => {
        setDraggedTask((active.data.current as TaskDragData).task)
        navigator.vibrate?.(10)
      }}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={resetDrag}
    >
      {children}
      <DragOverlay dropAnimation={{ duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' }}>
        {draggedTask && (
          <div
            className={`task-drag-overlay flex cursor-grabbing items-center gap-3 rounded-lg border bg-surface p-4 ${
              destination ? 'border-primary' : 'border-primary/40'
            }`}
          >
            <GripVertical className="h-5 w-5 flex-shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="min-w-0 truncate font-body text-base text-foreground">
              {draggedTask.text}
            </span>
            {/* The card can cover the target under the pointer, so name it here */}
            {destination && (
              <span className="ml-auto flex-shrink-0 rounded-md bg-primary px-2 py-0.5 text-sm font-medium text-white">
                Move to {destination}
              </span>
            )}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  )
}
