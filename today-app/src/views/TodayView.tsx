import type { Task, TaskNotes } from '../types'
import { TaskList } from '../components/TaskList'
import { AddTaskInput } from '../components/AddTaskInput'
import { EmptyState } from '../components/EmptyState'

interface TodayViewProps {
  tasks: Task[]  // Pre-filtered by useAutoSurface hook
  categories: string[]
  onAddTask?: (text: string) => void
  onCompleteTask: (id: string) => void
  onDeleteTask: (id: string) => void
  onUpdateTask: (id: string, text: string, deferredTo: string | null, category: string | null) => void
  onCreateCategory: (name: string) => void
  onNotesUpdate?: (id: string, notes: TaskNotes | null) => void
  newTaskIds?: Set<string>
}

/**
 * TodayView - displays tasks for today
 * AC-4.2.1: Shows tasks deferred to today's date
 * AC-4.2.5: Tasks are pre-filtered by useAutoSurface hook in App.tsx
 * AC-4.2.6: Completed tasks already filtered out by hook
 * Story 7.1: Supports drag-and-drop task reordering
 */
export const TodayView = ({ tasks, categories, onAddTask, onCompleteTask, onDeleteTask, onUpdateTask, onCreateCategory, onNotesUpdate, newTaskIds }: TodayViewProps) => {
  // Tasks are now pre-filtered by useAutoSurface hook in App.tsx
  // No internal filtering needed - AC-4.2.5

  // The input keeps its place in the tree whether or not there are tasks: moving it would
  // remount it and drop focus after adding the first task
  return (
    <div className="flex flex-col">
      {tasks.length > 0 ? (
        <TaskList
          listId="today"
          tasks={tasks}
          categories={categories}
          newTaskIds={newTaskIds}
          onComplete={onCompleteTask}
          onDelete={onDeleteTask}
          onUpdate={onUpdateTask}
          onCreateCategory={onCreateCategory}
          onNotesUpdate={onNotesUpdate}
        />
      ) : (
        // AC-4.4.1, AC-4.4.6: Empty state above the input
        <EmptyState title="Nothing for today." subtitle="Add a task to get started." />
      )}
      {onAddTask && <AddTaskInput onAddTask={onAddTask} />}
    </div>
  )
}
