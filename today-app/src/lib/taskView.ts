import { isToday, isTomorrow, isPast, startOfDay, parseISO, isValid } from 'date-fns'
import type { Task } from '../types'

export type TaskView = 'today' | 'tomorrow' | 'deferred' | 'completed'

/**
 * Where a task is shown. Routing is based on date only; category does not affect it.
 */
export const getTaskView = (task: Task): TaskView => {
  if (task.completedAt) return 'completed'
  if (!task.deferredTo) return 'deferred'

  const date = parseISO(task.deferredTo)
  if (!isValid(date)) return 'deferred'
  // Overdue tasks surface in Today for attention
  if (isToday(date) || isPast(startOfDay(date))) return 'today'
  return isTomorrow(date) ? 'tomorrow' : 'deferred'
}
